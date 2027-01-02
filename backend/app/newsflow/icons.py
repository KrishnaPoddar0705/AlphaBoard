"""
Publisher logos: the icon each publisher's own homepage declares
(<link rel="icon" href="...">). Many sites have no /favicon.ico, and some serve
something that is not an image there, so the card would otherwise show initials.

Each site is looked up once per process and remembered, and only a few new sites are
looked up per run, so a run never waits on many homepages. Nothing here raises: a site
whose icon cannot be found gets None, and the card falls back to /favicon.ico, then
to the publisher's initials.
"""
import re
from typing import Dict, Iterable, Optional
from urllib.parse import urljoin, urlparse

import httpx

from .feeds import USER_AGENT

TIMEOUT = 6.0
HEAD_BYTES = 200_000          # the <head> is near the top; never read a whole page
NEW_SITES_PER_RUN = 6

_found: Dict[str, Optional[str]] = {}

_LINK = re.compile(r"<link\b[^>]*>", re.I)
_ATTR = re.compile(r"""([a-zA-Z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))""")
# Best first: a plain icon, then an Apple touch icon (larger, usually a clean square).
_RANK = {"icon": 0, "shortcut icon": 0, "apple-touch-icon": 1, "apple-touch-icon-precomposed": 1}


def icon_in(html: str, page_url: str) -> Optional[str]:
    """The best icon a page's <link> tags declare, as an absolute https URL."""
    best = None
    for tag in _LINK.findall(html):
        attrs = {m.group(1).lower(): next(g for g in m.groups()[1:] if g is not None) for m in _ATTR.finditer(tag)}
        rank = _RANK.get(" ".join(attrs.get("rel", "").lower().split()))
        href = (attrs.get("href") or "").strip()
        if rank is None or not href or href.startswith("data:"):
            continue
        url = urljoin(page_url, href)
        if url.startswith("http://"):
            url = "https://" + url[len("http://"):]       # the app is served over https
        parsed = urlparse(url)
        if parsed.scheme != "https" or not parsed.hostname or len(url) > 500:
            continue
        if best is None or rank < best[0]:
            best = (rank, url)
    return best[1] if best else None


def find_icon(site: str) -> Optional[str]:
    page = f"https://{site}/"
    try:
        with httpx.Client(timeout=TIMEOUT, follow_redirects=True,
                          headers={"User-Agent": USER_AGENT, "Accept": "text/html"}) as c:
            with c.stream("GET", page) as res:
                if res.status_code != 200:
                    return None
                body = b""
                for chunk in res.iter_bytes():
                    body += chunk
                    if len(body) >= HEAD_BYTES:
                        break
                final = str(res.url)
        return icon_in(body.decode("utf-8", "ignore"), final)
    except Exception as e:  # a slow or odd site must never stop a run
        print(f"[newsflow] icon lookup failed for {site}: {type(e).__name__}")
        return None


def icons_for(sites: Iterable[Optional[str]], find=find_icon, budget: int = NEW_SITES_PER_RUN) -> Dict[str, Optional[str]]:
    """Icons for these sites: remembered ones, plus up to `budget` looked up now.
    A site past the budget is left out and tried again on a later run."""
    out: Dict[str, Optional[str]] = {}
    for site in dict.fromkeys(s for s in sites if s):
        if site not in _found:
            if budget <= 0:
                continue
            budget -= 1
            _found[site] = find(site)
        out[site] = _found[site]
    return out
