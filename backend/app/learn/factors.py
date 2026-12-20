"""
Every number on the Factor Board, computed here and nowhere else.

Pure functions over weekly closes: no network, no LLM. The model only supplies the
structure (which inputs, their share of a cost bucket, a pass-through guess); this
module turns that into correlation, beta, volatility, a statistical projection and
the margin arithmetic.

Conventions
    cost_pct      the input's cost as % of sales   (bucket % of sales x share of bucket)
    pass_through  0..1, how much of a price move the company passes on to customers
    opm           operating (EBITDA) margin, % of sales
"""
import math
from datetime import datetime, timezone
from typing import Dict, List, Optional, Tuple

import numpy as np

Series = List[Tuple[int, float]]


def _week(ts: int) -> Tuple[int, int]:
    # +12h so a Sunday-night futures bar and a Monday-morning NSE bar share a week.
    y, w, _ = datetime.fromtimestamp(ts + 43200, tz=timezone.utc).isocalendar()
    return (y, w)


def align(a: Series, b: Series) -> Tuple[np.ndarray, np.ndarray]:
    ma = {_week(t): c for t, c in a}
    mb = {_week(t): c for t, c in b}
    keys = sorted(set(ma) & set(mb))
    return np.array([ma[k] for k in keys], float), np.array([mb[k] for k in keys], float)


def _rets(x: np.ndarray) -> np.ndarray:
    return np.diff(np.log(x))


def _r(v: Optional[float], n: int = 3) -> Optional[float]:
    return None if v is None or not math.isfinite(v) else round(float(v), n)


def link(stock: Series, proxy: Series) -> Dict[str, Optional[float]]:
    """Correlation of weekly log returns over 1y and 3y, and the stock's beta to the proxy (3y)."""
    s, p = align(stock, proxy)
    out: Dict[str, Optional[float]] = {"corr_1y": None, "corr_3y": None, "beta": None, "weeks": int(len(s))}
    if len(s) < 30:
        return out
    rs, rp = _rets(s), _rets(p)
    out["corr_3y"] = _r(np.corrcoef(rs, rp)[0, 1])
    if len(rs) >= 40:
        out["corr_1y"] = _r(np.corrcoef(rs[-52:], rp[-52:])[0, 1])
    cov = np.cov(rs, rp)  # one ddof for both terms, or beta is biased by n/(n-1)
    out["beta"] = _r(float(cov[0, 1] / cov[1, 1])) if cov[1, 1] > 0 else None
    return out


def stats(series: Series) -> Dict[str, Optional[float]]:
    c = np.array([v for _, v in series], float)
    last = float(c[-1])
    yr = c[-53] if len(c) > 53 else c[0]
    lo, hi = float(c.min()), float(c.max())
    return {
        "last": _r(last, 4),
        "chg_1y": _r((last / yr - 1) * 100, 1),
        "range_pos": _r((last - lo) / (hi - lo) * 100, 0) if hi > lo else None,  # 0 = 3y low, 100 = 3y high
        "vol_ann": _r(float(np.std(_rets(c))) * math.sqrt(52) * 100, 1),
        "lo_3y": _r(lo, 4), "hi_3y": _r(hi, 4),
    }


def history(series: Series, weeks: int = 104) -> List[List[float]]:
    return [[t, round(v, 4)] for t, v in series[-weeks:]]


def projection(series: Series, weeks: int = 26, step: int = 2) -> Dict[str, object]:
    """AR(1) on log price: drifts toward its 3y mean at the speed the data shows, with 1σ/2σ bands.

    A statistical baseline, not a view: it says where the price tends to go from here
    given how it has behaved, nothing about supply, demand or policy.
    """
    y = np.log(np.array([v for _, v in series], float))
    x0, x1 = y[:-1], y[1:]
    phi, a = np.polyfit(x0, x1, 1)
    resid = x1 - (phi * x0 + a)
    sigma = float(np.std(resid))
    phi = float(min(max(phi, 0.80), 0.999))
    mu = float(np.mean(y)) if phi < 0.999 else float(y[-1])
    last_t, last = series[-1][0], y[-1]
    pts = []
    for h in range(0, weeks + 1, step):
        mean = mu + phi ** h * (last - mu)
        var = sigma ** 2 * (1 - phi ** (2 * h)) / (1 - phi ** 2)
        sd = math.sqrt(var)
        pts.append({
            "t": last_t + h * 7 * 86400,
            "mid": round(math.exp(mean), 4),
            "lo1": round(math.exp(mean - sd), 4), "hi1": round(math.exp(mean + sd), 4),
            "lo2": round(math.exp(mean - 2 * sd), 4), "hi2": round(math.exp(mean + 2 * sd), 4),
        })
    exp_chg = (pts[-1]["mid"] / math.exp(last) - 1) * 100
    half_life = math.log(0.5) / math.log(phi) if phi < 0.999 else None
    return {"points": pts, "exp_chg_6m": _r(exp_chg, 1), "half_life_w": _r(half_life, 0),
            "method": "AR(1) mean reversion on 3y weekly log prices"}


def margin(cost_pct: float, pass_through: float, opm: Optional[float],
           vol_ann: Optional[float], exp_chg: Optional[float]) -> Dict[str, Optional[float]]:
    """What a price move in one input does to the operating margin and EBITDA."""
    kept = cost_pct * (1 - pass_through)          # % of sales the company eats
    out = {
        "bps_per_10": _r(-10 * kept, 0),           # +10% price -> margin change, bps of sales
        "ebitda_per_10": _r(-10 * kept / opm, 1) if opm and opm > 0 else None,
        "risk_pp": _r(kept * (vol_ann or 0) / 100, 2) if vol_ann else None,   # 1σ yearly move, pp of sales
        "forecast_bps": _r(-exp_chg * kept, 0) if exp_chg is not None else None,
    }
    out["ebitda_at_risk"] = _r(out["risk_pp"] / opm * 100, 1) if out["risk_pp"] is not None and opm and opm > 0 else None
    return out
