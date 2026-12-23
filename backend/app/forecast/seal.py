"""
Seal a forecast before results, and score it after.

The payload is written as canonical JSON (sorted keys, no spaces) and hashed; the
database re-checks the hash, sets the time itself and refuses any later change
(migration_add_forecasts.sql). Anyone holding the text can recompute the SHA-256.
"""
import hashlib
import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from . import periods as P, store
from .facts import Facts


def canonical(payload: Dict[str, Any]) -> str:
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def payload_for(report: Dict[str, Any]) -> Dict[str, Any]:
    f = report["forecast"]
    return {
        "symbol": report["symbol"], "company": report["name"], "quarter": f["period"], "unit": "INR crore", "interval": 80,
        "revenue": {k: f["revenue"][k] for k in ("mid", "low", "high", "growth", "last_year")},
        "ebitda_margin": {k: f["margin"][k] for k in ("mid", "low", "high", "last_year")},
        "ebitda": {k: f["ebitda"][k] for k in ("mid", "low", "high", "last_year")},
        "baselines": {"without_promise_score": f["how"]["without_score"], "last_growth_carried_forward": f["how"]["carry"]},
        "inputs": {"results_through": f["as_of"], "basis": f["basis"], "promise_score": f["how"]["score"],
                   "guidance_weight": f["how"]["guidance_weight"], "model_version": f["model_version"],
                   "documents": [d["id"] for d in report["documents"] if d["read"]]},
        "prepared_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


def _numbers(p: Dict[str, Any]) -> Dict[str, Any]:
    return {k: p[k] for k in ("quarter", "revenue", "ebitda_margin", "ebitda")}


def receipt(row: Dict[str, Any]) -> Dict[str, Any]:
    return {"id": row["id"], "sha256": row["sha256"], "sealed_at": row["sealed_at"], "quarter": row["quarter"], "payload": row["payload"]}


def seal(report: Dict[str, Any], filed: Dict[int, str]) -> Dict[str, Any]:
    """{sealed, reason, receipt}. Never raises: a report is still useful unsealed."""
    f = report.get("forecast")
    if not f:
        return {"sealed": False, "reason": "There is no forecast to seal.", "receipt": None}
    if not store.on():
        return {"sealed": False, "reason": store.why_off(), "receipt": None}
    if f["q"] in filed:
        return {"sealed": False, "reason": f"{f['label']} results are already out, so nothing was sealed.", "receipt": None}
    try:
        payload = payload_for(report)
        last = store.sealed(report["symbol"], f["period"])
        if last and _numbers(last[0]["payload"]) == _numbers(payload):
            return {"sealed": True, "reason": None, "receipt": receipt(last[0])}
        text = canonical(payload)
        row = store.seal({"symbol": report["symbol"], "name": report["name"], "quarter": f["period"], "payload": payload,
                          "canonical": text, "sha256": hashlib.sha256(text.encode()).hexdigest()})
        return {"sealed": True, "reason": None, "receipt": receipt(row)}
    except store.StoreError as e:
        print(f"[forecast] seal {report['symbol']} failed: {e}")
        return {"sealed": False, "reason": store.why_off() or "The forecast could not be sealed. It will be tried again.", "receipt": None}


def grade(payload: Dict[str, Any], facts: Facts) -> Optional[Dict[str, Any]]:
    """The sealed numbers against the filed ones, or None while the results are not in the tables."""
    q = P.parse(payload["quarter"])
    rev, op, growth, margin = facts.sales.get(q), facts.op.get(q), facts.growth(q), facts.margin(q)
    if rev is None or op is None or growth is None or margin is None:
        return None
    inside = lambda f, v: f["low"] is not None and f["low"] <= v <= f["high"]
    base = payload["baselines"]
    last_growth = facts.growth(q - 1)
    return {
        "basis": facts.basis, "basis_matches": facts.basis == payload["inputs"]["basis"],
        "actual": {"revenue": rev, "ebitda": op, "growth": round(growth, 1), "margin": round(margin, 1)},
        "error": {"revenue_pct": round((payload["revenue"]["mid"] / rev - 1) * 100, 1), "growth": round(payload["revenue"]["growth"] - growth, 1),
                  "margin": round(payload["ebitda_margin"]["mid"] - margin, 1),
                  "ebitda_pct": round((payload["ebitda"]["mid"] / op - 1) * 100, 1) if op > 0 else None},
        "inside": {"revenue": inside(payload["revenue"], rev), "margin": inside(payload["ebitda_margin"], round(margin, 1)),
                   "ebitda": inside(payload["ebitda"], op)},
        # Did growth speed up or slow down, as forecast?
        "direction": None if last_growth is None else (payload["revenue"]["growth"] > last_growth) == (growth > last_growth),
        "baseline_error": {k: {m: round(base[k][m] - v, 1) for m, v in (("growth", growth), ("margin", margin))} for k in base},
    }


def summary(rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    """The live record across scored forecasts. Never mixed with backtests."""
    n = len(rows)
    mean = lambda xs: round(sum(xs) / len(xs), 2) if xs else None
    res = [r["result"] for r in rows]
    return {
        "scored": n,
        "inside": {k: sum(r["inside"][k] for r in res) for k in ("revenue", "margin", "ebitda")} if n else None,
        "direction": {"right": sum(r["direction"] is True for r in res), "of": sum(r["direction"] is not None for r in res)},
        "error": {k: mean([abs(r["error"][k]) for r in res]) for k in ("growth", "margin")} if n else None,
        "baseline_error": {b: {k: mean([abs(r["baseline_error"][b][k]) for r in res]) for k in ("growth", "margin")}
                           for b in ("without_promise_score", "last_growth_carried_forward")} if n else None,
    }


def record(symbol: Optional[str] = None) -> Dict[str, Any]:
    try:
        rows = store.outcomes(symbol)
        waiting = {(r["symbol"], r["quarter"]): r for r in reversed(store.sealed(symbol))}
    except store.StoreError:
        return {"available": False, "reason": store.why_off() or "The record could not be loaded.", "summary": summary([]), "rows": [], "open": []}
    for r in rows:
        waiting.pop((r["symbol"], r["quarter"]), None)
    brief = lambda p: {k: p[k] for k in ("revenue", "ebitda_margin", "ebitda")}
    return {
        "available": True, "reason": None, "summary": summary(rows),
        "rows": [{"symbol": r["symbol"], "name": r["forecast"]["name"], "quarter": r["quarter"], "filed_at": r["filed_at"],
                  "sealed_at": r["forecast"]["sealed_at"], "sha256": r["forecast"]["sha256"], "forecast": brief(r["forecast"]["payload"]),
                  "result": r["result"]} for r in rows],
        "open": [{"symbol": r["symbol"], "name": r["name"], "quarter": r["quarter"], "sealed_at": r["sealed_at"], "sha256": r["sha256"],
                  "forecast": brief(r["payload"])} for r in sorted(waiting.values(), key=lambda r: r["sealed_at"], reverse=True)],
    }
