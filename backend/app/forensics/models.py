"""Composite screening models shown alongside the checklist: Altman Z'', Piotroski F,
DuPont. Each returns None (with a reason) rather than a number it cannot stand behind."""
from typing import Any, Dict, Optional

from . import calc
from .calc import div
from .checks import Ctx, beneish_latest, f
from .fin import at


def altman(x: Ctx) -> Dict[str, Any]:
    if x.group == "financial":
        return {"name": "Altman Z''", "value": None, "note": "Not applicable to lenders and insurers."}
    b, i = x.fin.y_bs, x.fin.y_is
    if not b or not i:
        return {"name": "Altman Z''", "value": None, "note": "Needs line-item balance sheet."}
    per = [p for p in b.periods if p in i.periods]
    if not per:
        return {"name": "Altman Z''", "value": None, "note": "Statements do not share a year."}
    p = per[-1]
    ca, cl = at(b, ["Current Assets"], p), at(b, ["Current Liabilities"], p)
    z = calc.altman_z_emerging(
        None if ca is None or cl is None else ca - cl,
        at(b, ["Retained Earnings"], p), at(i, ["EBIT"], p),
        at(b, ["Stockholders Equity", "Common Stock Equity"], p),
        at(b, ["Total Liabilities Net Minority Interest"], p), at(b, ["Total Assets"], p))
    if z is None:
        return {"name": "Altman Z''", "value": None, "note": "An input (retained earnings, EBIT, liabilities) is not reported."}
    zone = "Safe" if z > 2.6 else "Grey" if z > 1.1 else "Distress"
    return {"name": "Altman Z''", "value": round(z, 2), "zone": zone, "period": p,
            "note": "Emerging-market Z'' (no market-value term). > 2.6 safe, 1.1-2.6 grey, < 1.1 distress."}


def piotroski(x: Ctx) -> Dict[str, Any]:
    b, i, c = x.fin.y_bs, x.fin.y_is, x.fin.y_cf
    if not (b and i and c):
        return {"name": "Piotroski F", "value": None, "note": "Needs two years of line-item statements."}
    per = [p for p in b.periods if p in i.periods and p in c.periods]
    if len(per) < 2:
        return {"name": "Piotroski F", "value": None, "note": "Needs two years of line-item statements."}

    def row(p):
        return {"net_income": at(i, ["Net Income"], p), "cfo": at(c, ["Operating Cash Flow"], p),
                "total_assets": at(b, ["Total Assets"], p), "long_term_debt": at(b, ["Long Term Debt"], p) or 0.0,
                "current_assets": at(b, ["Current Assets"], p), "current_liabilities": at(b, ["Current Liabilities"], p),
                "shares": at(b, ["Ordinary Shares Number", "Share Issued"], p), "revenue": at(i, ["Total Revenue"], p),
                "gross_profit": at(i, ["Gross Profit"], p)}
    score, ran, passed = calc.piotroski(row(per[-1]), row(per[-2]))
    if score is None:
        return {"name": "Piotroski F", "value": None, "note": "Inputs missing."}
    return {"name": "Piotroski F", "value": score, "of": ran, "passed": passed, "period": per[-1],
            "note": f"{score} of {ran} computable tests passed (9 in the full model). 7+ strong, 3 or less weak."}


def dupont(x: Ctx) -> Dict[str, Any]:
    eq = x.equity
    s, p, ta = calc.latest(x.sales)[0], calc.latest(x.pat)[0], calc.latest(x.total_assets)[0]
    e = calc.latest(eq)[0]
    nm, at_, lev = div(p, s, True), div(s, ta, True), div(ta, e, True)
    if None in (nm, at_, lev):
        return {"name": "DuPont ROE", "value": None, "note": "Sales, profit, assets or equity missing."}
    roe = nm * at_ * lev * 100
    return {"name": "DuPont ROE", "value": round(roe, 1), "note":
            f"Net margin {f(nm * 100, '%')} × asset turnover {f(at_, 'x', 2)} × leverage {f(lev, 'x', 2)} (year-end balances)."}


def beneish(x: Ctx) -> Dict[str, Any]:
    out = beneish_latest(x)
    if out is None or out[0] is None:
        return {"name": "Beneish M", "value": None, "note": "Needs two years of line-item statements."}
    return {"name": "Beneish M", "value": round(out[0], 2), "zone": "Above −2.22" if out[0] > -2.22 else "Below −2.22",
            "note": f"{out[2]} model; a screen, not a finding."}


def all_models(x: Ctx) -> list:
    return [beneish(x), altman(x), piotroski(x), dupont(x)]
