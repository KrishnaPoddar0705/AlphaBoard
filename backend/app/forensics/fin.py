"""
Layer 2 -- normalisation. Every statement becomes a `Table`: periods oldest-first and
named rows of floats (or None) aligned to them, in one stated unit and one stated basis.

Rules this layer enforces so the calculation layer never has to:

* A missing cell is None, never 0. A row that is not reported is absent, never zeros.
* Columns that are not a reporting period (Screener's 'TTM') are dropped, so a ratio is
  never taken between an annual figure and a trailing-twelve-month one.
* Each Table carries its source and basis. A formula takes all its inputs from one
  Table set (see Fin.screener / Fin.yahoo) -- Screener's consolidated revenue is never
  divided by Yahoo's balance sheet, which may be on a different basis or year end.
"""
import re
from dataclasses import dataclass, field
from typing import Any, Dict, Iterable, List, Optional

_PERIOD = re.compile(r"^[A-Z][a-z]{2} \d{4}$")


@dataclass
class Table:
    periods: List[str]
    rows: Dict[str, List[Optional[float]]]
    source: str
    basis: Optional[str] = None
    unit: str = "₹ Cr"
    url: Optional[str] = None

    def get(self, *names: str) -> Optional[List[Optional[float]]]:
        """The first of `names` that is present (aliases across sources and sectors)."""
        for n in names:
            if n in self.rows:
                return self.rows[n]
        lowered = {k.lower(): v for k, v in self.rows.items()}
        for n in names:
            if n.lower() in lowered:
                return lowered[n.lower()]
        return None

    def has(self, *names: str) -> bool:
        s = self.get(*names)
        return s is not None and any(v is not None for v in s)

    @property
    def n(self) -> int:
        return len(self.periods)


def _num(v: Any) -> Optional[float]:
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v) if v == v else None  # NaN -> None
    return None


def table_from_screener(raw: Optional[Dict[str, Any]], source_url: Optional[str], basis: Optional[str]) -> Optional[Table]:
    """Screener's {columns, rows} -> Table. Only real period columns survive."""
    if not raw or not raw.get("columns") or not raw.get("rows"):
        return None
    cols = raw["columns"]
    keep = [i for i, c in enumerate(cols) if i > 0 and _PERIOD.match(str(c))]
    if not keep:
        return None
    rows: Dict[str, List[Optional[float]]] = {}
    for r in raw["rows"]:
        label = str(r[0]).strip()
        # Screener appends an explanation to some labels ('CFO/EBITDA Share of ...').
        label = label.split(" Share of ")[0].strip()
        rows[label] = [_num(r[i]) if i < len(r) else None for i in keep]
    return Table([str(cols[i]) for i in keep], rows, "Screener.in", basis, "₹ Cr", source_url)


def table_from_frame(df: Any, source_url: str, indian: bool) -> Optional[Table]:
    """A yfinance statement DataFrame (rows = line items, columns = dates) -> Table."""
    try:
        if df is None or df.empty:
            return None
        dates = sorted(df.columns)
    except Exception:
        return None
    divisor, unit = (1e7, "₹ Cr") if indian else (1e6, "millions")
    rows: Dict[str, List[Optional[float]]] = {}
    for label in df.index:
        vals: List[Optional[float]] = []
        for d in dates:
            v = _num(df.loc[label, d])
            vals.append(None if v is None else v / divisor)
        if any(v is not None for v in vals):
            rows[str(label)] = vals
    if not rows:
        return None
    periods = [d.strftime("%b %Y") if hasattr(d, "strftime") else str(d) for d in dates]
    return Table(periods, rows, "Yahoo Finance", "Consolidated (as reported to Yahoo)", unit, source_url)


def align(a: Table, b: Table) -> List[str]:
    """Periods present in both tables, oldest first."""
    return [p for p in a.periods if p in b.periods]


def at(t: Table, names: Iterable[str], period: str) -> Optional[float]:
    s = t.get(*names)
    if s is None or period not in t.periods:
        return None
    return s[t.periods.index(period)]


@dataclass
class EvidenceItem:
    date: Optional[str]
    title: str
    summary: Optional[str]
    url: Optional[str]
    source: str
    kind: str          # announcement | news | concall | rating | annual_report
    tier: int          # 1 official, 2 established press, 3 other
    sentiment: Optional[str] = None

    def as_dict(self) -> Dict[str, Any]:
        return {"date": self.date, "title": self.title, "summary": self.summary, "url": self.url,
                "source": self.source, "kind": self.kind, "tier": self.tier, "sentiment": self.sentiment}


@dataclass
class Fin:
    """Everything the calculation layer may read for one company."""
    ticker: str
    name: Optional[str] = None
    sector: Optional[str] = None
    industry: Optional[str] = None
    market_cap_cr: Optional[float] = None
    indian: bool = True
    # Screener (primary history, up to 12 years) -- one basis per Table set
    pnl: Optional[Table] = None
    bs: Optional[Table] = None
    cf: Optional[Table] = None
    ratios: Optional[Table] = None
    quarters: Optional[Table] = None
    shareholding: Optional[Table] = None
    standalone_pnl: Optional[Table] = None
    # Yahoo (line-item detail, ~4 years)
    y_is: Optional[Table] = None
    y_bs: Optional[Table] = None
    y_cf: Optional[Table] = None
    prices: Optional[Dict[str, List[float]]] = None   # {"close": [...], "volume": [...]}
    evidence: List[EvidenceItem] = field(default_factory=list)
    concall: Optional[Dict[str, Any]] = None           # Drishti concall payload, if any
    credit_ratings: List[Dict[str, Any]] = field(default_factory=list)
    annual_reports: List[Dict[str, Any]] = field(default_factory=list)
    # Parsed latest annual report (annual_report.py): {"meta": {...}, "<section>": findings}
    annual: Optional[Dict[str, Any]] = None
    guidance_history: Optional[Dict[str, Any]] = None  # Drishti guidance from recent concalls
    sources: List[Dict[str, Any]] = field(default_factory=list)  # what was pulled, and how it went

    @property
    def basis(self) -> Optional[str]:
        return self.pnl.basis if self.pnl else None


# ---------------------------------------------------------------------------
# Screener-shaped statements from Yahoo, for when Screener has nothing
# ---------------------------------------------------------------------------

YAHOO_BASIS = "Consolidated (Yahoo Finance)"


def _ops(a: List[Optional[float]], b: List[Optional[float]], fn) -> List[Optional[float]]:
    return [None if x is None or y is None else fn(x, y) for x, y in zip(a, b)]


def statements_from_yahoo(y_is: Optional[Table], y_bs: Optional[Table], y_cf: Optional[Table]):
    """(pnl, bs, cf, ratios) Tables with Screener's line names, built from Yahoo's statements.

    Every check reads Screener's labels ('Sales', 'Net Profit', 'Cash from Operating
    Activity', ...). When Screener returns nothing -- an SME listing it does not carry, or
    a scrape that failed -- the same checks run on Yahoo's line items instead, mapped
    here. Only direct mappings and plain arithmetic on reported lines; a line Yahoo does
    not report stays missing, so its checks stay NOT_TESTABLE. Yahoo carries ~4 years,
    so multi-year checks have less history than on Screener.
    """
    if y_is is None:
        return None, None, None, None
    periods = y_is.periods
    unit, url = y_is.unit, y_is.url
    divisor = 1e7 if unit == "₹ Cr" else 1e6

    def col(t: Optional[Table], *names: str) -> List[Optional[float]]:
        if t is None:
            return [None] * len(periods)
        s = t.get(*names)
        if s is None:
            return [None] * len(periods)
        return [s[t.periods.index(p)] if p in t.periods else None for p in periods]

    sales = col(y_is, "Total Revenue", "Operating Revenue")
    other = col(y_is, "Other Non Operating Income Expenses", "Other Income Expense")
    ebitda = col(y_is, "EBITDA", "Normalized EBITDA")
    # Screener's Operating Profit excludes other income; Yahoo's EBITDA includes it.
    op = [e if o is None else (None if e is None else e - o) for e, o in zip(ebitda, other)]
    pbt = col(y_is, "Pretax Income")
    tax = col(y_is, "Tax Provision")
    eps = [None if v is None else v * divisor for v in col(y_is, "Diluted EPS", "Basic EPS")]  # per share, not in Cr
    pnl_rows = {
        "Sales": sales,
        "Expenses": _ops(sales, op, lambda a, b: a - b),
        "Operating Profit": op,
        "Other Income": other,
        "Interest": col(y_is, "Interest Expense", "Interest Expense Non Operating"),
        "Depreciation": col(y_is, "Reconciled Depreciation", "Depreciation And Amortization In Income Statement"),
        "Profit before tax": pbt,
        "Tax %": _ops(tax, pbt, lambda t, p: t / p * 100 if p else None),
        "Net Profit": col(y_is, "Net Income", "Net Income Common Stockholders"),
        "EPS in Rs": eps,
    }

    equity = col(y_bs, "Stockholders Equity", "Common Stock Equity")
    capital = col(y_bs, "Common Stock", "Capital Stock")
    bs_rows = {
        "Equity Capital": capital,
        "Reserves": _ops(equity, capital, lambda e, c: e - c),
        "Borrowings": col(y_bs, "Total Debt"),
        "Fixed Assets": col(y_bs, "Net PPE"),
        "CWIP": col(y_bs, "Construction In Progress"),
        "Investments": col(y_bs, "Investments And Advances"),
        "Total Assets": col(y_bs, "Total Assets"),
    }

    cfo = col(y_cf, "Operating Cash Flow", "Cash Flow From Continuing Operating Activities")
    cf_rows = {
        "Cash from Operating Activity": cfo,
        "Cash from Investing Activity": col(y_cf, "Investing Cash Flow"),
        "Cash from Financing Activity": col(y_cf, "Financing Cash Flow"),
        "Free Cash Flow": col(y_cf, "Free Cash Flow"),
    }

    recv = col(y_bs, "Accounts Receivable", "Receivables")
    inv = col(y_bs, "Inventory")
    pay = col(y_bs, "Accounts Payable", "Payables")
    cogs = col(y_is, "Cost Of Revenue")
    cur_liab = col(y_bs, "Current Liabilities")
    ebit = _ops(pbt, pnl_rows["Interest"], lambda a, b: a + b)
    cap_emp = _ops(bs_rows["Total Assets"], cur_liab, lambda a, b: a - b)
    debtor_days = _ops(recv, sales, lambda r, s: r / s * 365 if s else None)
    inv_days = _ops(inv, cogs, lambda i, c: i / c * 365 if c else None)
    pay_days = _ops(pay, cogs, lambda p, c: p / c * 365 if c else None)
    ratio_rows = {
        "Debtor Days": debtor_days,
        "Inventory Days": inv_days,
        "Days Payable": pay_days,
        "Cash Conversion Cycle": [None if d is None or i is None or p is None else d + i - p
                                  for d, i, p in zip(debtor_days, inv_days, pay_days)],
        "ROCE %": _ops(ebit, cap_emp, lambda e, c: e / c * 100 if c > 0 else None),
    }

    def table(rows: Dict[str, List[Optional[float]]]) -> Optional[Table]:
        kept = {k: v for k, v in rows.items() if any(x is not None for x in v)}
        return Table(periods, kept, "Yahoo Finance", YAHOO_BASIS, unit, url) if kept else None

    pnl = table(pnl_rows)
    if pnl is None or not pnl.has("Sales") or not pnl.has("Net Profit"):
        return None, None, None, None
    return pnl, table(bs_rows), table(cf_rows), table(ratio_rows)
