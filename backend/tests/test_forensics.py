"""Forensics engine: formula edge cases, and the checklist end to end on a real Screener
page (COASTCORP fixture) with synthetic Yahoo statements."""
from pathlib import Path

import pandas as pd
import pytest

from app.forensics import calc, engine, patterns, textscan
from app.forensics.checks import CATEGORIES, NA, NT, REGISTRY
from app.forensics.patterns import score
from app.forensics.fin import EvidenceItem, Fin, Table, table_from_frame, table_from_screener
from app.screener import parse_company_page

FIXTURE = Path(__file__).parent / "fixtures" / "screener_coastcorp.html"


# ---------------------------------------------------------------------------
# Formulas
# ---------------------------------------------------------------------------

def test_div_guards_zero_and_negative_denominators():
    assert calc.div(1, 0) is None
    assert calc.div(None, 2) is None
    assert calc.div(1, -2) == -0.5
    assert calc.div(1, -2, positive_denominator=True) is None


def test_growth_and_cagr_refuse_non_positive_bases():
    assert calc.growth(10, 0) is None
    assert calc.growth(10, -5) is None          # loss -> profit is not "+300%"
    assert calc.cagr(-10, 20, 3) is None
    assert calc.cagr(100, 0, 3) is None
    assert calc.cagr(100, 133.1, 3) == pytest.approx(10.0, abs=0.01)


def test_total_never_reads_a_gap_as_zero():
    assert calc.total([1, None, 3]) is None
    assert calc.total([]) is None
    assert calc.total([1, 2, 3]) == 6


def test_rolling_ratio_with_negative_profit_is_none():
    # 3-year CFO/PAT with cumulative losses has no meaning.
    assert calc.rolling_ratio([10, 10, 10], [-5, -5, 2], 3) is None
    assert calc.rolling_ratio([10, 10, 10], [10, 10, 10], 3) == 1.0
    assert calc.rolling_ratio([10, None, 10], [10, 10, 10], 3) is None


def test_trend_labels():
    assert calc.trend([10, 11, 12, 20], True) == "Improving"
    assert calc.trend([10, 11, 12, 5], True) == "Deteriorating"
    assert calc.trend([10, 10, 10, 10.2], True) == "Stable"
    assert calc.trend([1, 2], True) is None


def _beneish_year(**kw):
    base = dict(revenue=1000, cogs=600, receivables=100, current_assets=400, ppe=500, securities=0,
                total_assets=1000, depreciation=50, sga=100, current_liabilities=200, long_term_debt=200,
                net_income=80, cfo=90)
    base.update(kw)
    return base


def test_beneish_neutral_company_scores_low():
    score, comps = calc.beneish(_beneish_year(), _beneish_year())
    # All indices 1.0 and accruals slightly negative -> well below -2.22.
    assert comps["DSRI"] == pytest.approx(1.0)
    assert score == pytest.approx(-4.84 + 0.92 + 0.528 + 0.404 + 0.892 + 0.115 - 0.172 - 0.327 + 4.679 * (-0.01), abs=1e-6)
    assert score < calc.BENEISH_THRESHOLD


def test_beneish_receivables_blowout_raises_score():
    clean, _ = calc.beneish(_beneish_year(), _beneish_year())
    stuffed, comps = calc.beneish(_beneish_year(revenue=1300, receivables=300, net_income=150, cfo=20), _beneish_year())
    assert comps["DSRI"] > 2
    assert stuffed > clean


def test_beneish_missing_input_is_none_not_zero():
    score, comps = calc.beneish(_beneish_year(sga=None), _beneish_year())
    assert score is None and comps["SGAI"] is None
    five, _ = calc.beneish5(_beneish_year(sga=None), _beneish_year())
    assert five is not None


def test_altman_rejects_missing_inputs():
    assert calc.altman_z_emerging(1, 1, 1, 1, 1, None) is None
    z = calc.altman_z_emerging(100, 200, 150, 500, 500, 1000)
    assert z == pytest.approx(6.56 * 0.1 + 3.26 * 0.2 + 6.72 * 0.15 + 1.05 * 1.0)


def test_piotroski_counts_only_runnable_tests():
    cur = dict(net_income=10, cfo=15, total_assets=100, long_term_debt=10, current_assets=50, current_liabilities=25,
               shares=10, revenue=100, gross_profit=40)
    prev = dict(cur, net_income=8, long_term_debt=12, current_assets=45, gross_profit=38, total_assets=100)
    score, ran, passed = calc.piotroski(cur, prev)
    assert ran == 9 and score == len(passed)
    s2, ran2, _ = calc.piotroski({**cur, "gross_profit": None}, prev)
    assert ran2 == 8


# ---------------------------------------------------------------------------
# Normalisation
# ---------------------------------------------------------------------------

def test_screener_table_drops_ttm_and_keeps_gaps():
    t = table_from_screener({"columns": ["Line item", "Mar 2025", "Mar 2026", "TTM"],
                             "rows": [["Sales", 10.0, "", 12.0]]}, None, "Consolidated")
    assert t.periods == ["Mar 2025", "Mar 2026"]
    assert t.rows["Sales"] == [10.0, None]


def test_yahoo_frame_converts_to_crore_oldest_first():
    df = pd.DataFrame({pd.Timestamp("2026-03-31"): [2e9], pd.Timestamp("2025-03-31"): [1e9]}, index=["Total Revenue"])
    t = table_from_frame(df, "u", indian=True)
    assert t.periods == ["Mar 2025", "Mar 2026"]
    assert t.rows["Total Revenue"] == [100.0, 200.0]


# ---------------------------------------------------------------------------
# End to end on the fixture
# ---------------------------------------------------------------------------

def _yahoo(indian=True):
    cols = [pd.Timestamp(f"{y}-03-31") for y in (2023, 2024, 2025, 2026)]
    scale = 1e7
    data = {
        "Total Revenue": [800, 900, 1000, 1400], "Cost Of Revenue": [500, 560, 620, 860],
        "Gross Profit": [300, 340, 380, 540], "EBITDA": [100, 110, 120, 150], "EBIT": [80, 88, 95, 120],
        "Interest Expense": [20, 22, 25, 30], "Tax Provision": [15, 16, 18, 22], "Net Income": [45, 50, 52, 70],
        "Selling General And Administration": [60, 65, 70, 80],
    }
    bs = {
        "Accounts Receivable": [100, 120, 150, 320], "Inventory": [150, 160, 170, 260], "Current Assets": [400, 430, 480, 800],
        "Current Liabilities": [300, 320, 360, 700], "Net PPE": [400, 420, 440, 460], "Total Assets": [1000, 1050, 1120, 1500],
        "Total Debt": [300, 320, 360, 520], "Current Debt": [120, 140, 170, 330], "Long Term Debt": [180, 180, 190, 190],
        "Cash And Cash Equivalents": [40, 35, 30, 20], "Stockholders Equity": [400, 430, 460, 500],
        "Retained Earnings": [250, 280, 310, 350], "Total Liabilities Net Minority Interest": [600, 620, 660, 1000],
        "Ordinary Shares Number": [10 / scale * 1e7, 10 / scale * 1e7, 10 / scale * 1e7, 11 / scale * 1e7],
    }
    cf = {
        "Operating Cash Flow": [60, 55, 40, -10], "Capital Expenditure": [-40, -40, -45, -50],
        "Depreciation And Amortization": [20, 22, 25, 30], "Change In Working Capital": [-10, -20, -35, -90],
        "Net Income From Continuing Operations": [45, 50, 52, 70], "Income Tax Paid Supplemental Data": [14, 15, 17, 8],
        "Interest Paid Supplemental Data": [20, 22, 25, 40],
    }
    mk = lambda d: pd.DataFrame({c: [v[i] * scale for v in d.values()] for i, c in enumerate(cols)}, index=list(d))  # noqa: E731
    return {"income_stmt": mk(data), "balance_sheet": mk(bs), "cashflow": mk(cf),
            "info": {"sector": "Consumer Defensive", "industry": "Packaged Foods", "marketCap": 2.36e9},
            "prices": {"close": [100 - i * 0.1 for i in range(250)], "volume": [1000.0] * 250}}


def _raw(with_yahoo=True, evidence=()):
    page = parse_company_page(FIXTURE.read_text(), "https://www.screener.in/company/COASTCORP/consolidated/")
    page["basis"] = "Consolidated"
    raw = {"screener_consolidated": page}
    if with_yahoo:
        raw["yahoo"] = _yahoo()
    return raw


def _run(raw, sector=None):
    log = [{"source": k, "ok": True, "error": None, "seconds": 0} for k in raw]
    fin = engine.build_fin("COASTCORP.NS", raw, log, sector)
    group = engine.sector_group(fin)
    return fin, group, engine.run_checks(fin, group)


def test_every_check_returns_a_valid_status():
    _, _, res = _run(_raw())
    assert len(res) == len(REGISTRY)
    statuses = {"GREEN", "AMBER", "RED", "CRITICAL", NT, NA}
    for r in res.values():
        assert r["status"] in statuses, r["id"]
        if r["status"] == NT:
            assert r["data_needed"], f"{r['id']} must say what data it needs"
        if r["status"] in ("AMBER", "RED", "CRITICAL"):
            assert r["explanation"] and r["severity"] and r["confidence"], r["id"]


def test_fixture_company_flags_cash_conversion():
    _, _, res = _run(_raw())
    # Coastal Corp: profits with negative operating cash flow over three years.
    assert res["C11"]["status"] == "RED"
    assert res["C13"]["status"] == "RED"
    pats = {p["id"] for p in patterns.detect(res)}
    assert "B" in pats


def test_yahoo_checks_run_on_line_items():
    _, _, res = _run(_raw())
    assert res["C18"]["status"] in ("AMBER", "RED")       # receivables more than doubled on +40% revenue
    assert res["C19"]["status"] in ("AMBER", "RED")
    assert res["C19"]["proxy"] is False
    assert res["C32"]["status"] in ("AMBER", "RED")       # 63% of debt is short-term
    assert res["C16"]["status"] != NT


def test_without_yahoo_falls_back_or_says_not_testable():
    _, _, res = _run(_raw(with_yahoo=False))
    assert res["C18"]["status"] == NT
    assert res["C19"]["proxy"] is True                    # days-ratio fallback, labelled
    assert res["C31"]["status"] == NT


def test_no_statements_never_passes():
    fin = Fin(ticker="NODATA.NS")
    res = engine.run_checks(fin, "default")
    numeric = [r for r in res.values() if r["id"] in ("C11", "C20", "C29", "C43")]
    assert all(r["status"] == NT for r in numeric)
    # No sources scanned at all -> keyword checks are untestable too, not green.
    assert res["C60"]["status"] == NT
    s = patterns.score(res)
    assert s["overall"] is None


def test_bank_gets_sector_template_not_industrial_checks():
    fin = Fin(ticker="HDFCBANK.NS", sector="Banks")
    fin.pnl = Table(["Mar 2024", "Mar 2025", "Mar 2026"],
                    {"Revenue": [100, 120, 140], "Financing Profit": [30, 32, 35], "Financing Margin %": [30, 27, 25],
                     "Net Profit": [20, 22, 25]}, "Screener.in", "Consolidated")
    group = engine.sector_group(fin)
    assert group == "financial"
    res = engine.run_checks(fin, group)
    for cid in ("C13", "C20", "C25", "C28", "C29", "C43"):
        assert res[cid]["status"] == NA, cid
    assert res["S01"]["status"] != NA
    assert res["C82"]["status"] == NA                     # order book: EPC only


def test_text_screen_tiers():
    filing = EvidenceItem("2026-05-01", "Resignation of Statutory Auditor M/s ABC & Co", None, "u", "BSE", "announcement", 1)
    rumour = EvidenceItem("2026-05-02", "Auditor resignation rumours hit stock", None, "u", "blog", "news", 3)
    hits = textscan.scan("C64", [filing])
    assert textscan.classify(hits, 1)[0] == "RED"
    hits = textscan.scan("C64", [rumour])
    assert textscan.classify(hits, 1)[0] == "AMBER"
    assert textscan.classify([], 0)[0] == NT
    assert textscan.classify([], 5)[:2] == ("GREEN", "Low")


def test_rating_upgrade_is_not_a_warning():
    up = EvidenceItem(None, "CRISIL upgrades rating to AA; outlook stable", None, "u", "CRISIL", "rating", 1)
    fin = Fin(ticker="X.NS", evidence=[up])
    res = engine.run_checks(fin, "default")
    assert res["C86"]["status"] == "GREEN"


def test_score_floors_on_critical():
    res = {f"C{i:02d}": {"id": f"C{i:02d}", "category": "revenue", "status": "GREEN", "confidence": "High"} for i in range(1, 11)}
    res["C29"] = {"id": "C29", "category": "debt", "status": "CRITICAL", "confidence": "High"}
    s = patterns.score(res)
    assert s["overall"] >= 60 and s["critical_floor"]


def test_full_report_assembles_without_network(monkeypatch):
    raw = _raw()
    monkeypatch.setattr(engine, "gather", lambda ids, progress=None: (raw, [{"source": k, "ok": True, "error": None, "seconds": 0} for k in raw]))
    monkeypatch.setattr(engine, "_screener_has", lambda code: code == "COASTCORP")
    monkeypatch.setattr(engine, "_yahoo_has", lambda sym: sym == "COASTCORP.NS")
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    snaps = []
    rep = engine.run("COASTCORP", "Food", market=None, on_progress=snaps.append)
    assert rep["listing"]["yahoo"] == "COASTCORP.NS"  # a bare symbol is an NSE listing, not a US one
    assert rep["company"]["currency_unit"] == "₹ Cr"
    # Progress ticks every category, and the last snapshot has every step finished.
    assert len(snaps) >= len(CATEGORIES)
    last = snaps[-1]
    assert all(s["status"] in ("done", "failed", "skipped") for s in last["steps"])
    assert all(c["status"] not in ("pending", "running") for c in last["checks"])
    assert rep["company"]["name"] == "Coastal Corporation Ltd"
    assert len(rep["checks"]) == len(REGISTRY)
    assert 0 < len(rep["top_flags"]) <= 10
    assert rep["narrative"]["generated_by"] == "engine"
    assert rep["score"]["overall"] is not None
    assert {m["name"] for m in rep["models"]} >= {"Beneish M", "Altman Z''", "Piotroski F", "DuPont ROE"}


# --- ticker resolution and the withheld score ------------------------------

def test_resolve_cleans_messy_coverage_tickers():
    from app.forensics import resolve as R
    assert R.clean("acmesolar.ns.ns ") == {"base": "ACMESOLAR", "suffix": "NS"}
    assert R.clean("SHREEREF-SM.NS") == {"base": "SHREEREF", "suffix": "NS"}
    assert R.clean("SHREEREF-SM.BS") == {"base": "SHREEREF", "suffix": "BO"}
    assert R.yahoo_candidates("LEAPINDIA", None) == ["LEAPINDIA.NS", "LEAPINDIA.BO", "LEAPINDIA-SM.NS", "LEAPINDIA-SM.BO"]
    assert R.yahoo_candidates("VOLTAS", "BSE")[0] == "VOLTAS.BO"
    assert R.yahoo_candidates("500325.BO", None) == ["500325.BO"]
    assert R.yahoo_candidates("AAPL", "US") == ["AAPL"]
    # A company name typed as a ticker is not a symbol: only search can resolve it.
    assert R.yahoo_candidates("ALEMBIC PHARMA.NS", None) == []
    ids = R.ids_for("SHREEREF-SM.NS", "SHREEREF", "SHREEREF", None)
    assert ids["symbol"] == "SHREEREF" and ids["screener"] == "SHREEREF" and ids["indian"]
    assert R.ids_for("500325.BO", None, "500325.BO", None)["scrip_code"] == "500325"
    us = R.ids_for("AAPL", None, "AAPL", "US")
    assert not us["indian"] and us["symbol"] is None and us["screener"] is None


def test_resolve_searches_names(monkeypatch):
    from app.forensics import resolve as R
    import app.market as market
    monkeypatch.setattr(market, "search_stocks", lambda q: [
        {"symbol": "APLLTD.BO", "name": "Alembic Pharmaceuticals", "market": "BSE"},
        {"symbol": "APLLTD.NS", "name": "Alembic Pharmaceuticals", "market": "NSE"}])
    assert R.yahoo_search("Alembic Pharmaceuticals")[0] == "APLLTD.NS"  # NSE preferred


def test_name_queries_and_plausibility():
    from app.forensics import resolve as R
    qs = R.name_queries("LEAPINDIA", None)
    assert qs[:3] == ["LEAP INDIA", "LEAPINDIA", "LEAPINDI"] and "LEAPIND" in qs
    assert R.name_queries("LEAPINDIA", "LEAP India Ltd")[0] == "LEAP India Ltd"
    assert R.plausible("LEAPIND.NS", "LEAPINDIA", None)
    assert not R.plausible("TATAPOWER.NS", "TATAMOTORS", None)   # namesake prefix
    assert not R.plausible("LEAPFROG.NS", "LEAPINDIA", None)
    assert R.plausible("APLLTD.NS", "ALEMBIC PHARMA", "Alembic Pharmaceuticals", "Alembic Pharmaceuticals Limited")


def test_leapindia_resolves_to_leapind_on_every_source(monkeypatch):
    """Prod: coverage stores LEAPINDIA; the exchange symbol is LEAPIND (Yahoo LEAPIND.NS)."""
    import app.market as market
    import app.screener as scr
    searched = []

    def search(q):
        searched.append(q)
        return ([{"symbol": "LEAPFROG.NS", "name": "Leapfrog Ltd"}, {"symbol": "LEAPIND.NS", "name": "LEAP India Limited"},
                 {"symbol": "LEAPIND.BO", "name": "LEAP India Limited"}] if q == "LEAP INDIA" else [])
    monkeypatch.setattr(market, "search_stocks", search)
    monkeypatch.setattr(scr, "search_codes", lambda q: [])  # Screener search finds nothing
    monkeypatch.setattr(engine, "_screener_has", lambda code: code == "LEAPIND")
    monkeypatch.setattr(engine, "_yahoo_has", lambda sym: sym in ("LEAPIND.NS", "LEAPIND.BO"))
    ids, tried = engine.resolve_listing("LEAPINDIA", None, None)
    assert ids["yahoo"] == "LEAPIND.NS" and ids["screener"] == "LEAPIND" and ids["symbol"] == "LEAPIND"
    assert "yahoo:LEAPFROG.NS" not in tried       # implausible hit never probed
    assert searched[0] == "LEAP INDIA"            # stopped at the first search that resolved both


def test_resolve_listing_uses_screener_search_and_sme_suffix(monkeypatch):
    """A name typed as a ticker: Screener's own search finds the page; Yahoo needs -SM.NS."""
    import app.screener as scr
    import app.market as market
    monkeypatch.setattr(market, "search_stocks", lambda q: [])
    monkeypatch.setattr(scr, "search_codes", lambda q: ["APLLTD"] if "ALEMBIC" in q.upper() else [])
    monkeypatch.setattr(engine, "_screener_has", lambda code: code == "APLLTD")
    monkeypatch.setattr(engine, "_yahoo_has", lambda sym: sym == "APLLTD-SM.NS")
    ids, tried = engine.resolve_listing("ALEMBIC PHARMA.NS", None, "Alembic Pharmaceuticals")
    assert ids["screener"] == "APLLTD" and ids["symbol"] == "APLLTD" and ids["yahoo"] == "APLLTD-SM.NS"
    assert "screener:APLLTD" in tried and "yahoo:APLLTD.NS" in tried


def test_drishti_quarters_convert_to_screener_periods():
    payload = {"table": {"columns": ["Line item", "Q4 FY25", "Q3 FY26", "Q4 FY26", "YoY %", "QoQ %"],
                         "rows": [["Revenue", 100.0, 120.0, 130.0, 30.0, 8.3], ["Operating margin %", 10, 11, 12, None, None],
                                  ["Net profit", 8.0, 9.5, 10.0, 25.0, 5.3]]},
               "subtitle": "Consolidated \u00b7 \u20b9 Cr \u00b7 from the exchange filing", "source_url": None}
    q = engine.quarters_from_drishti(payload)
    assert q.periods == ["Mar 2025", "Dec 2025", "Mar 2026"]
    assert q.get("Sales") == [100.0, 120.0, 130.0] and q.get("Net Profit") == [8.0, 9.5, 10.0]
    assert q.basis == "Consolidated" and q.source.startswith("Drishti")
    assert engine._q_to_month("Q1 FY27") == "Jun 2026"


def test_score_withheld_when_coverage_is_thin():
    rows = {f"X{i}": {"id": f"X{i}", "category": "revenue", "status": "NOT_TESTABLE"} for i in range(10)}
    rows["G1"] = {"id": "G1", "category": "governance", "status": "GREEN", "confidence": "Low"}
    sc = score(rows)
    assert sc["overall"] is None and sc["band"] == "Insufficient data"
    assert "Missing data is not a pass" in sc["withheld"]


def test_no_statements_run_is_not_scored(monkeypatch):
    monkeypatch.setattr(engine, "gather", lambda ids, progress=None: ({"news": []}, [{"source": "news", "ok": True, "error": None, "seconds": 0}]))
    monkeypatch.setattr(engine, "_screener_has", lambda code: False)
    monkeypatch.setattr(engine, "_yahoo_has", lambda sym: False)
    import app.market as market
    import app.screener as scr
    monkeypatch.setattr(market, "search_stocks", lambda q: [])
    monkeypatch.setattr(scr, "search_codes", lambda q: [])
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    rep = engine.run("NOSUCHCO", "Auto")
    assert rep["score"]["overall"] is None and rep["score"]["band"] == "Insufficient data"
    assert rep["listing"]["tried"] == ["screener:NOSUCHCO", "yahoo:NOSUCHCO.NS", "yahoo:NOSUCHCO.BO",
                                       "yahoo:NOSUCHCO-SM.NS", "yahoo:NOSUCHCO-SM.BO"]
    assert "Not scored" in rep["narrative"]["summary"][0]


def test_yahoo_statements_stand_in_when_screener_is_empty():
    """SHREEREF in prod: Screener returned nothing, Yahoo had 4-5 years -- the checks must run on Yahoo."""
    raw = {"yahoo": _yahoo()}
    log = [{"source": "yahoo", "ok": True, "error": None, "seconds": 0},
           {"source": "screener_consolidated", "ok": False, "error": None, "seconds": 0}]
    fin = engine.build_fin("SHREEREF.BO", raw, log, "Defence")
    assert fin.pnl is not None and fin.pnl.source == "Yahoo Finance"
    assert fin.pnl.periods == ["Mar 2023", "Mar 2024", "Mar 2025", "Mar 2026"]
    assert fin.pnl.get("Sales") == [800, 900, 1000, 1400]
    # Operating profit excludes other income only when Yahoo reports it; here EBITDA stands.
    assert fin.pnl.get("Operating Profit") == [100, 110, 120, 150]
    assert fin.bs.get("Reserves") is None  # no Common Stock line -> not invented
    assert abs(fin.ratios.get("Debtor Days")[-1] - 320 / 1400 * 365) < 1e-9
    results = engine.run_checks(fin, engine.sector_group(fin))
    assert results["C11"]["status"] not in (NT, NA)  # cumulative CFO / PAT now computes
    assert results["C19"]["status"] not in (NT, NA)  # receivables vs revenue growth
    tested = sum(1 for r in results.values() if r["status"] not in (NT, NA))
    assert tested > 20
    assert results["C11"]["source"]["name"] == "Yahoo Finance"


def test_yahoo_without_sales_does_not_pose_as_statements():
    from app.forensics.fin import statements_from_yahoo
    assert statements_from_yahoo(None, None, None) == (None, None, None, None)
