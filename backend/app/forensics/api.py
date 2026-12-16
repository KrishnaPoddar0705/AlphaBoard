"""
Run a forensic report for one covered stock and store it in cc_forensic_reports.

Every database call uses the CALLER's access token (PostgREST applies their RLS), the
same pattern as takeaway_summary.py. So a user can only run -- and only read --
reports for coverage they can already see, and no service key is needed (prod's
SUPABASE_SERVICE_KEY is the anon key; see CLAUDE.md).

The engine takes ~20-60s (parallel source pulls, then an LLM write-up), so the route
answers 202 at once and the work runs on a small pool. The row moves running -> ready
(or failed); the frontend polls it. Two runs at a time at most: each one scrapes
Screener twice, spends Drishti credits and calls the LLM.
"""
import math
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

import httpx
from fastapi import HTTPException

from ..db import key as _RAW_KEY, url as _RAW_URL
from . import engine

APIKEY = (_RAW_KEY or "").strip()
SUPABASE_URL = (_RAW_URL or "").strip().rstrip("/")
# A run older than this is treated as dead (e.g. the machine restarted mid-run).
STALE_AFTER = timedelta(minutes=10)

_http = httpx.Client(timeout=15)
_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="forensics")
_inflight: set = set()
_lock = threading.Lock()


def _headers(token: str, extra: Optional[Dict[str, str]] = None) -> Dict[str, str]:
    return {"apikey": APIKEY, "Authorization": f"Bearer {token.strip()}", **(extra or {})}


def _rest(method: str, path: str, token: str, **kw) -> httpx.Response:
    try:
        return _http.request(method, f"{SUPABASE_URL}/rest/v1/{path}", headers=_headers(token, kw.pop("headers", None)), **kw)
    except httpx.HTTPError as exc:
        # Never echo a LocalProtocolError: it quotes the offending header, i.e. a key.
        print(f"[forensics] {method} {path} failed: {type(exc).__name__}")
        raise HTTPException(status_code=502, detail="Could not reach the database.")


def _clean(o: Any) -> Any:
    """JSON-safe: Postgres rejects NaN / Infinity."""
    if isinstance(o, float):
        return None if math.isnan(o) or math.isinf(o) else o
    if isinstance(o, dict):
        return {k: _clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_clean(v) for v in o]
    return o


def _coverage(coverage_id: str, token: str) -> Dict[str, Any]:
    res = _rest("GET", "cc_coverage", token, params={
        "id": f"eq.{coverage_id}", "select": "id,ticker,company_name,sector,market,organization_id,is_active"})
    if res.status_code == 401:
        raise HTTPException(status_code=401, detail="Your session has expired. Reload and try again.")
    if res.status_code >= 400:
        raise HTTPException(status_code=502, detail="Could not read that stock.")
    rows = res.json()
    if not rows:
        raise HTTPException(status_code=404, detail="That stock is not in your coverage.")
    return rows[0]


def _existing(coverage_id: str, token: str) -> Optional[Dict[str, Any]]:
    res = _rest("GET", "cc_forensic_reports", token, params={
        "coverage_id": f"eq.{coverage_id}", "select": "status,started_at"})
    if res.status_code == 404 or (res.status_code >= 400 and "cc_forensic_reports" in res.text):
        raise HTTPException(status_code=503, detail="Forensics is not set up in the database yet "
                                                    "(run database/migration_command_center_forensics.sql).")
    if res.status_code >= 400:
        raise HTTPException(status_code=502, detail="Could not read the report.")
    rows = res.json()
    return rows[0] if rows else None


def _save(coverage_id: str, token: str, patch: Dict[str, Any]) -> None:
    res = _rest("PATCH", "cc_forensic_reports", token, params={"coverage_id": f"eq.{coverage_id}"},
                headers={"Prefer": "return=minimal", "Content-Type": "application/json"},
                json=_clean({**patch, "updated_at": datetime.now(timezone.utc).isoformat()}))
    if res.status_code >= 400:
        print(f"[forensics] save failed HTTP {res.status_code}: {res.text[:200]}")


def _work(cov: Dict[str, Any], token: str) -> None:
    cid = cov["id"]
    try:
        # While running, `report` holds only {"progress": ...}; the UI ticks each step off it.
        report = engine.run(cov["ticker"], cov.get("sector"), cov.get("company_name"), cov.get("market"),
                            on_progress=lambda p: _save(cid, token, {"report": {"progress": p}}))
        _save(cid, token, {
            "status": "ready", "report": report, "risk_score": report["score"]["overall"],
            "risk_band": report["score"]["band"], "counts": report["counts"], "error": None,
            "engine_version": engine.ENGINE_VERSION, "finished_at": datetime.now(timezone.utc).isoformat(),
        })
        print(f"[forensics] {cov['ticker']} ready: score {report['score']['overall']} in {report['duration_s']}s")
    except Exception as e:
        print(f"[forensics] {cov['ticker']} failed: {e}")
        _save(cid, token, {"status": "failed", "error": f"The engine failed: {type(e).__name__}. Try again.",
                           "finished_at": datetime.now(timezone.utc).isoformat()})
    finally:
        with _lock:
            _inflight.discard(cid)


def start(coverage_id: str, token: str, user_id: str) -> Dict[str, Any]:
    cov = _coverage(coverage_id, token)
    prev = _existing(coverage_id, token)
    with _lock:
        if coverage_id in _inflight:
            raise HTTPException(status_code=409, detail="A forensic run for this stock is already in progress.")
        if prev and prev.get("status") == "running":
            started = datetime.fromisoformat(str(prev["started_at"]).replace("Z", "+00:00"))
            if datetime.now(timezone.utc) - started < STALE_AFTER:
                raise HTTPException(status_code=409, detail="A forensic run for this stock is already in progress.")
        _inflight.add(coverage_id)

    now = datetime.now(timezone.utc).isoformat()
    # The whole checklist, every item pending: the UI draws it on the click instead of a
    # placeholder that the first progress write would then replace.
    progress = engine.Progress().snapshot()
    row = {"coverage_id": coverage_id, "organization_id": cov.get("organization_id"), "ticker": cov["ticker"],
           "status": "running", "report": {"progress": progress}, "risk_score": None, "risk_band": None, "error": None, "run_by": user_id, "started_at": now, "finished_at": None, "updated_at": now}
    res = _rest("POST", "cc_forensic_reports", token, params={"on_conflict": "coverage_id"},
                headers={"Prefer": "resolution=merge-duplicates,return=minimal", "Content-Type": "application/json"}, json=row)
    if res.status_code >= 400:
        with _lock:
            _inflight.discard(coverage_id)
        print(f"[forensics] start failed HTTP {res.status_code}: {res.text[:200]}")
        raise HTTPException(status_code=502, detail="Could not start the report.")
    _pool.submit(_work, cov, token)
    return {"status": "running", "coverage_id": coverage_id, "ticker": cov["ticker"], "started_at": now, "progress": progress}
