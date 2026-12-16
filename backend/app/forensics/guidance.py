"""
Guidance given vs delivered (check C89).

Each analysed concall's guidance bullets are scanned for numeric targets that the
quarterly results can test:

    revenue growth   "revenue growth of 15-18%", "grow the top line by ~20%"
    margin           "EBITDA margin of 12-13%", "operating margins around 14%"

The target is compared with what the following quarters (up to four, after the call's
quarter) actually printed: revenue growth year-on-year over those quarters, and
operating margin over the same quarters. A target counts as met when delivery reaches
the low end of the range less a tolerance (2 pp growth, 1 pp margin). Guidance from the
latest call has nothing to test yet and is listed as pending. All arithmetic is here,
never in the LLM.
"""
import re
from typing import Any, Dict, List, Optional, Tuple

from .fin import Table, at

_MONTHS = ["Mar", "Jun", "Sep", "Dec"]
_RANGE = re.compile(r"(\d{1,2}(?:\.\d+)?)\s*%?\s*(?:-|–|to)\s*(\d{1,2}(?:\.\d+)?)\s*%")
_SINGLE = re.compile(r"(\d{1,2}(?:\.\d+)?)\s*%")
_REV = re.compile(r"\b(revenue|sales|top[- ]?line|turnover)\b", re.I)
_GROW = re.compile(r"\bgrow|growth|increase|cagr\b", re.I)
_MARGIN = re.compile(r"\b(ebitda|operating|op\.?)\s+margins?\b|\bmargins?\b", re.I)
_SKIP = re.compile(r"\b(market share|tax rate|capex|utili[sz]ation|dividend|payout|debt|interest|volume)\b", re.I)


def quarter_end(q: Optional[str], label: Optional[str] = None) -> Optional[Tuple[int, int]]:
    """'q3_25' / 'Q3 FY25' -> (2024, 3) i.e. the quarter ending Dec 2024, as (year, month-index)."""
    m = re.match(r"^q([1-4])_(\d{2})$", (q or "").lower()) or re.match(r"^Q([1-4])\s*FY(\d{2})$", label or "", re.I)
    if not m:
        return None
    qn, fy = int(m.group(1)), 2000 + int(m.group(2))
    return (fy - 1 if qn < 4 else fy, {1: 1, 2: 2, 3: 3, 4: 0}[qn])


def _key(period: str) -> Optional[Tuple[int, int]]:
    m = re.match(r"^(Mar|Jun|Sep|Dec)\s+(\d{4})$", period or "")
    return (int(m.group(2)), _MONTHS.index(m.group(1))) if m else None


def targets(bullets: List[str]) -> List[Dict[str, Any]]:
    out = []
    for b in bullets:
        if _SKIP.search(b):
            continue
        r = _RANGE.search(b)
        lo, hi = (float(r.group(1)), float(r.group(2))) if r else (None, None)
        if lo is None:
            s = _SINGLE.search(b)
            if not s:
                continue
            lo = hi = float(s.group(1))
        lo, hi = min(lo, hi), max(lo, hi)
        at_num = (r or _SINGLE.search(b)).start()
        mg = [m.start() for m in _MARGIN.finditer(b) if m.start() < at_num]
        rv = [m.start() for m in _REV.finditer(b) if m.start() < at_num] if _GROW.search(b) else []
        metric = None
        if mg and (not rv or max(mg) > max(rv)):
            metric = "margin"
        elif rv:
            metric = "growth"
        elif _MARGIN.search(b):
            metric = "margin"
        if metric:
            out.append({"metric": metric, "low": lo, "high": hi, "text": b})
    return out


def delivered(quarters: Optional[Table], after: Tuple[int, int], n: int = 4) -> Dict[str, Any]:
    if quarters is None:
        return {}
    keyed = sorted([(k, p) for p in quarters.periods if (k := _key(p))])
    index = {k: p for k, p in keyed}
    later = [(k, p) for k, p in keyed if k > after][:n]
    if not later:
        return {}
    sales = [at(quarters, ["Sales", "Revenue"], p) for _, p in later]
    op = [at(quarters, ["Operating Profit", "Financing Profit"], p) for _, p in later]
    ago = [index.get((k[0] - 1, k[1])) for k, _ in later]
    ago_sales = [at(quarters, ["Sales", "Revenue"], p) if p else None for p in ago]
    out: Dict[str, Any] = {"quarters": [p for _, p in later]}
    pairs = [(s, a) for s, a in zip(sales, ago_sales) if s is not None and a]
    if pairs:
        out["growth"] = (sum(s for s, _ in pairs) / sum(a for _, a in pairs) - 1) * 100
        out["growth_quarters"] = len(pairs)
    mp = [(o, s) for o, s in zip(op, sales) if o is not None and s]
    if mp:
        out["margin"] = sum(o for o, _ in mp) / sum(s for _, s in mp) * 100
    return out


TOL = {"growth": 2.0, "margin": 1.0}


def assess(history: Optional[Dict[str, Any]], quarters: Optional[Table]) -> Dict[str, Any]:
    calls = (history or {}).get("calls") or []
    tested, pending = [], []
    for c in calls:
        after = quarter_end(c.get("quarter"), c.get("label"))
        ts = targets(c.get("bullets") or [])
        if not ts or after is None:
            continue
        actual = delivered(quarters, after)
        for t in ts:
            got = actual.get(t["metric"])
            row = {**t, "call": c.get("label"), "url": c.get("url")}
            if got is None:
                pending.append(row)
                continue
            row.update({"actual": round(got, 1), "met": got >= t["low"] - TOL[t["metric"]],
                        "over": actual.get("quarters")})
            tested.append(row)
    return {"tested": tested, "pending": pending, "calls": len(calls)}
