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


def yahoo_search(query: str) -> List[str]:
    """Indian Yahoo symbols for a free-text name, NSE first (the app's existing search)."""
    from ..market import search_stocks
    out = []
    for hit in search_stocks(query) or []:
        sym = str(hit.get("symbol") or "").upper()
        if sym.endswith((".NS", ".BO")):
            out.append(sym)
    return sorted(dict.fromkeys(out), key=lambda s: 0 if s.endswith(".NS") else 1)


def screener_candidates(ticker: str, company_name: Optional[str], search: bool) -> List[str]:
    """Screener page codes to try: the symbol as typed, then Screener's own search."""
    base = clean(ticker)["base"]
    out = [base] if is_symbol(base) else []
    if search:
        from .. import screener
        for q in dict.fromkeys(filter(None, [base, company_name])):
            out.extend(screener.search_codes(q))
    return list(dict.fromkeys(out))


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
