"""
Run and serve forecast reports.

A first scan takes one to three minutes, so POST /api/forecast/run answers 202 and the
page polls GET /api/forecast/report/{symbol}. One job runs at a time: the machine has
1 GB and transcripts are held in memory. Later scans only read what is new.
"""
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from fastapi import HTTPException

from ..auth import enforce_rate_limit
from ..learn import resolve
from ..learn.api import _clean
from . import engine, reader, seal, store

FRESH_FOR = timedelta(days=7)
NEW_PER_DAY = 5

_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="forecast")
_jobs: Dict[str, Dict[str, Any]] = {}
_lock = threading.Lock()
_one = threading.Lock()          # one scan at a time, whether a user or the watcher asked


def public_on() -> bool:
    return os.getenv("FORECAST_PUBLIC", "").lower() in ("1", "true", "yes")


def _fresh(r: Optional[Dict[str, Any]]) -> bool:
    if not r or r.get("version") != engine.VERSION:
        return False
    at = datetime.fromisoformat(r["generated_at"])
    return datetime.now(timezone.utc) - at < FRESH_FOR


def work(listing: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Build and store one report. Also used by the watcher."""
    symbol = listing["symbol"]
    with _lock:
        job = _jobs.setdefault(symbol, {"status": "running", "progress": None, "error": None, "report": None})
        job.update(activity=[], elapsed_from=time.time())
    _one.acquire()
    before = reader.usage()["cost"]
    try:
        r = _clean(engine.run(listing, on_progress=lambda steps, log: job.update(progress=steps, activity=log)))
        store.save_report(r)
        job.update(status="ready", report=r, error=None)
        print(f"[forecast] {symbol} ready in {r['duration_s']}s, {r['counts']['promises']} promises, AI ${reader.usage()['cost'] - before:.3f}")
        return r
    except Exception as e:
        print(f"[forecast] {symbol} failed: {type(e).__name__}: {e}")
        msg = str(e) if isinstance(e, (LookupError, RuntimeError)) else "The scan could not be finished. Try again."
        job.update(status="ready" if job.get("report") else "failed", error=msg)
        return None
    finally:
        _one.release()


def start(query: str, user_id: str, force: bool = False) -> Dict[str, Any]:
    listing = resolve.listing(query)
    if not listing:
        raise HTTPException(status_code=404, detail=f"No listed company matches “{query.strip()[:60]}”.")
    if listing["market"] != "IN" or not listing.get("code"):
        raise HTTPException(status_code=422, detail="Forecast covers companies listed in India for now.")
    symbol = listing["symbol"]
    with _lock:
        if (_jobs.get(symbol) or {}).get("status") == "running":
            return _view(symbol)
    old = _report(symbol)
    if old and _fresh(old) and not force:
        return _view(symbol)
    enforce_rate_limit(f"forecast:{user_id}", limit=NEW_PER_DAY, window=86400,
                       detail=f"You can scan {NEW_PER_DAY} stocks a day. Reports already made stay open.")
    with _lock:
        if (_jobs.get(symbol) or {}).get("status") == "running":
            return _view(symbol)
        _jobs[symbol] = {"status": "running", "progress": engine.Progress().snapshot(), "error": None, "report": old}
    _pool.submit(work, listing)
    return _view(symbol)


def _report(symbol: str) -> Optional[Dict[str, Any]]:
    job = _jobs.get(symbol)
    if job and job.get("report"):
        return job["report"]
    r = store.report(symbol)
    if r and r.get("version") == engine.VERSION:
        with _lock:
            _jobs.setdefault(symbol, {"status": "ready", "progress": None, "error": None, "report": None})["report"] = r
        return r
    return None


def _view(symbol: str) -> Dict[str, Any]:
    job = _jobs[symbol]
    out = {"symbol": symbol, **{k: job.get(k) for k in ("status", "progress", "error", "report")}}
    if job["status"] == "running":
        at = job.get("elapsed_from")
        out |= {"activity": job.get("activity") or [], "elapsed": round(time.time() - at, 1) if at else 0}
    return out


def get(symbol: str) -> Dict[str, Any]:
    if symbol not in _jobs and not _report(symbol):
        raise HTTPException(status_code=404, detail="No report for that stock yet.")
    out = _view(symbol)
    if out["status"] == "ready":
        out["record"] = seal.record(symbol)
    return out


def _pick(promises) -> list:
    """One kept, one broken, one still open, newest first; topped up if a kind is missing."""
    rows = sorted(promises, key=lambda p: -p["q"])
    kinds = (("delivered",), ("missed", "walked_back"), ("on_track", "off_track", "open"))
    out = [p for k in kinds if (p := next((p for p in rows if p["verdict"]["status"] in k), None))]
    out += [p for p in rows if p not in out][:3 - len(out)]
    keep = ("id", "q", "date", "url", "page", "quote", "summary", "metric_label", "scope", "target", "due_label")
    v = ("status", "why", "actual_text", "proof")
    return [{**{k: p[k] for k in keep}, "verdict": {k: p["verdict"][k] for k in v}} for p in out[:3]]


def teaser(symbol: str) -> Dict[str, Any]:
    """What someone without an account may see. Built up field by field, never by deleting from the report."""
    r = _report(symbol) if public_on() else None
    if not r:
        raise HTTPException(status_code=404, detail="There is no public report for that stock.")
    f, receipt = r["forecast"], (r["seal"] or {}).get("receipt")
    return {
        "symbol": r["symbol"], "name": r["name"], "next_results": r["next_results"], "generated_at": r["generated_at"],
        "score": {k: r["score"][k] for k in ("score", "resolved", "needed", "counts")},
        "counts": r["counts"], "calls_read": sum(d["read"] and d["kind"] != "annual_report" for d in r["documents"]),
        "forecast": {k: f[k] for k in ("label", "period", "as_of", "revenue", "margin", "ebitda", "interval", "basis")} if f else None,
        "no_forecast_why": r["no_forecast_why"],
        "seal": {"sha256": receipt["sha256"], "sealed_at": receipt["sealed_at"]} if receipt else None,
        "promises": _pick(r["promises"]),
    }


def public_record() -> Dict[str, Any]:
    if not public_on():
        raise HTTPException(status_code=404, detail="The public record is not open yet.")
    return seal.record()
