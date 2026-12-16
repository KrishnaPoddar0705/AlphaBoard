"""
Layer 3 -- deterministic formulas. Pure functions over numbers; no I/O, no LLM.

Every function returns None rather than a misleading number:
* a zero denominator, or a missing input, is None;
* ratios whose meaning flips with a negative denominator (CFO/PAT when PAT < 0, CAGR
  from a negative base, interest cover on negative EBIT) are None unless the caller
  explicitly asks for the signed value.
"""
import math
from typing import Dict, List, Optional, Sequence, Tuple

Num = Optional[float]


def div(a: Num, b: Num, positive_denominator: bool = False) -> Num:
    if a is None or b is None or b == 0:
        return None
    if positive_denominator and b < 0:
        return None
    return a / b


def pct(a: Num, b: Num, positive_denominator: bool = False) -> Num:
    r = div(a, b, positive_denominator)
    return None if r is None else r * 100


def growth(now: Num, before: Num) -> Num:
    """Simple growth, %. None from a zero or negative base (the % is meaningless)."""
    if now is None or before is None or before <= 0:
        return None
    return (now / before - 1) * 100


def cagr(first: Num, last: Num, years: float) -> Num:
    """Compound annual growth, %. Both ends must be positive."""
    if first is None or last is None or years <= 0 or first <= 0 or last <= 0:
        return None
    return ((last / first) ** (1 / years) - 1) * 100


def avg(a: Num, b: Num) -> Num:
    if a is None or b is None:
        return None
    return (a + b) / 2


def total(values: Sequence[Num]) -> Num:
    """Sum, but only when every value is present -- a gap is never read as zero."""
    if not values or any(v is None for v in values):
        return None
    return float(sum(values))  # type: ignore[arg-type]


def last_n(series: Sequence[Num], n: int) -> List[Num]:
    return list(series[-n:]) if len(series) >= n else []


def latest(series: Optional[Sequence[Num]]) -> Tuple[Num, Num]:
    """(latest non-None, the one before it)."""
    if not series:
        return None, None
    vals = [v for v in series if v is not None]
    if not vals:
        return None, None
    return vals[-1], (vals[-2] if len(vals) > 1 else None)


def mean(values: Sequence[Num]) -> Num:
    vals = [v for v in values if v is not None]
    return sum(vals) / len(vals) if vals else None


def stdev(values: Sequence[Num]) -> Num:
    vals = [v for v in values if v is not None]
    if len(vals) < 2:
        return None
    m = sum(vals) / len(vals)
    return math.sqrt(sum((v - m) ** 2 for v in vals) / (len(vals) - 1))


def zscore(value: Num, history: Sequence[Num]) -> Num:
    """How unusual `value` is against the company's own history."""
    m, s = mean(history), stdev(history)
    if value is None or m is None or not s:
        return None
    return (value - m) / s


def trend(series: Sequence[Num], higher_is_better: bool, window: int = 3, tolerance: float = 0.05) -> Optional[str]:
    """'Improving' / 'Stable' / 'Deteriorating' comparing latest with `window` periods back.

    Tolerance is relative (5% of the older value's magnitude), with an absolute floor so
    values near zero do not swing between labels."""
    vals = [v for v in series if v is not None]
    if len(vals) < window + 1:
        return None
    now, then = vals[-1], vals[-1 - window]
    band = max(abs(then) * tolerance, 0.5)
    if abs(now - then) <= band:
        return "Stable"
    up = now > then
    return "Improving" if up == higher_is_better else "Deteriorating"


def rolling_ratio(num: Sequence[Num], den: Sequence[Num], n: int, positive_denominator: bool = True) -> Num:
    """sum(num[-n:]) / sum(den[-n:]) -- e.g. 3-year cumulative CFO / PAT."""
    a, b = total(last_n(num, n)), total(last_n(den, n))
    return div(a, b, positive_denominator)


# ---------------------------------------------------------------------------
# Composite screening models
# ---------------------------------------------------------------------------

BENEISH_COEF = {
    "const": -4.84, "DSRI": 0.920, "GMI": 0.528, "AQI": 0.404, "SGI": 0.892,
    "DEPI": 0.115, "SGAI": -0.172, "TATA": 4.679, "LVGI": -0.327,
}
BENEISH_THRESHOLD = -2.22  # Beneish (1999) eight-variable model; screening reference only


def beneish(t: Dict[str, Num], p: Dict[str, Num]) -> Tuple[Num, Dict[str, Num]]:
    """Beneish M-Score for year t against prior year p.

    Inputs (same basis, same units): revenue, cogs, receivables, current_assets, ppe,
    securities (long-term investments), total_assets, depreciation, sga,
    current_liabilities, long_term_debt, net_income, cfo.
    Returns (score, components). Score is None if any component cannot be formed.
    """
    def g(d, k):
        return d.get(k)

    comps: Dict[str, Num] = {}
    comps["DSRI"] = div(div(g(t, "receivables"), g(t, "revenue"), True), div(g(p, "receivables"), g(p, "revenue"), True))
    gm_p = div(_sub(g(p, "revenue"), g(p, "cogs")), g(p, "revenue"), True)
    gm_t = div(_sub(g(t, "revenue"), g(t, "cogs")), g(t, "revenue"), True)
    comps["GMI"] = div(gm_p, gm_t, True)

    def soft_assets(d):
        hard = _add(g(d, "current_assets"), g(d, "ppe"), g(d, "securities") or 0.0)
        return div(_sub(g(d, "total_assets"), hard), g(d, "total_assets"), True)

    comps["AQI"] = div(soft_assets(t), soft_assets(p), True)
    comps["SGI"] = div(g(t, "revenue"), g(p, "revenue"), True)
    dep_rate = lambda d: div(g(d, "depreciation"), _add(g(d, "depreciation"), g(d, "ppe")), True)  # noqa: E731
    comps["DEPI"] = div(dep_rate(p), dep_rate(t), True)
    comps["SGAI"] = div(div(g(t, "sga"), g(t, "revenue"), True), div(g(p, "sga"), g(p, "revenue"), True), True)
    lev = lambda d: div(_add(g(d, "current_liabilities"), g(d, "long_term_debt")), g(d, "total_assets"), True)  # noqa: E731
    comps["LVGI"] = div(lev(t), lev(p), True)
    comps["TATA"] = div(_sub(g(t, "net_income"), g(t, "cfo")), g(t, "total_assets"), True)

    if any(v is None for v in comps.values()):
        return None, comps
    c = BENEISH_COEF
    score = c["const"] + sum(c[k] * comps[k] for k in comps)  # type: ignore[operator]
    return score, comps


def beneish5(t: Dict[str, Num], p: Dict[str, Num]) -> Tuple[Num, Dict[str, Num]]:
    """Beneish five-variable model (DSRI, GMI, AQI, SGI, DEPI), used when SG&A, leverage
    or accrual inputs are not disclosed: M = -6.065 + 0.823 DSRI + 0.906 GMI + 0.593 AQI
    + 0.717 SGI + 0.107 DEPI."""
    _, comps = beneish(t, p)
    five = {k: comps.get(k) for k in ("DSRI", "GMI", "AQI", "SGI", "DEPI")}
    if any(v is None for v in five.values()):
        return None, five
    score = -6.065 + 0.823 * five["DSRI"] + 0.906 * five["GMI"] + 0.593 * five["AQI"] \
        + 0.717 * five["SGI"] + 0.107 * five["DEPI"]  # type: ignore[operator]
    return score, five


def altman_z_emerging(working_capital: Num, retained_earnings: Num, ebit: Num,
                      book_equity: Num, total_liabilities: Num, total_assets: Num) -> Num:
    """Altman Z''-score (1995, non-manufacturers / emerging markets), no market value term.

    Z'' = 6.56 X1 + 3.26 X2 + 6.72 X3 + 1.05 X4. Zones: > 2.6 safe, 1.1-2.6 grey, < 1.1 distress.
    Not valid for banks, NBFCs or insurers -- the caller must not apply it there.
    """
    x1 = div(working_capital, total_assets, True)
    x2 = div(retained_earnings, total_assets, True)
    x3 = div(ebit, total_assets, True)
    x4 = div(book_equity, total_liabilities, True)
    if None in (x1, x2, x3, x4):
        return None
    return 6.56 * x1 + 3.26 * x2 + 6.72 * x3 + 1.05 * x4  # type: ignore[operator]


def piotroski(cur: Dict[str, Num], prev: Dict[str, Num]) -> Tuple[Optional[int], int, List[str]]:
    """Piotroski F-score: (score, tests that could be run, names of passed tests).

    Inputs: net_income, cfo, total_assets, long_term_debt, current_assets,
    current_liabilities, shares, revenue, gross_profit. A test whose inputs are
    missing is skipped, and the caller is told how many ran.
    """
    passed: List[str] = []
    ran = 0

    def test(name: str, ok: Optional[bool]):
        nonlocal ran
        if ok is None:
            return
        ran += 1
        if ok:
            passed.append(name)

    roa = div(cur.get("net_income"), cur.get("total_assets"), True)
    roa_p = div(prev.get("net_income"), prev.get("total_assets"), True)
    cfo_a = div(cur.get("cfo"), cur.get("total_assets"), True)
    test("Positive ROA", None if roa is None else roa > 0)
    test("Positive CFO", None if cur.get("cfo") is None else cur["cfo"] > 0)  # type: ignore[operator]
    test("ROA improving", None if roa is None or roa_p is None else roa > roa_p)
    test("CFO > net income", None if cfo_a is None or roa is None else cfo_a > roa)
    lev = div(cur.get("long_term_debt"), cur.get("total_assets"), True)
    lev_p = div(prev.get("long_term_debt"), prev.get("total_assets"), True)
    test("Leverage falling", None if lev is None or lev_p is None else lev <= lev_p)
    cr = div(cur.get("current_assets"), cur.get("current_liabilities"), True)
    cr_p = div(prev.get("current_assets"), prev.get("current_liabilities"), True)
    test("Current ratio rising", None if cr is None or cr_p is None else cr > cr_p)
    sh, sh_p = cur.get("shares"), prev.get("shares")
    test("No dilution", None if sh is None or sh_p is None else sh <= sh_p * 1.005)
    gm = div(cur.get("gross_profit"), cur.get("revenue"), True)
    gm_p = div(prev.get("gross_profit"), prev.get("revenue"), True)
    test("Gross margin rising", None if gm is None or gm_p is None else gm > gm_p)
    at_ = div(cur.get("revenue"), cur.get("total_assets"), True)
    at_p = div(prev.get("revenue"), prev.get("total_assets"), True)
    test("Asset turnover rising", None if at_ is None or at_p is None else at_ > at_p)
    return (len(passed) if ran else None), ran, passed


def _add(*vals: Num) -> Num:
    if any(v is None for v in vals):
        return None
    return float(sum(vals))  # type: ignore[arg-type]


def _sub(a: Num, b: Num) -> Num:
    if a is None or b is None:
        return None
    return a - b
