"""
One Newsflow run, and when runs happen.

A run: refresh any covered stock's names and codes that are missing or a month old (a
few per run, gently), read the publisher feeds, search Google News for the next few
stocks in rotation, keep only articles not seen before, match each to covered stocks,
fold it into an existing story or start a new one, and save.

Timing: the scheduler ticks every two minutes. From 08:00 to 22:00 IST (results are
often filed after the close) every tick runs; overnight a run happens every fifteen
minutes. Each run searches about a fifth of the coverage list, so every stock is
searched roughly every ten minutes in the day. If Google answers 429 the run stops
searching and the next one carries on where it left off.
"""
import math
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Callable, Dict, List, Optional, Tuple

from . import feeds, icons, stories
from . import symbols as syms
from .store import Store, configured, now_iso, url_hash

IST = timezone(timedelta(hours=5, minutes=30))
BUSY_HOURS = range(8, 22)
QUIET_GAP_S = 15 * 60
SYMBOL_TTL = timedelta(days=30)
LOOKUPS_PER_RUN = 8
MAX_AGE = timedelta(days=7)
RUNS_PER_CYCLE = 5
MAX_SEARCHES = 20
SEARCH_PAUSE_S = 0.6

_lock = threading.Lock()
_last_run = 0.0


def due(now: datetime, last_run_ts: float) -> bool:
    if not last_run_ts:
        return True
    gap = 0 if now.astimezone(IST).hour in BUSY_HOURS else QUIET_GAP_S
    return now.timestamp() - last_run_ts >= gap


def tick() -> None:
    """The scheduler's entry point. Never raises: a failed run is logged and the next tick tries again."""
    global _last_run
    if not configured():
        return
    now = datetime.now(timezone.utc)
    if not due(now, _last_run) or not _lock.acquire(blocking=False):
        return
    try:
        _last_run = now.timestamp()
        started = time.time()
        stats = run_once(Store())
        print(f"[newsflow] run in {time.time() - started:.1f}s: {stats}")
    except Exception as e:
        print(f"[newsflow] run failed: {type(e).__name__}: {e}")
    finally:
        _lock.release()


def _parse(iso: Optional[str]) -> Optional[datetime]:
    try:
        return datetime.fromisoformat(iso.replace("Z", "+00:00")) if iso else None
    except ValueError:
        return None


def refresh_symbols(store, coverage: List[Dict], now: datetime,
                    lookup: Callable = syms.lookup) -> List[Dict]:
    """A symbols row for every covered stock: saved ones, a few fresh lookups, and a
    coverage-only stand-in for any still waiting for its lookup."""
    by = {s["ticker"]: s for s in store.symbols()}
    stale = []
    for c in coverage:
        saved = by.get(c["ticker"])
        refreshed = _parse(saved.get("refreshed_at")) if saved else None
        if not refreshed or now - refreshed > SYMBOL_TTL:
            stale.append(c)
    fresh = []
    for c in stale[:LOOKUPS_PER_RUN]:
        row = lookup(c["ticker"], c.get("company_name"))
        row["refreshed_at"] = now.isoformat()
        fresh.append(row)
    store.save_symbols(fresh)
    for row in fresh:
        by[row["ticker"]] = {**by.get(row["ticker"], {}), **row}
    for c in stale[LOOKUPS_PER_RUN:]:
        by.setdefault(c["ticker"], syms.build(c["ticker"], c.get("company_name")))
    return [by[c["ticker"]] for c in coverage if c["ticker"] in by]


def next_batch(symbols: List[Dict]) -> List[Dict]:
    """The stocks searched longest ago (never-searched first)."""
    size = min(MAX_SEARCHES, max(3, math.ceil(len(symbols) / RUNS_PER_CYCLE)))
    return sorted(symbols, key=lambda s: s.get("last_searched_at") or "")[:size]


def run_once(store, now: Optional[datetime] = None,
             fetch_google: Callable[[str, List[str]], Tuple[int, List[Dict]]] = feeds.fetch_google,
             fetch_publishers: Callable[[], List[Dict]] = feeds.fetch_publishers,
             lookup: Callable = syms.lookup, pause: float = SEARCH_PAUSE_S,
             find_icon: Callable[[str], Optional[str]] = icons.find_icon) -> Dict:
    now = now or datetime.now(timezone.utc)
    coverage = store.coverage()
    if not coverage:
        return {"stocks": 0}
    symbols = refresh_symbols(store, coverage, now, lookup)

    items = list(fetch_publishers())
    searched = []
    for sym in next_batch(symbols):
        status, found = fetch_google(sym["ticker"], syms.google_names(sym))
        if status in (429, 503):
            print(f"[newsflow] Google News answered {status}; searching resumes next run")
            break
        searched.append(sym["ticker"])
        items.extend(found)
        if pause:
            time.sleep(pause)
    store.mark_searched(searched)

    cutoff = now - MAX_AGE
    unique: Dict[str, Dict] = {}
    for item in items:
        published = _parse(item.get("published_at"))
        if published and published < cutoff:
            continue
        unique.setdefault(url_hash(item["url"]), item)
    known = store.known_hashes(list(unique))
    new = [(h, i) for h, i in unique.items() if h not in known]
    new.sort(key=lambda hi: hi[1].get("published_at") or "")

    recent = store.recent_stories((now - stories.STORY_WINDOW).isoformat())
    added: List[Dict] = []
    changed: Dict[str, Dict] = {}
    rows: List[Dict] = []
    stamp = now.isoformat()
    for h, item in new:
        rel = {s["ticker"]: syms.relevance(item, s) for s in symbols}
        tickers = sorted(t for t, r in rel.items() if r > 0)
        if not tickers:
            continue
        primary = sorted(t for t, r in rel.items() if r >= 1.0)
        tier, reason = stories.label(item["title"], item.get("summary"))
        story = stories.find_story(item, tickers, recent)
        if story:
            story["tickers"] = sorted(set(story.get("tickers") or []) | set(tickers))
            story["primary_tickers"] = sorted(set(story.get("primary_tickers") or []) | set(primary))
            story["source_count"] = (story.get("source_count") or 1) + 1
            if stories.higher(tier, story.get("tier") or "general") != story.get("tier"):
                story["tier"], story["tier_reason"] = tier, reason
            if not any(s is story for s in added):
                changed[story["id"]] = story
        else:
            story = {
                "id": str(uuid.uuid4()), "title": item["title"], "summary": item.get("summary"),
                "url": item["url"], "publisher": item.get("publisher"),
                "published_at": item.get("published_at") or stamp, "first_seen_at": stamp,
                "last_seen_at": stamp, "tickers": tickers, "primary_tickers": primary,
                "tier": tier, "tier_reason": reason, "tier_source": "rules", "source_count": 1,
            }
            added.append(story)
            recent.insert(0, story)
        rows.append({"url_hash": h, "url": item["url"], "title": item["title"], "summary": item.get("summary"),
                     "publisher": item.get("publisher"), "publisher_site": item.get("publisher_site"),
                     "kind": item["kind"],
                     "published_at": item.get("published_at"), "fetched_at": stamp,
                     "story_id": story["id"], "tickers": tickers})

    found = icons.icons_for((r["publisher_site"] for r in rows), find=find_icon)
    for r in rows:
        r["publisher_icon"] = found.get(r["publisher_site"] or "")

    store.add_stories(added)
    for story in changed.values():
        store.update_story(story["id"], {
            "tickers": story["tickers"], "primary_tickers": story["primary_tickers"],
            "source_count": story["source_count"], "tier": story["tier"],
            "tier_reason": story["tier_reason"], "last_seen_at": now_iso(),
        })
    store.add_items(rows)
    return {"stocks": len(symbols), "searched": len(searched), "fetched": len(items),
            "new_articles": len(rows), "new_stories": len(added), "grown_stories": len(changed)}
