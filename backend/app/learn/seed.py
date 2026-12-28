"""
Build Learn maps for a whole index ahead of time, so nobody waits for a first build.

    python -m app.learn.seed build  app/learn/bse500.txt OUT_DIR [--only TCS,INFY] [--workers 2]
    python -m app.learn.seed upload OUT_DIR

The list has one "SYMBOL|Company name" per line. `build` writes one JSON file per company and
skips those already there, so a stopped run carries on where it left off. A map is kept only
when Screener answered: a blocked fetch would otherwise be saved as a map of guesses.
`upload` needs a service-role key (see store.py) and replaces the stored row.
"""
import argparse
import json
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import httpx

from ..screener import BASE
from . import engine, store

GAP = 1.2            # seconds between Screener requests, over all workers: it answers 429 at about two a second
BACKOFF = (30, 120)  # how long every worker pauses after each 429 in a row; one more stops the run
BUSY = (429, 502, 503)
ROUNDS = 3


def _no_nan(o: Any) -> Any:
    from .api import _clean                          # api imports this module for the public list
    return _clean(o)


def read_list(path) -> List[Tuple[str, str]]:
    rows = [l.strip().split("|", 1) for l in Path(path).read_text().splitlines() if l.strip() and not l.startswith("#")]
    return [(r[0].strip(), r[1].strip() if len(r) > 1 else r[0].strip()) for r in rows]


def listing_for(symbol: str, name: str) -> Dict[str, Any]:
    """The same shape resolve.listing returns, so a user's search finds the seeded row."""
    return {"code": symbol, "symbol": f"{symbol}.BO" if symbol.isdigit() else f"{symbol}.NS", "market": "IN", "name": name}


class _Paced:
    """
    httpx.Client.get for a batch run: Screener requests are spaced out, and a refusal is asked
    again after every worker has paused. Without this a refused page or schedule looks like one
    that does not exist, and the map is quietly built from standalone or missing figures.
    A 403 is different: some breakdowns (Other Expenses) are not given to signed-out visitors.
    The map does without, as it does in the app, and the run does not ask for that one again.
    """
    _lock = threading.Lock()
    _next = 0.0
    stopped = False
    closed: set = set()              # breakdowns Screener has said 403 to
    waited = threading.local()       # seconds this worker spent waiting, which are not build time

    def __init__(self, get) -> None:
        self.get = get

    def __call__(self, client: httpx.Client, url: Any, **kw: Any) -> httpx.Response:
        if not str(url).startswith(BASE):
            return self.get(client, url, **kw)
        parent = (kw.get("params") or {}).get("parent")
        if parent in self.closed:
            return httpx.Response(403)
        for wait in (*BACKOFF, None):
            with _Paced._lock:
                at = max(time.time(), _Paced._next)
                _Paced._next = at + GAP
            self._rest(at - time.time())
            res = self.get(client, url, **kw)
            if res.status_code not in BUSY or wait is None:
                break
            print(f"[seed] Screener said {res.status_code}, pausing {wait}s", flush=True)
            with _Paced._lock:
                _Paced._next = max(_Paced._next, time.time() + wait)
        if res.status_code == 403 and parent:
            self.closed.add(parent)
        if res.status_code in BUSY:
            _Paced.stopped = True
            raise RuntimeError(f"Screener kept answering {res.status_code}")
        return res

    def _rest(self, seconds: float) -> None:
        time.sleep(max(0.0, seconds))
        self.waited.s = getattr(self.waited, "s", 0.0) + max(0.0, seconds)


def faults(m: Dict[str, Any]) -> List[str]:
    out = []
    if not m["pnl"]["source_url"]:
        out.append("no filed statements")
    elif any(b["estimated"] for b in m["buckets"]):
        out.append("cost split not filed")
    if not (m.get("stock") or {}).get("history"):
        out.append("no price history")
    if len(m["value_chain"]) < 4 or not m["inputs"]:
        out.append("thin map")
    return out


def _file(out: Path, symbol: str) -> Path:
    return out / (re.sub(r"[^A-Z0-9-]", "_", symbol) + ".json")


def build(rows: List[Tuple[str, str]], out: Path, workers: int) -> Dict[str, List[str]]:
    out.mkdir(parents=True, exist_ok=True)
    problems: Dict[str, List[str]] = {}

    def one(row: Tuple[str, str], last: bool) -> None:
        symbol, name = row
        if _Paced.stopped:                           # it wants us gone: leave, and resume another day
            problems.setdefault(symbol, ["not tried"])
            return
        _Paced.waited.s = 0.0
        try:
            m = _no_nan(engine.run(symbol, listing_for(symbol, name)))
            m["duration_s"] = round(max(1.0, m["duration_s"] - _Paced.waited.s), 1)
            bad = faults(m)
        except Exception as e:                       # one company must not stop the run
            m, bad = None, [f"{type(e).__name__}: {str(e)[:120]}"]
        # Some gaps are real (a new listing has no price history), so the last round accepts
        # them; a map with no filed statements or no value chain is never kept.
        keep = m is not None and (not bad or last and not {"no filed statements", "thin map"} & set(bad))
        if keep:
            _file(out, symbol).write_text(json.dumps({"symbol": m["symbol"], "query": name, "map": m}, ensure_ascii=False))
        problems.pop(symbol, None)
        if bad:
            problems[symbol] = bad
        print(f"[seed] {symbol} {'kept' if keep else 'retry'} {m['duration_s'] if m else '-'}s {'; '.join(bad)}", flush=True)

    for n in range(ROUNDS):
        todo = [r for r in rows if not _file(out, r[0]).exists()]
        if not todo:
            break
        if n and not _Paced.stopped:
            time.sleep(60)
        print(f"[seed] round {n + 1}: {len(todo)} to build", flush=True)
        with ThreadPoolExecutor(max_workers=workers) as ex:
            list(ex.map(lambda r: one(r, n == ROUNDS - 1), todo))
    return problems


def upload(out: Path, batch: int = 10) -> int:
    rows = [json.loads(p.read_text()) for p in sorted(out.glob("*.json"))]
    for k in range(0, len(rows), batch):
        store.save(rows[k:k + batch])
        print(f"[seed] stored {min(k + batch, len(rows))} of {len(rows)}", flush=True)
    return len(rows)


def main(argv: Optional[List[str]] = None) -> None:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build")
    b.add_argument("list"); b.add_argument("out"); b.add_argument("--only"); b.add_argument("--workers", type=int, default=2)
    u = sub.add_parser("upload")
    u.add_argument("out")
    a = ap.parse_args(argv)
    if a.cmd == "upload":
        upload(Path(a.out))
        return
    paced = _Paced(httpx.Client.get)
    httpx.Client.get = lambda client, url, **kw: paced(client, url, **kw)
    rows = read_list(a.list)
    if a.only:
        want = set(a.only.split(","))
        rows = [r for r in rows if r[0] in want]
    problems = build(rows, Path(a.out), a.workers)
    print("[seed] done. " + (json.dumps(problems, indent=1) if problems else "No problems."))


if __name__ == "__main__":
    main()
