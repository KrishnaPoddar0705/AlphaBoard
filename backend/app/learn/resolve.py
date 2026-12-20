"""
Turn whatever the user typed ('tata steel', 'TATASTEEL.NS', 'hul', 'AAPL') into a listing.

Screener's own search runs first: it knows Indian companies by name and abbreviation
and gives the page code the facts need. Yahoo's search is the fallback, which is how a
US ticker gets through; those maps carry estimated cost buckets (no Screener page).
"""
import re
from typing import Dict, Optional

from .. import screener
from ..market import search_stocks
from ..forensics.resolve import clean, is_symbol


def listing(query: str) -> Optional[Dict[str, Optional[str]]]:
    q = re.sub(r"\s+", " ", (query or "").strip())[:80]
    if not q:
        return None
    c = clean(q)
    codes = screener.search_codes(c["base"] if c["suffix"] else q)
    # Screener's search is fuzzy ('AAPL' -> 'AA Plus Tradelink'). A typed ticker in capitals
    # with no suffix only counts as Indian on an exact code match; otherwise Yahoo decides.
    typed_ticker = q == q.upper() and " " not in q and is_symbol(c["base"]) and not c["suffix"]
    if typed_ticker and c["base"] not in codes:
        codes = []
    if codes:
        code = c["base"] if c["base"] in codes else codes[0]
        return {"code": code, "symbol": f"{code}.BO" if code.isdigit() else f"{code}.NS", "market": "IN"}
    for hit in search_stocks(q):
        sym = hit.get("symbol") or ""
        # search_stocks pads a miss with made-up '.NS'/'.BO'/'US' guesses named "(NSE)" etc.
        if not sym or hit.get("name", "").endswith(("(NSE)", "(BSE)", "(US)")):
            continue
        if hit.get("market") in ("NSE", "BSE"):
            base = clean(sym)["base"]
            return {"code": base, "symbol": sym, "market": "IN"}
        return {"code": None, "symbol": sym, "market": "US", "name": hit.get("name")}
    return None
