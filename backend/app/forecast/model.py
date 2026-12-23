"""
The next-quarter forecast. Pure arithmetic on what was known at `as_of`.

    trend      recent year-on-year growth, and margin change, on the same quarter last year
    guidance   what the rest of the year must do to meet live company guidance, after
               correcting for how far management usually lands from it
    blend      weight on guidance = 0.7 x promise score / 100 (0.35 with no score)

The constants are the same for every company and were not tuned on any of them.
backtest() replays the same function quarter by quarter; Facts.known() has already
removed anything filed later, so it cannot look ahead.
"""
import math
from typing import Any, Dict, List, Optional

from . import periods as P
from .facts import Facts
from .promises import judge
from .score import score as promise_score

VERSION = 1
MAX_GUIDE, NEUTRAL = 0.7, 0.35
MIN_BAND = {"growth": 5.0, "margin": 1.0}
DEFAULT_BAND = {"growth": 9.0, "margin": 1.8}
Z80 = 1.2816
# The same 80% span for a Student t, by degrees of freedom from 3. A spread estimated from
# a handful of errors is itself uncertain, and the normal figure gives ranges too narrow.
T80 = (1.638, 1.533, 1.476, 1.440, 1.415, 1.397, 1.383, 1.372, 1.363, 1.356, 1.350, 1.345)
VARIANTS = ("ours", "no_score", "carry", "guidance")


def _trend(f: Facts, as_of: int) -> Optional[Dict[str, float]]:
    t = as_of + 1
    g = [f.growth(as_of - k) for k in range(3)]
    m0 = f.margin(t - 4)
    if g[0] is None or f.sales.get(t - 4) is None or m0 is None:
        return None
    ws = [(w, x) for w, x in zip((0.5, 0.3, 0.2), g) if x is not None]
    growth = sum(w * x for w, x in ws) / sum(w for w, _ in ws)
    d = [f.margin(as_of - k) - f.margin(as_of - k - 4) for k in range(2)
         if f.margin(as_of - k) is not None and f.margin(as_of - k - 4) is not None]
    return {"growth": growth, "margin": m0 + (0.6 * sum(d) / len(d) if d else 0.0)}


def _guided(f: Facts, live: List[Dict[str, Any]], bias: Optional[Dict[str, Any]], trend: Dict[str, float], as_of: int) -> Dict[str, Any]:
    """Growth and margin the next quarter needs, from company-level guidance for its fiscal year."""
    t = as_of + 1
    end, first = P.make(P.fy(t), 4), P.make(P.fy(t), 1)
    done = t - first
    out: Dict[str, Any] = {}

    def latest(metric: str) -> Optional[Dict[str, Any]]:
        rows = [p for p in live if p["metric"] == metric and p["check"] == "filed" and p["due"] == end]
        return max(rows, key=lambda p: p["mentions"][-1]["q"], default=None)

    def middle(p: Dict[str, Any]) -> float:
        return (p["now_low"] + (p["now_high"] if p["now_high"] is not None else p["now_low"])) / 2

    base = [f.sales.get(q - 4) for q in range(first, end + 1)]
    ytd = [f.sales.get(q) for q in range(first, t)]
    if any(v is None for v in base) or any(v is None for v in ytd):
        return out
    left = sum(base[done:])
    p, lvl = latest("revenue_growth"), latest("revenue_level")
    ttm = f.total("sales", as_of)
    if lvl and ttm and ttm >= middle(lvl):
        lvl = None                            # already passed, so it says nothing about what comes next
    if p or lvl:
        year = sum(base) * (1 + (middle(p) + (bias["revenue_growth"]["points"] if bias else 0)) / 100) if p else middle(lvl)
        need = ((year - sum(ytd)) / left - 1) * 100
        out["growth"] = min(max(need, trend["growth"] - 15), trend["growth"] + 15)
        out["growth_from"] = (p or lvl)["id"]
    p = latest("ebitda_margin")
    ops = [f.op.get(q) for q in range(first, t)]
    base_ops = [f.op.get(q - 4) for q in range(first, end + 1)]
    if p and not any(v is None for v in ops + base_ops):
        grow = 1 + out.get("growth", trend["growth"]) / 100
        rest = left * grow
        target = middle(p) + (bias["ebitda_margin"]["points"] if bias else 0)
        need = (target / 100 * (sum(ytd) + rest) - sum(ops)) / rest * 100
        # Keep last year's seasonal shape: move every remaining quarter by the same points.
        need = f.margin(t - 4) + need - sum(base_ops[done:]) / left * 100
        out["margin"] = min(max(need, trend["margin"] - 3), trend["margin"] + 3)
        out["margin_from"] = p["id"]
    return out


def points(f: Facts, judged: List[Dict[str, Any]], as_of: int) -> Optional[Dict[str, Any]]:
    """Every variant's growth and margin for quarter as_of + 1."""
    f = f.known(as_of)
    tr = _trend(f, as_of)
    if tr is None:
        return None
    s = promise_score(judged, as_of)
    face = _guided(f, judged, None, tr, as_of)
    adj = _guided(f, judged, s["bias"], tr, as_of)
    w = MAX_GUIDE * s["score"] / 100 if s["score"] is not None else NEUTRAL
    mix = lambda g, k, wt: tr[k] + wt * (g[k] - tr[k]) if k in g else tr[k]
    t = as_of + 1
    return {
        "as_of": as_of, "q": t, "score": s["score"], "weight": round(w, 3) if adj else 0.0, "trend": tr, "guided": adj, "face": face,
        "ours": {k: mix(adj, k, w) for k in ("growth", "margin")},
        "no_score": {k: mix(face, k, NEUTRAL) for k in ("growth", "margin")},
        "carry": {"growth": f.growth(as_of), "margin": f.margin(t - 4)},
        "guidance": {k: face.get(k, tr[k]) for k in ("growth", "margin")},
    }


def _band(errors: List[float], kind: str) -> float:
    """80% half-width from past errors, blended with a default while there are few."""
    n = len(errors)
    var = (sum(e * e for e in errors) + 3 * (DEFAULT_BAND[kind] / Z80) ** 2) / (n + 3)
    return max(MIN_BAND[kind], T80[min(n, len(T80) - 1)] * math.sqrt(var))


def _levels(growth: float, margin: float, base: float) -> Dict[str, float]:
    rev = base * (1 + growth / 100)
    return {"revenue": rev, "ebitda": rev * margin / 100}


def backtest(facts: Facts, promises: List[Dict[str, Any]], evidence: List[Dict[str, Any]], last_doc: int) -> Dict[str, Any]:
    rows, errs = [], {"growth": [], "margin": []}
    latest = facts.latest
    for as_of in range(min(facts.sales, default=0) + 3, latest or 0):
        known = facts.known(as_of)
        judged = judge(promises, known, evidence, as_of, min(last_doc, as_of))
        pt = points(known, judged, as_of)
        t = as_of + 1
        real = {"growth": facts.growth(t), "margin": facts.margin(t)}
        if pt is None or real["growth"] is None or real["margin"] is None:
            continue
        band = {k: _band(errs[k], k) for k in errs}
        row = {"q": t, "label": P.label(t), "score": pt["score"], "used_guidance": bool(pt["guided"]),
               "actual": {**{k: round(v, 1) for k, v in real.items()}, "revenue": facts.sales[t], "ebitda": facts.op[t]},
               "ours": {k: round(pt["ours"][k], 1) for k in real}, "band": {k: round(band[k], 1) for k in band},
               "hit": {k: abs(pt["ours"][k] - real[k]) <= band[k] for k in real},
               "error": {v: {k: round(pt[v][k] - real[k], 2) for k in real} for v in VARIANTS}}
        lv = _levels(pt["ours"]["growth"], pt["ours"]["margin"], facts.sales[t - 4]) if facts.sales.get(t - 4) else None
        row["ours"].update({k: round(v, 1) for k, v in lv.items()} if lv else {})
        rows.append(row)
        for k in errs:
            errs[k].append(pt["ours"][k] - real[k])
    mae = {v: {k: round(sum(abs(r["error"][v][k]) for r in rows) / len(rows), 2) for k in ("growth", "margin")} for v in VARIANTS} if rows else {}
    n = len(rows)
    return {"rows": rows, "n": n, "mae": mae, "errors": errs,
            "with_guidance": sum(r["used_guidance"] for r in rows), "with_score": sum(r["score"] is not None for r in rows),
            "coverage": {k: round(100 * sum(r["hit"][k] for r in rows) / n) for k in ("growth", "margin")} if n else {}}


def forecast(facts: Facts, judged: List[Dict[str, Any]], bt: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    as_of = facts.latest
    pt = points(facts, judged, as_of) if as_of is not None and not facts.lender else None
    if pt is None:
        return None
    t = pt["q"]
    base = {"revenue": facts.sales[t - 4], "ebitda": facts.op[t - 4], "margin": facts.margin(t - 4)}
    g, m = pt["ours"]["growth"], pt["ours"]["margin"]
    bg, bm = _band(bt["errors"]["growth"], "growth"), _band(bt["errors"]["margin"], "margin")
    mid = _levels(g, m, base["revenue"])
    rev_half = base["revenue"] * bg / 100
    rel = math.sqrt((rev_half / mid["revenue"]) ** 2 + (bm / m) ** 2) if m > 0 else None
    r1 = lambda x: round(x, 1)
    out = {
        "q": t, "label": P.label(t), "period": P.period(t), "as_of": P.label(as_of), "model_version": VERSION,
        "revenue": {"mid": r1(mid["revenue"]), "low": r1(mid["revenue"] - rev_half), "high": r1(mid["revenue"] + rev_half),
                    "growth": r1(g), "growth_low": r1(g - bg), "growth_high": r1(g + bg), "last_year": base["revenue"]},
        "margin": {"mid": r1(m), "low": r1(m - bm), "high": r1(m + bm), "last_year": r1(base["margin"])},
        "ebitda": {"mid": r1(mid["ebitda"]), "low": r1(mid["ebitda"] * (1 - rel)) if rel else None,
                   "high": r1(mid["ebitda"] * (1 + rel)) if rel else None, "last_year": base["ebitda"]},
        "how": {"score": pt["score"], "guidance_weight": pt["weight"], "trend": {k: r1(v) for k, v in pt["trend"].items()},
                "guided": {k: (r1(v) if isinstance(v, float) else v) for k, v in pt["guided"].items()},
                "without_score": {k: r1(v) for k, v in pt["no_score"].items()}, "carry": {k: r1(v) for k, v in pt["carry"].items()}},
        "interval": 80, "basis": facts.basis,
    }
    return out
