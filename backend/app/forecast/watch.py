"""
The part that marks our own homework.

    daily()   07:00 IST            refresh every tracked stock's next results date
    check()   every 30 min, 12:00-23:30 IST
              for stocks within five days of their date, or past it:
                results out      -> score the last forecast sealed before the filing, then forecast the next quarter
                transcript out   -> read it, re-check open promises, seal again

Every step can be repeated safely: outcomes are unique per company and quarter, and an
unchanged forecast is not sealed twice. Runs in the web process's scheduler, so the
backend must stay a single machine (CLAUDE.md).
"""
import threading
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from .. import screener
from . import api, dates, periods as P, seal, sources as S, store
from .facts import Facts

IST = timezone(timedelta(hours=5, minutes=30))
NEAR = 5                   # days before the expected date
TRANSCRIPT_WAIT = 30       # days after results in which a transcript is looked for
_busy = threading.Lock()


def _listing(symbol: str) -> Dict[str, Any]:
    return {"code": symbol.rsplit(".", 1)[0], "symbol": symbol, "market": "IN"}


def _fresh_page(code: str) -> Optional[Dict[str, Any]]:
    screener._PAGE_CACHE.pop(code, None)          # cached for hours; results day needs the live page
    return screener.get_company(code)


def due(row: Dict[str, Any], today: date) -> bool:
    return bool(row.get("next_date")) and today >= date.fromisoformat(row["next_date"]) - timedelta(days=NEAR)


def settle(symbol: str, quarter: str, facts: Facts, filed_at: Optional[str]) -> bool:
    """Score the last forecast sealed before `filed_at`. True when a new outcome was written."""
    if any(o["quarter"] == quarter for o in store.outcomes(symbol)):
        return False
    # With no exchange timestamp, only forecasts sealed before today can count.
    cutoff = filed_at or datetime.now(IST).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc).isoformat()
    rows = store.sealed(symbol, quarter, cutoff.replace("+00:00", "Z"))
    if not rows:
        return False
    result = seal.grade(rows[0]["payload"], facts)
    if result is None:
        return False
    wrote = store.add_outcome({"forecast_id": rows[0]["id"], "symbol": symbol, "quarter": quarter, "filed_at": cutoff, "result": result})
    if wrote:
        print(f"[forecast] scored {symbol} {quarter}: {result['error']}")
    return wrote


def visit(row: Dict[str, Any]) -> str:
    """One tracked stock. Returns what happened, for the log and the tests."""
    symbol, quarter = row["symbol"], row["next_quarter"]
    code, q = symbol.rsplit(".", 1)[0], P.parse(quarter)
    filed = dates.filed_dates(code)
    company = _fresh_page(code)
    if not company:
        return "no page"
    facts = Facts.of(company)
    if facts.latest is None or facts.latest < q:
        return "filed, waiting for the numbers" if q in filed else "not out"
    settle(symbol, quarter, facts, filed.get(q))
    return "rebuilt" if api.work(_listing(symbol)) else "rebuild failed"


def _transcript_due(row: Dict[str, Any], today: date) -> bool:
    """Results are in but their call was not readable when the report was built."""
    latest = P.parse(row["next_quarter"]) - 1
    if (today - P.end_date(latest)).days > 45 + TRANSCRIPT_WAIT:
        return False
    d = store.documents(row["symbol"]).get(f"call-{latest}")
    if d and d["meta"]["read"] and d["meta"]["kind"] == "call":
        return False
    company = _fresh_page(row["symbol"].rsplit(".", 1)[0])
    call = next((c for c in S.list_calls(company or {}) if c["q"] == latest), None)
    return bool(call and call["transcript"])


def check(today: Optional[date] = None) -> List[str]:
    if not store.on() or not _busy.acquire(blocking=False):
        return []
    log = []
    try:
        today = today or datetime.now(IST).date()
        for row in store.tracked():
            try:
                if not row.get("next_quarter"):
                    continue
                if due(row, today):
                    log.append(f"{row['symbol']}: {visit(row)}")
                elif datetime.now(IST).minute < 30 and _transcript_due(row, today):
                    log.append(f"{row['symbol']}: {'transcript read' if api.work(_listing(row['symbol'])) else 'transcript failed'}")
            except Exception as e:
                log.append(f"{row['symbol']}: {type(e).__name__}: {e}")
    except store.StoreError as e:
        log.append(str(e))
    finally:
        _busy.release()
    if log:
        print("[forecast] watch: " + "; ".join(log))
    return log


def daily(today: Optional[date] = None) -> int:
    """Refresh dates. A confirmed notice usually appears a week or two ahead."""
    if not store.on():
        return 0
    n = 0
    today = today or datetime.now(IST).date()
    try:
        rows = store.tracked()
    except store.StoreError as e:
        print(f"[forecast] daily: {e}")
        return 0
    for row in rows:
        try:
            q = P.parse(row["next_quarter"])
            # Nothing is announced more than a few weeks before the quarter ends.
            if q is None or today < P.end_date(q) - timedelta(days=15) or (row["date_status"] == "confirmed" and due(row, today)):
                continue
            rep = store.report(row["symbol"])
            company = _fresh_page(row["symbol"].rsplit(".", 1)[0])
            if not rep or not company:
                continue
            calls = {d["q"]: d["date"] for d in rep["documents"] if d["kind"] != "annual_report"}
            code = row["symbol"].rsplit(".", 1)[0]
            nd = dates.next_results(code, row["symbol"], company, q - 1, dates.filed_dates(code), calls, today)
            if nd != rep["next_results"]:
                store.update_date(row["symbol"], nd, rep)
                api._jobs.pop(row["symbol"], None)
                n += 1
        except Exception as e:
            print(f"[forecast] date for {row['symbol']}: {type(e).__name__}: {e}")
    return n


def catch_up() -> None:
    """After a deploy, look once rather than waiting for the next slot."""
    if store.KEY:
        t = threading.Timer(90, check)
        t.daemon = True
        t.start()
