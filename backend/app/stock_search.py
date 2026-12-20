"""
Find a listed company from whatever the analyst typed: a name, a ticker, a BSE scrip code
or a misspelling ("relaince", "tata motrs", "larsen & toubro", "513532").

Every result is a real listing, never a guess dressed as one (market.search_stocks ends
by suggesting "<QUERY>.NS", which is how names typed as tickers got into coverage).

1. Yahoo's search, properly encoded, kept to equities and ETFs on Indian and US exchanges.
2. Screener's search, which knows NSE codes and BSE scrip codes ("LT", "513532").
3. Nothing found: one short model call corrects the spelling, then 1 and 2 run again.

Results are grouped by company, NSE listing first, then US, then BSE.
"""
import os
import re
import threading
import time
from difflib import SequenceMatcher
from typing import Dict, List, Optional

import httpx

from .screener import BASE as SCREENER, USER_AGENT

YAHOO = "https://query1.finance.yahoo.com/v1/finance/search"
EXCHANGES = {"NSI": "NSE", "BSE": "BSE", "BOM": "BSE",
             "NYQ": "US", "NMS": "US", "NGM": "US", "NCM": "US", "ASE": "US", "PCX": "US", "BTS": "US", "NAS": "US", "NYS": "US"}
KINDS = {"EQUITY", "ETF"}
RANK = {"NSE": 0, "US": 1, "BSE": 2}
LIMIT = 10
TTL = 600.0
# Spelling fixes cost a model call: bounded for the whole process, not per user.
FIX_PER_MINUTE = 40

Hit = Dict[str, str]
_cache: Dict[str, tuple] = {}
_fixes: List[float] = []
_lock = threading.Lock()


def _yahoo(q: str) -> List[Hit]:
    try:
        res = httpx.get(YAHOO, params={"q": q, "quotesCount": 15, "newsCount": 0},
                        headers={"User-Agent": "Mozilla/5.0"}, timeout=4)
        quotes = res.json().get("quotes", []) if res.status_code == 200 else []
    except (httpx.HTTPError, ValueError) as exc:
        print(f"[stock-search] yahoo {q!r}: {exc}")
        return []
    out: List[Hit] = []
    for x in quotes:
        market = EXCHANGES.get(x.get("exchange") or "")
        symbol, name = x.get("symbol") or "", x.get("longname") or x.get("shortname") or ""
        if market and symbol and name and x.get("quoteType") in KINDS:
            out.append({"symbol": symbol, "name": name, "market": market})
    return out


def _screener(q: str) -> List[Hit]:
    """Screener codes as Yahoo symbols: a letter code is the NSE symbol, a number a BSE scrip code."""
    try:
        res = httpx.get(f"{SCREENER}/api/company/search/", params={"q": q, "v": 3, "fts": 1},
                        headers={"User-Agent": USER_AGENT, "Accept": "application/json"}, timeout=4, follow_redirects=True)
        rows = res.json() if res.status_code == 200 else []
    except (httpx.HTTPError, ValueError) as exc:
        print(f"[stock-search] screener {q!r}: {exc}")
        return []
    out: List[Hit] = []
    for r in rows if isinstance(rows, list) else []:
        m = re.match(r"^/company/([^/]+)/", str(r.get("url") or ""))
        if not m:
            continue
        code = m.group(1).upper()
        bse = code.isdigit()
        out.append({"symbol": f"{code}.{'BO' if bse else 'NS'}", "name": str(r.get("name") or code), "market": "BSE" if bse else "NSE"})
    return out[:6]


def _key(name: str) -> str:
    """Company identity across listings: 'Larsen & Toubro Limited' and 'Larsen & Toubro Ltd' match."""
    words = re.sub(r"[^a-z0-9 ]", " ", name.lower()).split()
    words = [w for w in words if w not in {"ltd", "limited", "inc", "corp", "corporation", "co", "plc", "the"}]
    return " ".join(words[:3])


def _order(q: str, hits: List[Hit]) -> List[Hit]:
    """One list, no repeated symbols; each company's listings together, NSE first.

    A ticker the analyst typed exactly ("LT", "HDFCBANK") leads. Otherwise companies keep
    the order the sources gave, Screener's first for Indian codes."""
    seen, uniq = set(), []
    for h in hits:
        if h["symbol"].upper() not in seen:
            seen.add(h["symbol"].upper())
            uniq.append(h)
    first: Dict[str, int] = {}
    for i, h in enumerate(uniq):
        first.setdefault(_key(h["name"]), i)
    want = q.strip().upper()
    exact = lambda h: 0 if h["symbol"].upper().split(".")[0] == want else 1  # noqa: E731
    lead = {_key(h["name"]) for h in uniq if exact(h) == 0}
    return sorted(uniq, key=lambda h: (0 if _key(h["name"]) in lead else 1, first[_key(h["name"])], RANK.get(h["market"], 3)))[:LIMIT]


def _find(q: str) -> List[Hit]:
    yahoo = _yahoo(q)
    if " " not in q:
        # One word may be a code ("LT", "513532"): Screener knows those better than Yahoo does,
        # so its list leads when the word is one of its codes or a scrip number; else Yahoo's.
        screener = _screener(q)
        code = q.isdigit() or any(h["symbol"].split(".")[0] == q.upper() for h in screener)
        return _order(q, screener + yahoo if code else yahoo + screener)
    return _order(q, yahoo or _screener(q))


def _spelling(q: str) -> Optional[str]:
    key = os.getenv("OPENROUTER_API_KEY")
    if not key:
        return None
    with _lock:
        now = time.monotonic()
        _fixes[:] = [t for t in _fixes if now - t < 60]
        if len(_fixes) >= FIX_PER_MINUTE:
            return None
        _fixes.append(now)
    try:
        from .llm import make_openai_client
        client = make_openai_client(api_key=key, base_url="https://openrouter.ai/api/v1", timeout=8, max_retries=0)
        resp = client.chat.completions.create(
            model=os.getenv("SUMMARY_MODEL", "anthropic/claude-haiku-5.5"), temperature=0, max_tokens=30,
            messages=[{"role": "user", "content":
                       f"An equity analyst typed this into a stock search: {q!r}. It may be misspelt or abbreviated. "
                       "Reply with only the listed company's correct name as an exchange lists it (an Indian or US "
                       "listing), or NONE if it names no listed company."}],
            extra_body={"reasoning": {"enabled": False}},
        )
        fixed = (resp.choices[0].message.content or "").strip().strip(".\"'")[:80]
    except Exception as exc:
        print(f"[stock-search] spelling {q!r}: {type(exc).__name__}: {exc}")
        return None
    if not fixed or fixed.upper() == "NONE" or fixed.lower() == q.lower():
        return None
    return fixed


def search(query: str) -> Dict[str, object]:
    """{"results": [{"symbol", "name", "market"}], "corrected": "Reliance Industries" | None}."""
    q = re.sub(r"\s+", " ", query).strip()[:80]
    if len(q) < 2:
        return {"results": [], "corrected": None}
    with _lock:
        hit = _cache.get(q.upper())
        if hit and hit[0] > time.monotonic():
            return hit[1]
    results, corrected = _find(q), None
    if not results:
        fixed = _spelling(q)
        if fixed:
            results = _find(fixed)
            # Only the listings that are really the corrected name, closest first.
            close = lambda h: round(SequenceMatcher(None, _key(fixed), _key(h["name"])).ratio(), 1)  # noqa: E731
            results = sorted(results, key=lambda h: (-close(h), RANK.get(h["market"], 3)))
            corrected = fixed if results else None
    out = {"results": results, "corrected": corrected}
    if results:
        with _lock:
            _cache[q.upper()] = (time.monotonic() + TTL, out)
    return out
