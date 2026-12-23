"""
Quarters as integers, so "was this known yet?" is a plain comparison.

A quarter is `year * 4 + n` for the calendar quarter it ends in (Mar=0 .. Dec=3).
Indian fiscal years end in March: Q2 FY27 is the quarter ended Sep 2026.
A results call happens in the quarter after the one it reports, so on the call for
quarter q the quarter in progress is q + 1, and "this year" is the fiscal year of q + 1.
"""
import re
from datetime import date, timedelta
from typing import Optional, Tuple

_ENDS = ["Mar", "Jun", "Sep", "Dec"]
_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
_MON = r"(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)(?:uary|ruary|ch|il|e|y|ust|t|tember|ober|ember)?(?![a-z])"   # not "market"
_WORDS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "couple of": 2, "few": 3}


def parse(period: Optional[str]) -> Optional[int]:
    """'Sep 2026' -> quarter."""
    m = re.match(r"^(Mar|Jun|Sep|Dec) (\d{4})$", period or "")
    return int(m.group(2)) * 4 + _ENDS.index(m.group(1)) if m else None


def period(q: int) -> str:
    return f"{_ENDS[q % 4]} {q // 4}"


def of_month(year: int, month: int) -> int:
    return year * 4 + (month - 1) // 3


def end_date(q: int) -> date:
    y, n = q // 4, q % 4
    return (date(y, 12, 31) if n == 3 else date(y, n * 3 + 4, 1) - timedelta(days=1))


def fy(q: int) -> int:
    return q // 4 if q % 4 == 0 else q // 4 + 1


def fy_q(q: int) -> int:
    """1..4 within the fiscal year."""
    return {1: 1, 2: 2, 3: 3, 0: 4}[q % 4]


def make(fiscal_year: int, n: int) -> int:
    return fiscal_year * 4 - 4 + n


def label(q: int) -> str:
    return f"Q{fy_q(q)} FY{fy(q) % 100:02d}"


def drishti(q: int) -> str:
    return f"q{fy_q(q)}_{fy(q) % 100:02d}"


def from_drishti(s: Optional[str]) -> Optional[int]:
    m = re.match(r"^q([1-4])_(\d{2})$", (s or "").lower())
    return make(2000 + int(m.group(2)), int(m.group(1))) if m else None


def of_call(year: int, month: int) -> int:
    """The quarter a call held in this month reported on."""
    return of_month(year, month) - 1


def _year(s: str) -> int:
    n = int(s)
    return n if n > 100 else 2000 + n


def _count(s: str) -> int:
    return int(s) if s.isdigit() else _WORDS[s]


_FY = r"(?:fy|fiscal(?: year)?|financial year)\s*'?\s*(?:20\d{2}\s*[-/]\s*)?(20\d{2}|\d{2})(?!\d)"
_NUM = r"(\d{1,2}|one|two|three|four|five|six|couple of|few)"


def happened(text: str, call_q: int) -> Optional[int]:
    """The quarter in which a quote says something took place ("commissioned September '24",
    "in operation on the 30th of May"). None unless it names exactly one month as a date."""
    t = re.sub(r"\s+", " ", (text or "").lower().replace("’", "'").replace("‘", "'"))
    out = set()
    for m in re.finditer(r"(\b(?:on|of|in|since|from) (?:the )?(?:\d{1,2}(?:st|nd|rd|th)? (?:of )?)?)?\b" + _MON + r"\b(?:[ ,'\-]*(20\d{2}|\d{2})(?![\d%]))?", t):
        if not m.group(1) and not m.group(3):
            continue                                      # "may", or a month in passing
        q = of_month(_year(m.group(3)) if m.group(3) else (call_q + 1) // 4, _MONTHS.index(m.group(2)) + 1)
        out.add(q if m.group(3) or q <= call_q + 1 else q - 4)
    return out.pop() if len(out) == 1 else None


def deadline(text: str, call_q: int) -> Optional[Tuple[int, str]]:
    """(quarter by whose results the promise is due, how it was read), or None."""
    t = re.sub(r"\s+", " ", (text or "").lower().replace("’", "'").replace("‘", "'").replace("–", "-"))
    now, year = call_q + 1, fy(call_q + 1)
    m = re.search(r"(?:q([1-4])|(first|second|third|fourth|last) quarter)(?: of)?(?: the)? ?" + _FY, t)
    if m:
        n = int(m.group(1)) if m.group(1) else {"first": 1, "second": 2, "third": 3}.get(m.group(2), 4)
        return make(_year(m.group(3)), n), "stated"
    m = re.search(r"(?:h([12])|(first|second) half)(?: of)?(?: the)? ?" + _FY, t)
    if m:
        return make(_year(m.group(3)), 2 if (m.group(1) == "1" or m.group(2) == "first") else 4), "stated"
    m = re.search(r"\b(this|current|next) calendar year\b", t)
    if m:
        return (now // 4 + (m.group(1) == "next")) * 4 + 3, "relative"
    # "Q4 of next fiscal", "first half of next year"
    m = re.search(r"\b(?:q([1-4])|h([12])|(first|second|third|fourth|last) (quarter|half))\b(?: of)?(?: the)? next "
                  r"(?:financial |fiscal )?(?:year|fiscal)?", t)
    if m:
        word = {"first": 1, "second": 2, "third": 3}.get(m.group(3) or "", 4)
        half = m.group(2) or (m.group(4) == "half" and str(min(word, 2)))
        n = (2 if half == "1" else 4) if half else int(m.group(1)) if m.group(1) else word
        return make(year + 1, n), "relative"
    m = re.search(_FY, t)
    if m and 2015 < _year(m.group(1)) < 2045:
        return make(_year(m.group(1)), 4), "stated"
    m = re.search(_MON + r"[ ,'\-]*(20\d{2}|\d{2})(?![\d%])", t)
    if m:
        y = _year(m.group(2))
        if abs(y - now // 4) <= 12:
            return of_month(y, _MONTHS.index(m.group(1)) + 1), "stated"
    m = re.search(r"\b(?:by|in|before|till|until|end of|from) (?:the )?(?:end of |early |mid |late )?" + _MON + r"\b", t)
    if m:
        q = of_month(now // 4, _MONTHS.index(m.group(1)) + 1)
        return (q if q >= now else q + 4), "stated"
    m = re.search(r"\bq([1-4])\b|\b(first|second|third|fourth|last) quarter\b", t)
    if m:
        n = int(m.group(1)) if m.group(1) else {"first": 1, "second": 2, "third": 3}.get(m.group(2), 4)
        q = make(year, n)
        return (q if q >= now else q + 4), "stated"
    m = re.search(r"\bh([12])\b|\b(first|second) half\b", t)
    if m:
        q = make(year, 2 if (m.group(1) == "1" or m.group(2) == "first") else 4)
        return (q if q >= now else q + 4), "stated"
    m = re.search(_NUM + r"(?: ?(?:-|to|or) ?" + _NUM + r")? (year|quarter|month)s?\b", t)
    if m and not re.search(r"(last|past|previous|over the) " + re.escape(m.group(0)), t):
        n = _count(m.group(2) or m.group(1))
        # Months run from the call itself, which is held in the quarter after the one it reports.
        step = {"year": 4 * n, "quarter": n, "month": 1 - (-n // 3)}[m.group(3)]
        return call_q + max(step, 1), "relative"
    if re.search(r"\bnext (financial |fiscal )?year\b|\bcoming year\b", t):
        return make(year + 1, 4), "relative"
    if re.search(r"\b(next|this|current|coming|ongoing) quarter\b", t):
        return now, "relative"
    if re.search(r"\b(this|current|full|whole|entire|ongoing) (financial |fiscal )?year\b|\byear[- ]end\b|"
                 r"\bend of (the|this) year\b|\bfor the year\b|\bannual guidance\b", t):
        return make(year, 4), "relative"
    return None
