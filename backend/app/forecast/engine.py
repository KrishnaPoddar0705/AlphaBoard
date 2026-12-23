"""
One stock, start to finish.

    dates      when the next results are due
    read       up to 12 earnings calls and 3 annual reports
    claims     every forward-looking statement by management, quoted (reader.extract)
    review     which are checkable promises, and which repeat each other (check.review)
    evidence   what later documents and filed results say about each (reader.find_evidence, check.rule)
    forecast   promise score -> next quarter's revenue, margin and EBITDA, with a walk-forward backtest
    seal       hash and store it before the results are out

Documents are read one after another and saved as they finish, so a later run only pays
for what is new. All verdicts, scores and forecasts are computed in code.
"""
import hashlib
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional

from .. import screener
from . import check, dates, model, periods as P, promises as PR, reader, score as SC, seal, sources as S, store
from .facts import Facts

VERSION = 1
STEPS = [("dates", "Find the next results date"), ("read", "Read the calls and reports"), ("claims", "Pull out every claim"),
         ("review", "Check which claims are real promises"), ("evidence", "Look for proof in later documents"),
         ("forecast", "Score, backtest and forecast"), ("seal", "Seal the forecast")]
WORKERS = 6


class Progress:
    def __init__(self) -> None:
        self.steps = [{"key": k, "label": l, "status": "pending", "detail": None} for k, l in STEPS]
        self.log: List[Dict[str, Any]] = []            # what actually happened, in order, for the loading screen
        self._lock, self._t0 = threading.Lock(), time.time()

    def note(self, key: str, text: str, quote: Optional[str] = None) -> None:
        with self._lock:
            self.log.append({"n": len(self.log), "at": round(time.time() - self._t0, 1), "step": key, "text": text, "quote": quote})

    def set(self, key: str, status: str, detail: Optional[str] = None) -> None:
        for s in self.steps:
            if s["key"] == key:
                s["status"] = status
                s["detail"] = detail if detail is not None else s["detail"]

    def snapshot(self) -> List[Dict[str, Any]]:
        return [dict(s) for s in self.steps]


def _reader_id() -> str:
    return f"v{reader.VERSION}:{reader.model_name()}"


def _pair_key(p: Dict[str, Any]) -> str:
    """Evidence is looked up again if what the promise says has been re-read differently."""
    return hashlib.sha256(json.dumps([p["id"], p["due"], p["target"], p["scope"]]).encode()).hexdigest()[:16]


def _review_key(claims: List[Dict[str, Any]]) -> str:
    body = json.dumps([[c["doc"], c["quote"], c["due"], c["low"]] for c in claims if c["testable"]])
    return hashlib.sha256(f"{reader.VERSION}:{reader.check_model()}:{body}".encode()).hexdigest()


def run(listing: Dict[str, Any], on_progress: Callable[[List[Dict[str, Any]], List[Dict[str, Any]]], None] = lambda steps, log: None) -> Dict[str, Any]:
    t0, p = time.time(), Progress()
    code, symbol = listing["code"], listing["symbol"]

    def step(key: str, status: str, detail: Optional[str] = None) -> None:
        p.set(key, status, detail)
        on_progress(p.snapshot(), list(p.log))

    def note(key: str, text: str, quote: Optional[str] = None) -> None:
        p.note(key, text, quote)
        on_progress(p.snapshot(), list(p.log))

    step("dates", "running")
    company = screener.get_company(code)
    if not company:
        raise LookupError("Screener has no page for this company, so there is nothing to scan.")
    name, facts = company.get("name") or symbol, Facts.of(company)
    if facts.latest is None:
        raise LookupError("No quarterly results are filed for this company.")
    note("dates", f"Opened {name}'s filings. Results are in up to {P.label(facts.latest)}.")
    filed = dates.filed_dates(code)

    calls = S.list_calls(company)
    if not calls:
        raise LookupError("No earnings calls are filed for this company, so there are no promises to check.")
    cached = {k: v for k, v in store.documents(symbol).items() if v["reader"] == _reader_id()}
    docs: Dict[str, S.Doc] = {}

    def get_doc(kind: str, row: Dict[str, Any]) -> S.Doc:
        key = f"call-{row['q']}" if kind == "call" else f"ar-{row['year']}"
        if key not in docs:
            docs[key] = S.fetch_call(code, row) if kind == "call" else S.fetch_report(row)
        return docs[key]

    todo = [("call", c, f"call-{c['q']}") for c in calls] + \
           [("annual_report", r, f"ar-{r['year']}") for r in S.list_reports(company, min(c["q"] for c in calls))]
    rows: Dict[str, Dict[str, Any]] = {}
    done = {"n": 0}
    title = lambda kind, row: f"{P.label(row['q'])} earnings call" if kind == "call" else f"FY{row['year'] % 100:02d} annual report"
    reports = len(todo) - len(calls)
    note("read", f"Found {len(calls)} earnings calls{f' and {reports} annual reports' if reports else ''}.")

    # 1. Claims, one document at a time per worker.
    step("read", "running", f"0 of {len(todo)}")
    step("claims", "running")

    def read(job) -> None:
        kind, row, key = job
        hit = cached.get(key)
        # A call with no transcript yet is tried again: they are often filed days later.
        link = row.get("transcript") or row.get("ppt") if kind == "call" else row["url"]
        if hit and hit["meta"]["read"] and (hit["meta"]["url"] == link or hit["meta"]["source"] == "Drishti" and not row.get("transcript")):
            rows[key] = hit
            note("claims", f"{title(kind, row)}: read before, {len(hit['claims'])} claims on file.")
        else:
            note("read", f"Downloading the {title(kind, row)}.")
            doc = get_doc(kind, row)
            if doc.pages:
                note("read", f"Reading the {title(kind, row)}, {len(doc.pages)} pages.")
            got = reader.extract(doc, name, symbol) if doc.pages else {"claims": [], "rejected": []}
            rows[key] = {"symbol": symbol, "doc_id": key, "reader": _reader_id(), "meta": doc.meta(), "claims": got["claims"],
                         "rejected": got["rejected"], "evidence": {}}
            if doc.pages:
                store.save_document(rows[key])
                dated = [c for c in got["claims"] if c["testable"]]
                note("claims", f"{title(kind, row)}: {len(got['claims'])} claims, {len(dated)} with a target and a date.", dated[0]["quote"][:180] if dated else None)
            else:
                note("read", f"{title(kind, row)}: could not be read. {doc.error or ''}".strip())
        done["n"] += 1
        step("read", "running", f"{done['n']} of {len(todo)}")

    _each(read, todo)
    metas = sorted((r["meta"] for r in rows.values()), key=lambda m: (-m["q"], m["kind"]))
    raw = [c for r in rows.values() for c in r["claims"]]
    raw.sort(key=lambda c: (c["q"], c["doc"]))
    readable = [m for m in metas if m["read"] and m["kind"] != "annual_report"]
    if not readable:
        raise LookupError("None of this company's call transcripts could be read.")
    step("read", "done", f"{sum(m['read'] for m in metas)} of {len(metas)} read")
    step("claims", "done", f"{len(raw)} claims")

    call_dates = {m["q"]: m["date"] for m in metas if m["kind"] != "annual_report"}
    nxt = dates.next_results(code, symbol, company, facts.latest, filed, call_dates)
    step("dates", "done", nxt["status"])

    # 2. The second opinion on all claims together. Cached on the set of claims.
    step("review", "running")
    rkey, rcache = _review_key(raw), store.documents(symbol).get("review")
    if rcache and rcache["meta"].get("key") == rkey:
        claims = rcache["claims"]
    else:
        note("review", f"Asking three times over which of {sum(c['testable'] for c in raw)} dated claims are real promises.")
        claims, _ = check.review(raw, name, symbol)
        store.save_document({"symbol": symbol, "doc_id": "review", "reader": _reader_id(), "meta": {"key": rkey}, "claims": claims,
                             "rejected": [], "evidence": {}})
    promises = PR.build(claims)
    note("review", f"{len(promises)} separate promises once repeats are joined. {sum(not c['testable'] for c in claims)} claims were too vague to test.")
    step("review", "done", f"{len(promises)} promises")

    # 3. Proof. Only pairs not looked at before are read.
    step("evidence", "running")
    jobs = {(f"call-{c['q']}" if k == "call" else f"ar-{c['year']}"): (k, c) for k, c, _ in todo}
    by_id = {q["id"]: q for q in promises}

    def prove(key: str) -> None:
        row = rows[key]
        if not row["meta"]["read"]:
            return
        need = [q for q in promises if PR.needs_reading(q, row["meta"]["q"]) and _pair_key(q) not in row["evidence"]]
        if not need:
            return
        doc = get_doc(*jobs[key])
        if not doc.pages:
            return
        where = title(*jobs[key])
        note("evidence", f"{where}: looking for news of {len(need)} earlier promises.")
        found = check.rule(check.pairs(reader.find_evidence(doc, need, name, symbol), need, doc.q), name, symbol)
        seen: Dict[str, List[Dict[str, Any]]] = {_pair_key(q): [] for q in need}
        for e in found:
            seen[_pair_key(by_id[e["id"]])].append(e)
        row["evidence"] = {**row["evidence"], **seen}
        store.save_document(row)
        hits = len({e["id"] for e in found})
        note("evidence", f"{where}: news on {hits} of them." if hits else f"{where}: nothing definite.", found[0]["quote"][:180] if found else None)

    _each(prove, list(rows))
    keys = {_pair_key(q): q["id"] for q in promises}
    evidence = [{**e, "id": keys[k]} for r in rows.values() for k, es in r["evidence"].items() if k in keys for e in es]
    step("evidence", "done", f"{len(evidence)} pieces")

    # 4. Everything from here is arithmetic.
    step("forecast", "running")
    latest, last_doc = facts.latest, max(m["q"] for m in readable)
    judged = PR.judge(promises, facts, evidence, latest, last_doc)
    marks = {q["id"]: [] for q in promises}
    for as_of in range(min((q["q"] for q in promises), default=latest) + 1, latest + 1):
        for j in PR.judge(promises, facts, evidence, as_of, last_doc):
            if j["q"] < as_of:
                marks[j["id"]].append({"q": as_of, "status": j["verdict"]["status"]})
    for j in judged:
        j["timeline"] = marks[j["id"]]
    s = SC.score(judged, latest)
    note("forecast", f"{s['resolved']} promises are settled. " + (f"Promise score: {s['score']} out of 100." if s["score"] is not None else "Too few for a score."))
    for j in judged:
        j["weight"] = round(SC.weight(j, latest), 2) if j["verdict"]["status"] in PR.SCORED else None
    bt = model.backtest(facts, promises, evidence, last_doc) if not facts.lender else None
    fc = model.forecast(facts, judged, bt) if bt else None
    if bt:
        note("forecast", f"Replayed {bt['n']} past quarters using only what was known at the time.")
    if fc:
        note("forecast", f"{fc['label']} forecast is ready.")
    step("forecast", "done")

    vague = [c for c in claims if not c["testable"]]
    report = {
        "version": VERSION, "symbol": symbol, "code": code, "name": name, "next_results": nxt,
        "results_through": {"q": latest, "label": P.label(latest), "period": P.period(latest), "basis": facts.basis, "url": facts.url},
        "documents": metas, "score": s, "promises": judged,
        "untestable": [{k: c[k] for k in ("q", "date", "url", "page", "quote", "speaker", "metric_label", "scope", "summary", "untestable_why")}
                       | {"label": P.label(c["q"])} for c in reversed(vague)],
        "counts": {"claims": len(claims), "promises": len(promises), "untestable": len(vague),
                   "rejected": sum(len(r["rejected"]) for r in rows.values())},
        "backtest": {k: v for k, v in bt.items() if k != "errors"} if bt else None,
        "forecast": fc, "no_forecast_why": None if fc else
        "Lenders and insurers get the promise audit only: revenue and EBITDA margin do not describe them." if facts.lender else
        "There are too few filed quarters to forecast from.",
        "generated_by": {"reader": reader.model_name(), "check": reader.check_model()},
        "generated_at": datetime.now(timezone.utc).isoformat(), "duration_s": round(time.time() - t0, 1),
    }
    step("seal", "running")
    report["seal"] = seal.seal(report, filed)
    note("seal", "Forecast sealed." if report["seal"]["sealed"] else f"Not sealed. {report['seal']['reason'] or ''}".strip())
    step("seal", "done" if report["seal"]["sealed"] else "skipped")
    return report


def _each(fn: Callable, items: List[Any]) -> None:
    """Run over a few workers; the first error stops the run after what is in flight."""
    with ThreadPoolExecutor(max_workers=WORKERS, thread_name_prefix="forecast-doc") as ex:
        futures = [ex.submit(fn, i) for i in items]
        try:
            for f in futures:
                f.result()
        except Exception:
            for f in futures:
                f.cancel()
            raise
