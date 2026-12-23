"""
Claims -> promises -> verdicts.

A promise is one commitment, however many calls repeat it. Verdicts are a pure function
of (promise, facts, evidence, as_of): the live report and the walk-forward backtest call
the same code, the backtest with an earlier `as_of`.

    delivered      met by the deadline                                 credit 1
    partly         close, or done late                                 credit 0-1
    missed         deadline passed, target not met                     credit 0
    walked_back    target cut or date pushed, original not met         credit 0
    replaced       a spending plan was changed for a new one           not scored
    on_track / off_track   deadline ahead, a later source bears on it  not scored
    open           deadline ahead, nothing said since                  not scored
    no_proof       deadline passed, nothing found either way           not scored
"""
import hashlib
from typing import Any, Dict, List, Optional

from . import periods as P, values as V
from .check import _level
from .facts import Facts

SCORED = ("delivered", "partly", "missed", "walked_back")
# Rounding and definition slack before a target counts as unmet, and the shortfall that earns nothing.
SLACK = {"revenue_growth": 1.0, "ebitda_growth": 1.0, "profit_growth": 1.0, "volume_growth": 1.0, "ebitda_margin": 0.5}
MARGIN_ZERO = 2.0
# Things that are done once, so reaching them early counts and finishing late is only half kept.
_STANDING = ("milestone", "capacity", "network")
# Totals that build up over a year: a part-year figure cannot be held against the full target.
_TOTALS = ("capex", "revenue_level", "ebitda_level", "profit_level")
LATE_CREDIT = 0.5
LOOK_AFTER = 2          # quarters after the deadline in which proof is still looked for


def _same_thing(p: Dict[str, Any], c: Dict[str, Any]) -> bool:
    """check.review() names each promise; the same name and measure is the same promise."""
    if p["check"] != c["check"] or p["metric"] != c["metric"] or p["unit"] != c["unit"]:
        return False
    return c["check"] == "filed" or p["thing"] == c["thing"]


def build(claims: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Merge repeats, in the order they were said. Untestable claims are not promises."""
    out: List[Dict[str, Any]] = []
    dead = lambda p: any(x["kind"] in ("pushed", "replaced") for x in p["changes"])
    for c in sorted((c for c in claims if c["testable"]), key=lambda c: (c["q"], c["due"])):
        mention = {k: c[k] for k in ("q", "date", "doc", "url", "page", "quote", "value_text", "low", "high", "due", "due_label")}
        merged = False
        for p in reversed(out):
            if not _same_thing(p, c) or (dead(p) and p["metric"] != "milestone"):
                continue
            if p["metric"] == "milestone":
                if c["q"] > p["due"] + LOOK_AFTER:
                    break                                 # said long after the deadline: a new promise, not a new date
                if c["due"] > p["due"] and c["q"] > p["q"]:
                    p["changes"].append({"kind": "pushed", "q": c["q"], "from": p["due_label"], "to": c["due_label"], **_src(c)})
                    break                                 # the new date is a promise of its own
                p["mentions"].append(mention)
                merged = True
                break
            if p["due"] != c["due"]:
                continue
            if p["bound"] == "around" and c["q"] > p["q"] and abs(c["low"] - p["now_low"]) > 0.15 * abs(p["now_low"]):
                p["changes"].append({"kind": "replaced", "q": c["q"], "from": V.fmt_range(p["now_low"], p["now_high"], p["unit"]),
                                     "to": V.fmt_range(c["low"], c["high"], c["unit"]), **_src(c)})
                break
            slack = SLACK.get(c["metric"], abs(p["low"]) * 0.05)
            # The middle of the new range has to fall short: "15%" restated as "14% to 16%" is no cut.
            mid = (c["low"] + (c["high"] if c["high"] is not None else c["low"])) / 2
            worse = mid > (p["now_high"] or p["now_low"]) + slack if p["bound"] == "at_most" else mid < p["now_low"] - slack
            harder = c["low"] < p["now_low"] - slack if p["bound"] == "at_most" else c["low"] > p["now_low"] + slack
            if harder and p["bound"] != "around" and c["q"] > p["q"]:
                break                                     # a higher target is a promise of its own
            if worse and p["bound"] != "around" and c["q"] > p["q"]:
                p["changes"].append({"kind": "cut", "q": c["q"], "from": V.fmt_range(p["now_low"], p["now_high"], p["unit"]),
                                     "to": V.fmt_range(c["low"], c["high"], c["unit"]), **_src(c)})
                p["now_low"], p["now_high"] = c["low"], c["high"]
            p["mentions"].append(mention)
            merged = True
            break
        if not merged:
            key = "|".join(str(c[k]) for k in ("q", "metric", "scope", "due", "quote"))
            out.append({**{k: v for k, v in c.items() if k != "context"}, "id": hashlib.sha256(key.encode()).hexdigest()[:10], "mentions": [mention], "changes": [],
                        "now_low": c["low"], "now_high": c["high"],
                        "target": V.fmt_range(c["low"], c["high"], c["unit"]) if c["low"] is not None else None})
    return out


def _src(c: Dict[str, Any]) -> Dict[str, Any]:
    return {k: c[k] for k in ("quote", "url", "page", "date", "doc")}


def needs_reading(p: Dict[str, Any], doc_q: int) -> bool:
    """Should this later document be read for news of this promise?"""
    return p["check"] == "reported" and p["q"] < doc_q <= p["due"] + LOOK_AFTER


# ---------------------------------------------------------------------------
# Verdicts
# ---------------------------------------------------------------------------

def credit(metric: str, bound: str, low: float, high: Optional[float], actual: float) -> float:
    """1 when met, falling to 0 as the shortfall grows."""
    hi = high if high is not None else low
    if bound == "around":
        gap = max(low - actual, actual - hi, 0) / max(abs(low), 1e-9)
        return 1.0 if gap <= 0.15 else max(0.0, 1 - (gap - 0.15) / 0.35)
    gap = actual - hi if bound == "at_most" else low - actual
    if gap <= SLACK.get(metric, abs(low) * 0.03):
        return 1.0
    zero = MARGIN_ZERO if metric == "ebitda_margin" else max(abs(low) * (0.5 if metric.endswith("growth") else 0.25), 1e-9)
    return max(0.0, 1 - gap / zero)


def _row(status: str, q: Optional[int], cr: Optional[float] = None, why: str = "", **kw) -> Dict[str, Any]:
    if status == "graded":
        status = "delivered" if cr >= 0.999 else "partly" if cr > 0 else "missed"
    return {"status": status, "credit": round(cr, 2) if cr is not None else None, "resolved_q": q if status in SCORED else None,
            "why": why, "actual": kw.get("actual"), "actual_text": kw.get("actual_text"), "proof": kw.get("proof")}


def _filed(p: Dict[str, Any], facts: Facts, as_of: int) -> Dict[str, Any]:
    metric, due = p["metric"], p["due"]
    unit = "₹ Cr" if metric.endswith("_level") else "%"
    n = 4 if due % 4 == 0 or due - p["q"] > 2 or metric.endswith("_level") and p["low"] > 0 and due % 4 == 0 else 1
    proof = lambda label: {"kind": "filed", "title": f"Filed results, {label}", "url": facts.url, "basis": facts.basis}
    span = f"FY{P.fy(due) % 100:02d}" if n == 4 and due % 4 == 0 else P.label(due) if n == 1 else f"the year to {P.label(due)}"
    if as_of >= due:
        years = max(1, round((due - p["q"]) / 4))
        if metric.endswith("growth") and years >= 2:
            kind = {"revenue": "sales", "ebitda": "op", "profit": "pat"}[metric.partition("_")[0]]
            a, b = facts.total(kind, p["q"]), facts.total(kind, due)
            got = ((b / a) ** (4 / (due - p["q"])) - 1) * 100 if a and b and a > 0 and b > 0 else None
        else:
            got = facts.measure(metric, due, n)
        if got is None:
            return _row("no_proof", None, why=f"The filed tables do not cover {span}.")
        cr = credit(metric, p["bound"], p["low"], p["high"], got)
        return _row("graded", due, cr, f"{p['metric_label']} for {span} was {V.fmt(round(got, 1), unit)} against {p['target']}.",
                    actual=round(got, 1), actual_text=V.fmt(round(got, 1), unit), proof=proof(span))
    # Not due: compare the part of the period already filed.
    done = as_of - max(due - n, p["q"] - 4)
    k = min(max(P.fy_q(as_of), 1), 4) if due % 4 == 0 and P.fy(as_of) == P.fy(due) else min(done, 4)
    got = facts.measure(metric, as_of, k) if k > 0 and not metric.endswith("_level") else None
    if metric.endswith("_level") and k > 0 and P.fy(as_of) == P.fy(due) and k < 4:
        # Scale by last year's seasonality rather than k/4.
        kind = {"revenue": "sales", "ebitda": "op", "profit": "pat"}[metric.partition("_")[0]]
        ytd, ago, full = facts.total(kind, as_of, k), facts.total(kind, as_of - 4, k), facts.total(kind, due - 4)
        got = ytd / ago * full if ytd and ago and full and ago > 0 else None
    if got is None:
        return _row("open", None, why=f"Due {p['due_label']}. Nothing filed tests it yet.")
    ok = credit(metric, p["bound"], p["low"], p["high"], got) >= 0.999
    label = f"{V.fmt(round(got, 1), unit)} {'on the current run rate' if metric.endswith('_level') else 'so far'}, against {p['target']}"
    return _row("on_track" if ok else "off_track", None, why=f"Due {p['due_label']}. {p['metric_label']} is {label}.",
                actual=round(got, 1), actual_text=V.fmt(round(got, 1), unit), proof=proof(f"to {P.label(as_of)}"))


def _reported(p: Dict[str, Any], evidence: List[Dict[str, Any]], as_of: int, last_doc: int) -> Dict[str, Any]:
    """From what later documents say, each quote already ruled on by check.rule()."""
    # Within one document the plainest statement goes first: done, then a full-period level.
    rank = {"done": 0, "failed": 1, "level": 2, "later_date": 3, "not_done": 4, "part_level": 5}
    ev = sorted((e for e in evidence if e["id"] == p["id"] and p["q"] < e["q"] <= as_of), key=lambda e: (e["q"], rank[e["ruling"]]))
    due, latest, good, pushed = p["due"], None, True, None
    proof = lambda e: {"kind": "reported", **{k: e[k] for k in ("title", "url", "page", "date", "quote")}}
    # An annual report is dated a quarter after the year it covers, and may have been written
    # before that quarter closed, so it cannot show that a deadline in it was missed.
    past = lambda e: e["q"] - (1 if e["doc"].startswith("ar-") else 0) >= due
    said = lambda e: e["value_text"] if len(e["value_text"] or "") <= 30 else V.fmt_range(*e["value"][:2], e["value"][2] or p["unit"])
    where = lambda e: e["title"] if e["doc"].startswith("ar-") else f"{P.label(e['q'])} call"
    for e in ev:
        r, val = e["ruling"], _level(p, e)
        # Once a later date was given, only delivery by the first deadline undoes it.
        if pushed and (r != "done" or e["q"] > due + 1):
            continue
        if r in ("level", "part_level") and val is None:
            continue                                      # nothing comparable in the quote
        # A call for the deadline quarter is held after it ended, so an unfinished or re-dated
        # item there has missed. One call later, "done" with no such word in between is on time.
        if r == "done" or (r == "level" and (past(e) or p["metric"] in _STANDING)):
            cr = credit(p["metric"], p["bound"], p["low"], p["high"], val) if r == "level" else 1.0
            if cr < 0.999 and not past(e):
                latest, good = e, True
                continue
            # A date in the quote itself settles it; otherwise a call later than the next one is late.
            on = P.happened(e["quote"], e["q"]) if r == "done" and p["metric"] in _STANDING else None
            late = p["metric"] in _STANDING and (due < on <= e["q"] + 1 if on is not None else e["q"] > due + 1)
            why = (f"Management reported {said(e)} against {p['target']}." if r == "level" else
                   f"Reported done, per the {where(e)}{', after the ' + p['due_label'] + ' deadline' if late else ''}.")
            return _row("graded", e["q"], min(cr, LATE_CREDIT) if late else cr, why, actual=val if r == "level" else None,
                        actual_text=said(e) if val is not None else None, proof=proof(e))
        if r == "failed":
            return _row("graded", e["q"], 0.0, f"This did not happen, per the {where(e)}.", proof=proof(e))
        if r in ("later_date", "not_done") and past(e):
            now = f" The new date is {P.label(e['new_due'])}." if (e.get("new_due") or 0) > due else ""
            return _row("graded", e["q"], 0.0, f"Not done by {p['due_label']}, per the {where(e)}.{now}", proof=proof(e))
        if r == "later_date" and (e.get("new_due") or 0) > due:
            pushed = _row("walked_back", e["q"], 0.0, f"The date was pushed from {p['due_label']} to {P.label(e['new_due'])}, "
                          f"per the {where(e)}.", proof=proof(e))
            continue
        latest = e
        met = val is None or r not in ("level", "part_level") or credit(p["metric"], p["bound"], p["low"], p["high"], val) >= 0.999
        # A level short of a target still years away is progress, not a warning.
        good = False if r == "later_date" else True if met else None if due - as_of > 4 or p["metric"] in _TOTALS else False
    if pushed:
        return pushed
    if as_of > due and last_doc > due:
        return _row("no_proof", None, why=f"The deadline ({p['due_label']}) passed and no later call or report read here settles it.")
    if as_of == due and last_doc >= due:
        return _row("open", None, why=f"{p['due_label']} has just closed. The next call should settle it.", proof=proof(latest) if latest else None)
    if latest:
        at = f" Latest figure: {said(latest)}{' for part of the period' if latest['ruling'] == 'part_level' else ''}." if good is None and _level(p, latest) is not None else ""
        return _row("open" if good is None else "on_track" if good else "off_track", None,
                    why=f"Due {p['due_label']}. Last word: {P.label(latest['q'])}.{at}",
                    actual_text=said(latest) if _level(p, latest) is not None else None, proof=proof(latest))
    return _row("open", None, why=f"Due {p['due_label']}. Nothing said since.")


def verdict(p: Dict[str, Any], facts: Facts, evidence: List[Dict[str, Any]], as_of: int, last_doc: int) -> Dict[str, Any]:
    """`facts` must already be cut to as_of (Facts.known)."""
    if as_of <= p["q"]:
        return _row("open", None, why="Just said.")
    v = _filed(p, facts, as_of) if p["check"] == "filed" else _reported(p, evidence, as_of, min(last_doc, as_of))
    c = next((c for c in p["changes"] if c["q"] <= as_of), None)
    if c is None or v["status"] == "delivered" or (v["status"] in ("partly", "missed") and v["resolved_q"] <= c["q"]):
        return v
    proof = {"kind": "reported", "title": f"{P.label(c['q'])} call", **_src(c)}
    if c["kind"] == "replaced":
        return _row("replaced", None, why=f"Plan changed from {c['from']} to {c['to']} on the {P.label(c['q'])} call.", proof=proof)
    if v["status"] == "partly":
        return v
    word = "The target was cut" if c["kind"] == "cut" else "The date was pushed"
    return _row("walked_back", c["q"], 0.0, f"{word} from {c['from']} to {c['to']} on the {P.label(c['q'])} call.",
                actual=v["actual"], actual_text=v["actual_text"], proof=proof)


def as_known(p: Dict[str, Any], as_of: int) -> Dict[str, Any]:
    """The promise as it stood at `as_of`: later repeats, cuts and new dates are removed."""
    if all(x["q"] <= as_of for x in p["mentions"] + p["changes"]):
        return p
    said = [m for m in p["mentions"] if m["q"] <= as_of]
    changes = [c for c in p["changes"] if c["q"] <= as_of]
    # Only a cut moves the live target; it is the last mention at or before the cut's call.
    cut = max((c["q"] for c in changes if c["kind"] == "cut"), default=None)
    now = next((m for m in reversed(said) if m["q"] == cut), said[0]) if cut is not None else said[0]
    return {**p, "mentions": said, "changes": changes, "now_low": now["low"], "now_high": now["high"]}


def judge(promises: List[Dict[str, Any]], facts: Facts, evidence: List[Dict[str, Any]], as_of: int, last_doc: int) -> List[Dict[str, Any]]:
    """Every promise made by `as_of`, with its verdict on what was known then."""
    known = facts.known(as_of)
    return [{**p, "verdict": verdict(p, known, evidence, as_of, last_doc)}
            for p in (as_known(p, as_of) for p in promises if p["q"] <= as_of)]
