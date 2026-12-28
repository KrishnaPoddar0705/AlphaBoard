"""
Fetch one small logo per company on Learn's public list, and host it ourselves.

    python scripts/learn_logos.py WORK_DIR

Website: Wikidata, matched on the exact NSE ticker, in one request; for the rest, the link on the
company's Screener page (paced, and it backs off on 429).
Logo: the site's own touch icon or favicon, else the logo in its page header, else a tiny favicon.
Writes frontend/public/logos/SYMBOL.webp (96 px) and frontend/src/data/learnLogos.json, the
symbols that have one, biggest company first. A company with no usable icon shows its initials.
WORK_DIR remembers the websites, so a second run only looks for what is missing. Needs Pillow,
and rsvg-convert for logos that are SVG.
"""
import html
import io
import json
import os
import re
import shutil
import ssl
import subprocess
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
# Two exchanges, whose own sites the line above rules out, and one whose Screener link is a search page.
SITES = {"544937": "https://www.nseindia.com", "BSE": "https://www.bseindia.com", "JPL": "https://www.jio.com"}
OTHER_LOGO = re.compile(r"linkedin|facebook|twitter|instagram|youtube|whatsapp|footer|partner|client|award|scroll|play-?store|app-?store|smartbuy", re.I)
GAP, SIZE, MAX_BYTES = 8.0, 96, 2_000_000
BACKOFF = (60, 180, 300)      # what a 429 costs; one more after these and the run stops
Image.MAX_IMAGE_PIXELS = 20_000_000


def get(url: str, timeout: int = 12):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
        return r.geturl(), r.read(MAX_BYTES)


def from_wikidata() -> dict:
    """{NSE ticker: official website} for every company Wikidata lists on the NSE."""
    q = "SELECT ?t ?site WHERE { ?c p:P414 ?s ; wdt:P856 ?site . ?s ps:P414 wd:Q638740 ; pq:P249 ?t }"
    try:
        raw = get("https://query.wikidata.org/sparql?format=json&query=" + urllib.parse.quote(q), 60)[1]
        rows = json.loads(raw)["results"]["bindings"]
    except Exception as e:
        print(f"[logo] wikidata: {e}", flush=True)
        return {}
    return {r["t"]["value"].strip().upper(): r["site"]["value"] for r in reversed(rows)}


def website(code: str):
    for wait in (*BACKOFF, None):
        try:
            page = get(f"https://www.screener.in/company/{urllib.parse.quote(code)}/")[1].decode("utf-8", "replace")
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
    for u in re.findall(r'<a href="(https?://[^"]+)"', page):
        if re.search(r"bseindia\.com/stock-share-price|nseindia\.com/get-quotes", u):
            return ""                                  # past the website link: it has none
        if "screener.in" not in u:                    # a search page or a wiki is not the company's site
            return "" if NOT_THEIRS.search(urllib.parse.urlparse(u).netloc) else u
    return ""


def attr(tag: str, key: str) -> str:
    m = re.search(rf'(?<![\w-]){key}\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s>]+))', tag, re.I)
    return html.unescape(next((g for g in m.groups() if g), "")) if m else ""


def candidates(site: str):
    """(icon addresses, header logo addresses), best first. Nothing when the site refuses us."""
    icons, logos, base = [], [], site
    try:
        base, raw = get(site)
        page = raw.decode("utf-8", "replace")
        for tag in re.findall(r"<link\b[^>]*>", page, re.I):
            rel, href = attr(tag, "rel").lower(), attr(tag, "href")
            if "icon" not in rel or not href or href.startswith("data:"):
                continue
            size = max([int(x) for x in re.findall(r"(\d+)x\d+", tag)] or [180 if "apple" in rel or ".svg" in href else 32])
            icons.append((size, urllib.parse.urljoin(base, href)))
        for tag in re.findall(r"<img\b[^>]*>", page, re.I):
            src = next((u for u in (attr(tag, "data-src"), attr(tag, "src")) if u and not u.startswith("data:")), "")
            if src and "logo" in tag.lower() and not OTHER_LOGO.search(tag):
                logos.append(urllib.parse.urljoin(base, src))
    except urllib.error.HTTPError as e:
        if e.code in (401, 403, 429):
            return [], []                              # a no is a no: not from someone else's copy either
    except Exception:
        pass
    ranked = [u for _, u in sorted(icons, key=lambda x: -x[0])][:6]
    ranked += [urllib.parse.urljoin(base, "/apple-touch-icon.png"), urllib.parse.urljoin(base, "/favicon.ico"),
               f"https://www.google.com/s2/favicons?domain={urllib.parse.urlparse(base).netloc}&sz=128"]
    return ranked, list(dict.fromkeys(logos))[:3]


def tidy(raw: bytes):
    if b"<svg" in raw[:3000].lower() and shutil.which("rsvg-convert"):
        raw = subprocess.run(["rsvg-convert", "-w", "384", "--keep-aspect-ratio"], input=raw, capture_output=True, timeout=10, check=True).stdout
    im = Image.open(io.BytesIO(raw))
    if im.format == "ICO":
        im.size = max(im.info.get("sizes") or [im.size])
    im = im.convert("RGBA")
    box = im.getchannel("A").getbbox()
    if not box:
        return None
    im = im.crop(box)
    if max(im.size) < 14:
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


def load(url: str):
    try:
        return tidy(get(url)[1])
    except Exception:
        return None


def shape(im) -> float:
    """How wide the mark is for its height: a long wordmark is unreadable at 24 px."""
    x0, y0, x1, y1 = im.getchannel("A").getbbox()
    return (x1 - x0) / (y1 - y0)


def fetch(symbol: str, site: str) -> bool:
    icons, logos = candidates(site)
    best = None
    for im in map(load, icons):
        if im and (best is None or im.width > best.width):
            best = im
        if best and best.width >= 48:
            break
    if best is None or best.width < 32:
        # Only a tiny icon: the header logo is sharper, unless it is a long wordmark.
        best = next((im for im in map(load, logos) if im and im.width >= 48 and shape(im) <= 3.2), best)
    if best is None:
        return False
    best.save(OUT / f"{name(symbol)}.webp", "WEBP", quality=82, method=6)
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
    known = {**from_wikidata(), **SITES}
    for c in codes:
        if c in SITES or (not sites.get(c) and c in known):
            sites[c] = known[c]
    book.write_text(json.dumps(sites, indent=0))
    with ThreadPoolExecutor(12) as ex:
        jobs = {}
        for c in sorted(codes, key=lambda c: sites.get(c) is None):   # known sites first; the rest are paced
            if sites.get(c) is None:
                time.sleep(GAP)
                sites[c] = website(c)
                book.write_text(json.dumps(sites, indent=0))
            if sites[c] and not (OUT / f"{name(c)}.webp").exists():
                jobs[c] = ex.submit(fetch, c, sites[c])
        for c, j in jobs.items():
            if j.exception():
                print(f"[logo] {c}: {j.exception()}", flush=True)
    have = [c for c in codes if (OUT / f"{name(c)}.webp").exists()]
    INDEX.write_text(json.dumps(have, separators=(",", ":")) + "\n")
    print(f"[logo] {len(have)} of {len(codes)}; without: {', '.join(c for c in codes if c not in have)}")


if __name__ == "__main__":
    main()
