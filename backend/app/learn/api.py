"""
Run and serve Learn maps.

A map takes 15-40 s (a Screener read, one LLM call, ~10 chart pulls), so
POST /api/learn/run answers 202 and the work runs on a small pool; the frontend polls
GET /api/learn/map/{symbol}. Jobs live in process -- the backend is one always-on
machine (CLAUDE.md) -- and finished maps are also written to `learn_maps` with the
caller's own token, so they survive a deploy and every signed-in user shares them.
A map older than 7 days is still served at once, and a fresh one is built behind it;
"Rebuild" forces a fresh one. The BSE 500 is built ahead of time (seed.py), and anyone can
read one of those through the public routes, which never start a build.

Without the table (migration not run yet) Learn still works from memory alone.
"""
import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx
from fastapi import HTTPException

from ..db import key as _RAW_KEY, url as _RAW_URL
from . import engine, resolve, seed, store

APIKEY = (_RAW_KEY or "").strip()
SUPABASE_URL = (_RAW_URL or "").strip().rstrip("/")
FRESH_FOR = timedelta(days=7)

_http = httpx.Client(timeout=10)
_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="learn")
_jobs: Dict[str, Dict[str, Any]] = {}
_lock = threading.Lock()
_refreshing: set = set()
_index: Dict[str, Any] = {"at": 0.0, "rows": []}
INDEX_TTL = 600
BSE500 = Path(__file__).with_name("bse500.txt")
_open: Optional[frozenset] = None


def _clean(o: Any) -> Any:
    if isinstance(o, float):
        return None if math.isnan(o) or math.isinf(o) else o
    if isinstance(o, dict):
        return {k: _clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_clean(v) for v in o]
    return o


def _headers(token: str, extra: Optional[Dict[str, str]] = None) -> Dict[str, str]:
    return {"apikey": APIKEY, "Authorization": f"Bearer {token.strip()}", **(extra or {})}


def _fresh(m: Optional[Dict[str, Any]]) -> bool:
    if not m or m.get("version") != engine.VERSION:
        return False
    at = datetime.fromisoformat(str(m["generated_at"]).replace("Z", "+00:00"))
    return datetime.now(timezone.utc) - at < FRESH_FOR


def _load(symbol: str, token: str) -> Optional[Dict[str, Any]]:
    try:
        res = _http.get(f"{SUPABASE_URL}/rest/v1/learn_maps", headers=_headers(token),
                        params={"symbol": f"eq.{symbol}", "select": "map"})
        if res.status_code == 200 and res.json():
            return res.json()[0]["map"]
    except (httpx.HTTPError, ValueError, KeyError) as e:
        print(f"[learn] load {symbol} failed: {type(e).__name__}")
    return None


def _store(symbol: str, query: str, m: Dict[str, Any], token: str, user_id: str) -> None:
    try:
        res = _http.post(f"{SUPABASE_URL}/rest/v1/learn_maps", params={"on_conflict": "symbol"},
                         headers=_headers(token, {"Prefer": "resolution=merge-duplicates,return=minimal",
                                                  "Content-Type": "application/json"}),
                         json=_clean({"symbol": symbol, "query": query, "map": m, "created_by": user_id,
                                      "updated_at": datetime.now(timezone.utc).isoformat()}))
        if res.status_code >= 400:
            print(f"[learn] store {symbol} HTTP {res.status_code}: {res.text[:160]}")
    except httpx.HTTPError as e:
        print(f"[learn] store {symbol} failed: {type(e).__name__}")


def _work(symbol: str, query: str, listing: Dict[str, Any], token: str, user_id: str) -> None:
    job = _jobs[symbol]
    try:
        m = _clean(engine.run(query, listing, on_progress=lambda p: job.update(progress=p)))
        job.update(status="ready", map=m, error=None)
        _store(symbol, query, m, token, user_id)
        print(f"[learn] {symbol} ready in {m['duration_s']}s, {len(m['inputs'])} inputs")
    except Exception as e:
        print(f"[learn] {symbol} failed: {type(e).__name__}: {e}")
        msg = str(e) if isinstance(e, (LookupError, RuntimeError)) else "The map could not be built. Try again."
        job.update(status="failed", error=msg)


def _refresh(symbol: str, query: str, listing: Dict[str, Any], token: str, user_id: str, old: Dict[str, Any]) -> None:
    """Replace a stale map in the background. The old one stays when the new one is worse."""
    with _lock:
        if symbol in _refreshing:
            return
        _refreshing.add(symbol)

    def work() -> None:
        try:
            m = _clean(engine.run(query, listing))
            if (old.get("pnl") or {}).get("source_url") and not m["pnl"]["source_url"]:
                print(f"[learn] refresh {symbol}: Screener did not answer, kept the old map")
                return
            _store(symbol, query, m, token, user_id)
        except Exception as e:
            print(f"[learn] refresh {symbol} failed: {type(e).__name__}: {e}")
        finally:
            with _lock:
                _refreshing.discard(symbol)

    _pool.submit(work)


def _public_symbols() -> frozenset:
    """The BSE 500 only. Other stored maps exist because a user looked that company up, and
    listing them would show the world what our users are researching."""
    global _open
    if _open is None:
        _open = frozenset(seed.listing_for(*row)["symbol"] for row in seed.read_list(BSE500))
    return _open


def public_index() -> List[Dict[str, Any]]:
    """Every BSE 500 company with a stored map: symbol, name and sector."""
    if time.time() - _index["at"] > INDEX_TTL:
        rows = store.index()
        if rows is not None:
            _index.update(at=time.time(), rows=[r for r in rows if r["symbol"] in _public_symbols()])
    return _index["rows"]


def public_map(symbol: str) -> Dict[str, Any]:
    m = store.load(symbol) if symbol in _public_symbols() else None
    if not m:
        raise HTTPException(status_code=404, detail="There is no public map for that company yet.")
    return m


def start(query: str, token: str, user_id: str, force: bool = False) -> Dict[str, Any]:
    listing = resolve.listing(query)
    if not listing:
        raise HTTPException(status_code=404, detail=f"No listed company matches “{query.strip()[:60]}”.")
    symbol = listing["symbol"]
    with _lock:
        job = _jobs.get(symbol)
        if job and job["status"] == "running":
            return {"symbol": symbol, **_public(job)}
        if not force and job and job["status"] == "ready" and _fresh(job.get("map")):
            return {"symbol": symbol, **_public(job)}
    if not force:
        stored = _load(symbol, token)
        if stored and stored.get("version") == engine.VERSION:
            if not _fresh(stored):
                _refresh(symbol, query, listing, token, user_id, stored)
            return {"symbol": symbol, "status": "ready", "map": stored, "progress": None, "error": None}
    with _lock:
        if (_jobs.get(symbol) or {}).get("status") == "running":
            return {"symbol": symbol, **_public(_jobs[symbol])}
        _jobs[symbol] = {"status": "running", "map": None, "error": None,
                         "progress": engine.Progress().snapshot(),
                         "started_at": datetime.now(timezone.utc).isoformat()}
    _pool.submit(_work, symbol, query, listing, token, user_id)
    return {"symbol": symbol, **_public(_jobs[symbol])}


def get(symbol: str, token: str) -> Dict[str, Any]:
    job = _jobs.get(symbol)
    if job:
        return {"symbol": symbol, **_public(job)}
    stored = _load(symbol, token)
    if stored:
        return {"symbol": symbol, "status": "ready", "map": stored, "progress": None, "error": None}
    raise HTTPException(status_code=404, detail="No map for that stock yet.")


def _public(job: Dict[str, Any]) -> Dict[str, Any]:
    return {k: job.get(k) for k in ("status", "progress", "error", "map")}
