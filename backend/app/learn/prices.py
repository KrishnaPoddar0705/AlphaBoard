"""
Weekly closes from Yahoo's chart API, for the stock and for every commodity proxy.

The chart endpoint is one light GET per symbol and is far less rate limited than
yfinance's download(), which Learn would otherwise call ~10 times per company.
Closes are cached in process for six hours: commodity history barely moves intraday
and the backend is a single machine (see CLAUDE.md).
"""
import os
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Dict, List, Optional, Tuple

import httpx

Series = List[Tuple[int, float]]  # (unix seconds at week start, close)

_TTL = 6 * 3600
_CACHE: Dict[str, Tuple[float, Optional[Series]]] = {}
_URL = "https://query2.finance.yahoo.com/v8/finance/chart/{}"
# SSL_CERT_FILE lets a laptop behind a TLS-inspecting proxy trust it; prod leaves it unset.
_VERIFY = os.getenv("SSL_CERT_FILE") or True


def weekly(symbol: str, years: int = 3) -> Optional[Series]:
    hit = _CACHE.get(symbol)
    if hit and hit[0] > time.time():
        return hit[1]
    out: Optional[Series] = None
    try:
        res = httpx.get(_URL.format(symbol), params={"range": f"{years}y", "interval": "1wk"},
                        headers={"User-Agent": "Mozilla/5.0"}, timeout=15, verify=_VERIFY)
        if res.status_code == 200:
            r = res.json()["chart"]["result"][0]
            closes = r["indicators"]["quote"][0]["close"]
            out = [(int(t), float(c)) for t, c in zip(r.get("timestamp") or [], closes) if c]
            if len(out) < 30:  # too little history to say anything
                out = None
        else:
            print(f"[learn] chart {symbol} -> HTTP {res.status_code}")
    except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError) as e:
        print(f"[learn] chart {symbol} failed: {type(e).__name__}")
    # Failures are cached for ten minutes, not six hours, so a blip does not stick.
    _CACHE[symbol] = (time.time() + (_TTL if out else 600), out)
    return out


def many(symbols: List[str]) -> Dict[str, Optional[Series]]:
    uniq = list(dict.fromkeys(s for s in symbols if s))
    with ThreadPoolExecutor(max_workers=6) as pool:
        return dict(zip(uniq, pool.map(weekly, uniq)))
