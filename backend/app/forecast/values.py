"""Turn the words management used ('11% to 13%', 'mid-teens', '₹ 12 billion') into numbers."""
import re
from typing import Optional, Tuple

_BANDS = [
    (r"(?:low(?:er)?|early)[- ]single[- ]digits?", 1, 3), (r"mid(?:dle)?[- ]single[- ]digits?", 4, 6),
    (r"high(?:er)?[- ]single[- ]digits?", 7, 9), (r"single[- ]digits?", 1, 9),
    (r"(?:low(?:er)?|early)[- ]double[- ]digits?", 10, 12), (r"(?:low(?:er)?|early)[- ]teens?", 11, 13),
    (r"mid(?:dle)?[- ]teens?", 14, 16), (r"(?:high(?:er)?|late|upper)[- ]teens?", 17, 19),
    (r"(?:low(?:er)?|early)[- ]twent(?:y|ies)", 20, 23), (r"mid(?:dle)?[- ]twent(?:y|ies)", 24, 26),
    (r"high(?:er)?[- ]twent(?:y|ies)", 27, 29), (r"(?:strong |healthy )?double[- ]digits?", 10, None),
]
_N = r"(\d[\d,]*(?:\.\d+)?)"
_PRE = r"(?:rs\.?|inr|₹|usd|\$)?\s*"
_UNIT = (r"(%|per ?cent|percentage|bps|basis points|x\b|times|lakh crores?|crores?|crs?\b|billion|bn|million|mn|"
         r"lakhs?|tons?|tonnes?|mtpa|mt\b|kmt|km|kilometers?|gw|mw|gwh|days?|stores?|outlets?|dealers?|"
         r"distributors?|msm|sq\.? ?ft|units?|plants?|countries)?")
_TO_CR = {"crore": 1.0, "crores": 1.0, "cr": 1.0, "crs": 1.0, "billion": 100.0, "bn": 100.0, "million": 0.1, "mn": 0.1,
          "lakh": 0.01, "lakhs": 0.01, "lakh crore": 1e5, "lakh crores": 1e5}


def _f(s: str) -> float:
    return float(s.replace(",", ""))


def _norm_unit(u: Optional[str]) -> Optional[str]:
    u = (u or "").strip().lower()
    if not u:
        return None
    if u in ("%", "per cent", "percent", "percentage"):
        return "%"
    if u in ("bps", "basis points"):
        return "bps"
    if u in ("x", "times"):
        return "x"
    if u in _TO_CR:
        return "₹ Cr"
    return re.sub(r"s$", "", u)


def parse(text: Optional[str]) -> Optional[Tuple[float, Optional[float], Optional[str]]]:
    """(low, high or None for 'at least', unit), or None when nothing is measurable."""
    t = re.sub(r"\s+", " ", (text or "").lower().replace("–", "-").replace("—", "-")).strip()
    t = re.sub(r"-\s*-", "-", t)
    if not t:
        return None
    for pat, lo, hi in _BANDS:
        if re.search(pat, t):
            return float(lo), (float(hi) if hi else None), "%"
    # A length of time, a fiscal year or a quarter label is not a value.
    if re.search(r"\d\s*(?:(?:-|to|or)\s*\d+\s*)?(?:years?|months?|quarters?|weeks?)\b", t):
        return None
    t = re.sub(r"\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[ ,'\-]+\d{2,4}\b", " ", t)
    t = re.sub(r"\b(?:fy|q[1-4]|h[12])\s*'?\s*\d{0,4}", " ", t)
    m = re.search(_PRE + _N + r"\s*" + _UNIT + r"\s*(?:-|to|and|or)\s*" + _PRE + _N + r"\s*" + _UNIT, t)
    if m:
        lo, hi, u = _f(m.group(1)), _f(m.group(3)), m.group(4) or m.group(2)
        raw_lo, raw_hi = (m.group(2) or u or "").strip(), (u or "").strip()
    else:
        m = re.search(_PRE + _N + r"\s*" + _UNIT, t)
        if not m:
            return None
        lo = hi = _f(m.group(1))
        u = m.group(2)
        raw_lo = raw_hi = (u or "").strip()
    unit = _norm_unit(u)
    if unit == "₹ Cr":
        if re.search(r"usd|\$|dollar", t):
            return None                                   # no currency conversion on a guess
        lo, hi = lo * _TO_CR.get(raw_lo, 1.0), hi * _TO_CR.get(raw_hi, 1.0)
    lo, hi = min(lo, hi), max(lo, hi)
    open_top = re.search(r"\b(at least|minimum|more than|over|above|upwards|plus|north of|not less than)\b|\d ?%? ?\+", t)
    return lo, (None if open_top and lo == hi else hi), unit


def fmt(v: Optional[float], unit: Optional[str]) -> str:
    if v is None:
        return "n/a"
    n = f"{v:,.0f}" if abs(v) >= 100 or float(v).is_integer() else f"{v:,.1f}"
    return f"₹{n} Cr" if unit == "₹ Cr" else f"{n}{unit if unit in ('%', 'x') else ' ' + unit if unit else ''}"


def fmt_range(lo: float, hi: Optional[float], unit: Optional[str]) -> str:
    if hi is None:
        return f"{fmt(lo, unit)} or more"
    if lo == hi:
        return fmt(lo, unit)
    return f"₹{fmt(lo, None)}-{fmt(hi, None)} Cr" if unit == "₹ Cr" else f"{fmt(lo, None)}-{fmt(hi, unit)}"
