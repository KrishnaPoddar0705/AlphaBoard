"""
Newsflow's reads and writes, straight to PostgREST with a service-role key.

The job reads every organization's coverage and writes shared news rows, so it needs a
real service-role key. Prod's SUPABASE_SERVICE_KEY is the anon key (see app/briefs.py),
so this uses NEWSFLOW_SERVICE_KEY, else BRIEF_SERVICE_KEY, else SUMMARY_CACHE_KEY. With
none of them Newsflow is off and the startup log says so.
"""
import hashlib
import os
from datetime import datetime, timezone
from typing import Dict, Iterable, List
from urllib.parse import quote

import httpx

from ..db import url as _RAW_URL

SUPABASE_URL = (_RAW_URL or "").strip().rstrip("/")
SERVICE_KEY = (os.getenv("NEWSFLOW_SERVICE_KEY") or os.getenv("BRIEF_SERVICE_KEY")
               or os.getenv("SUMMARY_CACHE_KEY") or "").strip()
TIMEOUT = 15.0


def configured() -> bool:
    return bool(SUPABASE_URL and SERVICE_KEY)


def url_hash(url: str) -> str:
    return hashlib.sha1(url.strip().encode("utf-8")).hexdigest()


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _headers(extra: Dict[str, str] = None) -> Dict[str, str]:
    return {"apikey": SERVICE_KEY, "Authorization": f"Bearer {SERVICE_KEY}",
            "Content-Type": "application/json", **(extra or {})}


def _req(method: str, path: str, **kw):
    with httpx.Client(timeout=TIMEOUT) as c:
        res = c.request(method, f"{SUPABASE_URL}/rest/v1/{path}", headers=_headers(kw.pop("headers", None)), **kw)
    if res.status_code >= 300:
        raise RuntimeError(f"{method} {path.split('?')[0]} -> {res.status_code}: {res.text[:300]}")
    return res.json() if res.content else None


def _in(values: Iterable[str]) -> str:
    """A PostgREST in.(...) list; values are quoted so commas and dots are safe, and the
    whole list is URL-encoded so a ticker like M&M.NS cannot split the query string."""
    return quote("(" + ",".join('"' + v.replace('"', '') + '"' for v in values) + ")", safe="")


class Store:
    """The database, as the pipeline sees it. Tests pass a fake with the same methods."""

    def coverage(self) -> List[Dict]:
        """Every active covered stock across all desks, one row per distinct ticker."""
        rows = _req("GET", "cc_coverage?select=ticker,company_name&is_active=eq.true") or []
        seen: Dict[str, Dict] = {}
        for r in rows:
            seen.setdefault(r["ticker"], r)
        return list(seen.values())

    def symbols(self) -> List[Dict]:
        return _req("GET", "news_symbols?select=*") or []

    def save_symbols(self, rows: List[Dict]) -> None:
        if rows:
            _req("POST", "news_symbols?on_conflict=ticker", json=rows,
                 headers={"Prefer": "resolution=merge-duplicates,return=minimal"})

    def mark_searched(self, tickers: List[str]) -> None:
        if tickers:
            _req("PATCH", f"news_symbols?ticker=in.{_in(tickers)}", json={"last_searched_at": now_iso()},
                 headers={"Prefer": "return=minimal"})

    def known_hashes(self, hashes: List[str]) -> set:
        known: set = set()
        for i in range(0, len(hashes), 100):
            chunk = hashes[i:i + 100]
            rows = _req("GET", f"news_items?select=url_hash&url_hash=in.{_in(chunk)}") or []
            known.update(r["url_hash"] for r in rows)
        return known

    def recent_stories(self, since_iso: str) -> List[Dict]:
        return _req("GET", "news_stories?select=id,title,tickers,primary_tickers,tier,tier_reason,"
                           f"source_count,published_at&published_at=gte.{quote(since_iso, safe='')}"
                           "&order=published_at.desc&limit=2000") or []

    def add_stories(self, rows: List[Dict]) -> None:
        if rows:
            _req("POST", "news_stories", json=rows, headers={"Prefer": "return=minimal"})

    def update_story(self, story_id: str, patch: Dict) -> None:
        _req("PATCH", f"news_stories?id=eq.{story_id}", json=patch, headers={"Prefer": "return=minimal"})

    def add_items(self, rows: List[Dict]) -> None:
        if rows:
            # A concurrent run may have saved the same article: skip it, do not fail.
            try:
                _req("POST", "news_items?on_conflict=url_hash", json=rows,
                     headers={"Prefer": "resolution=ignore-duplicates,return=minimal"})
            except RuntimeError as e:
                # A database without the logo columns yet (migration not re-run): save the
                # news without logos rather than lose it.
                if "publisher_site" not in str(e) and "publisher_icon" not in str(e):
                    raise
                print("[newsflow] news_items lacks the logo columns: re-run migration_newsflow.sql")
                logo = ("publisher_site", "publisher_icon")
                _req("POST", "news_items?on_conflict=url_hash",
                     json=[{k: v for k, v in r.items() if k not in logo} for r in rows],
                     headers={"Prefer": "resolution=ignore-duplicates,return=minimal"})
