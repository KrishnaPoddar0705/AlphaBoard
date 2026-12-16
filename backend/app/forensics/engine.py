"""
Layers 1 and 7 -- pull every source for one company, run the checklist, and assemble
the report. `run(ticker, sector)` is the whole engine; it does no database I/O, so it
can be tested and re-run freely (persistence lives in api.py).

Sources, pulled in parallel, each recorded in the report with what it returned:
    Screener.in  consolidated + standalone statements, ratios, quarters, shareholding,
                 exchange announcements, credit-rating and annual-report links
    Yahoo        line-item statements (~4 years), profile, 1-year prices
    Drishti      concall analysis (guidance, red flags), announcements, news sentiment
    News         Yahoo Finance + Google News RSS (news.aggregate_news)
"""
import re
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional, Tuple

from . import checks as C
from . import models as M
from . import narrative
from . import patterns as P
from .fin import EvidenceItem, Fin, Table, statements_from_yahoo, table_from_frame, table_from_screener

ENGINE_VERSION = "forensics-1.2"

ESTABLISHED_PRESS = re.compile(
    r"reuters|bloomberg|economic ?times|economictimes|livemint|\bmint\b|business ?standard|business-standard|"
    r"hindu ?business ?line|thehindubusinessline|moneycontrol|financial ?express|cnbc|ndtv ?profit|bqprime|the ?hindu", re.I)


def _timed(name: str, fn: Callable[[], Any]) -> Tuple[str, Any, Optional[str], float]:
    t0 = time.time()
    try:
        out = fn()
        return name, out, None, time.time() - t0
    except Exception as e:  # a broken source is recorded, never fatal
        print(f"[forensics] {name} failed: {e}")
        return name, None, f"{type(e).__name__}: {str(e)[:160]}", time.time() - t0


# ---------------------------------------------------------------------------
# Layer 1 -- ingestion
# ---------------------------------------------------------------------------

def _pull_screener(code: str, basis: str):
    from .. import screener
    return screener.get_company_basis(code, basis)


def _pull_yahoo(symbol: str):
    from ..market import get_ticker_obj
    t = get_ticker_obj(symbol)
    out: Dict[str, Any] = {}
    for attr in ("income_stmt", "balance_sheet", "cashflow"):
        try:
            out[attr] = getattr(t, attr)
        except Exception as e:
            print(f"[forensics] yahoo {attr} failed: {e}")
    try:
        info = t.info or {}
        out["info"] = {k: info.get(k) for k in ("sector", "industry", "marketCap", "longName", "currency")}
    except Exception:
        out["info"] = {}
    try:
        h = t.history(period="1y", interval="1d")
        out["prices"] = {"close": [float(v) for v in h["Close"].dropna()], "volume": [float(v) for v in h["Volume"].fillna(0)]}
    except Exception:
        out["prices"] = None
    return out


def _pull_drishti(kind: str, ids):
    from .. import research_sources as rs
    rs._drishti_status.reason = None
    fn = {"results": lambda: rs.drishti_results(ids, None),
          "concall": lambda: rs.drishti_concall(ids, None), "events": lambda: rs.drishti_events(ids),
          "news": lambda: rs.drishti_news(ids), "guidance": lambda: rs.drishti_guidance_history(ids)}[kind]
    data = fn()
    return {"data": data, "reason": getattr(rs._drishti_status, "reason", None)}


def _pull_news(symbol: str):
    from ..news import aggregate_news
    return aggregate_news(symbol, limit=30)


SOURCE_STEPS = [
    ("screener_consolidated", "Screener.in consolidated statements"),
    ("screener_standalone", "Screener.in standalone statements"),
    ("yahoo", "Yahoo Finance line items, profile and prices"),
    ("drishti_results", "Drishti filed quarterly results"),
    ("drishti_concall", "Drishti concall analysis"),
    ("drishti_guidance", "Drishti guidance history (recent concalls)"),
    ("drishti_events", "Drishti exchange announcements"),
    ("drishti_news", "Drishti news sentiment"),
    ("news", "Yahoo Finance + Google News"),
    ("annual_report", "Annual report: auditor's report, CARO & IFC annexures, notes, governance report"),
]


class Progress:
    """Live state of one run, pushed to the report row so the UI can tick each step.

    emit() gets the whole state; calls are throttled so a run makes ~20 writes, but a
    step's start and finish are never both swallowed (force=True on finishes that matter).
    """

    def __init__(self, emit: Optional[Callable[[Dict[str, Any]], None]] = None):
        self.emit = emit
        self.lock = threading.Lock()
        self.last = 0.0
        self.steps: List[Dict[str, Any]] = (
            [{"key": "resolve", "group": "data", "label": "Identify the listing (NSE / BSE symbol)", "status": "pending"}]
            + [{"key": k, "group": "data", "label": l, "status": "pending"} for k, l in SOURCE_STEPS]
            + [{"key": "normalise", "group": "data", "label": "Normalise statements to one basis and period", "status": "pending"}]
            + [{"key": "patterns", "group": "finish", "label": "Correlate flags into patterns A-G", "status": "pending"},
               {"key": "models", "group": "finish", "label": "Beneish, Altman Z'', Piotroski, DuPont", "status": "pending"},
               {"key": "score", "group": "finish", "label": "Score 0-100 from tested checks", "status": "pending"},
               {"key": "narrative", "group": "finish", "label": "CA-style write-up of the computed results", "status": "pending"}])
        self.checks = [{"id": c.id, "category": c.category, "name": c.name, "status": "pending"} for c in C.REGISTRY]

    def step(self, key: str, status: str, detail: Optional[str] = None, force: bool = False) -> None:
        with self.lock:
            for s in self.steps:
                if s["key"] == key:
                    s["status"] = status
                    if detail is not None:
                        s["detail"] = detail
        self.flush(force)

    def checks_running(self, category: str) -> None:
        with self.lock:
            for c in self.checks:
                if c["category"] == category and c["status"] == "pending":
                    c["status"] = "running"
        self.flush(True)

    def checks_done(self, results: Dict[str, Dict[str, Any]], category: str) -> None:
        with self.lock:
            for c in self.checks:
                if c["category"] == category and c["id"] in results:
                    c["status"] = results[c["id"]]["status"]
        self.flush(True)

    def snapshot(self) -> Dict[str, Any]:
        with self.lock:
            return {"steps": [dict(s) for s in self.steps], "checks": [dict(c) for c in self.checks],
                    "categories": [{"key": k, "label": l} for k, l in C.CATEGORIES]}

    def flush(self, force: bool = False) -> None:
        if not self.emit:
            return
        now = time.time()
        if not force and now - self.last < 0.6:
            return
        self.last = now
        try:
            self.emit(self.snapshot())
        except Exception as e:  # progress is cosmetic; never fail a run on it
            print(f"[forensics] progress emit failed: {e}")


def _screener_has(code: str) -> bool:
    for basis in ("consolidated", "standalone"):
        try:
            if _pull_screener(code, basis):
                return True
        except Exception as e:
            print(f"[forensics] probe screener {code} {basis} failed: {e}")
    return False


def _yahoo_has(symbol: str) -> bool:
    try:
        from ..market import get_ticker_obj
        is_ = get_ticker_obj(symbol).income_stmt
        return is_ is not None and not getattr(is_, "empty", True)
    except Exception:
        return False


MAX_NAME_QUERIES = 6


def resolve_listing(ticker: str, market: Optional[str], company_name: Optional[str],
                    progress: Optional["Progress"] = None) -> Tuple[Dict[str, Any], List[str]]:
    """Each source's own key for this company.

    1. The ticker as typed: Screener page, then Yahoo .NS / .BO / -SM.NS / -SM.BO.
    2. If either is still missing, search by name (company name, the ticker split into
       words, the ticker cut back a letter at a time) on Screener and Yahoo, keeping only
       plausible hits, until a source with statements answers.
    3. A symbol one source confirms is tried on the other (Yahoo's LEAPIND.NS -> Screener
       LEAPIND), so one good search resolves all three. Drishti keys on that symbol.
    Probe fetches are cached, so gather() reuses them.
    """
    from . import resolve as R
    tried: List[str] = []
    note = (lambda m: progress.step("resolve", "running", m)) if progress else (lambda m: None)
    us = R.is_us(ticker, market)
    found: Dict[str, Optional[str]] = {"screener": None, "yahoo": None}

    def try_screener(code: str) -> bool:
        if found["screener"] or us or not code or f"screener:{code}" in tried:
            return bool(found["screener"])
        tried.append(f"screener:{code}")
        note(f"Screener: trying {code}")
        if _screener_has(code):
            found["screener"] = code
        return bool(found["screener"])

    def try_yahoo(sym: str) -> bool:
        if found["yahoo"] or not sym or f"yahoo:{sym}" in tried:
            return bool(found["yahoo"])
        tried.append(f"yahoo:{sym}")
        note(f"Yahoo: trying {sym}")
        if _yahoo_has(sym):
            found["yahoo"] = sym
        return bool(found["yahoo"])

    def cross() -> None:
        # One confirmed symbol is the best guess for the other source.
        if found["screener"] and not found["yahoo"] and not found["screener"].isdigit():
            for y in R.yahoo_candidates(found["screener"], market):
                if try_yahoo(y):
                    break
        if found["yahoo"] and not found["screener"]:
            try_screener(R.clean(found["yahoo"])["base"])

    for code in R.screener_candidates(ticker, company_name, False):
        try_screener(code)
    for y in R.yahoo_candidates(ticker, market):
        if try_yahoo(y):
            break
    cross()

    if not us and not (found["screener"] and found["yahoo"]):
        for q in R.name_queries(ticker, company_name)[:MAX_NAME_QUERIES]:
            note(f"Searching '{q}'")
            if not found["screener"]:
                for code in R.screener_search(q, ticker, company_name):
                    if try_screener(code):
                        break
            if not found["yahoo"]:
                try:
                    hits = R.yahoo_search(q, ticker, company_name)
                except Exception as e:
                    print(f"[forensics] yahoo search {q!r} failed: {e}")
                    hits = []
                for y in hits:
                    if try_yahoo(y):
                        break
            cross()
            if found["screener"] and found["yahoo"]:
                break

    ys = R.yahoo_candidates(ticker, market)
    yahoo = found["yahoo"] or (R.yahoo_candidates(found["screener"], market)[0] if found["screener"] and not found["screener"].isdigit()
                               else ys[0] if ys else R.clean(ticker)["base"])
    ids = R.ids_for(yahoo, found["screener"], ticker, market)
    parts = [f"Screener {found['screener']}" if found["screener"] else "Screener: not found",
             f"Yahoo {found['yahoo']}" if found["yahoo"] else "Yahoo: no statements"]
    ids["via"] = " · ".join(parts) if (found["screener"] or found["yahoo"]) else "unresolved"
    return ids, tried


def gather(ids: Dict[str, Any], progress: Optional[Progress] = None) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    if isinstance(ids, str):  # a bare ticker (tests, scripts)
        from . import resolve as R
        ids = R.candidates(ids, None, None, search=False)[0]
    jobs: Dict[str, Callable[[], Any]] = {
        "yahoo": lambda: _pull_yahoo(ids["yahoo"]),
        "news": lambda: _pull_news(ids["yahoo"]),
    }
    if ids.get("screener"):
        jobs["screener_consolidated"] = lambda: _pull_screener(ids["screener"], "consolidated")
        jobs["screener_standalone"] = lambda: _pull_screener(ids["screener"], "standalone")
    if ids.get("symbol") or ids.get("scrip_code"):
        for kind in ("results", "concall", "events", "news", "guidance"):
            jobs[f"drishti_{kind}"] = (lambda k: lambda: _pull_drishti(k, ids))(kind)
    if progress:
        for key, _ in SOURCE_STEPS:
            if key in LATE_STEPS:
                continue
            if key not in jobs:
                progress.step(key, "skipped", "No listing for this source")
            else:
                progress.step(key, "running")
        progress.flush(True)

    def one(kv):
        out = _timed(kv[0], kv[1])
        if progress:
            name, val, err, sec = out
            ok = val is not None and err is None
            progress.step(name, "done" if ok else "failed", err or (None if ok else "Nothing returned"), force=True)
        return out

    with ThreadPoolExecutor(max_workers=len(jobs), thread_name_prefix="forensics-src") as pool:
        results = list(pool.map(one, jobs.items()))
    raw = {name: out for name, out, _, _ in results}
    log = [{"source": name, "ok": out is not None and err is None, "error": err, "seconds": round(sec, 1)}
           for name, out, err, sec in results]
    return raw, log


# ---------------------------------------------------------------------------
# Layer 2 -- normalisation into Fin
# ---------------------------------------------------------------------------

def build_fin(ticker: str, raw: Dict[str, Any], log: List[Dict[str, Any]], sector_hint: Optional[str],
              ids: Optional[Dict[str, Any]] = None) -> Fin:
    if ids is None:
        from . import resolve as R
        ids = R.candidates(ticker, None, None, search=False)[0]
    fin = Fin(ticker=ticker.upper(), indian=bool(ids["indian"]))
    cons, stand = raw.get("screener_consolidated"), raw.get("screener_standalone")
    primary = cons or stand
    if primary:
        basis = primary.get("basis")
        url = primary.get("url")
        tb = primary.get("tables") or {}
        fin.name = primary.get("name")
        fin.pnl = table_from_screener(tb.get("profit-loss"), url, basis)
        fin.bs = table_from_screener(tb.get("balance-sheet"), url, basis)
        fin.cf = table_from_screener(tb.get("cash-flow"), url, basis)
        fin.ratios = table_from_screener(tb.get("ratios"), url, basis)
        fin.quarters = table_from_screener(tb.get("quarters"), url, basis)
        fin.shareholding = table_from_screener(tb.get("shareholding"), url, basis)
        docs = primary.get("documents") or {}
        fin.credit_ratings = docs.get("credit_ratings") or []
        fin.annual_reports = docs.get("annual_reports") or []
        for a in docs.get("announcements") or []:
            fin.evidence.append(EvidenceItem(a.get("date"), a.get("title") or "", a.get("summary"), _abs_url(a.get("url")),
                                             "BSE/NSE filing (via Screener.in)", "announcement", 1))
        for r in fin.credit_ratings:
            fin.evidence.append(EvidenceItem(None, r.get("title") or "Credit rating", None, r.get("url"),
                                             "Rating agency", "rating", 1))
        if cons and stand:
            fin.standalone_pnl = table_from_screener((stand.get("tables") or {}).get("profit-loss"), stand.get("url"), "Standalone")

    y = raw.get("yahoo") or {}
    yurl = f"https://finance.yahoo.com/quote/{ids['yahoo']}/financials"
    fin.y_is = table_from_frame(y.get("income_stmt"), yurl, fin.indian)
    fin.y_bs = table_from_frame(y.get("balance_sheet"), yurl, fin.indian)
    fin.y_cf = table_from_frame(y.get("cashflow"), yurl, fin.indian)
    info = y.get("info") or {}
    fin.name = fin.name or info.get("longName")
    fin.sector = sector_hint or info.get("sector")
    fin.industry = info.get("industry")
    if info.get("marketCap"):
        fin.market_cap_cr = info["marketCap"] / (1e7 if fin.indian else 1e6)
    fin.prices = y.get("prices")
    if fin.pnl is None:
        # Screener had nothing (SME listing it does not carry, or the scrape failed):
        # run the same checks on Yahoo's line items, mapped to Screener's labels.
        fin.pnl, fin.bs, fin.cf, y_ratios = statements_from_yahoo(fin.y_is, fin.y_bs, fin.y_cf)
        fin.ratios = fin.ratios or y_ratios
    y_entry = next((l for l in log if l["source"] == "yahoo"), None)
    if y_entry is not None and y_entry["ok"] and not (fin.y_is or fin.y_bs or fin.y_cf):
        y_entry["ok"] = False
        y_entry["error"] = y_entry.get("error") or f"No statements for {ids['yahoo']}"

    for kind in ("results", "events", "news", "concall", "guidance"):
        d = (raw.get(f"drishti_{kind}") or {})
        payload = d.get("data")
        entry = next((l for l in log if l["source"] == f"drishti_{kind}"), None)
        if entry is not None and not payload:
            entry["ok"] = False
            entry["error"] = entry.get("error") or d.get("reason") or "No data for this stock"
        if not payload:
            continue
        if kind == "results":
            # Filed quarterly results (year-ago, previous and current quarter). Screener's
            # 12-quarter table wins when present; otherwise these are the quarters on file.
            if fin.quarters is None:
                fin.quarters = quarters_from_drishti(payload)
            for sec in payload.get("sections") or []:
                if sec.get("heading") == "Exceptional items":
                    for b in sec.get("bullets") or []:
                        fin.evidence.append(EvidenceItem(None, b, None, payload.get("source_url"),
                                                         "Exchange filing (Drishti results)", "announcement", 1))
            continue
        if kind == "guidance":
            fin.guidance_history = payload
            continue
        if kind == "concall":
            fin.concall = payload
            for s in payload.get("sections") or []:
                if s.get("heading") in ("Red flags", "Negatives"):
                    for b in s.get("bullets") or []:
                        fin.evidence.append(EvidenceItem(None, b, None, payload.get("source_url"),
                                                         "Drishti concall analysis", "concall", 1))
            continue
        for it in payload.get("items") or []:
            fin.evidence.append(EvidenceItem(
                it.get("date"), it.get("title") or "", it.get("summary"), it.get("url"),
                "Exchange filing (Drishti)" if kind == "events" else f"{it.get('tag') or 'News'} (Drishti)",
                "announcement" if kind == "events" else "news",
                1 if kind == "events" else (2 if ESTABLISHED_PRESS.search(str(it.get("tag") or "")) else 3),
                it.get("sentiment")))

    for a in raw.get("news") or []:
        src = a.get("source") or "News"
        fin.evidence.append(EvidenceItem(a.get("published_at"), a.get("headline") or "",
                                         (a.get("summary") or "")[:400] or None, a.get("source_url"),
                                         src, "news", 2 if ESTABLISHED_PRESS.search(src + " " + (a.get("source_url") or "")) else 3))
    fin.evidence = _dedupe(fin.evidence)
    fin.sources = log
    return fin


_DRISHTI_ROWS = {"Revenue": "Sales", "Operating profit (as filed)": "Operating Profit", "Net profit": "Net Profit",
                 "EPS (\u20b9)": "EPS in Rs"}
_Q_END = {"Q1": ("Jun", -1), "Q2": ("Sep", -1), "Q3": ("Dec", -1), "Q4": ("Mar", 0)}


def _q_to_month(label: str) -> Optional[str]:
    """'Q4 FY26' -> 'Mar 2026', 'Q1 FY27' -> 'Jun 2026' (April-March fiscal year)."""
    m = re.match(r"^(Q[1-4])\s*FY(\d{2})$", (label or "").strip(), re.I)
    if not m:
        return None
    month, bump = _Q_END[m.group(1).upper()]
    return f"{month} {2000 + int(m.group(2)) + bump}"


def quarters_from_drishti(payload: Dict[str, Any]) -> Optional[Table]:
    """Drishti's results table (already in \u20b9 Cr) -> a quarters Table in Screener's labels."""
    t = payload.get("table") or {}
    cols = (t.get("columns") or [])[1:4]
    periods = [_q_to_month(c) for c in cols]
    if len(periods) != 3 or not all(periods):
        return None
    order = sorted(range(3), key=lambda i: (int(periods[i][-4:]), ["Mar", "Jun", "Sep", "Dec"].index(periods[i][:3])))
    rows: Dict[str, List[Optional[float]]] = {}
    for r in t.get("rows") or []:
        name = _DRISHTI_ROWS.get(r[0])
        if name:
            vals = [r[1 + i] if isinstance(r[1 + i], (int, float)) else None for i in order]
            rows[name] = vals
    if "Sales" not in rows:
        return None
    basis = (payload.get("subtitle") or "").split(" \u00b7 ")[0] or None
    return Table([periods[i] for i in order], rows, "Drishti (exchange filing)", basis, "\u20b9 Cr", payload.get("source_url"))


LATE_STEPS = {"annual_report"}   # sources that need another source's output (Screener's document list)

# Which checks each part of the annual report feeds -- for the "missing sources" list.
AR_SECTION_CHECKS = {
    "auditor": ["C60", "C63"], "kam": ["C63"], "caro": ["C61", "C71"], "ifc": ["C62"], "governance": ["C56"],
    "ageing": ["C21"], "inventory": ["C26"], "rpt": ["C51", "C52"], "pnl": ["C36", "C39"], "segment": ["C23"],
}
AR_SECTION_LABEL = {
    "auditor": "Independent auditor's report", "kam": "Key audit matters", "caro": "CARO 2020 annexure",
    "ifc": "Internal financial controls annexure", "governance": "Corporate governance report",
    "ageing": "Trade receivables ageing schedule", "inventory": "Inventories note (write-downs)",
    "rpt": "Related party note (Ind AS 24)", "pnl": "Statement of profit and loss (cost lines)",
    "segment": "Segment note (major customers)",
}


def read_annual_report(fin: Fin, log: List[Dict[str, Any]], progress: Optional[Progress] = None) -> None:
    """Download the latest annual report and parse its auditor's report, annexures, notes and
    governance report into fin.annual. Logged like any other source."""
    from . import annual_report as AR
    t0 = time.time()
    note = (lambda m: progress.step("annual_report", "running", m, force=True)) if progress else (lambda m: None)
    note("Looking for the latest annual report")
    try:
        reports = [{**d, "url": _abs_url(d.get("url"))} for d in fin.annual_reports]
        ar = AR.analyse(reports, note)
    except Exception as e:
        print(f"[forensics] annual report failed: {e}\n{traceback.format_exc()}")
        ar = AR.AnnualReport("", "", error=f"reading failed ({type(e).__name__})")
    parsed: Dict[str, Any] = {}
    if not ar.error:
        parsed = AR.parse_all(ar)
    found = {k: {"page": v.page, "url": f"{ar.url}#page={v.page}"} for k, v in ar.sections.items()}
    fin.annual = {**parsed, "meta": {"title": ar.title or None, "url": ar.url or None, "pages_read": ar.pages_read,
                                     "pages_total": ar.pages_total, "error": ar.error, "sections": found,
                                     "missing": [] if ar.error else ar.missing()}}
    ok = not ar.error and bool(ar.sections)
    detail = (f"{ar.title}: {len(ar.sections)} of {len(AR.SECTIONS)} sections found "
              f"({ar.pages_read} of {ar.pages_total} pages read)" if ok else
              ar.error or "No auditor's report, annexures or notes recognised in the PDF")
    log.append({"source": "annual_report", "ok": ok, "error": None if ok else detail,
                "seconds": round(time.time() - t0, 1), "detail": detail if ok else None})
    if ok:
        fin.evidence.append(EvidenceItem(None, f"{ar.title} (annual report)", None, ar.url, "Company annual report", "annual_report", 1))


def data_gaps(fin: Fin, log: List[Dict[str, Any]], results: Dict[str, Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Every source that failed or a document section that was not found, with the checks it
    left untestable. Shown on every report, not only when the score is withheld."""
    nt = {k for k, r in results.items() if r["status"] == C.NT}
    gaps: List[Dict[str, Any]] = []
    for l in log:
        if l["ok"] or l["source"] == "annual_report":
            continue
        gaps.append({"source": l["source"], "label": SOURCE_LABEL.get(l["source"], l["source"]),
                     "reason": l.get("error") or "Nothing returned", "checks": []})
    meta = (fin.annual or {}).get("meta") or {}
    if meta.get("error") or not meta.get("sections"):
        gaps.append({"source": "annual_report", "label": "Annual report",
                     "reason": meta.get("error") or "No sections recognised in the PDF",
                     "checks": sorted({c for cs in AR_SECTION_CHECKS.values() for c in cs} & nt)})
    else:
        for sec in meta.get("missing") or []:
            gaps.append({"source": f"annual_report:{sec}", "label": AR_SECTION_LABEL.get(sec, sec),
                         "reason": f"Not found in {meta.get('title') or 'the annual report'}",
                         "checks": sorted(set(AR_SECTION_CHECKS.get(sec, [])) & nt)})
    # Checks the parsed report still could not test (section found but unreadable)
    for k, v in (fin.annual or {}).items():
        if k != "meta" and isinstance(v, dict) and v.get("error"):
            gaps.append({"source": f"annual_report:{k}", "label": AR_SECTION_LABEL.get(k, k), "reason": v["error"],
                         "checks": sorted(set(AR_SECTION_CHECKS.get(k, [])) & nt)})
    return gaps


def _abs_url(u: Optional[str]) -> Optional[str]:
    if u and u.startswith("/"):
        return "https://www.screener.in" + u
    return u


def _dedupe(items: List[EvidenceItem]) -> List[EvidenceItem]:
    seen, out = set(), []
    for it in items:
        key = re.sub(r"\W+", "", (it.title or "").lower())[:80]
        if not key or key in seen:
            continue
        seen.add(key)
        out.append(it)
    return out


# ---------------------------------------------------------------------------
# Sector grouping -- decides which checks apply and which guardrails are used
# ---------------------------------------------------------------------------

def sector_group(fin: Fin) -> str:
    text = " ".join(filter(None, [fin.sector, fin.industry])).lower()
    if fin.pnl is not None and fin.pnl.has("Financing Profit", "Financing Margin %"):
        return "financial"
    if re.search(r"\bbank|nbfc|non[- ]bank|financ(e|ial services)|lending|credit services|insurance|housing finance|asset management|capital markets", text):
        return "financial"
    if re.search(r"construct|infra|epc|engineering|capital goods|defen[cs]e|railway", text):
        return "epc"
    if re.search(r"information technology|software|\bit\b|it services|technology services", text):
        return "it"
    if re.search(r"real estate|realty|property", text):
        return "realestate"
    return "default"


# ---------------------------------------------------------------------------
# Layers 3-7
# ---------------------------------------------------------------------------

def run_checks(fin: Fin, group: str, progress: Optional[Progress] = None) -> Dict[str, Dict[str, Any]]:
    ctx = C.Ctx(fin, group)
    results: Dict[str, Dict[str, Any]] = {}
    order = [k for k, _ in C.CATEGORIES]
    for cat in order:
        if progress:
            progress.checks_running(cat)
        for chk in (c for c in C.REGISTRY if c.category == cat):
            _run_one(chk, ctx, fin, group, results)
        if progress:
            progress.checks_done(results, cat)
    for chk in C.REGISTRY:  # any category not in CATEGORIES (defensive)
        if chk.id not in results:
            _run_one(chk, ctx, fin, group, results)
    return results


def _run_one(chk, ctx, fin: Fin, group: str, results: Dict[str, Dict[str, Any]]) -> None:
    base = {"id": chk.id, "category": chk.category, "name": chk.name, "formula": chk.formula}
    if (chk.not_for and group in chk.not_for) or (chk.only_for and group not in chk.only_for):
        results[chk.id] = {**base, **C.res(C.NA, explanation=f"Not meaningful for a {_GROUP_LABEL[group]} business model.")}
        return
    if fin.pnl is None and chk.id not in _NO_STATEMENTS_OK:
        out = C.not_testable("No financial statements could be retrieved for this company.", "Annual financial statements")
    else:
        try:
            out = chk.fn(ctx)
        except Exception as e:
            print(f"[forensics] {chk.id} crashed: {e}\n{traceback.format_exc()}")
            out = C.not_testable(f"The calculation failed on this company's data ({type(e).__name__}).", "Clean statement data")
    results[chk.id] = {**base, **out}


_NO_STATEMENTS_OK = {"C23", "C56", "C61", "C62", "C63", "C71", "C09", "C34", "C35", "C57", "C59", "C60", "C64", "C65", "C67", "C70", "C73", "C75", "C77", "C78",
                     "C79", "C80", "C86", "C87", "C88", "C89", "C90"}
_GROUP_LABEL = {"financial": "lender / insurer", "epc": "EPC / infrastructure", "it": "IT services",
                "realestate": "real estate", "default": "this"}

SEV_RANK = {C.CRITICAL: 4, C.RED: 3, C.AMBER: 2}
CONF_RANK = {"High": 1.0, "Medium": 0.8, "Low": 0.55}


def rank_flags(results: Dict[str, Dict[str, Any]], pats: List[Dict[str, Any]], limit: int = 10) -> List[Dict[str, Any]]:
    in_pattern = {m for p in pats for m in p["members"]}
    flagged = [r for r in results.values() if r["status"] in SEV_RANK]

    def key(r):
        persistent = 0.3 if r.get("trend") == "Deteriorating" else 0
        return (SEV_RANK[r["status"]] * CONF_RANK.get(r.get("confidence") or "Low", 0.55)
                + (0.6 if r["id"] in in_pattern else 0) + persistent + P.WEIGHTS[r["category"]] / 100)
    return sorted(flagged, key=key, reverse=True)[:limit]


def growth_view(results: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    ids = ["C01", "C41", "C45", "C46", "C81", "C83", "C85", "C14"]
    rows = [results[i] for i in ids if i in results and results[i]["status"] not in (C.NT, C.NA)]
    if not rows:
        return {"label": None, "basis": [], "reasoning": "Not enough data to judge growth quality."}
    bad = sum(1 for r in rows if r["status"] in (C.RED, C.CRITICAL))
    amber = sum(1 for r in rows if r["status"] == C.AMBER)
    c01 = results.get("C01", {})
    shrinking = c01.get("value_num") is not None and c01["value_num"] < 0
    if shrinking and bad:
        label = "Deteriorating"
    elif bad >= 2:
        label = "Weak"
    elif bad == 1 or amber >= 3:
        label = "Mixed"
    elif amber:
        label = "Positive but with risks"
    else:
        label = "Strong"
    return {"label": label, "basis": [{"id": r["id"], "name": r["name"], "status": r["status"], "value": r["value"]} for r in rows]}


def run(ticker: str, sector_hint: Optional[str] = None, company_hint: Optional[str] = None,
        market: Optional[str] = None, on_progress: Optional[Callable[[Dict[str, Any]], None]] = None) -> Dict[str, Any]:
    started = datetime.now(timezone.utc)
    progress = Progress(on_progress)
    progress.step("resolve", "running", force=True)
    ids, tried = resolve_listing(ticker, market, company_hint, progress)
    resolved_ok = ids.get("via") != "unresolved"
    progress.step("resolve", "done" if resolved_ok else "failed",
                  ids.get("via") if resolved_ok else
                  f"No listing with statements found (tried {', '.join(tried) or ticker})", force=True)
    raw, log = gather(ids, progress)
    progress.step("normalise", "running")
    fin = build_fin(ticker, raw, log, sector_hint, ids)
    read_annual_report(fin, log, progress)
    # Settle every source step from the final log (build_fin can demote an empty Yahoo pull).
    by_source = {l["source"]: l for l in log}
    for key, _ in SOURCE_STEPS:
        l = by_source.get(key)
        if l is None:
            progress.step(key, "skipped", "Not pulled for this listing")
        else:
            progress.step(key, "done" if l["ok"] else "failed", l.get("error") or l.get("detail") or f"{l['seconds']}s")
    fin.name = fin.name or company_hint
    group = sector_group(fin)
    progress.step("normalise", "done" if fin.pnl is not None else "failed",
                  f"{fin.pnl.n} years from {fin.pnl.source}, {fin.quarters.n if fin.quarters else 0} quarters"
                  f"{' from ' + fin.quarters.source if fin.quarters else ''} ({fin.basis or 'unknown basis'})"
                  if fin.pnl is not None else "No annual statements from any source", force=True)
    results = run_checks(fin, group, progress)
    progress.step("patterns", "running")
    pats = P.detect(results)
    progress.step("patterns", "done", f"{len(pats)} pattern(s) triggered")
    progress.step("score", "running")
    sc = P.score(results)
    progress.step("score", "done", sc["withheld"] or f"{sc['overall']} / 100 ({sc['band']})", force=True)
    top = rank_flags(results, pats)
    ctx = C.Ctx(fin, group)
    progress.step("models", "running")
    models = M.all_models(ctx)
    progress.step("models", "done")
    growth = growth_view(results)
    counts = {s: sum(1 for r in results.values() if r["status"] == s) for s in (C.CRITICAL, C.RED, C.AMBER, C.GREEN, C.NT, C.NA)}

    timeline = sorted([e.as_dict() for e in fin.evidence if e.date and e.kind != "concall"],
                      key=lambda e: str(e["date"]), reverse=True)[:25]
    latest_fy = fin.pnl.periods[-1] if fin.pnl and fin.pnl.periods else None
    latest_q = fin.quarters.periods[-1] if fin.quarters and fin.quarters.periods else None

    report: Dict[str, Any] = {
        "engine_version": ENGINE_VERSION,
        "company": {"ticker": fin.ticker, "name": fin.name, "sector": fin.sector, "industry": fin.industry,
                    "group": group, "group_label": _GROUP_LABEL[group].capitalize() if group != "default" else "General / industrial",
                    "market_cap_cr": None if fin.market_cap_cr is None else round(fin.market_cap_cr),
                    "currency_unit": "₹ Cr" if fin.indian else "millions"},
        "period": {"latest_annual": latest_fy, "latest_quarter": latest_q, "basis": fin.basis,
                   "years_of_history": fin.pnl.n if fin.pnl else 0,
                   "quarters_of_history": fin.quarters.n if fin.quarters else 0},
        "retrieved_at": started.isoformat(),
        "score": sc,
        "counts": counts,
        "patterns": pats,
        "top_flags": [r["id"] for r in top],
        "checks": [results[c.id] for c in C.REGISTRY],
        "categories": [{"key": k, "label": l} for k, l in C.CATEGORIES],
        "models": models,
        "growth": growth,
        "timeline": timeline,
        "sources": log,
        "data_gaps": data_gaps(fin, log, results),
        "annual_report": (fin.annual or {}).get("meta"),
        "listing": {"yahoo": ids["yahoo"], "screener": ids.get("screener"), "via": ids.get("via"), "tried": tried},
        "documents": {"annual_reports": [{**d, "url": _abs_url(d.get("url"))} for d in fin.annual_reports[:5]],
                      "credit_ratings": fin.credit_ratings[:5]},
        "evidence_screened": len(fin.evidence),
        "steps": _steps(fin, results, pats, sc, log),
        "disclaimer": ("Screening and investigative intelligence from public data. Not a statutory audit, an assurance opinion or a "
                       "finding of fraud. Flags mark what to investigate; keyword-screened items mean a source mentions a topic, "
                       "not that it happened."),
    }
    progress.step("narrative", "running", force=True)
    report["narrative"] = narrative.write(report, results)
    progress.step("narrative", "done", force=True)
    report["duration_s"] = round((datetime.now(timezone.utc) - started).total_seconds(), 1)
    return report


SOURCE_LABEL = {
    "screener_consolidated": "Screener (consolidated)", "screener_standalone": "Screener (standalone)",
    "yahoo": "Yahoo Finance", "news": "Yahoo + Google News", "drishti_results": "Drishti results", "drishti_concall": "Drishti concalls",
    "drishti_events": "Drishti filings", "drishti_news": "Drishti news", "drishti_guidance": "Drishti guidance history",
    "annual_report": "Annual report",
}


def _steps(fin: Fin, results, pats, sc, log) -> List[Dict[str, str]]:
    ok = [SOURCE_LABEL.get(l["source"], l["source"]) for l in log if l["ok"]]
    nt = sum(1 for r in results.values() if r["status"] == C.NT)
    na = sum(1 for r in results.values() if r["status"] == C.NA)
    return [
        {"step": "Collect", "detail": f"Pulled {len(ok)} of {len(log)} sources: {', '.join(ok) or 'none'}."},
        {"step": "Normalise", "detail": (f"{fin.pnl.n if fin.pnl else 0} years of {fin.basis or 'no'} statements"
                                         f"{' from ' + fin.pnl.source if fin.pnl else ''} in {fin.pnl.unit if fin.pnl else '₹ Cr'}; "
                                         f"{fin.quarters.n if fin.quarters else 0} quarters{' from ' + fin.quarters.source if fin.quarters else ''}; "
                                         f"{fin.y_bs.n if fin.y_bs else 0} years of line items; {len(fin.evidence)} filings, concall notes and articles.")},
        {"step": "Calculate", "detail": f"{len(results) - nt - na} checks computed deterministically; {nt} not testable, {na} not applicable."},
        {"step": "Detect anomalies", "detail": "Each metric compared with its own 3/5/10-year history and sector guardrails."},
        {"step": "Correlate", "detail": f"{len(pats)} of {len(P.PATTERNS)} red-flag patterns triggered."},
        {"step": "Score", "detail": f"Risk {sc['overall'] if sc['overall'] is not None else 'n/a'} / 100 on {sc['coverage_pct']}% evidence coverage."},
        {"step": "Interpret", "detail": "CA-style commentary written only from the computed results and retrieved evidence."},
    ]
