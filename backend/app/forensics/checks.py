"""
Layers 3-4 -- the 90-point checklist. Each check is a deterministic function over one
company's normalised data (`Ctx`) that returns a status with the calculation behind it.

Conventions every check follows:

* Inputs for one formula come from one source and basis: Screener's (consolidated
  first) statements for the long history, or Yahoo's line items for detail Screener
  does not carry. The result names which.
* A missing input is NOT_TESTABLE with the data that would be needed -- never GREEN.
* A metric that does not apply to the business model (inventory days for a bank) is
  NOT_APPLICABLE.
* Benchmarks are the company's own history (3/5/10 years) plus sector guardrails. Peer
  quartiles need a peer dataset that is not wired in yet; checks say so in `benchmark`.
* Proxy tests (an indirect screen, e.g. channel stuffing from Q4 share + DSO + CFO) set
  `proxy` and say what they cannot see.
"""
import statistics
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Sequence

from . import calc
from .calc import Num, div, pct, growth, cagr, avg, latest, trend
from .fin import Fin, Table, at
from . import textscan

GREEN, AMBER, RED, CRITICAL = "GREEN", "AMBER", "RED", "CRITICAL"
NT, NA = "NOT_TESTABLE", "NOT_APPLICABLE"

CATEGORIES = [
    ("revenue", "Revenue quality & earnings manipulation"),
    ("cash", "Cash flow & profit quality"),
    ("wc", "Receivables, inventory & working capital"),
    ("debt", "Debt, liquidity & solvency"),
    ("margins", "Margins, costs & efficiency"),
    ("capital", "Capital allocation & asset quality"),
    ("governance", "Promoters, related parties & governance"),
    ("audit", "Auditors, accounting & disclosure"),
    ("tax", "Taxation & statutory compliance"),
    ("ownership", "Shareholding, dilution & market signals"),
    ("growth", "Growth quality & sustainability"),
    ("external", "News & early-warning signals"),
    ("sector", "Sector-specific template"),
]

DEFAULT_SEVERITY = {GREEN: None, AMBER: "Moderate", RED: "High", CRITICAL: "Critical", NT: None, NA: None}


@dataclass
class Check:
    id: str
    category: str
    name: str
    formula: str
    fn: Callable[["Ctx"], Dict[str, Any]]
    not_for: Sequence[str] = ()       # sector groups where the check does not apply
    only_for: Sequence[str] = ()      # sector groups the check is limited to


REGISTRY: List[Check] = []


def check(id: str, category: str, name: str, formula: str, not_for: Sequence[str] = (), only_for: Sequence[str] = ()):
    def deco(fn):
        REGISTRY.append(Check(id, category, name, formula, fn, tuple(not_for), tuple(only_for)))
        return fn
    return deco


def res(status: str, *, value: Optional[str] = None, previous: Optional[str] = None,
        trend_: Optional[str] = None, benchmark: Optional[str] = None,
        series: Optional[Dict[str, Any]] = None, inputs: Optional[List[Dict[str, Any]]] = None,
        explanation: str = "", confidence: Optional[str] = "High", severity: Optional[str] = None,
        proxy: bool = False, evidence: Optional[List[Dict[str, Any]]] = None,
        data_needed: Optional[str] = None, source: Optional[Dict[str, Any]] = None,
        value_num: Num = None) -> Dict[str, Any]:
    if status in (NT, NA):
        confidence = None
    return {
        "status": status, "value": value, "value_num": value_num, "previous": previous,
        "trend": trend_, "benchmark": benchmark, "series": series, "inputs": inputs or [],
        "explanation": explanation, "confidence": confidence,
        "severity": severity if severity is not None else DEFAULT_SEVERITY.get(status),
        "proxy": proxy, "evidence": evidence or [], "data_needed": data_needed, "source": source,
    }


def not_testable(why: str, needed: str) -> Dict[str, Any]:
    return res(NT, explanation=why, data_needed=needed)


def worst(*statuses: str) -> str:
    order = [GREEN, AMBER, RED, CRITICAL]
    present = [s for s in statuses if s in order]
    return max(present, key=order.index) if present else GREEN


def _sentence(notes: List[str], tail: str = ".") -> str:
    text = "; ".join(notes)
    return (text[:1].upper() + text[1:] + tail) if text else ""


def f(v: Num, unit: str = "", digits: int = 1) -> str:
    if v is None:
        return "n/a"
    return f"{v:,.{digits}f}{unit}"


# ---------------------------------------------------------------------------
# Context: the normalised data plus the handful of derived series most checks use
# ---------------------------------------------------------------------------


class Ctx:
    def __init__(self, fin: Fin, group: str):
        self.fin = fin
        self.group = group               # default | financial | epc | it | realestate
        self.P: List[str] = fin.pnl.periods if fin.pnl else []
        self.corpus = fin.evidence

    # Screener, aligned to the P&L's periods ------------------------------------
    def s(self, table: Optional[Table], *names: str) -> List[Num]:
        if table is None:
            return [None] * len(self.P)
        return [at(table, names, p) for p in self.P]

    def pnl(self, *names): return self.s(self.fin.pnl, *names)
    def bs(self, *names): return self.s(self.fin.bs, *names)
    def cf(self, *names): return self.s(self.fin.cf, *names)
    def ratio(self, *names): return self.s(self.fin.ratios, *names)

    @property
    def sales(self): return self.pnl("Sales", "Revenue")
    @property
    def op(self): return self.pnl("Operating Profit", "Financing Profit")
    @property
    def other_income(self): return self.pnl("Other Income")
    @property
    def interest(self): return self.pnl("Interest")
    @property
    def dep(self): return self.pnl("Depreciation")
    @property
    def pbt(self): return self.pnl("Profit before tax")
    @property
    def pat(self): return self.pnl("Net Profit")
    @property
    def cfo(self): return self.cf("Cash from Operating Activity")
    @property
    def total_assets(self): return self.bs("Total Assets", "Total")

    @property
    def equity(self) -> List[Num]:
        return [None if a is None or b is None else a + b
                for a, b in zip(self.bs("Equity Capital"), self.bs("Reserves"))]

    @property
    def borrowings(self): return self.bs("Borrowings", "Borrowing")

    @property
    def ebit(self) -> List[Num]:
        """PBT + finance cost (so it includes other income -- the cover the lender sees)."""
        return [None if a is None or b is None else a + b for a, b in zip(self.pbt, self.interest)]

    def series(self, values: Sequence[Num], unit: str, label: Optional[str] = None,
               periods: Optional[List[str]] = None) -> Optional[Dict[str, Any]]:
        periods = periods or self.P
        pts = [(p, round(v, 2) if v is not None else None) for p, v in zip(periods, values)]
        if sum(1 for _, v in pts if v is not None) < 2:
            return None
        return {"periods": [p for p, _ in pts], "values": [v for _, v in pts], "unit": unit, "label": label}

    def src(self, which: str = "screener") -> Optional[Dict[str, Any]]:
        t = {"screener": self.fin.pnl, "ratios": self.fin.ratios, "quarters": self.fin.quarters,
             "shareholding": self.fin.shareholding, "yahoo": self.fin.y_bs or self.fin.y_is,
             "standalone": self.fin.standalone_pnl}.get(which)
        if t is None:
            return None
        return {"name": t.source, "url": t.url, "basis": t.basis, "unit": t.unit}

    # Yahoo, aligned to its own periods -----------------------------------------
    def yahoo_ok(self) -> bool:
        return bool(self.fin.y_is and self.fin.y_bs)

    def ypair(self, t: Optional[Table], names: Sequence[str]) -> List[Num]:
        if t is None:
            return []
        s = t.get(*names)
        return list(s) if s else [None] * t.n

    # Parsed annual report ------------------------------------------------------
    def ar(self, section: str) -> Optional[Dict[str, Any]]:
        d = (self.fin.annual or {}).get(section)
        return d if isinstance(d, dict) and not d.get("error") else None

    def ar_src(self, section: str) -> Optional[Dict[str, Any]]:
        meta = (self.fin.annual or {}).get("meta") or {}
        hit = (meta.get("sections") or {}).get(section)
        if not hit:
            return None
        return {"name": f"{meta.get('title') or 'Annual report'}, p. {hit['page']}", "url": hit["url"],
                "basis": "Standalone, as printed in the annual report", "unit": "₹ Cr"}

    def ar_gap(self, section: str, needed: str) -> Dict[str, Any]:
        """NOT_TESTABLE naming exactly why the annual report could not supply this."""
        meta = (self.fin.annual or {}).get("meta")
        d = (self.fin.annual or {}).get(section)
        if meta is None:
            why = "The annual report was not read in this run."
        elif meta.get("error"):
            why = f"Annual report unavailable: {meta['error']}."
        elif isinstance(d, dict) and d.get("error"):
            why = f"Found in {meta.get('title')} (p. {(meta.get('sections') or {}).get(section, {}).get('page', '?')}), but {d['error']}."
        else:
            why = f"{meta.get('title') or 'The annual report'} was read ({meta.get('pages_read')} pages) but this section was not found."
        return not_testable(why, needed)

    def evidence_for(self, check_id: str) -> tuple:
        hits = textscan.scan(check_id, self.corpus)
        return hits, [h.item.as_dict() for h in hits[:6]]


def yoy(series: Sequence[Num]) -> List[Num]:
    return [None] + [growth(series[i], series[i - 1]) for i in range(1, len(series))]


def years_back(series: Sequence[Num], n: int) -> tuple:
    """(value n periods before the last non-None, the last non-None)."""
    idx = [i for i, v in enumerate(series) if v is not None]
    if len(idx) < n + 1:
        return None, None
    return series[idx[-1 - n]], series[idx[-1]]


def median(values: Sequence[Num]) -> Num:
    vals = [v for v in values if v is not None]
    return statistics.median(vals) if vals else None


# ---------------------------------------------------------------------------
# Thresholds that move with the business model
# ---------------------------------------------------------------------------

DSO_CEILING = {"default": 120, "epc": 220, "it": 110, "realestate": 240}
INV_DAYS_CEILING = {"default": 150, "epc": 200, "realestate": 1500, "it": 60}


# =============================================================================
# CATEGORY 1 -- Revenue quality and earnings manipulation
# =============================================================================


@check("C01", "revenue", "Revenue growth consistency", "CAGR = (Sales_t / Sales_t-n)^(1/n) - 1, n = 3, 5, 10; YoY volatility = stdev(YoY %)")
def c01(x: Ctx):
    s = x.sales
    vals = [v for v in s if v is not None]
    if len(vals) < 4:
        return not_testable("Fewer than four years of revenue.", "At least 4 annual revenue figures")
    c3 = cagr(*years_back(s, 3), 3)
    c5 = cagr(*years_back(s, 5), 5) if len(vals) > 5 else None
    c10 = cagr(*years_back(s, 10), 10) if len(vals) > 10 else None
    g = yoy(s)
    last_g = latest(g)[0]
    vol = calc.stdev([v for v in g[-6:] if v is not None])
    status, notes = GREEN, []
    if c3 is not None and c3 < -10:
        status = RED; notes.append(f"revenue has shrunk {f(-c3, '%')} a year over 3 years")
    elif c3 is not None and c3 < 0:
        status = AMBER; notes.append("3-year revenue CAGR is negative")
    base = c5 if c5 is not None else c3
    if last_g is not None and base is not None and last_g > 25 and last_g > 2 * max(base, 5):
        status = worst(status, AMBER); notes.append(f"latest YoY growth of {f(last_g, '%')} is more than twice the {('5' if c5 is not None else '3')}-year CAGR -- explain what changed")
    if vol is not None and vol > 25:
        status = worst(status, AMBER); notes.append(f"growth is erratic (YoY stdev {f(vol, ' pp')})")
    return res(status, value=f"3Y {f(c3, '%')} · 5Y {f(c5, '%')} · 10Y {f(c10, '%')}", value_num=c3,
               previous=f"Latest YoY {f(last_g, '%')}", trend_=trend(s, True),
               benchmark="Own history (peer growth not wired)", series=x.series(s, "₹ Cr", "Sales"),
               inputs=[{"label": "YoY growth (last 6)", "value": ", ".join(f(v, "%") for v in g[-6:])}],
               explanation=_sentence(notes) if notes else "Growth has been steady relative to the company's own record.",
               source=x.src())


def _fy_quarters(q: Table) -> Dict[str, List[Num]]:
    """{'Mar 2026': [Jun, Sep, Dec, Mar]} for fiscal years (Apr-Mar) with all four quarters."""
    sales = q.get("Sales", "Revenue")
    if not sales:
        return {}
    by = dict(zip(q.periods, sales))
    out = {}
    for p in q.periods:
        if not p.startswith("Mar "):
            continue
        y = int(p[-4:])
        keys = [f"Jun {y-1}", f"Sep {y-1}", f"Dec {y-1}", p]
        vals = [by.get(k) for k in keys]
        if all(v is not None and v > 0 for v in vals):
            out[p] = vals
    return out


@check("C02", "revenue", "Q4 revenue concentration", "Q4 share = Q4 sales / sum of the fiscal year's four quarters")
def c02(x: Ctx):
    q = x.fin.quarters
    if q is None:
        return not_testable("No quarterly results.", "At least one complete fiscal year of quarterly sales")
    fys = _fy_quarters(q)
    if not fys:
        return not_testable("No fiscal year with all four quarters (or the company does not use an April-March year).",
                            "Four consecutive quarters ending in March")
    shares = {fy: v[3] / sum(v) * 100 for fy, v in fys.items()}
    fy_list = list(shares)
    now = shares[fy_list[-1]]
    hist = [shares[k] for k in fy_list[:-1]]
    hmean = calc.mean(hist)
    status = GREEN
    expl = f"Q4 was {f(now, '%')} of FY revenue (an even year is 25%)."
    if now > 30 and (hmean is None or now > hmean + 4):
        status = AMBER
        expl += " Year-end sales are unusually concentrated; check whether receivables rose with them (see C19/C20)."
    if hmean is not None:
        expl += f" Earlier years averaged {f(hmean, '%')}."
    return res(status, value=f(now, "%"), value_num=now, previous=f(hist[-1], "%") if hist else None,
               benchmark="Own history; 25% = no seasonality", trend_=trend(list(shares.values()), False, window=1) if len(shares) > 1 else None,
               series={"periods": fy_list, "values": [round(v, 1) for v in shares.values()], "unit": "%", "label": "Q4 share"},
               explanation=expl, source=x.src("quarters"))


@check("C03", "revenue", "Segment revenue mix", "Segment revenue / total; growth by segment")
def c03(x: Ctx):
    return not_testable("Segment tables sit in the annual report notes, which are not parsed yet.",
                        "Segment reporting note (Ind AS 108) from the annual report")


@check("C04", "revenue", "Customer concentration", "Top customer(s) revenue / total revenue")
def c04(x: Ctx):
    return not_testable("Customer concentration is disclosed (when at all) in the annual report / DRHP narrative.",
                        "Top-customer disclosure from the annual report or offer document")


@check("C05", "revenue", "Customer advances & deferred revenue", "Customer advances (contract liabilities) / revenue")
def c05(x: Ctx):
    if not x.fin.y_bs or not x.fin.y_is:
        return not_testable("No line-item balance sheet.", "Contract liabilities / customer advances")
    adv = x.ypair(x.fin.y_bs, ["Current Deferred Revenue", "Current Deferred Liabilities"])
    rev = x.ypair(x.fin.y_is, ["Total Revenue", "Operating Revenue"])
    per = [p for p in x.fin.y_bs.periods if p in x.fin.y_is.periods]
    vals = [pct(at(x.fin.y_bs, ["Current Deferred Revenue", "Current Deferred Liabilities"], p),
                at(x.fin.y_is, ["Total Revenue", "Operating Revenue"], p), True) for p in per]
    if not any(v is not None for v in vals) or not any(a is not None for a in adv) or not any(r is not None for r in rev):
        return not_testable("Customer advances are not broken out for this company.", "Contract liabilities note")
    now, prev = latest(vals)
    rev_g = growth(*reversed(years_back([at(x.fin.y_is, ["Total Revenue"], p) for p in per], 1))) if len(per) > 1 else None
    status = AMBER if (now is not None and prev is not None and now < prev * 0.7 and (rev_g or 0) > 10) else GREEN
    return res(status, value=f(now, "% of revenue"), value_num=now, previous=f(prev, "%"),
               series=x.series(vals, "%", "Advances / revenue", per), trend_=trend(vals, True, window=1),
               explanation=("Advances fell sharply while revenue grew -- growth is less pre-funded by customers than before."
                            if status == AMBER else "Customer advances move in line with revenue."),
               source=x.src("yahoo"))


@check("C06", "revenue", "Unbilled revenue & contract assets", "Unbilled revenue (contract assets) / revenue")
def c06(x: Ctx):
    return not_testable("Contract assets are inside 'other current assets' in the summary statements.",
                        "Contract assets / unbilled revenue note")


@check("C07", "revenue", "Sales returns, rebates & credit notes", "Returns + rebates + credit notes / gross revenue")
def c07(x: Ctx):
    return not_testable("Gross-to-net revenue reconciliation is not in the summary statements.",
                        "Revenue note with gross sales, discounts and returns")


@check("C08", "revenue", "Revenue vs physical activity", "Revenue growth vs volume / units / capacity utilisation growth")
def c08(x: Ctx):
    return not_testable("Operating volumes are not available as structured data.",
                        "Volume, units or utilisation from investor presentations")


@check("C09", "revenue", "Revenue recognition policy risk", "Screen of filings, concall notes and news for revenue-recognition and policy changes")
def c09(x: Ctx):
    hits, ev = x.evidence_for("C09")
    status, conf, note = textscan.classify(hits, len(x.corpus))
    if status == NT:
        return not_testable(note, "Annual report accounting policies (Ind AS 115)")
    return res(status, value=f"{len(hits)} mention(s)", confidence=conf, proxy=True, evidence=ev,
               explanation=note or "Items mention revenue recognition or a policy change -- read them against the Ind AS 115 note.")


@check("C10", "revenue", "Channel stuffing & cut-off risk (indirect)", "Signals: Q4 share up YoY · debtor days up >10% YoY · 3Y CFO/PAT < 0.7")
def c10(x: Ctx):
    signals, seen = [], 0
    q = x.fin.quarters
    fys = _fy_quarters(q) if q else {}
    if len(fys) >= 2:
        seen += 1
        k = list(fys)
        a, b = fys[k[-2]], fys[k[-1]]
        if b[3] / sum(b) > a[3] / sum(a) + 0.02:
            signals.append("Q4 share of revenue rose")
    dso = x.ratio("Debtor Days")
    d_now, d_prev = latest(dso)
    if d_now is not None and d_prev is not None:
        seen += 1
        if d_prev > 0 and d_now > d_prev * 1.1:
            signals.append(f"debtor days rose {f(d_prev, '', 0)} → {f(d_now, '', 0)}")
    cp = calc.rolling_ratio(x.cfo, x.pat, 3)
    if cp is not None:
        seen += 1
        if cp < 0.7:
            signals.append(f"3Y CFO/PAT {f(cp, 'x', 2)}")
    if seen < 2:
        return not_testable("Too few of the three signals could be computed.", "Quarterly sales, debtor days and cash flow")
    status = RED if len(signals) == 3 else AMBER if len(signals) == 2 else GREEN
    return res(status, value=f"{len(signals)} of {seen} signals", value_num=len(signals), proxy=True,
               confidence="Medium" if status != GREEN else "Medium",
               inputs=[{"label": "Signals present", "value": "; ".join(signals) or "none"}],
               explanation=("Year-end revenue, slower collections and weak cash conversion together are the classic channel-stuffing "
                            "signature. This is an indirect screen: it cannot see distributor stock or post-year-end returns."
                            if status != GREEN else "The indirect signals of year-end sales pushing do not line up."),
               source=x.src())


# =============================================================================
# CATEGORY 2 -- Cash flow and profit quality
# =============================================================================


@check("C11", "cash", "Cumulative CFO / PAT", "Σ CFO / Σ PAT over 3 and 5 years")
def c11(x: Ctx):
    c3 = calc.rolling_ratio(x.cfo, x.pat, 3)
    c5 = calc.rolling_ratio(x.cfo, x.pat, 5)
    pat3 = calc.total(calc.last_n(x.pat, 3))
    if pat3 is not None and pat3 <= 0:
        return res(AMBER, value="Losses", confidence="High",
                   explanation="Cumulative 3-year profit is not positive, so CFO/PAT has no meaning; see cash flow and coverage checks.",
                   source=x.src())
    if c3 is None:
        return not_testable("Cash flow or profit missing for the last 3 years.", "3 years of CFO and PAT")
    yearly = [div(c, p, True) for c, p in zip(x.cfo, x.pat)]
    status = RED if c3 < 0.5 else AMBER if c3 < 0.8 else GREEN
    if c5 is not None and c5 < 0.5:
        status = worst(status, RED)
    return res(status, value=f"3Y {f(c3, 'x', 2)} · 5Y {f(c5, 'x', 2)}", value_num=c3,
               trend_=trend(yearly, True), benchmark="≥ 0.8x healthy; < 0.5x weak",
               series=x.series(yearly, "x", "CFO / PAT"),
               inputs=[{"label": "Σ CFO 3Y", "value": f(calc.total(calc.last_n(x.cfo, 3)), " Cr")},
                       {"label": "Σ PAT 3Y", "value": f(pat3, " Cr")}],
               explanation=("Operating cash flow was negative over three years while reported profit was positive." if c3 < 0
                            else f"Only {f(c3 * 100, '%', 0)} of three years' reported profit arrived as operating cash." if status != GREEN
                            else "Reported profit is converting into operating cash."),
               source=x.src())


@check("C12", "cash", "Balance-sheet accrual ratio", "(PAT − CFO) / average total assets")
def c12(x: Ctx):
    ta = x.total_assets
    vals = [div(None if p is None or c is None else p - c, avg(ta[i - 1], ta[i]) if i else None, True)
            for i, (p, c) in enumerate(zip(x.pat, x.cfo))]
    vals = [None if v is None else v * 100 for v in vals]
    now, prev = latest(vals)
    if now is None:
        return not_testable("PAT, CFO or total assets missing.", "PAT, CFO and two balance sheets")
    a3 = calc.mean(vals[-3:])
    status = RED if a3 is not None and a3 > 10 else AMBER if (a3 is not None and a3 > 5) or now > 10 else GREEN
    return res(status, value=f(now, "%"), value_num=now, previous=f(prev, "%"), trend_=trend(vals, False),
               benchmark="< 5% normal; persistently > 10% high", series=x.series(vals, "%", "Accruals / assets"),
               inputs=[{"label": "3Y average", "value": f(a3, "%")}],
               explanation=("Earnings lean on accruals (non-cash profit) rather than cash." if status != GREEN
                            else "Accruals are modest relative to the asset base."), source=x.src())


@check("C13", "cash", "EBITDA → CFO conversion", "Σ CFO / Σ operating profit (EBITDA) over 3 years", not_for=("financial",))
def c13(x: Ctx):
    r = calc.rolling_ratio(x.cfo, x.op, 3)
    if r is None:
        return not_testable("CFO or operating profit missing, or EBITDA not positive.", "3 years of CFO and EBITDA")
    yearly = [div(c, o, True) for c, o in zip(x.cfo, x.op)]
    status = RED if r < 0.5 else AMBER if r < 0.7 else GREEN
    return res(status, value=f(r, "x", 2), value_num=r, trend_=trend(yearly, True),
               benchmark="0.7-1.0x typical (CFO is after tax)", series=x.series(yearly, "x", "CFO / EBITDA"),
               explanation=("Operating profit is not turning into cash; working capital or non-cash income is absorbing it."
                            if status != GREEN else "EBITDA converts to operating cash at a normal rate."), source=x.src())


@check("C14", "cash", "Free cash flow conversion", "FCF = CFO − capex; Σ FCF / Σ PAT (3Y, 5Y)")
def c14(x: Ctx):
    fcf = x.cf("Free Cash Flow")
    if not any(v is not None for v in fcf):
        return not_testable("Free cash flow is not reported.", "Capex from the cash flow statement")
    f3, f5 = calc.total(calc.last_n(fcf, 3)), calc.total(calc.last_n(fcf, 5))
    p3 = calc.total(calc.last_n(x.pat, 3))
    conv = div(f3, p3, True)
    b_then, b_now = years_back(x.borrowings, 5)
    debt_up = b_then is not None and b_now is not None and b_now > b_then * 1.2 and b_now - b_then > 1
    status = GREEN
    if f3 is not None and f3 < 0:
        status = AMBER
        if f5 is not None and f5 < 0 and debt_up:
            status = RED
    return res(status, value=f"Σ3Y {f(f3, ' Cr', 0)} · conv {f(conv, 'x', 2)}", value_num=conv,
               previous=f"Σ5Y {f(f5, ' Cr', 0)}", trend_=trend(fcf, True),
               series=x.series(fcf, "₹ Cr", "Free cash flow"),
               explanation=("Five years of negative free cash flow funded by rising debt." if status == RED
                            else "Free cash flow has been negative over three years -- growth is consuming more cash than operations make."
                            if status == AMBER else "The business generates free cash after capex."), source=x.src())


@check("C15", "cash", "Pre-working-capital cash generation", "(CFO − Δ working capital) / net income vs CFO / net income", not_for=("financial",))
def c15(x: Ctx):
    if not x.fin.y_cf:
        return not_testable("No line-item cash flow statement.", "Cash generated before working-capital changes")
    t = x.fin.y_cf
    cfo, wc = t.get("Operating Cash Flow"), t.get("Change In Working Capital")
    ni = t.get("Net Income From Continuing Operations", "Net Income")
    if not cfo or not wc or not ni:
        return not_testable("Working-capital movement not reported.", "Cash flow working-capital detail")
    pre = [None if c is None or w is None else c - w for c, w in zip(cfo, wc)]
    r_pre = calc.rolling_ratio(pre, ni, min(3, t.n))
    r_post = calc.rolling_ratio(cfo, ni, min(3, t.n))
    if r_pre is None or r_post is None:
        return not_testable("Net income not positive over the window.", "Positive net income")
    status = AMBER if r_pre < 0.8 and r_post > r_pre + 0.3 else GREEN
    return res(status, value=f"pre-WC {f(r_pre, 'x', 2)} · post-WC {f(r_post, 'x', 2)}", value_num=r_pre,
               series=x.series(wc, x.fin.y_cf.unit, "Δ working capital", t.periods),
               explanation=("Operating cash is being flattered by releasing working capital, which cannot repeat indefinitely."
                            if status == AMBER else "Cash generation does not depend on working-capital release."),
               source=x.src("yahoo"))


@check("C16", "cash", "Cash tax vs book tax", "Σ income tax paid / Σ tax expense")
def c16(x: Ctx):
    if not x.fin.y_cf or not x.fin.y_is:
        return not_testable("No tax-paid disclosure.", "Income taxes paid (cash flow)")
    per = [p for p in x.fin.y_cf.periods if p in x.fin.y_is.periods]
    paid = [at(x.fin.y_cf, ["Income Tax Paid Supplemental Data", "Taxes Refund Paid"], p) for p in per]
    book = [at(x.fin.y_is, ["Tax Provision"], p) for p in per]
    paid = [abs(v) if v is not None else None for v in paid]
    r = div(calc.total([v for v in paid if v is not None] or [None]), calc.total([b for b, v in zip(book, paid) if v is not None] or [None]), True)
    if r is None:
        return not_testable("Taxes paid not reported, or tax expense not positive.", "Income taxes paid")
    status = AMBER if r < 0.6 or r > 1.6 else GREEN
    return res(status, value=f(r, "x", 2), value_num=r, benchmark="~0.8-1.2x normal",
               explanation=("Cash taxes are far below the tax charged on reported profit -- the profit the tax authority sees may be smaller."
                            if r < 0.6 else "Cash taxes well above the P&L charge -- disputes, prior-year demands or deferred tax unwinding."
                            if r > 1.6 else "Cash tax paid is consistent with the tax charge."),
               source=x.src("yahoo"))


@check("C17", "cash", "Interest paid vs finance cost", "Interest paid (cash) / finance cost (P&L)", not_for=("financial",))
def c17(x: Ctx):
    if not x.fin.y_cf or not x.fin.y_is:
        return not_testable("No interest-paid disclosure.", "Interest paid (cash flow)")
    per = [p for p in x.fin.y_cf.periods if p in x.fin.y_is.periods]
    paid = [at(x.fin.y_cf, ["Interest Paid Supplemental Data", "Interest Paid Cfo", "Interest Paid Cff"], p) for p in per]
    cost = [at(x.fin.y_is, ["Interest Expense", "Interest Expense Non Operating"], p) for p in per]
    pairs = [(abs(a), b) for a, b in zip(paid, cost) if a is not None and b is not None and b > 0]
    if not pairs:
        return not_testable("Interest paid not reported, or no finance cost.", "Interest paid")
    r = sum(a for a, _ in pairs) / sum(b for _, b in pairs)
    status = AMBER if r > 1.25 or r < 0.75 else GREEN
    return res(status, value=f(r, "x", 2), value_num=r, benchmark="~1.0x",
               explanation=("More interest paid than expensed -- interest may be capitalised into assets, flattering profit."
                            if r > 1.25 else "Less interest paid than expensed -- interest is accruing unpaid, a possible sign of stress."
                            if r < 0.75 else "Interest paid matches the finance cost."),
               source=x.src("yahoo"))


def _beneish_inputs(x: Ctx, p: str) -> Dict[str, Num]:
    i, b, c = x.fin.y_is, x.fin.y_bs, x.fin.y_cf
    g = lambda t, *n: at(t, n, p) if t else None  # noqa: E731
    lt_debt = g(b, "Long Term Debt", "Long Term Debt And Capital Lease Obligation")
    return {
        "revenue": g(i, "Total Revenue", "Operating Revenue"),
        "cogs": g(i, "Cost Of Revenue", "Reconciled Cost Of Revenue"),
        "receivables": g(b, "Accounts Receivable", "Receivables"),
        "current_assets": g(b, "Current Assets"),
        "ppe": g(b, "Net PPE"),
        "securities": g(b, "Long Term Equity Investment", "Investments And Advances") or 0.0,
        "total_assets": g(b, "Total Assets"),
        "depreciation": g(c, "Depreciation And Amortization", "Depreciation Amortization Depletion") or g(i, "Reconciled Depreciation"),
        "sga": g(i, "Selling General And Administration", "General And Administrative Expense"),
        "current_liabilities": g(b, "Current Liabilities"),
        "long_term_debt": lt_debt if lt_debt is not None else (0.0 if g(b, "Total Debt") in (None, 0) else None),
        "net_income": g(i, "Net Income", "Net Income Common Stockholders"),
        "cfo": g(c, "Operating Cash Flow"),
    }


def beneish_latest(x: Ctx):
    if not x.yahoo_ok():
        return None
    per = [p for p in x.fin.y_is.periods if p in x.fin.y_bs.periods]
    if len(per) < 2:
        return None
    t, p = _beneish_inputs(x, per[-1]), _beneish_inputs(x, per[-2])
    score, comps = calc.beneish(t, p)
    variant = "8-variable"
    if score is None:
        score, comps = calc.beneish5(t, p)
        variant = "5-variable"
    prior = None
    if len(per) >= 3:
        prior, _ = calc.beneish(p, _beneish_inputs(x, per[-3]))
        if prior is None:
            prior, _ = calc.beneish5(p, _beneish_inputs(x, per[-3]))
    return score, comps, variant, prior, per


@check("C18", "cash", "Beneish M-Score", "M = −4.84 + 0.92·DSRI + 0.528·GMI + 0.404·AQI + 0.892·SGI + 0.115·DEPI − 0.172·SGAI + 4.679·TATA − 0.327·LVGI",
       not_for=("financial",))
def c18(x: Ctx):
    out = beneish_latest(x)
    if out is None or out[0] is None:
        return not_testable("Needs two years of line-item statements (receivables, COGS, current assets, PPE).",
                            "Two consecutive years of detailed statements")
    score, comps, variant, prior, per = out
    status = RED if score > -1.78 else AMBER if score > calc.BENEISH_THRESHOLD else GREEN
    return res(status, value=f(score, "", 2), value_num=score, previous=f(prior, "", 2) if prior is not None else None,
               trend_=(None if prior is None else "Deteriorating" if score > prior + 0.1 else "Improving" if score < prior - 0.1 else "Stable"),
               benchmark=f"−2.22 screening reference ({variant}); higher = more manipulation-like",
               confidence="Medium",
               inputs=[{"label": k, "value": f(v, "", 2)} for k, v in comps.items()] + [{"label": "Year", "value": f"{per[-1]} vs {per[-2]}"}],
               explanation=("The score sits in the range where Beneish's sample of earnings manipulators clustered. It is a "
                            "probabilistic screen built on US data, not evidence of manipulation -- look at which components drove it."
                            if status != GREEN else "The M-Score is below the screening threshold."),
               source=x.src("yahoo"))


# =============================================================================
# CATEGORY 3 -- Receivables, inventory and working capital
# =============================================================================


def _growth_gap_check(x: Ctx, item_names: Sequence[str], base_names: Sequence[str], base_table: str,
                      fallback_days: str, what: str) -> Dict[str, Any]:
    t_item, t_base = x.fin.y_bs, (x.fin.y_is if base_table == "is" else None)
    if t_item and t_base and t_item.has(*item_names) and t_base.has(*base_names):
        per = [p for p in t_item.periods if p in t_base.periods]
        item = [at(t_item, item_names, p) for p in per]
        base = [at(t_base, base_names, p) for p in per]
        gi, gb = yoy(item), yoy(base)
        gaps = [None if a is None or b is None else a - b for a, b in zip(gi, gb)]
        valid = [g for g in gaps if g is not None]
        if valid:
            over = sum(1 for g in valid if g > 10)
            status = RED if over >= 3 or (over >= 2 and valid[-1] > 20) else AMBER if over >= 2 or valid[-1] > 20 else GREEN
            return res(status, value=f"gap {f(valid[-1], ' pp')}", value_num=valid[-1],
                       previous=f"{what} {f(gi[-1], '%')} vs base {f(gb[-1], '%')}",
                       series=x.series(gaps, "pp", f"{what} growth − base growth", per),
                       inputs=[{"label": f"{what} ({per[-1]})", "value": f(item[-1], " " + t_item.unit)},
                               {"label": f"Base ({per[-1]})", "value": f(base[-1], " " + t_base.unit)}],
                       explanation=(f"{what.capitalize()} have outgrown the business in {over} of the last {len(valid)} years."
                                    if status != GREEN else f"{what.capitalize()} are growing in step with the business."),
                       source=x.src("yahoo"))
    # Fallback: the days metric's direction on Screener's longer history.
    days = x.ratio(fallback_days)
    then, now = years_back(days, 3)
    if then is None or now is None:
        return not_testable(f"No {what} detail and no days history.", f"{what.capitalize()} balances")
    rel = div(now - then, then, True)
    status = AMBER if rel is not None and rel > 0.3 else GREEN
    return res(status, value=f"{fallback_days}: {f(then, '', 0)} → {f(now, '', 0)} (3Y)", value_num=rel, proxy=True,
               explanation=(f"{fallback_days} rose over 30% in three years, i.e. {what} grew faster than the business. "
                            "Proxy from days ratios; line-item balances were not available." if status == AMBER
                            else f"{fallback_days} is broadly stable (proxy from days ratios)."),
               source=x.src("ratios"))


@check("C19", "wc", "Receivables growth vs revenue growth", "YoY Δ trade receivables % − YoY Δ revenue %", not_for=("financial",))
def c19(x: Ctx):
    return _growth_gap_check(x, ["Accounts Receivable", "Receivables"], ["Total Revenue", "Operating Revenue"], "is",
                             "Debtor Days", "receivables")


def _days_check(x: Ctx, name: str, ceilings: Dict[str, float], label: str, higher_bad: bool = True):
    s = x.ratio(name)
    now, prev = latest(s)
    if now is None:
        return None
    hist = [v for v in s[:-1] if v is not None][-5:]
    med = median(hist)
    ceiling = ceilings.get(x.group, ceilings["default"])
    status, notes = GREEN, []
    if med is not None and med > 0:
        if now > med * 1.5 and now - med > 20:
            status = RED; notes.append(f"{label} is {f(now / med, 'x', 1)} its 5-year median of {f(med, '', 0)}")
        elif now > med * 1.25 and now - med > 15:
            status = AMBER; notes.append(f"{label} is up from a 5-year median of {f(med, '', 0)}")
    if now > ceiling:
        status = worst(status, AMBER); notes.append(f"above the {x.group} guardrail of {ceiling} days")
    return res(status, value=f(now, " days", 0), value_num=now, previous=f(prev, " days", 0),
               trend_=trend(s, not higher_bad), benchmark=f"5Y median {f(med, ' days', 0)}; guardrail {ceiling}",
               series=x.series(s, "days", label),
               explanation=_sentence(notes) if notes else f"{label} is in line with its own history.",
               source=x.src("ratios"))


@check("C20", "wc", "Days sales outstanding", "Average trade receivables / revenue × 365", not_for=("financial",))
def c20(x: Ctx):
    return _days_check(x, "Debtor Days", DSO_CEILING, "DSO") or not_testable("No debtor days.", "Trade receivables")


@check("C21", "wc", "Receivables ageing", "Receivables > 180 / > 365 days / disputed as % of gross", not_for=("financial",))
def c21(x: Ctx):
    a = x.ar("ageing")
    if not a:
        return x.ar_gap("ageing", "Trade receivables ageing schedule (Schedule III)")
    o6, o1, o3, dp = a["over_6m_pct"], a["over_1y_pct"], a["over_3y_pct"], a["disputed_pct"]
    status, notes = GREEN, []
    if o1 > 15:
        status = RED; notes.append(f"{f(o1, '%', 0)} of receivables are more than a year old")
    elif o1 > 7.5 or o6 > 20:
        status = AMBER; notes.append(f"{f(o6, '%', 0)} are past six months and {f(o1, '%', 0)} past a year")
    if dp > 10:
        status = worst(status, RED); notes.append(f"{f(dp, '%', 0)} are disputed")
    elif dp > 3:
        status = worst(status, AMBER); notes.append(f"{f(dp, '%', 0)} are disputed")
    b = a["buckets"]
    return res(status, value=f"{f(o6, '%')} > 6 months", value_num=o6,
               inputs=[{"label": "> 1 year", "value": f(o1, "%")}, {"label": "> 3 years", "value": f(o3, "%")},
                       {"label": "Disputed", "value": f(dp, "%")},
                       {"label": "Not due / < 6m / 6m-1y / 1-2y / 2-3y / > 3y",
                        "value": " / ".join(f(v, "", 1) for v in b) + " (as printed)"}],
               benchmark="> 1 year above 7.5% of the book is unusual for most businesses",
               explanation=(_sentence(notes) + " Old and disputed receivables are where revenue that may never turn into cash sits."
                            if notes else "Receivables are mostly current; little is old or disputed."),
               confidence="Medium", source=x.ar_src("ageing"))


@check("C22", "wc", "Expected credit loss coverage", "ECL allowance / gross trade receivables", not_for=("financial",))
def c22(x: Ctx):
    if x.fin.y_bs and x.fin.y_bs.has("Allowance For Doubtful Accounts Receivable"):
        al = x.ypair(x.fin.y_bs, ["Allowance For Doubtful Accounts Receivable"])
        gr = x.ypair(x.fin.y_bs, ["Gross Accounts Receivable"])
        r = [pct(abs(a) if a is not None else None, g, True) for a, g in zip(al, gr)]
        now, prev = latest(r)
        if now is not None:
            status = AMBER if prev is not None and now < prev * 0.7 else GREEN
            return res(status, value=f(now, "%"), value_num=now, previous=f(prev, "%"),
                       explanation=("Provision cover fell sharply -- check it against ageing." if status == AMBER
                                    else "Provision cover is steady."), source=x.src("yahoo"))
    return not_testable("ECL allowance not broken out.", "Trade receivables note (ECL allowance)")


@check("C23", "wc", "Debtor concentration", "Top debtors / total receivables and / net worth", not_for=("financial",))
def c23(x: Ctx):
    meta = (x.fin.annual or {}).get("meta") or {}
    c = (x.fin.annual or {}).get("concentration")
    if meta.get("error") or not c or not meta.get("sections"):
        return x.ar_gap("segment", "Segment note: revenue from major customers (Ind AS 108)")
    src = x.ar_src("segment") or x.ar_src("auditor")
    if c.get("none_over_10"):
        return res(GREEN, value="No customer ≥ 10%", explanation="The notes state no single customer contributes 10% or more of revenue.",
                   evidence=[{"title": c["quote"][:300], "url": (src or {}).get("url"), "source": "Annual report", "kind": "annual_report", "tier": 1}],
                   confidence="Medium", source=src)
    share = c.get("share")
    if share is None:
        return res(GREEN, value="None disclosed", proxy=True, confidence="Low", source=src,
                   explanation="No customer-concentration disclosure was found in the notes. Ind AS 108 requires one when any single "
                               "customer reaches 10% of revenue, so its absence suggests none does -- confirm in the segment note.")
    top = c.get("kind") == "top" and (c.get("customers") or 0) > 1
    label = f"Top {c['customers']} customers" if top else "Largest customer"
    hi, mid = (80, 60) if top else (40, 20)
    status = RED if share >= hi else AMBER if share >= mid else GREEN
    return res(status, value=f"{label}: {f(share, '%', 0)} of revenue", value_num=share, confidence="Medium",
               evidence=[{"title": (c.get("quote") or "")[:300], "url": (src or {}).get("url"), "source": "Annual report",
                          "kind": "annual_report", "tier": 1}],
               benchmark=f"≥ {mid}% concentrated" + (" (top-N)" if top else " (single customer)"),
               explanation=("Revenue leans heavily on few customers -- a lost contract or a slow payer moves both revenue and receivables."
                            if status != GREEN else "Customer concentration is moderate."), source=src)


@check("C24", "wc", "Inventory growth vs COGS growth", "YoY Δ inventory % − YoY Δ COGS %", not_for=("financial", "it"))
def c24(x: Ctx):
    return _growth_gap_check(x, ["Inventory"], ["Cost Of Revenue", "Reconciled Cost Of Revenue"], "is",
                             "Inventory Days", "inventory")


@check("C25", "wc", "Inventory days", "Average inventory / COGS × 365", not_for=("financial", "it"))
def c25(x: Ctx):
    return _days_check(x, "Inventory Days", INV_DAYS_CEILING, "Inventory days") or not_testable("No inventory days.", "Inventory")


@check("C26", "wc", "Obsolete & slow-moving inventory", "Write-downs, obsolescence provisions, reversals", not_for=("financial", "it"))
def c26(x: Ctx):
    a = x.ar("inventory")
    if not a:
        return x.ar_gap("inventory", "Inventory note (write-downs and reversals)")
    inv = None
    if x.fin.y_bs and x.fin.y_bs.has("Inventory"):
        inv = latest(x.ypair(x.fin.y_bs, ["Inventory"]))[0]
    wd = a.get("write_down_cr")
    share = pct(wd, inv, True) if wd is not None and inv else None
    status = GREEN
    notes = []
    if share is not None:
        if share > 10:
            status = RED
        elif share > 3:
            status = AMBER
        notes.append(f"write-downs of ₹{f(wd, ' Cr')} are {f(share, '%')} of inventory")
    elif wd is not None:
        notes.append(f"write-downs of ₹{f(wd, ' Cr')} disclosed")
    if a.get("reversal"):
        status = worst(status, AMBER); notes.append("earlier write-downs were reversed -- reversals lift profit without a sale")
    ev = [{"title": a["quote"][:300], "url": (x.ar_src("inventory") or {}).get("url"), "source": "Annual report",
           "kind": "annual_report", "tier": 1}] if a.get("quote") else []
    return res(status, value=f(share, "% of inventory") if share is not None else (f"₹{f(wd, ' Cr')}" if wd is not None else "No amount disclosed"),
               value_num=share, evidence=ev, confidence="Medium" if wd is not None else "Low", proxy=wd is None,
               explanation=(_sentence(notes) if notes else
                            "The inventory note describes the obsolescence policy but discloses no write-down amount for the year."
                            if a.get("obsolescence_language") else "No write-downs disclosed in the inventory note."),
               source=x.ar_src("inventory"))


@check("C27", "wc", "Payables & cash conversion cycle", "DPO = payables / purchases × 365; CCC = DSO + DIO − DPO", not_for=("financial",))
def c27(x: Ctx):
    dpo, ccc = x.ratio("Days Payable"), x.ratio("Cash Conversion Cycle")
    d_then, d_now = years_back(dpo, 3)
    c_then, c_now = years_back(ccc, 3)
    if d_now is None or c_now is None:
        return not_testable("No payable days.", "Trade payables and purchases")
    status, notes = GREEN, []
    if d_then and d_then > 0 and d_now > d_then * 1.3 and d_now - d_then > 15 and c_then is not None and c_now < c_then:
        status = AMBER
        notes.append(f"the cycle improved mainly by paying suppliers later (DPO {f(d_then, '', 0)} → {f(d_now, '', 0)} days)")
    if d_now > 150:
        status = worst(status, AMBER); notes.append("supplier credit beyond 150 days can signal strain")
    return res(status, value=f"CCC {f(c_now, ' days', 0)} · DPO {f(d_now, ' days', 0)}", value_num=c_now,
               previous=f"CCC {f(c_then, ' days', 0)} · DPO {f(d_then, ' days', 0)} (3Y ago)", trend_=trend(ccc, False),
               series=x.series(ccc, "days", "Cash conversion cycle"),
               explanation=_sentence(notes) if notes else "Working-capital cycle shows no supplier-stretch pattern.",
               source=x.src("ratios"))


# =============================================================================
# CATEGORY 4 -- Debt, liquidity and solvency
# =============================================================================


@check("C28", "debt", "Net debt / EBITDA", "(Total debt − cash & liquid investments) / EBITDA", not_for=("financial",))
def c28(x: Ctx):
    if x.fin.y_bs and x.fin.y_is and x.fin.y_bs.has("Total Debt") and x.fin.y_is.has("EBITDA", "Normalized EBITDA"):
        per = [p for p in x.fin.y_bs.periods if p in x.fin.y_is.periods]
        vals = []
        for p in per:
            debt = at(x.fin.y_bs, ["Total Debt"], p)
            cash = at(x.fin.y_bs, ["Cash Cash Equivalents And Short Term Investments", "Cash And Cash Equivalents"], p)
            e = at(x.fin.y_is, ["EBITDA", "Normalized EBITDA"], p)
            nd = None if debt is None or cash is None else debt - cash
            vals.append((nd, e))
        nd, e = vals[-1]
        if nd is not None and e is not None:
            r = div(nd, e, True)
            series = [div(a, b, True) for a, b in vals]
            if e <= 0 and nd > 0:
                status, expl = RED, "EBITDA is negative while the company carries net debt."
            elif r is None or r <= 0:
                status, expl = GREEN, "Net cash position."
            else:
                status = RED if r > 4.5 else AMBER if r > 3 else GREEN
                expl = f"Net debt is {f(r, 'x', 1)} EBITDA."
            return res(status, value=f(r, "x", 2) if r is not None else "Net cash", value_num=r,
                       trend_=trend(series, False), benchmark="< 3x comfortable; > 4.5x stretched",
                       series=x.series(series, "x", "Net debt / EBITDA", per),
                       inputs=[{"label": "Net debt", "value": f(nd, " " + x.fin.y_bs.unit)}, {"label": "EBITDA", "value": f(e, " " + x.fin.y_is.unit)}],
                       explanation=expl, source=x.src("yahoo"))
    # Screener: gross debt only (cash sits inside 'Other Assets').
    b, o = latest(x.borrowings)[0], latest(x.op)[0]
    r = div(b, o, True)
    if r is None:
        return not_testable("Debt or EBITDA missing.", "Borrowings, cash and EBITDA")
    status = RED if r > 5 else AMBER if r > 3.5 else GREEN
    return res(status, value=f"{f(r, 'x', 2)} (gross)", value_num=r, proxy=True,
               series=x.series([div(a, c, True) for a, c in zip(x.borrowings, x.op)], "x", "Gross debt / EBITDA"),
               explanation="Gross debt / EBITDA (cash not separable in the summary balance sheet, so this overstates net leverage).",
               source=x.src())


@check("C29", "debt", "Interest coverage", "EBIT / finance cost; EBITDA / finance cost", not_for=("financial",))
def c29(x: Ctx):
    cov = [div(e, i, True) for e, i in zip(x.ebit, x.interest)]
    now, prev = latest(cov)
    i_now = latest(x.interest)[0]
    e_now = latest(x.ebit)[0]
    if i_now is not None and i_now < 0.5 and (e_now or 0) > 0:
        return res(GREEN, value="Negligible debt", explanation="Finance cost is negligible.", source=x.src())
    if now is None:
        return not_testable("EBIT or finance cost missing.", "PBT and finance cost")
    ebitda_cov = div(latest(x.op)[0], i_now, True)
    neg = [c for c in cov[-2:] if c is not None and c < 0]
    status = CRITICAL if len(neg) == 2 else RED if now < 1.5 else AMBER if now < 3 else GREEN
    return res(status, value=f"{f(now, 'x', 1)} (EBITDA {f(ebitda_cov, 'x', 1)})", value_num=now, previous=f(prev, "x", 1),
               trend_=trend(cov, True), benchmark="> 3x comfortable; < 1.5x stressed", series=x.series(cov, "x", "EBIT / interest"),
               explanation=("Operating earnings have not covered interest for two years running." if status == CRITICAL
                            else f"EBIT covers interest only {f(now, 'x', 1)}." if status in (RED, AMBER)
                            else "Interest is comfortably covered."), source=x.src())


@check("C30", "debt", "Debt service coverage (proxy)", "(CFO + interest) / (interest + current debt)", not_for=("financial",))
def c30(x: Ctx):
    if not x.yahoo_ok() or not x.fin.y_cf:
        return not_testable("Needs current maturities of debt.", "Current debt and interest")
    p = [q for q in x.fin.y_bs.periods if q in x.fin.y_cf.periods and q in x.fin.y_is.periods]
    if not p:
        return not_testable("Statements do not share a year.", "Aligned statements")
    last = p[-1]
    cfo = at(x.fin.y_cf, ["Operating Cash Flow"], last)
    i = at(x.fin.y_is, ["Interest Expense"], last)
    cd = at(x.fin.y_bs, ["Current Debt", "Current Debt And Capital Lease Obligation"], last)
    if cfo is None or i is None or cd is None:
        return not_testable("CFO, interest or current debt missing.", "CFO, interest and current debt")
    if i + cd <= 0.01:
        return res(GREEN, value="No debt service due", explanation="No current debt or interest to service.", source=x.src("yahoo"))
    r = (cfo + i) / (i + cd)
    status = RED if r < 1 else AMBER if r < 1.3 else GREEN
    return res(status, value=f(r, "x", 2), value_num=r, proxy=True, benchmark="> 1.3x comfortable",
               inputs=[{"label": "CFO", "value": f(cfo)}, {"label": "Interest", "value": f(i)}, {"label": "Current debt", "value": f(cd)}],
               explanation=("A year's operating cash would not cover interest plus debt falling due; it depends on refinancing."
                            if status == RED else "Thin cover for debt falling due." if status == AMBER
                            else "Operating cash covers the year's debt service."), source=x.src("yahoo"))


@check("C31", "debt", "Current & quick ratio", "Current assets / current liabilities; (CA − inventory − prepaid) / CL", not_for=("financial",))
def c31(x: Ctx):
    if not x.fin.y_bs:
        return not_testable("No current asset / liability split.", "Current assets and liabilities")
    ca, cl = x.ypair(x.fin.y_bs, ["Current Assets"]), x.ypair(x.fin.y_bs, ["Current Liabilities"])
    inv = x.ypair(x.fin.y_bs, ["Inventory"])
    pre = x.ypair(x.fin.y_bs, ["Prepaid Assets"])
    cr = [div(a, b, True) for a, b in zip(ca, cl)]
    qr = [div(None if a is None else a - (i or 0) - (p or 0), b, True) for a, i, p, b in zip(ca, inv, pre, cl)]
    now, prev = latest(cr)
    if now is None:
        return not_testable("Current assets/liabilities missing.", "Current assets and liabilities")
    q = latest(qr)[0]
    status = RED if now < 0.8 and (q or 0) < 0.5 else AMBER if now < 1 else GREEN
    return res(status, value=f"CR {f(now, 'x', 2)} · QR {f(q, 'x', 2)}", value_num=now, previous=f(prev, "x", 2),
               trend_=trend(cr, True, window=1), series=x.series(cr, "x", "Current ratio", x.fin.y_bs.periods),
               explanation=("Short-term liabilities exceed liquid assets." if status != GREEN else "Short-term liquidity is adequate."),
               source=x.src("yahoo"))


@check("C32", "debt", "Debt maturity & refinancing risk", "Current debt / total debt; current debt vs cash + CFO", not_for=("financial",))
def c32(x: Ctx):
    if not x.fin.y_bs or not x.fin.y_bs.has("Total Debt"):
        return not_testable("No debt maturity split.", "Current and long-term borrowings")
    b = x.fin.y_bs
    last = b.periods[-1]
    td, cd = at(b, ["Total Debt"], last), at(b, ["Current Debt", "Current Debt And Capital Lease Obligation"], last)
    cash = at(b, ["Cash Cash Equivalents And Short Term Investments", "Cash And Cash Equivalents"], last)
    cfo = at(x.fin.y_cf, ["Operating Cash Flow"], last) if x.fin.y_cf else None
    if td is None or cd is None:
        return not_testable("Current debt not reported.", "Current maturities of debt")
    if td <= 0.01:
        return res(GREEN, value="No debt", explanation="No borrowings.", source=x.src("yahoo"))
    share = cd / td * 100
    cover = None if cash is None else cash + max(cfo or 0, 0)
    status = GREEN
    if share > 60 and cover is not None and cd > cover:
        status = RED
    elif share > 50:
        status = AMBER
    return res(status, value=f(share, "% short-term"), value_num=share,
               inputs=[{"label": "Current debt", "value": f(cd)}, {"label": "Cash + CFO", "value": f(cover)}],
               explanation=("Most debt falls due within a year and exceeds cash plus a year's operating cash."
                            if status == RED else "Debt is skewed to short maturities." if status == AMBER
                            else "Maturity profile is not front-loaded."), source=x.src("yahoo"))


@check("C33", "debt", "Implied cost of debt", "Finance cost / average borrowings", not_for=("financial",))
def c33(x: Ctx):
    b = x.borrowings
    cost = [pct(i, avg(b[k - 1], b[k]) if k else None, True) for k, i in enumerate(x.interest)]
    cost = [c if c is None or c < 60 else None for c in cost]  # tiny debt bases give nonsense
    now, prev = latest(cost)
    if now is None:
        return not_testable("No borrowings to price.", "Borrowings and finance cost")
    hi, mid = (18, 14) if x.fin.indian else (11, 8)
    status = RED if now > hi else AMBER if now > mid or (prev is not None and now - prev > 3) else GREEN
    return res(status, value=f(now, "%"), value_num=now, previous=f(prev, "%"), trend_=trend(cost, False),
               series=x.series(cost, "%", "Cost of debt"), benchmark=f"> {mid}% expensive for this market",
               explanation=("Borrowing is expensive or getting dearer fast -- lenders are pricing in risk, or debt is off the cheaper banking channel."
                            if status != GREEN else "Cost of debt is in a normal range.") +
               " (Finance cost includes lease interest and other charges, so this is an upper bound.)", source=x.src())


def _text_check(check_id: str, needed: str, positive: str, negative: str):
    def run(x: Ctx):
        hits, ev = x.evidence_for(check_id)
        status, conf, note = textscan.classify(hits, len(x.corpus))
        if status == NT:
            return not_testable(note, needed)
        return res(status, value=f"{len(hits)} mention(s)" if hits else "None found", value_num=len(hits), confidence=conf,
                   proxy=True, evidence=ev, explanation=note or (negative if hits else positive))
    return run


check("C34", "debt", "Defaults, covenant breaches & lender stress", "Screen of filings / ratings / news for defaults, SMA/NPA, covenant breaches, restructuring")(
    _text_check("C34", "Lender disclosures, rating rationales", "",
                "Filings or news mention defaults, delays or restructuring -- confirm from the exchange filing and rating rationale."))
check("C35", "debt", "Hidden & off-balance-sheet leverage", "Screen for guarantees, factoring, supplier finance, securitisation")(
    _text_check("C35", "Contingent liabilities and commitments note", "",
                "Disclosures mention guarantees or receivables financing; add them to debt when judging leverage."))


# =============================================================================
# CATEGORY 5 -- Margins, costs and operating efficiency
# =============================================================================


def _gross_margin(x: Ctx):
    """(margins, periods, source): Yahoo line items (gross profit, or revenue − cost of revenue),
    else the annual report's own P&L (materials + stock-in-trade + inventory change)."""
    yi = x.fin.y_is
    if yi and yi.has("Total Revenue") and (yi.has("Gross Profit") or yi.has("Cost Of Revenue", "Reconciled Cost Of Revenue")):
        rv = x.ypair(yi, ["Total Revenue"])
        if yi.has("Gross Profit"):
            gp = x.ypair(yi, ["Gross Profit"])
        else:
            cr = x.ypair(yi, ["Cost Of Revenue", "Reconciled Cost Of Revenue"])
            gp = [None if a is None or b is None else a - b for a, b in zip(rv, cr)]
        gm = [pct(a, b, True) for a, b in zip(gp, rv)]
        if sum(1 for v in gm if v is not None) >= 2:
            return gm, yi.periods, x.src("yahoo")
    a = x.ar("pnl")
    if a:
        return [a["gross_margin"][1], a["gross_margin"][0]], ["Previous year", "Latest year"], x.ar_src("pnl")
    return None, None, None


@check("C36", "margins", "Gross margin trend", "(Revenue − COGS) / revenue", not_for=("financial",))
def c36(x: Ctx):
    gm, periods, src = _gross_margin(x)
    if gm is None:
        y = x.ar_gap("pnl", "Cost of materials consumed, purchases and inventory change (P&L)")
        y["explanation"] = "COGS is not split out in the summary P&L, and " + y["explanation"][0].lower() + y["explanation"][1:]
        return y
    now, prev = latest(gm)
    first = next((v for v in gm if v is not None), None)
    if now is None:
        return not_testable("Gross margin not computable.", "Gross profit")
    swing = now - first if first is not None else 0
    status = AMBER if abs(swing) > 5 else GREEN
    return res(status, value=f(now, "%"), value_num=now, previous=f(prev, "%"), trend_=trend(gm, True, window=1),
               series=x.series(gm, "%", "Gross margin", periods),
               explanation=(f"Gross margin moved {f(swing, ' pp')} over the period -- an unexplained expansion deserves as much scrutiny as compression."
                            if status == AMBER else "Gross margin is stable."), source=src)


@check("C37", "margins", "EBITDA, EBIT & net margin trends", "Margins = profit / sales; PAT CAGR vs EBITDA CAGR; other income / PBT")
def c37(x: Ctx):
    opm = [pct(o, s, True) for o, s in zip(x.op, x.sales)]
    npm = [pct(p, s, True) for p, s in zip(x.pat, x.sales)]
    oi_share = [pct(o, p, True) for o, p in zip(x.other_income, x.pbt)]
    now, _ = latest(opm)
    if now is None:
        return not_testable("No margins.", "Sales and operating profit")
    status, notes = GREEN, []
    o_then, o_now = years_back(opm, 3)
    if o_then is not None and o_now is not None and o_now < o_then - 5:
        status = AMBER; notes.append(f"operating margin fell {f(o_then - o_now, ' pp')} in three years")
    pat_c = cagr(*years_back(x.pat, 3), 3)
    op_c = cagr(*years_back(x.op, 3), 3)
    if pat_c is not None and op_c is not None and pat_c > op_c + 10:
        status = worst(status, AMBER); notes.append(f"PAT grew {f(pat_c, '%')} a year vs EBITDA {f(op_c, '%')} -- below-the-line items are doing the work")
    oi = latest(oi_share)[0]
    if oi is not None and oi > 50:
        status = worst(status, RED); notes.append(f"other income is {f(oi, '%', 0)} of PBT")
    elif oi is not None and oi > 30:
        status = worst(status, AMBER); notes.append(f"other income is {f(oi, '%', 0)} of PBT")
    return res(status, value=f"OPM {f(now, '%')} · NPM {f(latest(npm)[0], '%')}", value_num=now,
               trend_=trend(opm, True), series=x.series(opm, "%", "Operating margin"),
               inputs=[{"label": "Other income / PBT", "value": f(oi, "%")}, {"label": "PAT 3Y CAGR", "value": f(pat_c, "%")},
                       {"label": "EBITDA 3Y CAGR", "value": f(op_c, "%")}],
               explanation=_sentence(notes) if notes else "Margins are stable and profit growth tracks operating profit.",
               source=x.src())


@check("C38", "margins", "Employee cost & productivity", "Employee cost / revenue; revenue per employee")
def c38(x: Ctx):
    if x.fin.y_is and x.fin.y_is.has("Salaries And Wages"):
        sw, rv = x.ypair(x.fin.y_is, ["Salaries And Wages"]), x.ypair(x.fin.y_is, ["Total Revenue"])
        r = [pct(a, b, True) for a, b in zip(sw, rv)]
        now, prev = latest(r)
        if now is not None:
            status = AMBER if prev is not None and abs(now - prev) > 3 else GREEN
            return res(status, value=f(now, "%"), value_num=now, previous=f(prev, "%"),
                       explanation="Employee cost share moved sharply." if status == AMBER else "Employee cost share is steady.",
                       source=x.src("yahoo"))
    return not_testable("Employee cost is inside 'Expenses' in the summary P&L.", "Employee benefit expense and headcount")


@check("C39", "margins", "Input cost sensitivity", "COGS / revenue and its volatility", not_for=("financial",))
def c39(x: Ctx):
    gm, periods, src = _gross_margin(x)
    if gm is None:
        return x.ar_gap("pnl", "Material and stock-in-trade costs (P&L)")
    r = [None if g is None else 100 - g for g in gm]
    vol = calc.stdev([v for v in r if v is not None]) if sum(1 for v in r if v is not None) >= 3 else None
    if vol is None and len([v for v in r if v is not None]) == 2:
        vol = abs(r[-1] - r[-2]) / 2 if None not in r[-2:] else None
    now, prev = latest(r)
    if now is None:
        return not_testable("COGS ratio not computable.", "COGS")
    status = AMBER if vol is not None and vol > 4 else GREEN
    return res(status, value=f(now, "% of revenue"), value_num=now, previous=f(prev, "%"),
               inputs=[{"label": "Volatility", "value": f(vol, " pp")}],
               series=x.series(r, "%", "Input costs / revenue", periods),
               explanation=("Input costs swing materially as a share of revenue -- weak pass-through." if status == AMBER
                            else "Input costs are a stable share of revenue."), source=src)


@check("C40", "margins", "Other expenses anomalies", "Legal, professional, commission, consulting, miscellaneous / revenue")
def c40(x: Ctx):
    return not_testable("The other-expenses breakdown is in the annual report notes.", "Other expenses note")


@check("C41", "margins", "Operating leverage", "Incremental EBITDA / incremental revenue (3Y) vs average margin", not_for=("financial",))
def c41(x: Ctx):
    s0, s1 = years_back(x.sales, 3)
    o0, o1 = years_back(x.op, 3)
    if None in (s0, s1, o0, o1):
        return not_testable("Fewer than four years of sales and EBITDA.", "4 years of sales and EBITDA")
    ds, do = s1 - s0, o1 - o0
    avg_m = div(o1, s1, True)
    if ds <= 0:
        return res(AMBER if do < 0 else GREEN, value="Revenue flat/down", value_num=None,
                   explanation="Revenue has not grown over three years, so operating leverage cannot be read; profit fell too." if do < 0
                   else "Revenue has not grown over three years.", source=x.src())
    inc = do / ds
    status = RED if do < 0 else AMBER if avg_m is not None and inc < avg_m * 0.5 else GREEN
    return res(status, value=f(inc * 100, "% incremental margin"), value_num=inc * 100,
               previous=f(None if avg_m is None else avg_m * 100, "% average margin"),
               explanation=("Revenue grew but EBITDA fell -- growth is being bought." if status == RED
                            else "Each extra rupee of sales earns much less than the average rupee." if status == AMBER
                            else "Incremental revenue earns at least the average margin."), source=x.src())


@check("C42", "margins", "Peer margin divergence", "Company margin − peer median margin")
def c42(x: Ctx):
    return not_testable("Peer comparison needs a peer dataset, which is not wired in yet.", "Peer set with comparable financials")


# =============================================================================
# CATEGORY 6 -- Capital allocation and asset quality
# =============================================================================


@check("C43", "capital", "Return on capital employed", "EBIT / average capital employed", not_for=("financial",))
def c43(x: Ctx):
    r = x.ratio("ROCE %")
    now, prev = latest(r)
    if now is None:
        return not_testable("No ROCE history.", "EBIT and capital employed")
    t0, t1 = years_back(r, 5)
    status = RED if now < 6 else AMBER if now < 10 or (t0 is not None and now < t0 - 8) else GREEN
    hurdle = 12 if x.fin.indian else 9
    return res(status, value=f(now, "%"), value_num=now, previous=f(prev, "%"), trend_=trend(r, True),
               benchmark=f"~{hurdle}% cost-of-capital hurdle", series=x.series(r, "%", "ROCE"),
               explanation=("Returns are below any reasonable cost of capital." if status == RED
                            else "Returns are thin or falling." if status == AMBER else "Returns clear the cost of capital."),
               source=x.src("ratios"))


def _nopat_ic(x: Ctx):
    tax = [None if t is None else min(max(t, 0), 40) / 100 for t in x.pnl("Tax %")]
    ebit_op = [None if p is None or i is None or o is None else p + i - o for p, i, o in zip(x.pbt, x.interest, x.other_income)]
    nopat = [None if e is None or t is None else e * (1 - t) for e, t in zip(ebit_op, tax)]
    inv = x.bs("Investments")
    ic = [None if e is None or b is None else e + b - (i or 0) for e, b, i in zip(x.equity, x.borrowings, inv)]
    return nopat, ic


@check("C44", "capital", "Return on invested capital (proxy)", "NOPAT / avg (equity + debt − investments); NOPAT = (PBT + interest − other income)(1 − tax)", not_for=("financial",))
def c44(x: Ctx):
    nopat, ic = _nopat_ic(x)
    roic = [pct(n, avg(ic[i - 1], ic[i]) if i else None, True) for i, n in enumerate(nopat)]
    now, prev = latest(roic)
    if now is None:
        return not_testable("Invested capital not computable.", "Equity, debt and investments")
    status = RED if now < 5 else AMBER if now < 10 else GREEN
    return res(status, value=f(now, "%"), value_num=now, previous=f(prev, "%"), trend_=trend(roic, True), proxy=True,
               series=x.series(roic, "%", "ROIC"),
               explanation=("Operating returns on the capital actually tied up in the business are weak." if status != GREEN
                            else "The operating business earns a healthy return on invested capital.") +
               " Treats all investments as non-operating; excess cash inside other assets is not removed.", source=x.src())


@check("C45", "capital", "Incremental ROIC", "Δ NOPAT / Δ invested capital (3Y)", not_for=("financial",))
def c45(x: Ctx):
    nopat, ic = _nopat_ic(x)
    n0, n1 = years_back(nopat, 3)
    i0, i1 = years_back(ic, 3)
    if None in (n0, n1, i0, i1):
        return not_testable("Not enough history.", "4 years of NOPAT and invested capital")
    dic = i1 - i0
    if dic <= 0 or i0 <= 0:
        return res(GREEN, value="Capital not growing", explanation="Invested capital did not grow; nothing to judge incrementally.", source=x.src())
    inc = (n1 - n0) / dic * 100
    big = dic / i0 > 0.3
    status = RED if inc < 0 and big else AMBER if inc < 8 and dic / i0 > 0.2 else GREEN
    return res(status, value=f(inc, "%"), value_num=inc, proxy=True,
               inputs=[{"label": "Δ invested capital", "value": f(dic, " Cr", 0)}, {"label": "Δ NOPAT", "value": f(n1 - n0, " Cr", 0)}],
               explanation=("New capital has earned nothing so far -- capital is being deployed ahead of (or without) returns."
                            if status == RED else "New capital earns well below the old." if status == AMBER
                            else "New capital earns acceptable returns."), source=x.src())


@check("C46", "capital", "Capex productivity", "Δ sales (3Y) / Δ (net block + CWIP) (3Y)", not_for=("financial",))
def c46(x: Ctx):
    assets = [None if a is None or b is None else a + b for a, b in zip(x.bs("Fixed Assets"), x.bs("CWIP"))]
    a0, a1 = years_back(assets, 3)
    s0, s1 = years_back(x.sales, 3)
    if None in (a0, a1, s0, s1):
        return not_testable("Not enough history.", "Fixed assets, CWIP and sales")
    da, ds = a1 - a0, s1 - s0
    if da <= 0:
        return res(GREEN, value="No net capex", explanation="Asset base did not grow over three years.", source=x.src())
    r = ds / da
    status = RED if ds < 0 else AMBER if r < 0.5 and da / max(a0, 1) > 0.25 else GREEN
    return res(status, value=f(r, "x", 2), value_num=r,
               inputs=[{"label": "Δ sales 3Y", "value": f(ds, " Cr", 0)}, {"label": "Δ assets 3Y", "value": f(da, " Cr", 0)}],
               explanation=("Assets grew while sales fell." if status == RED else "New assets are adding little revenue so far."
                            if status == AMBER else "New capacity is producing revenue."), source=x.src())


@check("C47", "capital", "CWIP & stalled projects", "CWIP / (net block + CWIP); years above 30%", not_for=("financial",))
def c47(x: Ctx):
    cw, fa = x.bs("CWIP"), x.bs("Fixed Assets")
    share = [pct(c, None if c is None or a is None else c + a, True) for c, a in zip(cw, fa)]
    now, prev = latest(share)
    if now is None:
        return not_testable("No CWIP.", "Capital work in progress")
    run = 0
    for v in reversed([v for v in share if v is not None]):
        if v > 30:
            run += 1
        else:
            break
    status = RED if run >= 3 else AMBER if now > 30 else GREEN
    return res(status, value=f(now, "% of gross assets"), value_num=now, previous=f(prev, "%"), trend_=trend(share, False),
               series=x.series(share, "%", "CWIP share"),
               explanation=(f"CWIP has been over 30% of the asset base for {run} straight years -- projects may be stalled or capitalisation delayed."
                            if status == RED else "A large share of assets is still under construction." if status == AMBER
                            else "CWIP is a normal share of assets."), source=x.src())


@check("C48", "capital", "Capitalisation vs cash capex", "(Δ net PPE + depreciation) / cash capex", not_for=("financial",))
def c48(x: Ctx):
    if not x.fin.y_bs or not x.fin.y_cf:
        return not_testable("No line-item PPE and capex.", "PPE roll-forward and cash capex")
    per = [p for p in x.fin.y_bs.periods if p in x.fin.y_cf.periods]
    if len(per) < 2:
        return not_testable("Needs two balance sheets.", "Two years of PPE")
    p0, p1 = per[-2], per[-1]
    ppe0, ppe1 = at(x.fin.y_bs, ["Net PPE"], p0), at(x.fin.y_bs, ["Net PPE"], p1)
    dep = at(x.fin.y_cf, ["Depreciation And Amortization", "Depreciation Amortization Depletion"], p1)
    capex = at(x.fin.y_cf, ["Capital Expenditure"], p1)
    if None in (ppe0, ppe1, dep, capex) or capex == 0:
        return not_testable("PPE, depreciation or capex missing.", "PPE roll-forward")
    additions = ppe1 - ppe0 + dep
    r = additions / abs(capex)
    status = AMBER if r > 1.5 or r < 0.5 else GREEN
    return res(status, value=f(r, "x", 2), value_num=r, proxy=True,
               inputs=[{"label": "Implied additions", "value": f(additions)}, {"label": "Cash capex", "value": f(abs(capex))}],
               explanation=("Book additions and cash capex diverge -- leases, capital creditors, acquisitions or capitalised costs explain the gap; check the PPE note."
                            if status == AMBER else "Book additions reconcile roughly to cash capex."), source=x.src("yahoo"))


@check("C49", "capital", "Depreciation rate & useful lives", "Depreciation / average net block; change vs 3Y average", not_for=("financial",))
def c49(x: Ctx):
    fa = x.bs("Fixed Assets")
    rate = [pct(d, avg(fa[i - 1], fa[i]) if i else None, True) for i, d in enumerate(x.dep)]
    now, prev = latest(rate)
    if now is None:
        return not_testable("No depreciation history.", "Depreciation and net block")
    hist = calc.mean([v for v in rate[:-1] if v is not None][-3:])
    status = AMBER if hist and now < hist * 0.8 else GREEN
    hits, ev = x.evidence_for("C65")
    return res(status, value=f(now, "%"), value_num=now, previous=f(prev, "%"), trend_=trend(rate, True, window=1),
               benchmark=f"3Y avg {f(hist, '%')}", series=x.series(rate, "%", "Depreciation rate"), evidence=ev,
               explanation=("The depreciation rate dropped over 20% against its recent average -- check for an extension of useful lives, which lifts profit without cash."
                            if status == AMBER else "Depreciation rate is consistent."), source=x.src())


@check("C50", "capital", "Goodwill, intangibles & impairment risk", "(Goodwill + intangibles) / equity")
def c50(x: Ctx):
    if not x.fin.y_bs:
        return not_testable("Goodwill not split out.", "Goodwill and intangibles")
    gw = x.ypair(x.fin.y_bs, ["Goodwill And Other Intangible Assets"])
    if not any(v is not None for v in gw):
        g1, g2 = x.ypair(x.fin.y_bs, ["Goodwill"]), x.ypair(x.fin.y_bs, ["Other Intangible Assets"])
        gw = [None if a is None and b is None else (a or 0) + (b or 0) for a, b in zip(g1, g2)]
    eq = x.ypair(x.fin.y_bs, ["Stockholders Equity", "Common Stock Equity"])
    r = [pct(a, b, True) for a, b in zip(gw, eq)]
    now, prev = latest(r)
    if now is None:
        return res(GREEN, value="None reported", confidence="Medium", explanation="No goodwill or intangibles reported.", source=x.src("yahoo"))
    status = RED if now > 100 else AMBER if now > 50 else GREEN
    return res(status, value=f(now, "% of equity"), value_num=now, previous=f(prev, "%"),
               explanation=("Intangibles exceed equity: an impairment would wipe out book value." if status == RED
                            else "Intangibles are a large part of equity -- test the impairment assumptions." if status == AMBER
                            else "Intangibles are a modest share of equity."), source=x.src("yahoo"))


# =============================================================================
# CATEGORY 7 -- Promoters, related parties and governance
# =============================================================================

def _standalone_revenue(x: Ctx) -> Num:
    """Revenue on the related-party note's own basis (standalone), in ₹ Cr."""
    a = x.ar("pnl")
    if a and a.get("unit"):
        return a["revenue"][0] * a["unit"]
    sp = x.fin.standalone_pnl
    if sp is not None:
        return latest([at(sp, ["Sales", "Revenue"], p) for p in sp.periods])[0]
    if x.fin.pnl is not None and (x.fin.pnl.basis or "").lower() == "standalone":
        return latest(x.sales)[0]
    return None


@check("C51", "governance", "Related-party transaction intensity", "RPT sales, purchases & services / revenue (standalone)")
def c51(x: Ctx):
    a = x.ar("rpt")
    if not a or a.get("trade_cr") is None:
        return x.ar_gap("rpt", "Related-party note (Ind AS 24): transactions")
    rev = _standalone_revenue(x)
    share = pct(a["trade_cr"], rev, True)
    if share is None:
        return not_testable("Related-party transactions were read but no standalone revenue is available to compare.", "Standalone revenue")
    status = RED if share > 25 else AMBER if share > 10 else GREEN
    return res(status, value=f(share, "% of revenue"), value_num=share, confidence="Medium",
               inputs=[{"label": "RPT sales, purchases & services", "value": f"₹{f(a['trade_cr'], ' Cr')}"},
                       {"label": "Standalone revenue", "value": f"₹{f(rev, ' Cr')}"},
                       {"label": "Rows summed", "value": str(a["rows_trade"])}],
               benchmark="> 10% material; > 25% high",
               explanation=("Trading with related parties is a large share of the business -- check pricing against arm's length and "
                            "audit committee approvals." if status != GREEN else "Related-party trading is a small share of revenue.")
               + " Summed from the note's transaction rows (KMP pay and dividends excluded).", source=x.ar_src("rpt"))


@check("C52", "governance", "Outstanding related-party balances", "RPT receivables, loans, advances / net worth")
def c52(x: Ctx):
    a = x.ar("rpt")
    if not a or a.get("balances_cr") is None:
        return x.ar_gap("rpt", "Related-party note (Ind AS 24): outstanding balances")
    nw = latest(x.equity)[0]
    share = pct(a["balances_cr"], nw, True)
    if share is None:
        return not_testable("Related-party balances were read but net worth is not available.", "Equity and reserves")
    status = RED if share > 25 else AMBER if share > 10 else GREEN
    return res(status, value=f(share, "% of net worth"), value_num=share, confidence="Medium",
               inputs=[{"label": "Receivables, loans & advances due from related parties", "value": f"₹{f(a['balances_cr'], ' Cr')}"},
                       {"label": "Net worth", "value": f"₹{f(nw, ' Cr')}"}],
               benchmark="> 10% of net worth material",
               explanation=("Money owed by related parties is large against equity -- the classic channel for cash leaving the listed company."
                            if status != GREEN else "Amounts due from related parties are small against net worth."), source=x.ar_src("rpt"))


@check("C56", "governance", "Board & audit committee effectiveness", "Independent directors / board; audit committee meetings a year")
def c56(x: Ctx):
    g = x.ar("governance")
    if not g:
        return x.ar_gap("governance", "Corporate governance report")
    status, notes, inputs = GREEN, [], []
    if g.get("board"):
        ind = pct(g["independent"], g["board"], True)
        inputs.append({"label": "Independent directors", "value": f"{g['independent']} of {g['board']}"})
        if ind < 33.4:
            status = RED; notes.append(f"only {g['independent']} of {g['board']} directors are independent (LODR needs at least a third)")
        elif ind < 50:
            status = AMBER; notes.append(f"{g['independent']} of {g['board']} independent -- below half, the floor when the chair is executive or a promoter")
    if g.get("audit_meetings") is not None:
        inputs.append({"label": "Audit committee meetings", "value": str(g["audit_meetings"])})
        if g["audit_meetings"] < 4:
            status = worst(status, AMBER); notes.append(f"the audit committee met {g['audit_meetings']} times (LODR minimum is four)")
    if not g.get("woman_director"):
        notes.append("no woman director was found in the report")
    return res(status, value=inputs[0]["value"] if inputs else "Read", inputs=inputs, confidence="Medium", proxy=True,
               explanation=_sentence(notes) if notes else "Board independence and audit committee meetings meet the LODR minimums.",
               source=x.ar_src("governance"))


for _id, _name, _formula, _need in [
    ("C53", "RPT commercial substance & approvals", "Pricing vs arm's length; audit committee / shareholder approvals", "RPT policy, approvals and pricing disclosures"),
    ("C54", "Loans, advances & guarantees to connected entities", "Loans + guarantees to promoter entities / net worth", "Section 186 disclosures and RPT note"),
    ("C58", "Promoter & KMP remuneration", "Director remuneration / PAT and / CFO", "Remuneration disclosures (MGT-9 / governance report)"),
]:
    check(_id, "governance", _name, _formula)(
        (lambda need: lambda x: not_testable("This is disclosed only in the annual report's notes and governance report, which are not parsed yet.", need))(_need))


@check("C55", "governance", "Subsidiary & group structure", "Consolidated PAT − standalone PAT (subsidiaries' contribution), 3Y")
def c55(x: Ctx):
    sp = x.fin.standalone_pnl
    if sp is None or x.fin.pnl is None or (x.fin.pnl.basis or "").lower() != "consolidated":
        return not_testable("Needs both consolidated and standalone statements (single-entity companies have no consolidated view).",
                            "Consolidated and standalone P&L")
    per = [p for p in x.fin.pnl.periods if p in sp.periods][-3:]
    cons = [at(x.fin.pnl, ["Net Profit"], p) for p in per]
    stand = [at(sp, ["Net Profit"], p) for p in per]
    diff = [None if a is None or b is None else a - b for a, b in zip(cons, stand)]
    if not any(d is not None for d in diff):
        return not_testable("Periods do not line up.", "Aligned consolidated and standalone P&L")
    neg = sum(1 for d in diff if d is not None and d < 0)
    status = AMBER if neg >= 2 else GREEN
    return res(status, value=f"Subsidiaries {f(diff[-1], ' Cr', 0)} (latest)", value_num=diff[-1],
               series={"periods": per, "values": [None if d is None else round(d, 1) for d in diff], "unit": "₹ Cr", "label": "Consolidated − standalone PAT"},
               explanation=("Subsidiaries have reduced group profit in most recent years -- loss-making subsidiaries are absorbing parent capital."
                            if status == AMBER else "Subsidiaries are not a drag on group profit."),
               source=x.src("standalone"))


check("C57", "governance", "Senior management resignations", "Screen announcements for CEO/CFO/CS/MD resignations")(
    _text_check("C57", "KMP change announcements", "", "Key managerial personnel have resigned -- read the stated reasons and timing against results and disclosures. Timing alone proves nothing."))
check("C59", "governance", "Whistleblower & governance red flags", "Screen for whistleblower complaints, forensic audits, fraud, diversion")(
    _text_check("C59", "Governance disclosures", "", "Items mention whistleblower complaints, forensic audits or alleged fraud -- track the investigation's outcome."))


# =============================================================================
# CATEGORY 8 -- Auditors, accounting policies and disclosure integrity
# =============================================================================

_c60_text = _text_check("C60", "Auditor's report", "", "Filings mention an audit qualification, emphasis of matter or going-concern language -- read the auditor's report.")


@check("C60", "audit", "Audit opinion", "Opinion type, emphasis of matter and going concern in the auditor's report (filings screened if unread)")
def c60(x: Ctx):
    a = x.ar("auditor")
    if not a:
        return _c60_text(x)
    status = (CRITICAL if a["opinion"] in ("Adverse", "Disclaimer") else RED if a["opinion"] == "Qualified" or a["going_concern"]
              else AMBER if a["emphasis"] else GREEN)
    bits = [f"{a['opinion']} opinion"] + (["emphasis of matter"] if a["emphasis"] else []) + \
           (["material uncertainty on going concern"] if a["going_concern"] else [])
    ev = [{"title": a["quote"][:300], "url": (x.ar_src("auditor") or {}).get("url"), "source": "Auditor's report",
           "kind": "annual_report", "tier": 1}] if a.get("quote") else []
    return res(status, value=" · ".join(bits), evidence=ev, confidence="Medium", source=x.ar_src("auditor"),
               explanation=("The auditor modified the opinion or flagged going concern -- read the basis paragraph in full."
                            if status in (RED, CRITICAL) else "The auditor drew attention to a matter without modifying the opinion."
                            if status == AMBER else "Unmodified opinion with no emphasis of matter."))


_CARO_RED = {"ix", "xi", "xvii", "xix"}


@check("C61", "audit", "CARO 2020 observations", "Adverse CARO clauses (title deeds, statutory dues, defaults, fraud, cash losses, auditor resignation)")
def c61(x: Ctx):
    a = x.ar("caro")
    if not a:
        return x.ar_gap("caro", "CARO 2020 annexure to the auditor's report")
    hits = a["adverse"]
    status = GREEN
    for h in hits:
        status = worst(status, RED if h["clause"] in _CARO_RED else AMBER)
    ev = [{"title": f"Clause {h['clause']}: {h['quote'][:260]}", "url": (x.ar_src("caro") or {}).get("url"),
           "source": "CARO 2020 annexure", "kind": "annual_report", "tier": 1} for h in hits[:6]]
    return res(status, value=f"{len(hits)} adverse clause(s)" if hits else "Clean", value_num=len(hits), evidence=ev,
               inputs=[{"label": "Clauses recognised", "value": str(a["clauses_seen"])}],
               confidence="Medium" if a["clauses_seen"] >= 8 else "Low",
               explanation=(_sentence([f"clause {h['clause']}: {h['finding']}" for h in hits]) if hits
                            else "No adverse remark recognised in the CARO annexure (defaults, fraud, cash losses, overdue dues, title deeds)."),
               source=x.ar_src("caro"))


@check("C62", "audit", "Internal financial control weaknesses", "Auditor's opinion on internal financial controls over financial reporting")
def c62(x: Ctx):
    a = x.ar("ifc")
    if not a:
        return x.ar_gap("ifc", "Report on internal financial controls (annexure to the auditor's report)")
    weak = a["opinion"] != "Adequate and operating effectively"
    ev = [{"title": a["quote"][:300], "url": (x.ar_src("ifc") or {}).get("url"), "source": "IFC annexure",
           "kind": "annual_report", "tier": 1}] if a.get("quote") else []
    return res(RED if weak else GREEN, value=a["opinion"], evidence=ev, confidence="Medium", source=x.ar_src("ifc"),
               explanation=("The auditor reported a material weakness in controls over financial reporting -- reported numbers carry more risk "
                            "of error until it is fixed." if weak else "The auditor found internal financial controls adequate and operating effectively."))


@check("C63", "audit", "Key audit matters & recurring observations", "KAM topics in the auditor's report; non-routine KAMs flagged")
def c63(x: Ctx):
    a = x.ar("auditor")
    if not a or not (a.get("kam_found") or a.get("no_kams")):
        return x.ar_gap("kam", "Key audit matters section of the auditor's report")
    topics, odd = a["kam_topics"], a["nonroutine"]
    status = AMBER if len(odd) >= 3 or "Going concern" in odd or "Related parties" in odd else GREEN
    if not topics:
        return res(GREEN, value="No KAMs" if a["no_kams"] else "KAMs not classified", confidence="Low", proxy=not a["no_kams"],
                   explanation=("The auditor reported no key audit matters." if a["no_kams"] else
                                "A key audit matters section was found but none of its topics matched a known category -- read it."),
                   source=x.ar_src("kam"))
    return res(status, value=f"{len(topics)} KAM topic(s)", value_num=len(topics),
               inputs=[{"label": "Topics", "value": ", ".join(topics)}], confidence="Medium", source=x.ar_src("kam"),
               explanation=(f"Non-routine KAMs: {', '.join(odd)}. These are the judgements the auditor found hardest -- read how each was tested."
                            if status == AMBER else f"KAMs cover {', '.join(topics).lower()} -- routine areas for this kind of business."))

check("C64", "audit", "Auditor independence & changes", "Screen for auditor resignations and changes")(
    _text_check("C64", "Auditor appointment / resignation filings", "", "An auditor change or resignation was disclosed -- an auditor resigning mid-term is a serious signal; read the reasons filed."))
check("C65", "audit", "Accounting policy & estimate changes", "Screen for policy / useful-life / estimate changes")(
    _text_check("C65", "Accounting policies note", "", "Policy or estimate changes were mentioned -- quantify their effect on profit."))


@check("C66", "audit", "Standalone vs consolidated divergence", "Share of consolidated revenue and PAT from outside the parent")
def c66(x: Ctx):
    sp = x.fin.standalone_pnl
    if sp is None or x.fin.pnl is None or (x.fin.pnl.basis or "").lower() != "consolidated":
        return not_testable("Needs both consolidated and standalone statements.", "Consolidated and standalone P&L")
    per = [p for p in x.fin.pnl.periods if p in sp.periods]
    if not per:
        return not_testable("Periods do not line up.", "Aligned statements")
    p = per[-1]
    cs, ss = at(x.fin.pnl, ["Sales", "Revenue"], p), at(sp, ["Sales", "Revenue"], p)
    cp, spat = at(x.fin.pnl, ["Net Profit"], p), at(sp, ["Net Profit"], p)
    rev_share = pct(None if cs is None or ss is None else cs - ss, cs, True)
    pat_share = pct(None if cp is None or spat is None else cp - spat, cp, True)
    status, notes = GREEN, []
    if pat_share is not None and pat_share > 50:
        status = AMBER; notes.append(f"{f(pat_share, '%', 0)} of group profit comes from outside the listed parent")
    if cp is not None and spat is not None and (cp > 0) != (spat > 0):
        status = AMBER; notes.append("parent and group disagree on whether the business made money")
    return res(status, value=f"Revenue {f(rev_share, '%', 0)} · PAT {f(pat_share, '%', 0)} outside parent", value_num=pat_share,
               inputs=[{"label": "Consolidated PAT", "value": f(cp)}, {"label": "Standalone PAT", "value": f(spat)}],
               explanation=_sentence(notes) if notes else "Group results are explained by the parent.",
               source=x.src("standalone"))


check("C67", "audit", "Financial reporting integrity", "Screen for restatements, prior-period errors, revised or delayed results")(
    _text_check("C67", "Results filings", "", "Restated, revised or delayed results were mentioned -- find what changed and why."))


# =============================================================================
# CATEGORY 9 -- Taxation and statutory compliance
# =============================================================================


@check("C68", "tax", "Effective tax rate", "Tax expense / PBT")
def c68(x: Ctx):
    etr = x.pnl("Tax %")
    pbt = x.pbt
    vals = [t if p is not None and p > 0 else None for t, p in zip(etr, pbt)]
    now, prev = latest(vals)
    if now is None:
        return not_testable("No profitable year to compute a tax rate on.", "Tax expense and positive PBT")
    vol = calc.stdev(vals[-5:])
    statutory = 25.2 if x.fin.indian else 21
    status, notes = GREEN, []
    if now < 15:
        status = AMBER; notes.append(f"ETR {f(now, '%')} vs ~{statutory}% statutory")
    if vol is not None and vol > 10:
        status = worst(status, AMBER); notes.append(f"volatile ({f(vol, ' pp')} stdev)")
    return res(status, value=f(now, "%"), value_num=now, previous=f(prev, "%"), benchmark=f"~{statutory}% statutory",
               series=x.series(vals, "%", "Effective tax rate"),
               explanation=_sentence(notes, " -- check for incentives, MAT credits or deferred-tax recognition.") if notes
               else "Tax rate is close to statutory and steady.", source=x.src())


@check("C69", "tax", "Deferred tax asset quality", "Deferred tax assets / equity, against profitability")
def c69(x: Ctx):
    if not x.fin.y_bs:
        return not_testable("No deferred-tax split.", "Deferred tax assets and MAT credit")
    dta = x.ypair(x.fin.y_bs, ["Non Current Deferred Taxes Assets", "Non Current Deferred Assets"])
    eq = x.ypair(x.fin.y_bs, ["Stockholders Equity", "Common Stock Equity"])
    r = [pct(a, b, True) for a, b in zip(dta, eq)]
    now, _ = latest(r)
    if now is None:
        return res(GREEN, value="None material", confidence="Medium", explanation="No deferred tax assets reported.", source=x.src("yahoo"))
    losses = sum(1 for p in x.pat[-3:] if p is not None and p < 0)
    status = AMBER if now > 10 and losses >= 1 else GREEN
    return res(status, value=f(now, "% of equity"), value_num=now,
               explanation=("A material deferred tax asset is carried despite recent losses -- it assumes future taxable profit."
                            if status == AMBER else "Deferred tax assets are not material or are backed by profits."), source=x.src("yahoo"))


check("C70", "tax", "Tax disputes & litigation", "Screen for tax demands, notices, searches")(
    _text_check("C70", "Contingent liabilities (tax) note", "", "Tax demands or notices were disclosed -- size them against net worth."))

@check("C71", "tax", "Overdue statutory dues", "Undisputed dues outstanding > 6 months; regularity of deposit (CARO clause vii)")
def c71(x: Ctx):
    a = x.ar("caro")
    if not a:
        return x.ar_gap("caro", "CARO 2020 clause (vii)")
    vii = [h for h in a["adverse"] if h["clause"] == "vii(a)"]
    over6 = [h for h in vii if "six months" in h["finding"]]
    status = RED if over6 else AMBER if vii else GREEN
    if not vii and a["disputed_dues"]:
        status = GREEN
    ev = [{"title": h["quote"][:300], "url": (x.ar_src("caro") or {}).get("url"), "source": "CARO clause (vii)",
           "kind": "annual_report", "tier": 1} for h in vii]
    clean = a["statutory_clean"]
    return res(status, value=("Undisputed dues > 6 months" if over6 else "Deposits not regular" if vii else "None overdue"),
               evidence=ev, confidence="Medium" if (vii or clean) else "Low", proxy=not (vii or clean),
               inputs=[{"label": "Disputed dues not deposited", "value": "Yes (see C70)" if a["disputed_dues"] else "None reported"}],
               explanation=("Undisputed statutory dues (PF, GST, TDS, income tax) have been outstanding more than six months -- "
                            "a company short of cash pays the government last." if over6 else
                            "The auditor notes delays in depositing statutory dues." if vii else
                            "The auditor reports no undisputed statutory dues outstanding beyond six months." if clean else
                            "No adverse remark on statutory dues was recognised in the CARO annexure."), source=x.ar_src("caro"))


for _id, _name, _formula, _need in [
    ("C72", "GST & indirect tax reconciliation", "Revenue vs GST turnover; ITC patterns", "Authorised GST data -- not publicly available"),
]:
    check(_id, "tax", _name, _formula)((lambda need: lambda x: not_testable("Not available from public structured data.", need))(_need))

check("C73", "tax", "Tax provisions & transfer pricing", "Screen for transfer-pricing exposure")(
    _text_check("C73", "Tax note and transfer-pricing disclosures", "", "Transfer pricing was mentioned -- check cross-border related-party flows."))


# =============================================================================
# CATEGORY 10 -- Shareholding, dilution and market signals
# =============================================================================


@check("C74", "ownership", "Promoter shareholding trend", "Promoter holding % by quarter; change over 4 and 8 quarters")
def c74(x: Ctx):
    sh = x.fin.shareholding
    if sh is None:
        return not_testable("No shareholding pattern.", "Quarterly shareholding pattern")
    prom = sh.get("Promoters")
    if not prom or not any(v is not None for v in prom):
        return res(NA, explanation="No promoter group (professionally managed / widely held).")
    now = latest(prom)[0]
    p4 = years_back(prom, 4)[0]
    p8 = years_back(prom, 8)[0] if len([v for v in prom if v is not None]) > 8 else None
    d4 = None if p4 is None else now - p4
    status = RED if d4 is not None and d4 < -5 else AMBER if d4 is not None and d4 < -2 else GREEN
    return res(status, value=f(now, "%", 2), value_num=now, previous=f(p4, "% (4Q ago)", 2), trend_=trend(prom, True, window=4, tolerance=0.02),
               series={"periods": sh.periods, "values": prom, "unit": "%", "label": "Promoters"},
               inputs=[{"label": "Δ 4 quarters", "value": f(d4, " pp", 2)}, {"label": "8 quarters ago", "value": f(p8, "%", 2)}],
               explanation=(f"Promoters have cut their stake {f(-d4, ' pp', 2)} in a year -- find out who bought and why they sold."
                            if status != GREEN else "Promoter holding is stable."), source=x.src("shareholding"))


check("C75", "ownership", "Promoter pledging & encumbrance", "Screen SAST / encumbrance disclosures for pledges and invocations")(
    _text_check("C75", "Pledge / encumbrance disclosures (SAST Reg. 31)", "",
                "Pledge or encumbrance disclosures were filed -- check pledged % of promoter holding and any invocation."))


@check("C76", "ownership", "Equity dilution & EPS quality", "Share count growth (3Y); PAT CAGR − EPS CAGR")
def c76(x: Ctx):
    eps = x.pnl("EPS in Rs", "EPS")
    p_c = cagr(*years_back(x.pat, 3), 3)
    e_c = cagr(*years_back(eps, 3), 3)
    shares = x.ypair(x.fin.y_bs, ["Ordinary Shares Number", "Share Issued"]) if x.fin.y_bs else []
    s_g = growth(shares[-1], shares[0]) if len(shares) > 1 else None
    if p_c is None or e_c is None:
        return not_testable("EPS or PAT not positive at both ends.", "3 years of PAT and EPS")
    gap = p_c - e_c
    status = AMBER if gap > 5 or (s_g is not None and s_g > 10) else GREEN
    return res(status, value=f"PAT {f(p_c, '%')} vs EPS {f(e_c, '%')} CAGR", value_num=gap,
               inputs=[{"label": "Share count change", "value": f(s_g, "%")}],
               explanation=("Profit growth is being diluted away -- per-share growth trails headline growth."
                            if status == AMBER else "Shareholders are getting the headline growth per share."), source=x.src())


check("C77", "ownership", "Warrants, convertibles & ESOP overhang", "Screen for warrants, preferential allotments, ESOPs, convertibles")(
    _text_check("C77", "Capital structure disclosures", "",
                "Warrant, preferential or ESOP issues were disclosed -- compute the fully diluted share count."))
check("C78", "ownership", "Capital raising & use of proceeds", "Screen monitoring-agency reports for deviations")(
    _text_check("C78", "Monitoring agency reports / statement of deviation", "",
                "Use-of-proceeds or monitoring-agency items were filed -- check for deviation from the offer document."))


@check("C79", "ownership", "Insider transactions & unusual market activity", "Insider/bulk-deal screen + 1Y drawdown + volume spikes (> 5x 60-day median)")
def c79(x: Ctx):
    hits, ev = x.evidence_for("C79")
    pr = x.fin.prices or {}
    close, vol = pr.get("close") or [], pr.get("volume") or []
    dd = spikes = None
    if len(close) > 30:
        peak, dd = close[0], 0.0
        for c in close:
            peak = max(peak, c)
            dd = min(dd, c / peak - 1)
        dd *= -100
    if len(vol) > 70:
        spikes = 0
        for i in range(60, len(vol)):
            base = statistics.median(vol[i - 60:i])
            if base and vol[i] > base * 5:
                spikes += 1
    if not x.corpus and dd is None:
        return not_testable("No filings or price history.", "Insider trading disclosures and price-volume data")
    status = AMBER if hits or (dd is not None and dd > 50) or (spikes or 0) >= 3 else GREEN
    return res(status, value=f"drawdown {f(dd, '%', 0)} · {spikes if spikes is not None else 'n/a'} volume spikes", value_num=dd,
               proxy=True, evidence=ev, confidence="Low",
               explanation=("Unusual price/volume activity or insider-dealing items -- line them up against disclosure dates. Unusual trading is not proof of misconduct."
                            if status == AMBER else "No unusual price-volume behaviour over the last year."))


# =============================================================================
# CATEGORY 11 -- Growth quality and sustainability
# =============================================================================


@check("C80", "growth", "Organic vs inorganic growth", "Acquisition / merger disclosures against revenue step-ups")
def c80(x: Ctx):
    hits, ev = x.evidence_for("C80")
    g = yoy(x.sales)
    jump = latest(g)[0]
    if not x.corpus and jump is None:
        return not_testable("No disclosures or revenue history.", "Acquisition disclosures")
    status = AMBER if hits and jump is not None and jump > 25 else GREEN
    return res(status, value=f"{len(hits)} M&A mention(s) · latest YoY {f(jump, '%')}", proxy=True, evidence=ev, confidence="Low",
               explanation=("Revenue jumped in a year with M&A activity -- separate acquired revenue before reading the growth rate."
                            if status == AMBER else "No sign that reported growth is mostly acquired." if not hits
                            else "M&A activity mentioned; growth does not show an acquisition step-up."))


@check("C81", "growth", "Sustainable growth rate", "SGR = ROE × retention (1 − payout); vs 3Y sales CAGR")
def c81(x: Ctx):
    eq = x.equity
    roe = [pct(p, avg(eq[i - 1], eq[i]) if i else None, True) for i, p in enumerate(x.pat)]
    payout = x.pnl("Dividend Payout %")
    r, po = latest(roe)[0], latest(payout)[0]
    if r is None:
        return not_testable("ROE not computable.", "PAT and equity")
    sgr = r * (1 - (po or 0) / 100)
    actual = cagr(*years_back(x.sales, 3), 3)
    b0, b1 = years_back(x.borrowings, 3)
    debt_up = b0 is not None and b1 is not None and b1 > b0 * 1.3 and b1 - b0 > 1
    status = AMBER if actual is not None and actual > sgr + 10 and debt_up else GREEN
    return res(status, value=f"SGR {f(sgr, '%')} vs growth {f(actual, '%')}", value_num=sgr,
               inputs=[{"label": "ROE", "value": f(r, "%")}, {"label": "Payout", "value": f(po, "%")}],
               explanation=("Growth is outrunning what retained earnings can fund, and debt is filling the gap."
                            if status == AMBER else "Growth is within what the business can fund itself."), source=x.src())


@check("C82", "growth", "Order book quality & conversion", "Order book / revenue; conversion; cancellations", only_for=("epc",))
def c82(x: Ctx):
    return not_testable("Order book figures come from investor presentations and concalls, not structured data.",
                        "Order book disclosures by quarter")


@check("C83", "growth", "Capacity utilisation proxy", "Sales / average net block (asset turnover) trend", not_for=("financial",))
def c83(x: Ctx):
    fa = x.bs("Fixed Assets")
    turn = [div(s, avg(fa[i - 1], fa[i]) if i else None, True) for i, s in enumerate(x.sales)]
    t0, t1 = years_back(turn, 3)
    if t0 is None or t1 is None:
        return not_testable("Not enough history.", "Sales and net block")
    status = AMBER if t1 < t0 * 0.75 else GREEN
    return res(status, value=f(t1, "x", 2), value_num=t1, previous=f(t0, "x (3Y ago)", 2), trend_=trend(turn, True), proxy=True,
               series=x.series(turn, "x", "Asset turnover"),
               explanation=("Each rupee of fixed assets now produces a quarter less revenue -- capacity added ahead of demand, or idle."
                            if status == AMBER else "Asset turnover is holding up.") + " (Proxy: utilisation itself is not disclosed in structured form.)",
               source=x.src())


@check("C84", "growth", "Customer retention & recurring revenue", "Renewals, churn, repeat business")
def c84(x: Ctx):
    return not_testable("Retention metrics are disclosed only by some companies, in presentations.", "Retention / churn disclosures")


@check("C85", "growth", "Growth funding & execution risk", "Σ investing outflow (3Y) / Σ CFO (3Y); borrowings change")
def c85(x: Ctx):
    cfi = x.cf("Cash from Investing Activity")
    i3, c3 = calc.total(calc.last_n(cfi, 3)), calc.total(calc.last_n(x.cfo, 3))
    if i3 is None or c3 is None:
        return not_testable("Cash flow history missing.", "3 years of CFO and investing cash flow")
    b0, b1 = years_back(x.borrowings, 3)
    debt_g = growth(b1, b0)
    out = -i3
    r = div(out, c3, True)
    status = GREEN
    if out > 0 and (c3 <= 0 or (r is not None and r > 2)) and (debt_g or 0) > 50:
        status = RED
    elif out > 0 and (c3 <= 0 or (r is not None and r > 1.3)) and (debt_g or 0) > 30:
        status = AMBER
    return res(status, value=(f"investing {f(r, 'x', 2)} of CFO" if r is not None else f"CFO {f(c3, ' Cr', 0)} (3Y)"), value_num=r,
               inputs=[{"label": "Σ investing 3Y", "value": f(i3, " Cr", 0)}, {"label": "Σ CFO 3Y", "value": f(c3, " Cr", 0)},
                       {"label": "Borrowings change 3Y", "value": f(debt_g, "%")}],
               explanation=("Expansion is being paid for with new debt well beyond what operations generate."
                            if status != GREEN else "Investment is broadly funded from operating cash."), source=x.src())


# =============================================================================
# CATEGORY 12 -- News, external intelligence and early warning
# =============================================================================


@check("C86", "external", "Credit rating changes", "Screen rating filings and news for downgrades, negative outlooks, INC")
def c86(x: Ctx):
    hits, ev = x.evidence_for("C86")
    status, conf, note = textscan.classify(hits, len(x.corpus))
    links = [{"date": None, "title": r.get("title"), "url": r.get("url"), "source": "Screener.in (rating agency PDF)",
              "kind": "rating", "tier": 1} for r in x.fin.credit_ratings[:4]]
    if status == NT and not links:
        return not_testable("No rating filings or news retrieved.", "Rating rationales (CRISIL / ICRA / CARE / India Ratings)")
    if status == NT:
        status, conf = GREEN, "Low"
    negatives = [h for h in hits if re_negative(h.item.title + " " + (h.item.summary or ""))]
    if hits and not negatives:
        status = GREEN
    return res(status, value=f"{len(negatives)} negative action(s)" if hits else f"{len(links)} rationale(s) on file",
               value_num=len(negatives), confidence=conf, proxy=True, evidence=ev + links,
               explanation=("Rating agencies have flagged deterioration -- read the rationale for liquidity, working-capital and promoter-support concerns."
                            if negatives else note or "No downgrade or negative outlook found; read the latest rationale linked."))


def re_negative(text: str) -> bool:
    import re
    return re.search(r"downgrad|negative|watch|not cooperating|\bINC\b", text, re.I) is not None


check("C87", "external", "Regulatory, legal & insolvency developments", "Screen for SEBI, NCLT/IBC, ED/CBI/SFIO, CCI, penalties")(
    _text_check("C87", "Regulatory orders and court records", "",
                "Regulatory or legal proceedings were mentioned -- distinguish notices and allegations from final orders before weighing them."))
check("C88", "external", "Customer, supplier & counterparty distress", "Screen for cancelled contracts, lost customers, counterparty insolvency")(
    _text_check("C88", "Counterparty news", "", "Items mention contract cancellations or counterparty distress -- size the exposure."))


@check("C89", "external", "Management guidance credibility", "Guidance given vs delivered over following quarters")
def c89(x: Ctx):
    from . import guidance as G
    hist = x.fin.guidance_history
    if not hist:
        cc = x.fin.concall or {}
        latest_g = [s for s in (cc.get("sections") or []) if s.get("heading") == "Guidance"]
        if latest_g:
            hist = {"calls": [{"quarter": None, "label": cc.get("title"), "bullets": latest_g[0].get("bullets") or [],
                               "url": cc.get("source_url")}]}
    if not hist:
        return not_testable("No concall guidance was retrieved from Drishti.", "Guidance from several quarters of concalls (Drishti)")
    out = G.assess(hist, x.fin.quarters)
    tested, pending = out["tested"], out["pending"]
    ev = [{"date": None, "title": f"{t['call']}: {t['text'][:200]}" + (f" → delivered {f(t['actual'], '%')}" if "actual" in t else " → not yet testable"),
           "url": t.get("url"), "source": "Drishti concall guidance", "kind": "concall", "tier": 1} for t in (tested + pending)[:8]]
    if not tested:
        return res(NT, evidence=ev, data_needed="Numeric guidance followed by reported quarters",
                   explanation=(f"{out['calls']} concall(s) read; " + (f"{len(pending)} numeric target(s) await the following quarters' results."
                                if pending else "no numeric revenue-growth or margin target was given.")))
    met = sum(1 for t in tested if t["met"])
    rate = met / len(tested) * 100
    status = GREEN if rate >= 67 else AMBER if rate >= 34 else RED
    missed = [t for t in tested if not t["met"]]
    return res(status, value=f"{met} of {len(tested)} targets met", value_num=rate, evidence=ev, confidence="Medium" if len(tested) >= 3 else "Low",
               inputs=[{"label": f"{t['call']} {t['metric']}", "value": f"guided {f(t['low'], '', 1)}-{f(t['high'], '%', 1)}, delivered {f(t['actual'], '%')}"}
                       for t in tested[:6]],
               benchmark="Met = delivered ≥ low end less 2 pp (growth) / 1 pp (margin), over the next four quarters",
               explanation=("Management has delivered on most numeric guidance." if status == GREEN else
                            f"Missed: {'; '.join(t['call'] + ' ' + t['metric'] for t in missed[:4])}. Repeated misses lower the weight to put on "
                            "the current outlook."), source=x.src("quarters"))


@check("C90", "external", "Cross-source contradictions & red-flag commentary", "Concall red flags (Drishti) + share of negative-sentiment news")
def c90(x: Ctx):
    cc = x.fin.concall or {}
    flags = []
    for s in cc.get("sections") or []:
        if s.get("heading") in ("Red flags", "Negatives"):
            flags.extend(s.get("bullets") or [])
    news = [e for e in x.corpus if e.kind == "news"]
    tagged = [e for e in news if e.sentiment]
    neg = [e for e in tagged if str(e.sentiment).lower().startswith("neg")]
    neg_share = pct(len(neg), len(tagged), True) if tagged else None
    if not flags and neg_share is None:
        if not news:
            return not_testable("No concall analysis or sentiment-tagged news retrieved.", "Drishti concall and news")
        return res(GREEN, value=f"{len(news)} articles screened", confidence="Low",
                   explanation="No analysed red-flag commentary available; news was screened by the other checks.")
    status = AMBER if len(flags) >= 3 or (neg_share is not None and neg_share > 40) else GREEN
    ev = [{"date": None, "title": b, "url": cc.get("source_url"), "source": "Drishti concall analysis", "kind": "concall", "tier": 1}
          for b in flags[:5]] + [e.as_dict() for e in neg[:3]]
    return res(status, value=f"{len(flags)} concall red flag(s) · {f(neg_share, '% negative news', 0)}", value_num=len(flags),
               confidence="Medium", evidence=ev,
               explanation=("The latest concall analysis and news flow carry several warnings -- compare them with what the results show."
                            if status == AMBER else "Commentary and news flow are not predominantly negative."))


# =============================================================================
# Sector template -- banks, NBFCs and insurers (in place of the industrial checks)
# =============================================================================


@check("S01", "sector", "Financing margin trend", "Financing profit / revenue (Screener 'Financing Margin %')", only_for=("financial",))
def s01(x: Ctx):
    m = x.pnl("Financing Margin %")
    now, prev = latest(m)
    if now is None:
        return not_testable("No financing margin.", "Net interest income and revenue")
    t0, _ = years_back(m, 3)
    status = AMBER if t0 is not None and now < t0 - 5 else GREEN
    return res(status, value=f(now, "%"), value_num=now, previous=f(prev, "%"), trend_=trend(m, True),
               series=x.series(m, "%", "Financing margin"),
               explanation="Financing margin has compressed materially." if status == AMBER else "Financing margin is stable.", source=x.src())


@check("S02", "sector", "Balance sheet growth vs earnings growth", "Deposits + borrowings growth (3Y) vs revenue growth (3Y)", only_for=("financial",))
def s02(x: Ctx):
    liab = [None if a is None and b is None else (a or 0) + (b or 0) for a, b in zip(x.bs("Deposits"), x.borrowings)]
    l_c, r_c = cagr(*years_back(liab, 3), 3), cagr(*years_back(x.sales, 3), 3)
    if l_c is None or r_c is None:
        return not_testable("Not enough history.", "Deposits, borrowings and revenue")
    status = AMBER if l_c > r_c + 10 else GREEN
    return res(status, value=f"funding {f(l_c, '%')} vs revenue {f(r_c, '%')} CAGR", value_num=l_c - r_c,
               explanation=("Funding is growing far faster than earnings -- yields are falling or new book is not yet earning."
                            if status == AMBER else "Funding and earnings grow together."), source=x.src())


@check("S03", "sector", "Return on equity", "PAT / average equity", only_for=("financial",))
def s03(x: Ctx):
    eq = x.equity
    roe = [pct(p, avg(eq[i - 1], eq[i]) if i else None, True) for i, p in enumerate(x.pat)]
    now, prev = latest(roe)
    if now is None:
        return not_testable("ROE not computable.", "PAT and equity")
    status = RED if now < 5 else AMBER if now < 10 else GREEN
    return res(status, value=f(now, "%"), value_num=now, previous=f(prev, "%"), trend_=trend(roe, True),
               series=x.series(roe, "%", "ROE"), explanation="Weak returns on equity." if status != GREEN else "Healthy returns on equity.",
               source=x.src())


for _id, _name in [("S04", "Gross / net NPA & provision coverage"), ("S05", "Slippages, write-offs & restructured book"),
                   ("S06", "Capital adequacy (CRAR / CET1)"), ("S07", "CASA, LCR & ALM mismatches"),
                   ("S08", "Stage 2 / Stage 3 assets & collection efficiency")]:
    check(_id, "sector", _name, "From the lender's quarterly disclosures", only_for=("financial",))(
        lambda x: not_testable("Asset-quality and capital disclosures are not yet extracted into structured data.",
                               "Lender's quarterly asset-quality and capital disclosures"))


# Registration order follows the source layout; keep the checklist in ID order.
REGISTRY.sort(key=lambda c: (c.id[0] != "C", int(c.id[1:])))
