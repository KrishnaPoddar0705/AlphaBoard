"""
Fetch one small logo per company on Learn's public list, and host it ourselves.

    python scripts/learn_logos.py WORK_DIR

Website: the link on the company's Screener page (paced, and it backs off on 429).
Logo: the site's own touch icon or favicon, largest first, else Google's copy of it.
Writes frontend/public/logos/SYMBOL.webp (96 px) and frontend/src/data/learnLogos.json, the
symbols that have one, biggest company first. A company with no usable icon shows its initials.
WORK_DIR remembers the websites, so a second run only looks for what is missing. Needs Pillow.
"""
import io
import json
import os
import re
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
LIST = ROOT / "backend/app/learn/bse500.txt"
OUT = ROOT / "frontend/public/logos"
INDEX = ROOT / "frontend/src/data/learnLogos.json"
UA = "Mozilla/5.0 (compatible; logo-fetcher/1.0)"
CTX = ssl.create_default_context(cafile=os.getenv("SSL_CERT_FILE") or None)
NOT_THEIRS = re.compile(r"google\.|wikipedia\.|linkedin\.|facebook\.|bseindia\.|nseindia\.|sebi\.gov", re.I)
GAP, SIZE, MAX_BYTES = 3.0, 96, 2_000_000
BACKOFF = (60, 180, 300)      # what a 429 costs; one more after these and the run stops
Image.MAX_IMAGE_PIXELS = 20_000_000


def get(url: str, timeout: int = 12):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
        return r.geturl(), r.read(MAX_BYTES)


def website(code: str):
    for wait in (*BACKOFF, None):
        try:
            html = get(f"https://www.screener.in/company/{urllib.parse.quote(code)}/")[1].decode("utf-8", "replace")
            break
        except urllib.error.HTTPError as e:
            if e.code != 429:
                print(f"[logo] {code} page: {e}", flush=True)
                return ""
            if wait is None:
                raise SystemExit("[logo] still refused after backing off; run again later, it resumes")
            print(f"[logo] {code}: 429, pausing {wait}s", flush=True)
            time.sleep(wait)
        except Exception as e:
            print(f"[logo] {code} page: {e}", flush=True)
            return None
    for u in re.findall(r'<a href="(https?://[^"]+)"', html):
        if re.search(r"bseindia\.com/stock-share-price|nseindia\.com/get-quotes", u):
            return ""                                  # past the website link: it has none
        if "screener.in" not in u:                    # a search page or a wiki is not the company's site
            return "" if NOT_THEIRS.search(urllib.parse.urlparse(u).netloc) else u
    return ""


def candidates(site: str):
    """Icon addresses, best first: declared touch icons, declared icons by size, usual places."""
    found = []
    try:
        base, raw = get(site)
        for tag in re.findall(r"<link\b[^>]*>", raw.decode("utf-8", "replace"), re.I):
            rel = (re.search(r'rel\s*=\s*["\']?([^"\'>]+)', tag, re.I) or [None, ""])[1].lower()
            href = (re.search(r'href\s*=\s*["\']([^"\']+)', tag, re.I) or re.search(r"href\s*=\s*([^\s>]+)", tag, re.I) or [None, ""])[1]
            if "icon" not in rel or not href or href.startswith("data:") or href.lower().split("?")[0].endswith(".svg"):
                continue
            size = max([int(x) for x in re.findall(r"(\d+)x\d+", tag)] or [180 if "apple" in rel else 32])
            found.append((size, urllib.parse.urljoin(base, href.replace("&amp;", "&"))))
    except Exception:
        base = site
    host = urllib.parse.urlparse(base).netloc
    yield from [u for _, u in sorted(found, key=lambda x: -x[0])]
    yield urllib.parse.urljoin(base, "/apple-touch-icon.png")
    yield urllib.parse.urljoin(base, "/favicon.ico")
    yield f"https://www.google.com/s2/favicons?domain={host}&sz=128"


def tidy(raw: bytes):
    im = Image.open(io.BytesIO(raw))
    if im.format == "ICO":
        im.size = max(im.info.get("sizes") or [im.size])
    im = im.convert("RGBA")
    box = im.getchannel("A").getbbox()
    if not box:
        return None
    im = im.crop(box)
    if min(im.size) < 24 and max(im.size) < 32:
        return None
    im.thumbnail((SIZE, SIZE), Image.LANCZOS)
    seen = [p for p in im.getdata() if p[3] > 128]
    pale = sum(min(p[:3]) > 225 for p in seen) / max(len(seen), 1)
    clear = len(seen) / (im.width * im.height)
    side = max(im.size)
    # A white mark on nothing would vanish on paper, so it gets a dark ground.
    ground = (28, 27, 23, 255) if pale > 0.9 and clear < 0.9 else (0, 0, 0, 0)
    if pale > 0.985 and clear >= 0.9:
        return None                                    # a blank white square
    sq = Image.new("RGBA", (side, side), ground)
    sq.alpha_composite(im, ((side - im.width) // 2, (side - im.height) // 2))
    return sq


def fetch(symbol: str, site: str) -> bool:
    small = None
    for url in candidates(site):
        try:
            im = tidy(get(url)[1])
        except Exception:
            continue
        if im and im.width >= 48:
            small = im
            break
        if im and (small is None or im.width > small.width):
            small = im
    if small is None:
        return False
    small.save(OUT / f"{name(symbol)}.webp", "WEBP", quality=82, method=6)
    return True


def name(symbol: str) -> str:
    return re.sub(r"[^A-Z0-9-]", "_", symbol)


def main() -> None:
    work = Path(sys.argv[1])
    work.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    INDEX.parent.mkdir(parents=True, exist_ok=True)
    codes = [l.split("|")[0].strip() for l in LIST.read_text().splitlines() if l.strip() and not l.startswith("#")]
    book = work / "websites.json"
    sites = json.loads(book.read_text()) if book.exists() else {}
    with ThreadPoolExecutor(12) as ex:
        jobs = {}
        for c in codes:
            if sites.get(c) is None:
                time.sleep(GAP)
                sites[c] = website(c)
                book.write_text(json.dumps(sites, indent=0))
            if sites[c] and not (OUT / f"{name(c)}.webp").exists():
                jobs[c] = ex.submit(fetch, c, sites[c])
        for j in jobs.values():
            j.result()
    have = [c for c in codes if (OUT / f"{name(c)}.webp").exists()]
    INDEX.write_text(json.dumps(have, separators=(",", ":")) + "\n")
    print(f"[logo] {len(have)} of {len(codes)}; without: {', '.join(c for c in codes if c not in have)}")


if __name__ == "__main__":
    main()
