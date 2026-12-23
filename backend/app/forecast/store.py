"""
Storage for forecasts, over PostgREST with a service-role key.

Prod's SUPABASE_SERVICE_KEY is the anon key (see briefs.py), so this needs
FORECAST_SERVICE_KEY, or the key briefs already use. With none of them, or before
database/migrations/migration_add_forecasts.sql has been run, reports still work from
memory but nothing can be sealed, and `why_off()` says why.
"""
import os
import threading
from typing import Any, Dict, List, Optional

import httpx

from ..db import url as _RAW_URL

SUPABASE_URL = (_RAW_URL or "").strip().rstrip("/")
KEY = (os.getenv("FORECAST_SERVICE_KEY") or os.getenv("BRIEF_SERVICE_KEY") or os.getenv("SUMMARY_CACHE_KEY") or "").strip()

_http = httpx.Client(timeout=20)
_docs: Dict[str, Dict[str, Dict[str, Any]]] = {}      # symbol -> doc_id -> row, also the no-database fallback
_lock = threading.Lock()
_missing = False
KEEP = 20                # companies whose extracted claims stay in memory


class StoreError(Exception):
    pass


def why_off() -> Optional[str]:
    """Shown to users. The first means no service key, the second that the migration has not run."""
    if not KEY:
        return "Sealing has not been switched on yet."
    return "Sealing has not been set up yet." if _missing else None


def on() -> bool:
    return why_off() is None


def _call(method: str, table: str, params: Optional[Dict[str, str]] = None, body: Any = None, prefer: str = "") -> Any:
    global _missing
    if not KEY:
        raise StoreError(why_off())
    headers = {"apikey": KEY, "Authorization": f"Bearer {KEY}", **({"Prefer": prefer} if prefer else {})}
    try:
        res = _http.request(method, f"{SUPABASE_URL}/rest/v1/{table}", params=params, json=body, headers=headers)
    except httpx.HTTPError as e:
        raise StoreError(f"{table}: {type(e).__name__}") from None
    if res.status_code == 404 and "PGRST205" in res.text:
        _missing = True
        raise StoreError(why_off())
    if res.status_code >= 400:
        raise StoreError(f"{table}: HTTP {res.status_code} {res.text[:200]}")
    _missing = False
    return res.json() if res.content else None


def _quiet(what: str, fn, default: Any) -> Any:
    try:
        return fn()
    except StoreError as e:
        if KEY:
            print(f"[forecast] {what} failed: {e}")
        return default


# -- documents ---------------------------------------------------------------

def documents(symbol: str) -> Dict[str, Dict[str, Any]]:
    with _lock:
        if symbol in _docs:
            return dict(_docs[symbol])
    rows = _quiet("load documents", lambda: _call("GET", "pf_documents", {"symbol": f"eq.{symbol}"}), None)
    with _lock:
        if rows is not None:
            while len(_docs) >= KEEP:                    # the tables have the rest
                _docs.pop(next(iter(_docs)))
            _docs[symbol] = {r["doc_id"]: r for r in rows}
        return dict(_docs.get(symbol, {}))


def save_document(row: Dict[str, Any]) -> None:
    """Written as soon as a document is read, so a failed run never pays for it twice."""
    with _lock:
        _docs.setdefault(row["symbol"], {})[row["doc_id"]] = row
    keep = {k: row[k] for k in ("symbol", "doc_id", "reader", "meta", "claims", "rejected", "evidence")}
    _quiet("save document", lambda: _call("POST", "pf_documents", {"on_conflict": "symbol,doc_id"}, keep,
                                          "resolution=merge-duplicates,return=minimal"), None)


# -- reports -----------------------------------------------------------------

def report(symbol: str) -> Optional[Dict[str, Any]]:
    rows = _quiet("load report", lambda: _call("GET", "pf_reports", {"symbol": f"eq.{symbol}", "select": "report"}), None)
    return rows[0]["report"] if rows else None


def save_report(r: Dict[str, Any]) -> None:
    nd = r.get("next_results") or {}
    _quiet("save report", lambda: _call("POST", "pf_reports", {"on_conflict": "symbol"}, {
        "symbol": r["symbol"], "name": r["name"], "report": r, "next_date": nd.get("date"), "date_status": nd.get("status"),
        "next_quarter": nd.get("period"), "generated_at": r["generated_at"]}, "resolution=merge-duplicates,return=minimal"), None)


def update_date(symbol: str, nd: Dict[str, Any], rep: Dict[str, Any]) -> None:
    _call("PATCH", "pf_reports", {"symbol": f"eq.{symbol}"}, {
        "report": {**rep, "next_results": nd}, "next_date": nd.get("date"), "date_status": nd.get("status"),
        "next_quarter": nd.get("period")}, "return=minimal")


def tracked() -> List[Dict[str, Any]]:
    return _call("GET", "pf_reports", {"select": "symbol,name,next_date,date_status,next_quarter,generated_at", "order": "symbol", "limit": "1000"})


# -- sealed forecasts and outcomes --------------------------------------------

def seal(row: Dict[str, Any]) -> Dict[str, Any]:
    return _call("POST", "pf_forecasts", body=row, prefer="return=representation")[0]


def sealed(symbol: Optional[str] = None, quarter: Optional[str] = None, before: Optional[str] = None) -> List[Dict[str, Any]]:
    """Newest first."""
    params = {"order": "sealed_at.desc", "limit": "1000", "select": "id,symbol,name,quarter,payload,sha256,sealed_at"}
    if symbol:
        params["symbol"] = f"eq.{symbol}"
    if quarter:
        params["quarter"] = f"eq.{quarter}"
    if before:
        params["sealed_at"] = f"lt.{before}"
    return _call("GET", "pf_forecasts", params)


def outcomes(symbol: Optional[str] = None) -> List[Dict[str, Any]]:
    params = {"order": "filed_at.desc", "limit": "1000", "select": "*,forecast:pf_forecasts(name,payload,sha256,sealed_at)"}
    if symbol:
        params["symbol"] = f"eq.{symbol}"
    return _call("GET", "pf_outcomes", params)


def add_outcome(row: Dict[str, Any]) -> bool:
    """False when this quarter was already scored."""
    rows = _call("POST", "pf_outcomes", {"on_conflict": "symbol,quarter"}, row, "resolution=ignore-duplicates,return=representation")
    return bool(rows)
