"""
Layers 4-5 -- correlated red flags and the company risk score.

A pattern fires when enough of its member checks are adverse at once. That is the
point of the engine: DSO creeping up is ordinary; DSO up while Q4 revenue spikes,
CFO/PAT falls and the M-Score rises is a pattern worth an analyst's afternoon.

The score is explainable on purpose -- weights are published in the report, only
testable checks count, and patterns do not add to it (their members already did), so
correlated flags are not double-counted.
"""
from typing import Any, Dict, List

from .checks import AMBER, CRITICAL, GREEN, NA, NT, RED, CATEGORIES

ADVERSE = {AMBER, RED, CRITICAL}

PATTERNS = [
    {"id": "A", "title": "Potential revenue manipulation",
     "output": "Revenue recognition and collection-quality risk",
     "members": ["C01", "C02", "C10", "C19", "C20", "C11"], "min": 3,
     "why": "Growth, year-end concentration, slower collections and weak cash conversion moving together."},
    {"id": "B", "title": "Potential overstatement of profits",
     "output": "Weak earnings quality requiring investigation",
     "members": ["C11", "C12", "C13", "C18", "C37", "C16"], "min": 3,
     "why": "Profit rising faster than the cash behind it, with accruals and below-the-line income doing the work."},
    {"id": "C", "title": "Potential working-capital stress",
     "output": "Liquidity and working-capital stress",
     "members": ["C24", "C25", "C20", "C27", "C31", "C32", "C86"], "min": 3,
     "why": "Inventory and receivables building, suppliers stretched and short-term funding leaned on."},
    {"id": "D", "title": "Potential capital expenditure misallocation",
     "output": "Capital allocation inefficiency and stranded-asset risk",
     "members": ["C47", "C46", "C43", "C45", "C14", "C85", "C83"], "min": 3,
     "why": "Capital going in faster than returns come out, funded with debt."},
    {"id": "E", "title": "Potential related-party value leakage",
     "output": "Related-party exposure requiring further diligence",
     "members": ["C51", "C52", "C54", "C55", "C66", "C59"], "min": 2,
     "why": "Subsidiaries and connected parties absorbing capital or profit."},
    {"id": "F", "title": "Potential financial distress",
     "output": "Elevated financial distress risk",
     "members": ["C29", "C28", "C30", "C33", "C34", "C86", "C60", "C57"], "min": 3,
     "why": "Thin interest cover, rising leverage and warnings from lenders, raters or auditors."},
    {"id": "G", "title": "Potential promoter governance risk",
     "output": "Elevated governance and capital-structure risk",
     "members": ["C74", "C75", "C77", "C64", "C87", "C57"], "min": 2,
     "why": "Promoters selling or pledging while auditors, regulators or managers move."},
]

# Published weights (sum 100). Sector template replaces the industrial balance where it applies.
WEIGHTS = {
    "revenue": 12, "cash": 14, "wc": 9, "debt": 12, "margins": 6, "capital": 8,
    "governance": 9, "audit": 10, "tax": 4, "ownership": 6, "growth": 4, "external": 6, "sector": 10,
}

POINTS = {GREEN: 0, AMBER: 40, RED: 75, CRITICAL: 100}
CONF_FACTOR = {"High": 1.0, "Medium": 0.75, "Low": 0.4, None: 1.0}
# A single RED at high confidence makes its category 37.5 / 100; two make it ~61; three ~76.
FLAG_STRENGTH = 0.5


def detect(results: Dict[str, Dict[str, Any]]) -> List[Dict[str, Any]]:
    out = []
    for p in PATTERNS:
        tested = [m for m in p["members"] if m in results and results[m]["status"] not in (NT, NA)]
        adverse = [m for m in tested if results[m]["status"] in ADVERSE]
        severe = [m for m in adverse if results[m]["status"] in (RED, CRITICAL)]
        if len(adverse) >= p["min"]:
            level = "High" if len(severe) >= 2 else "Moderate"
            out.append({**{k: p[k] for k in ("id", "title", "output", "why")}, "members": adverse,
                        "tested": len(tested), "of": len(p["members"]), "severity": level})
    return out


MIN_COVERAGE = 40


def score(results: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    """0-100, higher = more identified risk."""
    cats: Dict[str, Dict[str, Any]] = {}
    for key, label in CATEGORIES:
        rows = [r for r in results.values() if r["category"] == key]
        testable = [r for r in rows if r["status"] not in (NT, NA)]
        applicable = [r for r in rows if r["status"] != NA]
        if testable:
            # Noisy-OR: each adverse check is an independent chance the category has a real
            # problem, so three RED cash checks read as high risk instead of being averaged
            # away by the checks that passed. Passing checks add nothing (they cannot cancel
            # a flag). Confidence scales each flag's contribution.
            survive = 1.0
            for r in testable:
                survive *= 1 - (POINTS[r["status"]] / 100) * FLAG_STRENGTH * CONF_FACTOR.get(r.get("confidence"), 1.0)
            pts = (1 - survive) * 100
            # How much this category's verdict can be trusted: the mean confidence of what was tested.
            strength = sum(CONF_FACTOR.get(r.get("confidence"), 1.0) for r in testable) / len(testable)
        else:
            pts, strength = None, 0.0
        cats[key] = {"label": label, "score": None if pts is None else round(pts), "tested": len(testable),
                     "applicable": len(applicable), "weight": WEIGHTS[key],
                     "flags": sum(1 for r in testable if r["status"] in ADVERSE),
                     "evidence_strength": round(strength, 2)}
    live = {k: v for k, v in cats.items() if v["score"] is not None}
    # Categories tested only by weak keyword screens count for less than computed ones.
    w = {k: WEIGHTS[k] * v["evidence_strength"] for k, v in live.items()}
    wsum = sum(w.values())
    overall = round(sum(v["score"] * w[k] for k, v in live.items()) / wsum) if wsum else None
    criticals = [r for r in results.values() if r["status"] == CRITICAL]
    floor_applied = False
    if overall is not None and criticals and overall < 60:
        overall, floor_applied = 60, True
    applicable = [r for r in results.values() if r["status"] != NA]
    testable = [r for r in applicable if r["status"] != NT]
    coverage = round(len(testable) / len(applicable) * 100) if applicable else 0
    # A score over a sliver of the checklist reads as "clean" when it only means "unknown".
    # Below MIN_COVERAGE the number is withheld; flags found are still listed.
    withheld = None
    if coverage < MIN_COVERAGE:
        withheld = (f"Not scored: only {len(testable)} of {len(applicable)} applicable checks could be tested "
                    f"({coverage}%, below the {MIN_COVERAGE}% needed). Missing data is not a pass.")
        overall, floor_applied = None, False
    return {
        "overall": overall,
        "withheld": withheld,
        "band": "Insufficient data" if withheld else None if overall is None else "High" if overall >= 55 else "Elevated" if overall >= 35 else "Moderate" if overall >= 20 else "Low",
        "categories": cats,
        "coverage_pct": coverage,
        "tested": len(testable),
        "applicable": len(applicable),
        "critical_floor": floor_applied,
        "method": ("Checks score GREEN 0, AMBER 40, RED 75, CRITICAL 100. Within a category flags combine as independent "
                   "risks (1 − Π(1 − 0.5 × points × confidence)), so passes never average a flag away and one high-confidence "
                   "RED alone makes a category 37.5. Confidence: high 1.0, medium 0.75, low 0.4. Overall = mean of category "
                   "scores weighted by the published weights × each category's evidence strength (mean confidence of its tested "
                   "checks). Untestable checks are excluded, not treated as passes; correlated patterns add no points; any "
                   "CRITICAL check floors the score at 60."),
    }
