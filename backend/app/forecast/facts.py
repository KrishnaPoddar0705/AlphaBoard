"""Filed results, by quarter and by fiscal year, from Screener's tables (₹ crore)."""
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from ..forensics.fin import Table, table_from_screener
from . import periods as P


def _series(t: Optional[Table], *names: str) -> Dict[int, float]:
    row = t.get(*names) if t else None
    return {q: v for p, v in zip(t.periods, row) if v is not None and (q := P.parse(p)) is not None} if row else {}


@dataclass
class Facts:
    sales: Dict[int, float] = field(default_factory=dict)
    op: Dict[int, float] = field(default_factory=dict)
    pat: Dict[int, float] = field(default_factory=dict)
    yoy: Dict[int, float] = field(default_factory=dict)       # filed YoY sales growth, %
    fy_sales: Dict[int, float] = field(default_factory=dict)  # keyed by the March quarter
    fy_op: Dict[int, float] = field(default_factory=dict)
    fy_pat: Dict[int, float] = field(default_factory=dict)
    lender: bool = False
    basis: Optional[str] = None
    url: Optional[str] = None

    @classmethod
    def of(cls, company: Dict[str, Any]) -> "Facts":
        url, basis = company.get("url"), company.get("basis")
        qt = table_from_screener(company["tables"].get("quarters"), url, basis)
        pl = table_from_screener(company["tables"].get("profit-loss"), url, basis)
        march = lambda d: {q: v for q, v in d.items() if q % 4 == 0}
        return cls(
            sales=_series(qt, "Sales", "Revenue"), op=_series(qt, "Operating Profit", "Financing Profit"),
            pat=_series(qt, "Net Profit"), yoy=_series(qt, "YoY Sales growth", "YoY Sales Growth %"),
            fy_sales=march(_series(pl, "Sales", "Revenue")), fy_op=march(_series(pl, "Operating Profit", "Financing Profit")),
            fy_pat=march(_series(pl, "Net Profit")),
            lender=bool(qt and qt.has("Financing Profit")), basis=basis, url=url)

    @property
    def latest(self) -> Optional[int]:
        return max(self.sales, default=None)

    def known(self, as_of: int) -> "Facts":
        """What had been filed once quarter `as_of` was reported. Later figures are absent."""
        cut = lambda d: {q: v for q, v in d.items() if q <= as_of}
        return Facts(cut(self.sales), cut(self.op), cut(self.pat), cut(self.yoy), cut(self.fy_sales), cut(self.fy_op),
                     cut(self.fy_pat), self.lender, self.basis, self.url)

    def growth(self, q: int) -> Optional[float]:
        now, ago = self.sales.get(q), self.sales.get(q - 4)
        return (now / ago - 1) * 100 if now is not None and ago else self.yoy.get(q)

    def margin(self, q: int) -> Optional[float]:
        s, o = self.sales.get(q), self.op.get(q)
        return o / s * 100 if s and o is not None else None

    def total(self, kind: str, last: int, n: int = 4) -> Optional[float]:
        d = getattr(self, kind)
        if n == 4 and last % 4 == 0 and last in getattr(self, f"fy_{kind}"):
            return getattr(self, f"fy_{kind}")[last]
        vals = [d.get(q) for q in range(last - n + 1, last + 1)]
        return sum(vals) if all(v is not None for v in vals) else None

    def measure(self, metric: str, last: int, n: int) -> Optional[float]:
        """`metric` over the n quarters ending `last` (growth is against the same n a year before)."""
        base, _, what = metric.partition("_")
        kind = {"revenue": "sales", "ebitda": "op", "profit": "pat"}[base]
        now = self.total(kind, last, n)
        if now is None:
            return None
        if what == "level":
            return now
        if what == "margin":
            s = self.total("sales", last, n)
            return now / s * 100 if s else None
        ago = self.total(kind, last - 4, n)
        if ago and ago > 0:
            return (now / ago - 1) * 100
        return self.yoy.get(last) if n == 1 and kind == "sales" else None
