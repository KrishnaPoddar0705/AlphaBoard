"""
When the next results are due. Confirmed when an exchange notice or calendar says so;
otherwise estimated from last year's filing date for the same quarter, and labelled so.
"""
import re
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional

from . import periods as P
from .sources import _DATE, _NAMES


def _ident(code: str, plural: bool = True) -> Dict[str, str]:
    s = "s" if plural else ""
    return {f"scrip_code{s}": code} if code.isdigit() else {f"symbol{s}": code}


def filed_dates(code: str) -> Dict[int, str]:
    """Quarter -> ISO time its results were filed. One Drishti credit; about seven quarters deep."""
    from .. import research_sources as rs
    rows = (rs._drishti("/earnings/index", {**_ident(code), "limit": 20}) or {}).get("data") or []
    out: Dict[int, str] = {}
    for r in rows:
        q = P.from_drishti(r.get("quarter"))
        if q is not None and r.get("date") and (q not in out or r["date"] < out[q]):
            out[q] = r["date"]
    return out


def _any_date(text: str) -> List[date]:
    out = []
    for m in _DATE.finditer(text):
        g = m.groups()
        try:
            out.append(date(int(g[2]), _NAMES.index(g[0].lower()) + 1, int(g[1])) if g[0] else
                       date(int(g[5]), _NAMES.index(g[4].lower()) + 1, int(g[3])) if g[3] else date(int(g[8]), int(g[7]), int(g[6])))
        except ValueError:
            continue
    return out


def _calendar(code: str, q: int) -> Optional[Dict[str, Any]]:
    from .. import research_sources as rs
    for r in (rs._drishti("/earnings/upcoming", {**_ident(code), "limit": 5}) or {}).get("data") or []:
        if r.get("date") and P.from_drishti(r.get("quarter")) in (q, None):
            return {"date": r["date"][:10], "status": "confirmed", "source": "Exchange event calendar (Drishti)", "url": None}
    return None


def _notice(company: Dict[str, Any], today: date) -> Optional[Dict[str, Any]]:
    for a in (company.get("documents") or {}).get("announcements") or []:
        text = f"{a.get('title') or ''} {a.get('summary') or ''}"
        if not re.search(r"board meeting", text, re.I) or not re.search(r"result", text, re.I):
            continue
        ahead = [d for d in _any_date(text) if today <= d <= today + timedelta(days=60)]
        if ahead:
            return {"date": min(ahead).isoformat(), "status": "confirmed", "source": "Board meeting notice (BSE)", "url": a.get("url")}
    return None


def _yahoo(symbol: str, q: int, today: date) -> Optional[Dict[str, Any]]:
    try:
        from ..market import get_ticker_obj
        days = (get_ticker_obj(symbol).calendar or {}).get("Earnings Date") or []
    except Exception as e:                       # yfinance raises many things, rate limits included
        print(f"[forecast] Yahoo calendar for {symbol}: {type(e).__name__}")
        return None
    end = P.end_date(q)
    days = [d for d in days if isinstance(d, date) and today <= d and 0 < (d - end).days <= 100]
    # Yahoo does not say which of its dates a company has confirmed.
    return {"date": min(days).isoformat(), "status": "estimated", "source": "Yahoo Finance calendar", "url": None} if days else None


def estimate(q: int, filed: Dict[int, str], calls: Dict[int, Optional[str]]) -> Dict[str, Any]:
    end = P.end_date(q)
    ago = filed.get(q - 4) or calls.get(q - 4)
    if ago:
        d = date.fromisoformat(ago[:10]) + timedelta(days=364)      # same weekday
        src = f"Estimated from the {P.label(q - 4)} date, {date.fromisoformat(ago[:10]).strftime('%-d %b %Y')}"
    else:
        lags = sorted((date.fromisoformat(v[:10]) - P.end_date(k)).days for k, v in {**calls, **filed}.items() if v and k % 4)
        d = end + timedelta(days=lags[len(lags) // 2] if lags else 40)
        src = "Estimated from the company's usual reporting gap" if lags else "Estimated from the 45-day filing deadline"
    return {"date": max(d, end + timedelta(days=5)).isoformat(), "status": "estimated", "source": src, "url": None}


def next_results(code: str, symbol: str, company: Dict[str, Any], latest: int, filed: Dict[int, str],
                 calls: Dict[int, Optional[str]], today: Optional[date] = None) -> Dict[str, Any]:
    today = today or datetime.now().date()
    q = latest + 1
    hit = _calendar(code, q) or _notice(company, today) or _yahoo(symbol, q, today) or estimate(q, filed, calls)
    return {**hit, "q": q, "label": P.label(q), "period": P.period(q)}
