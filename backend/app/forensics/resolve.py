"""
Turn a cc_coverage ticker into the identifier each source needs.

Coverage tickers are typed by people: 'LEAPINDIA' (no exchange), 'ACMESOLAR.NS.NS',
'ALEMBIC PHARMA.NS', 'SHREEREF' (an NSE SME listing) as well as the clean 'RELIANCE.NS'.
Each source keys a company differently, so each is resolved on its own:

    Screener   page code  -- the symbol itself, else Screener's own company search
    Drishti    NSE symbol, or BSE scrip code when that is all there is
    Yahoo      SYMBOL.NS / SYMBOL.BO / SYMBOL-SM.NS / SYMBOL-SM.BO (SME boards), else search

Screener (annual statements) and Drishti (filed quarterly results) are the primary
financial sources; Yahoo is the fallback for statements and the source for prices.
Only a coverage row explicitly marked market='US' is treated as non-Indian.
"""
import re
from typing import Any, Dict, List, Optional

_SUFFIX = re.compile(r"(?:-SM)?(\.(NS|BO|BS))+$")
_SYMBOL = re.compile(r"^[A-Z0-9][A-Z0-9&\-]{0,19}$")


def clean(ticker: str) -> Dict[str, Optional[str]]:
    """'acmesolar.ns.ns ' -> ACMESOLAR / NS; 'SHREEREF-SM.NS' -> SHREEREF / NS; 'LEAPINDIA' -> LEAPINDIA / None."""
    t = re.sub(r"\s+", " ", (ticker or "").strip().upper())
    m = _SUFFIX.search(t)
    suffix = None
    if m:
        suffix = {"BS": "BO"}.get(m.group(2), m.group(2))
        t = t[: m.start()]
    t = re.sub(r"-SM$", "", t.strip())
    return {"base": t, "suffix": suffix}


def is_symbol(base: str) -> bool:
    return bool(_SYMBOL.match(base or ""))


def is_us(ticker: str, market: Optional[str]) -> bool:
    return (market or "").strip().upper() == "US" and not clean(ticker)["suffix"]


def yahoo_candidates(ticker: str, market: Optional[str]) -> List[str]:
    """Yahoo symbols to try, best first, for a listing typed in any of the usual ways."""
    c = clean(ticker)
    base, suffix = c["base"], c["suffix"]
    if not is_symbol(base):
        return []
    if is_us(ticker, market):
        return [base]
    if base.isdigit():  # a BSE scrip code
        return [f"{base}.BO"]
    bse_first = suffix == "BO" or (not suffix and (market or "").upper() == "BSE")
    order = ["BO", "NS"] if bse_first else ["NS", "BO"]
    return [f"{base}.{s}" for s in order] + [f"{base}-SM.{s}" for s in order]


_WORD_TAILS = ("INDIA", "IND", "INDUSTRIES", "INFRA", "LIMITED", "LTD", "CORP", "TECH", "PHARMA", "FINANCE", "FIN")


def name_queries(ticker: str, company_name: Optional[str]) -> List[str]:
    """Search terms for a listing whose stored ticker is not the exchange symbol.

    'LEAPINDIA' is LEAP India Ltd, listed as LEAPIND: neither Yahoo nor Screener finds
    'LEAPINDIA' as one word. So try the company name, the ticker split at a common word
    ('LEAP INDIA'), then the ticker cut back one letter at a time ('LEAPIND', 'LEAPIN')
    -- exchange symbols are usually a prefix of the name.
    """
    base = clean(ticker)["base"]
    qs: List[str] = []
    if company_name and company_name.strip().upper() != base:
        qs.append(company_name.strip())
    if " " in base:  # a name typed as a ticker
        qs.append(base)
        return list(dict.fromkeys(qs))
    for tail in _WORD_TAILS:
        if base.endswith(tail) and len(base) - len(tail) >= 3:
            qs.append(f"{base[: -len(tail)]} {tail}")
    qs.append(base)
    for n in range(len(base) - 1, max(3, len(base) - 4), -1):
        qs.append(base[:n])
    return list(dict.fromkeys(qs))


def _common_prefix(a: str, b: str) -> int:
    n = 0
    for x, y in zip(a, b):
        if x != y:
            break
        n += 1
    return n


def plausible(symbol: str, ticker: str, company_name: Optional[str], hit_name: Optional[str] = None) -> bool:
    """Is a search hit this company, not a namesake? Symbol shares a prefix with
    the stored ticker over the whole shorter symbol or 6+ letters (LEAPIND ~ LEAPINDIA, not
    TATAPOWER ~ TATAMOTORS), or the hit's name contains the first word of the stored
    company name."""
    base = clean(ticker)["base"].replace(" ", "")
    sym = clean(symbol)["base"]
    if sym.isdigit():
        sym = ""
    if sym and _common_prefix(sym, base) >= min(6, len(sym), len(base)):
        return True
    first = (company_name or "").strip().split(" ")[0].upper()
    return bool(first and len(first) >= 3 and hit_name and first in hit_name.upper())


def yahoo_search(query: str, ticker: Optional[str] = None, company_name: Optional[str] = None) -> List[str]:
    """Indian Yahoo symbols for a search term, NSE first; with `ticker`, only plausible ones,
    closest symbol first."""
    from ..market import search_stocks
    hits = []
    for hit in search_stocks(query) or []:
        sym = str(hit.get("symbol") or "").upper()
        if not sym.endswith((".NS", ".BO")):
            continue
        if ticker and not plausible(sym, ticker, company_name, hit.get("name")):
            continue
        hits.append(sym)
    base = clean(ticker)["base"] if ticker else ""
    return sorted(dict.fromkeys(hits), key=lambda s: (-_common_prefix(clean(s)["base"], base), 0 if s.endswith(".NS") else 1))


def screener_search(query: str, ticker: str, company_name: Optional[str]) -> List[str]:
    from .. import screener
    out = []
    for code in screener.search_codes(query):
        # Screener returns names with its codes only via the url; a code is kept when it
        # looks like this ticker, or when the query was the company's own name.
        if plausible(code, ticker, company_name) or (company_name and query == company_name.strip()):
            out.append(code)
    return out


def screener_candidates(ticker: str, company_name: Optional[str], search: bool) -> List[str]:
    """Screener page codes to try without searching: the symbol as typed."""
    base = clean(ticker)["base"]
    return [base] if is_symbol(base) else []


def ids_for(yahoo: str, screener: Optional[str], ticker: str, market: Optional[str]) -> Dict[str, Any]:
    """The ids dict research_sources' Drishti calls expect, plus each source's own key."""
    us = is_us(ticker, market)
    base = clean(ticker)["base"]
    # Drishti keys on the NSE symbol (or BSE scrip code). Prefer the symbol a source confirmed.
    ybase = clean(yahoo)["base"] if yahoo else None
    sym_src = next((s for s in (screener, ybase, base) if s and is_symbol(s)), None)
    return {
        "yahoo": yahoo,
        "symbol": None if us or not sym_src or sym_src.isdigit() else sym_src,
        "scrip_code": sym_src if not us and sym_src and sym_src.isdigit() else None,
        "screener": None if us else screener,
        "indian": None if us else "1",
    }


# Kept for scripts and tests that want a quick, offline guess.
def candidates(ticker: str, market: Optional[str] = None, company_name: Optional[str] = None,
               search: bool = False) -> List[Dict[str, Any]]:
    ys = yahoo_candidates(ticker, market)
    if search and not is_us(ticker, market):
        for q in dict.fromkeys(filter(None, [company_name, clean(ticker)["base"]])):
            try:
                ys += [s for s in yahoo_search(q) if s not in ys]
            except Exception as e:
                print(f"[forensics] yahoo search {q!r} failed: {e}")
    base = clean(ticker)["base"]
    out = []
    for y in ys[:6]:
        scr = None if is_us(ticker, market) else (clean(y)["base"] if is_symbol(clean(y)["base"]) else base)
        out.append(ids_for(y, scr, ticker, market) | {"via": "ticker as entered" if y == ys[0] else f"tried {y}"})
    return out
