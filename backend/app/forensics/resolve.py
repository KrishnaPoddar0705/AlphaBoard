"""
Turn a cc_coverage ticker into the identifiers each source needs.

Coverage tickers are typed by people, so they arrive as 'LEAPINDIA' (no exchange),
'ACMESOLAR.NS.NS', 'ALEMBIC PHARMA.NS' or 'LG ELECTRONICS.BO' as well as the clean
'RELIANCE.NS'. research_sources.normalize_ticker only recognises the clean form, and a
bare symbol is read as a US stock -- which sent Yahoo 'LEAPINDIA', skipped Screener and
Drishti, and produced an empty report.

candidates() lists what to try, best first; the engine takes the first candidate that
yields financial statements. Only a coverage row explicitly marked market='US' is
treated as non-Indian when it has no suffix.
"""
import re
from typing import Any, Dict, List, Optional

_SUFFIX = re.compile(r"(\.(NS|BO))+$")
_SYMBOL = re.compile(r"^[A-Z0-9][A-Z0-9&\-]{0,19}$")


def _ids(symbol: str, suffix: Optional[str]) -> Dict[str, Any]:
    indian = suffix in ("NS", "BO")
    yahoo = f"{symbol}.{suffix}" if suffix else symbol
    return {
        "yahoo": yahoo,
        "symbol": symbol if indian and not symbol.isdigit() else None,
        "scrip_code": symbol if indian and symbol.isdigit() else None,
        "screener": symbol if indian else None,
        "indian": "1" if indian else None,
    }


def clean(ticker: str) -> Dict[str, Optional[str]]:
    """'acmesolar.ns.ns ' -> ('ACMESOLAR', 'NS'); 'LEAPINDIA' -> ('LEAPINDIA', None)."""
    t = re.sub(r"\s+", " ", (ticker or "").strip().upper())
    m = _SUFFIX.search(t)
    suffix = m.group(2) if m else None
    base = t[: m.start()] if m else t
    return {"base": base.strip(), "suffix": suffix}


def _search(query: str) -> List[Dict[str, Any]]:
    """Indian listings for a free-text name, via the app's existing Yahoo search."""
    from ..market import search_stocks
    out = []
    for hit in search_stocks(query) or []:
        c = clean(hit.get("symbol") or "")
        if c["suffix"] and _SYMBOL.match(c["base"]):
            out.append(_ids(c["base"], c["suffix"]) | {"via": f"search '{query}'", "name": hit.get("name")})
    # NSE before BSE: Screener and Drishti both key on the NSE symbol when there is one.
    return sorted(out, key=lambda i: 0 if i["yahoo"].endswith(".NS") else 1)


def candidates(ticker: str, market: Optional[str] = None, company_name: Optional[str] = None,
               search: bool = True) -> List[Dict[str, Any]]:
    c = clean(ticker)
    base, suffix = c["base"], c["suffix"]
    us = (market or "").strip().upper() == "US" and not suffix
    out: List[Dict[str, Any]] = []
    if _SYMBOL.match(base):
        if us:
            out.append(_ids(base, None) | {"via": "ticker as entered"})
        else:
            first = suffix or ("BO" if (market or "").upper() == "BSE" else "NS")
            out.append(_ids(base, first) | {"via": "ticker as entered" if suffix else f"assumed {'BSE' if first == 'BO' else 'NSE'}"})
            if not base.isdigit():
                other = "BO" if first == "NS" else "NS"
                out.append(_ids(base, other) | {"via": f"tried {'BSE' if other == 'BO' else 'NSE'}"})
    if search and not us:
        # A name typed as a ticker ('ALEMBIC PHARMA'), or a symbol no source knows.
        for q in dict.fromkeys(filter(None, [company_name, base if not _SYMBOL.match(base) else None])):
            try:
                out.extend(_search(q))
            except Exception as e:
                print(f"[forensics] ticker search '{q}' failed: {e}")
    seen, uniq = set(), []
    for i in out:
        if i["yahoo"] not in seen:
            seen.add(i["yahoo"])
            uniq.append(i)
    return uniq[:5]
