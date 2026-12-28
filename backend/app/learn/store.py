"""
Learn maps read and written by the server itself, for the public page and the index seed.

Users' own builds are written with their token (api.py). This needs a service-role key:
prod's SUPABASE_SERVICE_KEY is the anon key, so it falls back through the same keys as
Forecast. Without one, the public routes answer 404 and nothing else changes.
"""
import base64
import json
import os
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import httpx

from ..db import key as _RAW_KEY, url as _RAW_URL

SUPABASE_URL = (_RAW_URL or "").strip().rstrip("/")


def _is_service(k: str) -> bool:
    try:
        part = k.split(".")[1]
        return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4))).get("role") == "service_role"
    except (IndexError, ValueError):
        return k.startswith("sb_secret_")


def _key() -> str:
    names = ("LEARN_SERVICE_KEY", "FORECAST_SERVICE_KEY", "BRIEF_SERVICE_KEY", "SUMMARY_CACHE_KEY")
    for k in [os.getenv(n) or "" for n in names] + [_RAW_KEY or ""]:
        if _is_service(k.strip()):
            return k.strip()
    return ""


KEY = _key()
_http = httpx.Client(timeout=30)


def _headers(**extra: str) -> Dict[str, str]:
    return {"apikey": KEY, "Authorization": f"Bearer {KEY}", **extra}


def load(symbol: str) -> Optional[Dict[str, Any]]:
    if not KEY:
        return None
    try:
        res = _http.get(f"{SUPABASE_URL}/rest/v1/learn_maps", headers=_headers(), params={"symbol": f"eq.{symbol}", "select": "map"})
        rows = res.json() if res.status_code == 200 else []
        return rows[0]["map"] if rows else None
    except (httpx.HTTPError, ValueError, KeyError) as e:
        print(f"[learn] public load {symbol} failed: {type(e).__name__}")
        return None


def index() -> Optional[List[Dict[str, Any]]]:
    """None when the table could not be read, so a caller can keep what it had."""
    if not KEY:
        return None
    try:
        res = _http.get(f"{SUPABASE_URL}/rest/v1/learn_maps", headers=_headers(),
                        params={"select": "symbol,name:map->>name,sector:map->>sector", "order": "symbol", "limit": "1000"})
        return res.json() if res.status_code == 200 else None
    except (httpx.HTTPError, ValueError) as e:
        print(f"[learn] public index failed: {type(e).__name__}")
        return None


def save(rows: List[Dict[str, Any]]) -> None:
    if not KEY:
        raise RuntimeError("Saving maps needs a service-role key.")
    now = datetime.now(timezone.utc).isoformat()
    res = _http.post(f"{SUPABASE_URL}/rest/v1/learn_maps", params={"on_conflict": "symbol"},
                     headers=_headers(Prefer="resolution=merge-duplicates,return=minimal"),
                     json=[{**r, "updated_at": now} for r in rows])
    if res.status_code >= 400:
        raise RuntimeError(f"learn_maps: HTTP {res.status_code} {res.text[:200]}")
