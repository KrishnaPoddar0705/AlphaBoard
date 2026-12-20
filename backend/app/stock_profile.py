"""
A listed company's sector and industry, so a stock can be added to coverage without
asking the analyst to type one (Forensics' "search any stock" adds and runs in one go).

Indian listings (.NS / .BO): Screener's company page, whose peer section tags each
company with a "Broad Industry" (Banks, Auto Components, Non - Ferrous Metals) and an
"Industry" (Private Sector Bank, Aluminium). Others: Yahoo's sector and industry. When
neither knows the company, one short model call names its sector (source "model"). The
browser snaps the result to a sector the desk already uses when one matches.
"""
import os
import threading
from typing import Dict, Optional

from bs4 import BeautifulSoup

from .screener import BASE, _fetch, search_codes


def _screener(symbol: str) -> Optional[Dict[str, Optional[str]]]:
    base = symbol.rsplit(".", 1)[0].upper()
    codes = search_codes(base)
    code = base if base in codes else (codes[0] if codes else None)
    if not code:
        return None
    html = _fetch(f"{BASE}/company/{code}/")
    if not html:
        return None
    soup = BeautifulSoup(html, "lxml")
    tags = {a.get("title"): a.get_text(strip=True) for a in soup.select('#peers a[href^="/market/"]')}
    h1 = soup.select_one("h1")
    sector = tags.get("Broad Industry") or tags.get("Sector") or tags.get("Broad Sector")
    industry = tags.get("Industry") or tags.get("Basic Industry")
    if not sector and not industry:
        return None
    return {"name": h1.get_text(strip=True) if h1 else None, "sector": sector, "industry": industry, "source": "screener"}


def _yahoo(symbol: str) -> Optional[Dict[str, Optional[str]]]:
    try:
        import yfinance as yf
        info = yf.Ticker(symbol).get_info() or {}
    except Exception as exc:  # rate limits and unknown symbols both land here
        print(f"[stock-profile] yahoo {symbol}: {type(exc).__name__}: {exc}")
        return None
    if not info.get("sector") and not info.get("industry"):
        return None
    return {"name": info.get("longName") or info.get("shortName"), "sector": info.get("sector"),
            "industry": info.get("industry"), "source": "yahoo"}


def _model(symbol: str, name: str) -> Optional[Dict[str, Optional[str]]]:
    key = os.getenv("OPENROUTER_API_KEY")
    if not key:
        return None
    try:
        from .llm import make_openai_client
        client = make_openai_client(api_key=key, base_url="https://openrouter.ai/api/v1", timeout=15, max_retries=0)
        resp = client.chat.completions.create(
            model=os.getenv("SUMMARY_MODEL", "anthropic/claude-haiku-5.5"), temperature=0, max_tokens=20,
            messages=[{"role": "user", "content":
                       f"Listed company: {name or symbol} (ticker {symbol}). Reply with only its industry sector in "
                       "one to three words, as an equity analyst would file it (e.g. Banks, Auto Components, IT Services). "
                       "If you do not know the company, reply Unknown."}],
            extra_body={"reasoning": {"enabled": False}},
        )
        sector = (resp.choices[0].message.content or "").strip().strip(".").strip('"')[:60]
    except Exception as exc:
        print(f"[stock-profile] model {symbol}: {type(exc).__name__}: {exc}")
        return None
    if not sector or sector.lower() == "unknown":
        return None
    return {"name": name or None, "sector": sector, "industry": None, "source": "model"}


_cache: Dict[str, Dict[str, Optional[str]]] = {}
_lock = threading.Lock()


def profile(symbol: str, name: str = "") -> Dict[str, Optional[str]]:
    """{"symbol", "name", "sector", "industry", "source"}; sector and industry are None when unknown.
    Only found profiles are cached, so a passing failure is retried next time."""
    sym = symbol.strip().upper()
    with _lock:
        if sym in _cache:
            return _cache[sym]
    found = _screener(sym) if sym.endswith((".NS", ".BO")) else None
    found = found or _yahoo(sym) or _model(sym, name.strip()[:120])
    if not found:
        return {"symbol": sym, "name": None, "sector": None, "industry": None, "source": None}
    out = {"symbol": sym, **found}
    with _lock:
        _cache[sym] = out
    return out
