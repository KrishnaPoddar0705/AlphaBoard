"""
The promise score, 0-100, and management's guidance bias.

    weight = firmness (commitment 1.0, guidance 0.8, aspiration 0.4) x 0.5 ^ (age in quarters / 4)
    score  = 100 x (sum(weight x credit) + PRIOR x 0.5) / (sum(weight) + PRIOR)

PRIOR pulls a thin record toward 50. Under MIN_RESOLVED scored promises there is no score.
"""
from typing import Any, Dict, List, Optional

from .promises import SCORED

FIRM = {"commitment": 1.0, "guidance": 0.8, "aspiration": 0.4}
HALF_LIFE = 4
PRIOR = 2.0
MIN_RESOLVED = 5


def weight(p: Dict[str, Any], as_of: int) -> float:
    return FIRM[p["firmness"]] * 0.5 ** (max(0, as_of - p["verdict"]["resolved_q"]) / HALF_LIFE)


def score(judged: List[Dict[str, Any]], as_of: int) -> Dict[str, Any]:
    done = [p for p in judged if p["verdict"]["status"] in SCORED]
    counts: Dict[str, int] = {}
    for p in judged:
        counts[p["verdict"]["status"]] = counts.get(p["verdict"]["status"], 0) + 1
    w = sum(weight(p, as_of) for p in done)
    got = sum(weight(p, as_of) * p["verdict"]["credit"] for p in done)
    enough = len(done) >= MIN_RESOLVED
    return {"score": round(100 * (got + PRIOR * 0.5) / (w + PRIOR)) if enough else None, "resolved": len(done), "needed": MIN_RESOLVED,
            "counts": counts, "raw_rate": round(100 * sum(p["verdict"]["credit"] for p in done) / len(done)) if done else None,
            "bias": {m: bias(done, m) for m in ("revenue_growth", "ebitda_margin")}}


def bias(done: List[Dict[str, Any]], metric: str) -> Dict[str, Any]:
    """How far filed company-level results have landed from the middle of guidance, in points."""
    gaps = [p["verdict"]["actual"] - (p["low"] + (p["high"] if p["high"] is not None else p["low"])) / 2 for p in done
            if p["metric"] == metric and p["check"] == "filed" and p["verdict"]["actual"] is not None]
    n = len(gaps)
    return {"n": n, "points": round(sum(gaps) / (n + 3), 2) if n else 0.0}    # shrunk: one year is weak evidence
