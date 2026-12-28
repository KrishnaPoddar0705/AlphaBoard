"""Offline tests for stored Learn maps: the public routes, stale maps and the seed's checks."""
import json
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException

from app.learn import api, engine, seed

LISTING = {"code": "TCS", "symbol": "TCS.NS", "market": "IN"}


def _map(days_old=0, url="https://screener.in/x", **kw):
    at = datetime.now(timezone.utc) - timedelta(days=days_old)
    return {"version": engine.VERSION, "symbol": "TCS.NS", "generated_at": at.isoformat(), "duration_s": 12.0,
            "pnl": {"source_url": url}, "buckets": [{"estimated": False}], "stock": {"history": [[1, 2.0]]},
            "value_chain": [1, 2, 3, 4], "inputs": [{}], **kw}


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    api._jobs.clear(); api._refreshing.clear(); api._index.update(at=0.0, rows=[])
    monkeypatch.setattr(api.resolve, "listing", lambda q: dict(LISTING))

    class Now:                                      # run background work at once
        def submit(self, fn, *a):
            fn(*a)
    monkeypatch.setattr(api, "_pool", Now())


def test_stale_map_is_served_at_once_and_replaced_behind(monkeypatch):
    old, new, saved = _map(30), _map(0), []
    monkeypatch.setattr(api, "_load", lambda s, t: old)
    monkeypatch.setattr(api.engine, "run", lambda q, l: new)
    monkeypatch.setattr(api, "_store", lambda *a: saved.append(a[2]))
    out = api.start("tcs", "tok", "u")
    assert out["status"] == "ready" and out["map"] is old
    assert saved == [new] and not api._refreshing


def test_refresh_never_swaps_filed_figures_for_guesses(monkeypatch):
    saved = []
    monkeypatch.setattr(api, "_load", lambda s, t: _map(30))
    monkeypatch.setattr(api.engine, "run", lambda q, l: _map(0, url=None))
    monkeypatch.setattr(api, "_store", lambda *a: saved.append(a))
    api.start("tcs", "tok", "u")
    assert saved == []


def test_fresh_map_starts_nothing(monkeypatch):
    monkeypatch.setattr(api, "_load", lambda s, t: _map(1))
    monkeypatch.setattr(api.engine, "run", lambda *a, **k: pytest.fail("built"))
    assert api.start("tcs", "tok", "u")["status"] == "ready"


def test_public_map_never_builds(monkeypatch):
    monkeypatch.setattr(api.store, "load", lambda s: None)
    monkeypatch.setattr(api.engine, "run", lambda *a, **k: pytest.fail("built"))
    with pytest.raises(HTTPException) as e:
        api.public_map("NOPE.NS")
    assert e.value.status_code == 404


def test_public_index_keeps_the_last_good_list(monkeypatch):
    monkeypatch.setattr(api.store, "index", lambda: [{"symbol": "TCS.NS"}])
    assert len(api.public_index()) == 1
    api._index["at"] = 0.0
    monkeypatch.setattr(api.store, "index", lambda: None)
    assert len(api.public_index()) == 1


def test_seed_retries_a_blocked_page_and_never_keeps_guesses(monkeypatch, tmp_path):
    monkeypatch.setattr(seed.time, "sleep", lambda s: None)
    calls = []
    def run(symbol, listing):
        calls.append(symbol)
        return _map(url=None if symbol == "BLOCKED" or calls.count("LATE") < 2 and symbol == "LATE" else "u")
    monkeypatch.setattr(seed.engine, "run", run)
    problems = seed.build([("OK", "Ok"), ("LATE", "Late"), ("BLOCKED", "Blocked")], tmp_path, 1)
    assert sorted(p.stem for p in tmp_path.glob("*.json")) == ["LATE", "OK"]
    assert problems == {"BLOCKED": ["no filed statements"]}
    assert calls.count("OK") == 1 and calls.count("BLOCKED") == seed.ROUNDS


def test_seed_accepts_a_new_listing_without_prices_last(monkeypatch, tmp_path):
    monkeypatch.setattr(seed.time, "sleep", lambda s: None)
    monkeypatch.setattr(seed.engine, "run", lambda s, l: _map(stock={"history": None}))
    seed.build([("NEW", "New Co")], tmp_path, 1)
    assert json.loads((tmp_path / "NEW.json").read_text())["query"] == "New Co"


def test_public_pages_do_not_reveal_what_users_looked_up(monkeypatch):
    monkeypatch.setattr(api.store, "index", lambda: [{"symbol": "TCS.NS"}, {"symbol": "APLD"}, {"symbol": "VMARCIND.NS"}])
    monkeypatch.setattr(api.store, "load", lambda s: _map())
    assert [r["symbol"] for r in api.public_index()] == ["TCS.NS"]
    assert api.public_map("TCS.NS")
    with pytest.raises(HTTPException):
        api.public_map("APLD")


def test_seed_symbols_match_what_a_search_resolves_to():
    rows = seed.read_list(api.BSE500)
    assert len(rows) == 496 and ("M&M", "Mahindra & Mahindra") in rows
    assert seed.listing_for("M&M", "x")["symbol"] == "M&M.NS" and seed.listing_for("544317", "x")["symbol"] == "544317.BO"


class _Res:
    def __init__(self, code):
        self.status_code = code


def _paced(monkeypatch, codes):
    clock = [1000.0]
    monkeypatch.setattr(seed.time, "time", lambda: clock[0])
    monkeypatch.setattr(seed.time, "sleep", lambda s: clock.__setitem__(0, clock[0] + s))
    monkeypatch.setattr(seed._Paced, "_next", 0.0)
    monkeypatch.setattr(seed._Paced, "stopped", False)
    monkeypatch.setattr(seed._Paced, "closed", set())
    asked, left = [], iter(codes)
    def get(client, url, **kw):
        asked.append(clock[0])
        return _Res(next(left))
    return seed._Paced(get), asked


def test_seed_asks_again_only_when_screener_refuses(monkeypatch):
    get, asked = _paced(monkeypatch, [429, 429, 200, 404])
    assert get(None, seed.BASE + "/a").status_code == 200
    assert [b - a for a, b in zip(asked, asked[1:])] == [30, 120]
    assert get(None, seed.BASE + "/b").status_code == 404 and len(asked) == 4


def test_seed_leaves_when_screener_keeps_refusing(monkeypatch, tmp_path):
    get, _ = _paced(monkeypatch, [429] * 3)
    with pytest.raises(RuntimeError):
        get(None, seed.BASE + "/a")
    monkeypatch.setattr(seed.engine, "run", lambda *a: pytest.fail("went on"))
    assert seed.build([("TCS", "Tcs")], tmp_path, 1) == {"TCS": ["not tried"]}


def test_seed_takes_no_for_an_answer(monkeypatch):
    get, asked = _paced(monkeypatch, [403, 200])
    other, material = {"parent": "Other Expenses %"}, {"parent": "Material Cost %"}
    assert [get(None, seed.BASE + "/s", params=p).status_code for p in (other, other, material)] == [403, 403, 200]
    assert len(asked) == 2
