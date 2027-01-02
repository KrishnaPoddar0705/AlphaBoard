"""
The free sources Newsflow reads, fetched and parsed into plain items. Nothing here
stores anything or knows about coverage.

    Google News RSS   one search per company: broad, fast media coverage
    Publisher RSS     market-wide feeds (Economic Times, Moneycontrol, Livemint),
                      one request each, matched to stocks afterwards

Checked in January 2027: all of these answer without a key. Business Standard's feed
answers 403 and Yahoo's per-ticker RSS rate-limits quickly, so neither is used; NSE and
BSE filings (their public RSS) come in Phase 2.

Item shape:
    {kind, publisher, publisher_site, title, url, summary, published_at (ISO, UTC) | None, query_ticker}
`query_ticker` is set on Google items: the coverage ticker whose search found them.
"""
import html
import re
from datetime import datetime, timezone
from typing import Dict, List, Optional, Tuple
from urllib.parse import quote_plus, urlparse

import feedparser
import httpx

USER_AGENT = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
              "(KHTML, like Gecko) Chrome/130.0 Safari/537.36")
TIMEOUT = 10.0

PUBLISHER_FEEDS: Dict[str, str] = {
    "Economic Times": "https://economictimes.indiatimes.com/markets/stocks/news/rssfeeds/2146842.cms",
    "Moneycontrol": "https://www.moneycontrol.com/rss/business.xml",
    "Livemint": "https://www.livemint.com/rss/markets",
}
# The publisher's own website, for its logo on the card (Google gives it per article).
PUBLISHER_SITES: Dict[str, str] = {
    "Economic Times": "economictimes.indiatimes.com",
    "Moneycontrol": "www.moneycontrol.com",
    "Livemint": "www.livemint.com",
}

GOOGLE_NEWS = "https://news.google.com/rss/search?q={q}&hl=en-IN&gl=IN&ceid=IN:en"
SUMMARY_MAX = 400

Item = Dict[str, Optional[str]]


def _get(url: str) -> Tuple[int, Optional[bytes]]:
    """(HTTP status, body). Status 0 means the request itself failed."""
    try:
        with httpx.Client(timeout=TIMEOUT, follow_redirects=True,
                          headers={"User-Agent": USER_AGENT, "Accept": "application/rss+xml, text/xml, */*"}) as c:
            res = c.get(url)
        return res.status_code, (res.content if res.status_code == 200 else None)
    except httpx.HTTPError as e:
        print(f"[newsflow] fetch failed {url}: {type(e).__name__}: {e}")
        return 0, None


_TAG = re.compile(r"<[^>]+>")
_SPACE = re.compile(r"\s+")


def clean_text(raw: Optional[str], limit: int = SUMMARY_MAX) -> Optional[str]:
    """HTML to one line of plain text, cut at a word boundary."""
    if not raw:
        return None
    text = _SPACE.sub(" ", html.unescape(_TAG.sub(" ", raw))).strip()
    if not text:
        return None
    if len(text) > limit:
        text = text[:limit].rsplit(" ", 1)[0].rstrip(",;:-") + "…"
    return text


def _published(entry) -> Optional[str]:
    parsed = entry.get("published_parsed") or entry.get("updated_parsed")
    if not parsed:
        return None
    try:
        return datetime(*parsed[:6], tzinfo=timezone.utc).isoformat()
    except (TypeError, ValueError):
        return None


def parse_feed(body: bytes, kind: str, publisher: Optional[str] = None,
               query_ticker: Optional[str] = None) -> List[Item]:
    feed = feedparser.parse(body)
    items: List[Item] = []
    for e in feed.entries:
        title = clean_text(e.get("title"), limit=500)
        url = (e.get("link") or "").strip()
        if not title or not url:
            continue
        pub = publisher
        site = PUBLISHER_SITES.get(publisher or "")
        summary = clean_text(e.get("summary"))
        if kind == "google":
            # Titles read "Headline - Publisher"; the publisher is also in <source>.
            source = e.get("source") or {}
            pub = (source.get("title") if hasattr(source, "get") else None) or pub
            site = site_of(source.get("href") if hasattr(source, "get") else None) or site
            if pub and title.endswith(f" - {pub}"):
                title = title[: -len(pub) - 3].rstrip()
            elif " - " in title and not pub:
                title, pub = title.rsplit(" - ", 1)
            # Google's description is a link repeating the title, not a summary.
            summary = None
        if not is_news(title):
            continue
        items.append({"kind": kind, "publisher": pub, "publisher_site": site, "title": title, "url": url, "summary": summary,
                      "published_at": _published(e), "query_ticker": query_ticker})
    return items


_HOST = re.compile(r"^[a-z0-9-]+(\.[a-z0-9-]+)+$")


def site_of(url: Optional[str]) -> Optional[str]:
    """The bare host of a publisher's URL ("www.livemint.com"), or None if it is not one."""
    try:
        host = (urlparse((url or "").strip()).hostname or "").lower()
    except ValueError:
        return None
    return host if _HOST.match(host) and len(host) <= 100 else None


# Listing and product pages, not news: fund and ETF pages, quote and chart pages.
_NOT_NEWS = re.compile(
    r"\b(etf|fof|nav|idcw)\b|fund of funds?|mutual fund\b.*\b(growth|plan|idcw)\b|regular (plan|growth)"
    r"|direct (plan|growth)|seasonal returns|returns chart|investment report|\(\w+:\w+\)\s*$"
    r"|(share|stock) price( today| live| chart| history)?\s*$|\bstock quote\b|\bprice chart\b", re.I)


def is_news(title: str) -> bool:
    return not _NOT_NEWS.search(title or "")


def google_query(names: List[str]) -> str:
    """'"Tata Consultancy Services" OR "TCS" when:2d' -- quoted names, last two days."""
    quoted = " OR ".join(f'"{n}"' for n in names if n)
    return f"{quoted} when:2d"


def fetch_google(ticker: str, names: List[str]) -> Tuple[int, List[Item]]:
    status, body = _get(GOOGLE_NEWS.format(q=quote_plus(google_query(names))))
    return status, (parse_feed(body, "google", query_ticker=ticker) if body else [])


def fetch_publishers() -> List[Item]:
    items: List[Item] = []
    for publisher, url in PUBLISHER_FEEDS.items():
        status, body = _get(url)
        if body:
            items.extend(parse_feed(body, "publisher", publisher=publisher))
        else:
            print(f"[newsflow] {publisher} feed -> HTTP {status}")
    return items
