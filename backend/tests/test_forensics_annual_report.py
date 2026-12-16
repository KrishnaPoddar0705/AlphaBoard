"""Annual report parsing: section location and each parser on text laid out the way pypdf
extracts Indian annual reports (standalone auditor's report, CARO and IFC annexures,
Schedule III ageing, Ind AS 24 note, governance report), then the target checks end to
end -- they must be testable from the parsed report, and say which source is missing
when it is not."""
import pytest

from app.forensics import annual_report as AR
from app.forensics import engine, guidance
from app.forensics.checks import NT
from app.forensics.fin import Table

from tests.test_forensics import _raw

AUDITOR = """INDEPENDENT AUDITOR'S REPORT
To the Members of Coastal Corporation Limited
Report on the Audit of the Standalone Financial Statements
Opinion
We have audited the accompanying standalone financial statements of Coastal Corporation Limited.
In our opinion and to the best of our information and according to the explanations given to us, the aforesaid
standalone financial statements give a true and fair view.
Basis for Opinion
We conducted our audit in accordance with the Standards on Auditing.
Key Audit Matters
Key audit matters are those matters that, in our professional judgment, were of most significance.
Revenue recognition - timing of export sales and cut-off
Valuation of inventories of processed shrimp
Recoverability of trade receivables and expected credit loss
Information Other than the Standalone Financial Statements and Auditor's Report Thereon
The Company's Board of Directors is responsible for the other information.
"""

CARO = """Annexure 'A' to the Independent Auditor's Report
Referred to in paragraph 1 under 'Report on Other Legal and Regulatory Requirements'
(Companies (Auditor's Report) Order, 2020)
(i) (c) The title deeds of all the immovable properties are held in the name of the Company.
(ii) (b) The quarterly returns or statements filed by the Company with such banks are in agreement with the books of account.
(vii) (a) The Company has generally been regular in depositing undisputed statutory dues including Goods and Services Tax,
provident fund, income-tax and other statutory dues. According to the information and explanations given to us,
no undisputed amounts payable in respect of the above were in arrears as at 31 March 2026 for a period of more than
six months from the date they became payable.
(b) There are no statutory dues referred to in sub-clause (a) which have not been deposited on account of any dispute.
(ix) (a) The Company has not defaulted in repayment of loans or other borrowings.
(xi) (a) No fraud by the Company or any fraud on the Company has been noticed or reported during the year.
(xvii) The Company has not incurred cash losses in the current and the immediately preceding financial year.
(xviii) There has been no resignation of the statutory auditors during the year.
(xix) No material uncertainty exists as on the date of the audit report.
"""

CARO_BAD = """Annexure B to the Independent Auditor's Report (Companies (Auditor's Report) Order, 2020)
(vii) (a) The Company has not been regular in depositing undisputed statutory dues and there have been serious delays.
The undisputed amounts payable which were outstanding as at 31 March 2026 for a period of more than six months
from the date they became payable are as follows:
Provident fund 12.40
(ix) (a) The Company has defaulted in the repayment of loans to banks, details of which are as under:
"""

IFC = """Annexure 'B' to the Independent Auditor's Report
Report on the Internal Financial Controls with reference to Standalone Financial Statements under Clause (i) of
Sub-section 3 of Section 143 of the Companies Act, 2013
Opinion
In our opinion, the Company has, in all material respects, adequate internal financial controls with reference to
standalone financial statements and such internal financial controls were operating effectively as at 31 March 2026.
"""

PNL = """Standalone Statement of Profit and Loss for the year ended 31 March 2026
(All amounts in ₹ crores, unless otherwise stated)
Particulars Note Year ended 31 March 2026 Year ended 31 March 2025
Revenue from operations 24 4,500.00 4,000.00
Other income 25 30.00 25.00
Cost of materials consumed 26 2,700.00 2,300.00
Purchases of stock-in-trade 120.00 100.00
Changes in inventories of finished goods and work-in-progress 27 (20.00) 40.00
Employee benefits expense 28 300.00 280.00
"""

AGEING = """(All amounts in ₹ crores)
12 Trade receivables
Trade receivables ageing schedule as at 31 March 2026
Particulars Not due Less than 6 months 6 months - 1 year 1-2 years 2-3 years More than 3 years Total
(i) Undisputed trade receivables - considered good 300.00 120.00 40.00 25.00 10.00 5.00 500.00
(ii) Undisputed trade receivables - which have significant increase in credit risk - - - - - - -
(iii) Undisputed trade receivables - credit impaired - - - 2.00 3.00 5.00 10.00
(iv) Disputed trade receivables - considered good - - - 4.00 3.00 3.00 10.00
"""

INVENTORY = """(All amounts in ₹ crores)
10 Inventories
Raw materials 220.00 180.00
Finished goods 140.00 120.00
The write-down of inventories to net realisable value during the year amounted to ₹ 6.50 crores (previous year ₹ 4.10 crores).
Provision is made for obsolete and slow moving inventories.
"""

SEGMENT = """36 Segment information
The Company operates in a single operating segment. Revenue from one customer amounted to 32% of the
Company's revenue (previous year 28%). No other single customer accounts for 10% or more.
"""

RPT = """(All amounts in ₹ crores)
38 Related party disclosures as required by Ind AS 24
Names of related parties and nature of relationship
Subsidiary: Coastal Foods Pte Ltd
Transactions during the year
Sale of goods 450.00 380.00
Purchase of raw materials 90.00 70.00
Rendering of services 15.00 10.00
Remuneration to key managerial personnel 8.00 7.50
Dividend paid 4.00 4.00
Balances outstanding at the year end
Trade receivables 120.00 95.00
Loans given 30.00 20.00
"""

GOVERNANCE = """Report on Corporate Governance
Board of Directors
Composition: The Board comprises eight directors, of which four are independent directors, including one woman director.
Audit Committee
During the year, the Audit Committee met five times.
"""

FILLER = "Directors' report and management discussion. " * 40


def _pages():
    return [FILLER, GOVERNANCE + FILLER, FILLER, AUDITOR, CARO, IFC, FILLER, PNL, FILLER, AGEING, INVENTORY, SEGMENT, RPT]


def _report(pages=None):
    pages = pages or _pages()
    ar = AR.AnnualReport("Annual Report 2026", "https://www.bseindia.com/x.pdf", pages_read=len(pages), pages_total=len(pages))
    ar.sections = AR.locate([AR._norm(p) for p in pages])
    aud = ar.sections.get("auditor")
    ar.concentration = AR.parse_concentration("\n".join(pages[(aud.page - 1) if aud else 0:]))
    return ar


def test_locates_every_section_with_its_page():
    ar = _report()
    assert ar.missing() == []
    assert ar.sections["auditor"].page == 4
    assert ar.sections["caro"].page == 5
    assert ar.sections["ifc"].page == 6
    assert ar.sections["governance"].page == 2
    assert ar.sections["rpt"].unit == 1.0
    assert ar.cite("caro")["url"].endswith("#page=5")


def test_numbers_read_indian_formats():
    assert AR.numbers("Undisputed - good 1,23,456.78 (12.50) - 2026") == [123456.78, -12.5, 0.0]
    assert AR.unit_factor("(₹ in lakhs)") == 0.01
    assert AR.unit_factor("All amounts in ₹ crores") == 1.0
    assert AR.unit_factor("Rs. in million") == 0.1


def test_parsers_on_a_clean_report():
    out = AR.parse_all(_report())
    ag = out["ageing"]
    assert ag["total"] == pytest.approx(520)
    assert ag["over_6m_pct"] == pytest.approx(100 / 520 * 100)   # 40+25+10+5 + 2+3+5 + 4+3+3 = 100
    assert ag["disputed_pct"] == pytest.approx(10 / 520 * 100)
    assert out["caro"]["adverse"] == [] and out["caro"]["statutory_clean"]
    assert out["ifc"]["opinion"] == "Adequate and operating effectively"
    a = out["auditor"]
    assert a["opinion"] == "Unmodified" and not a["emphasis"]
    assert {"Revenue recognition", "Inventory valuation", "Receivables / credit loss"} <= set(a["kam_topics"])
    assert out["pnl"]["gross_margin"][0] == pytest.approx((4500 - 2800) / 4500 * 100)
    assert out["inventory"]["write_down_cr"] == pytest.approx(6.5)
    rpt = out["rpt"]
    assert rpt["trade_cr"] == pytest.approx(555) and rpt["balances_cr"] == pytest.approx(150)
    g = out["governance"]
    assert (g["board"], g["independent"], g["audit_meetings"]) == (8, 4, 5)
    assert out["concentration"]["share"] == 32


def test_caro_adverse_clauses_are_caught():
    out = AR.parse_caro(AR.Section(1, CARO_BAD))
    clauses = {h["finding"] for h in out["adverse"]}
    assert "undisputed statutory dues outstanding over six months" in clauses
    assert "default in repayment of borrowings" in clauses


def test_ageing_that_does_not_add_up_is_refused():
    bad = AGEING.replace("500.00", "900.00")
    out = AR.parse_ageing(AR.Section(1, bad, 1.0))
    assert "error" in out


def test_guidance_scored_against_following_quarters():
    q = Table(["Mar 2024", "Jun 2024", "Sep 2024", "Dec 2024", "Mar 2025", "Jun 2025", "Sep 2025"],
              {"Sales": [100, 100, 100, 100, 110, 120, 121], "Operating Profit": [10, 10, 10, 10, 12, 13, 13]},
              "Screener.in", "Consolidated")
    hist = {"calls": [{"quarter": "q3_25", "label": "Q3 FY25", "bullets": [
        "Revenue growth guidance of 15-18% for FY26", "EBITDA margin expected at 10-11%", "Capex of 20% of sales"]},
        {"quarter": "q1_26", "label": "Q1 FY26", "bullets": ["Revenue growth of 20%"]}]}
    out = guidance.assess(hist, q)
    by = {(t["call"], t["metric"]): t for t in out["tested"]}
    assert by[("Q3 FY25", "growth")]["actual"] == pytest.approx(17.0)    # (110+120+121)/(100*3) - 1
    assert by[("Q3 FY25", "growth")]["met"] and by[("Q3 FY25", "margin")]["met"]
    assert by[("Q1 FY26", "growth")]["actual"] == pytest.approx(21.0)   # Sep 2025 vs Sep 2024 only
    assert len(out["tested"]) == 3


def _with_annual(monkeypatch, pages=None):
    ar = _report(pages)

    def fake_analyse(reports, note=None):
        return ar
    monkeypatch.setattr(AR, "analyse", fake_analyse)


TARGETS = ["C21", "C23", "C26", "C36", "C39", "C51", "C52", "C56", "C61", "C62", "C63", "C71", "C89"]


def test_target_checks_are_testable_from_the_annual_report(monkeypatch):
    _with_annual(monkeypatch)
    raw = _raw(with_yahoo=False)
    raw["drishti_guidance"] = {"data": {"calls": [{"quarter": "q3_25", "label": "Q3 FY25",
                                                   "bullets": ["Revenue growth of 10-12% next year"]}]}}
    log = [{"source": k, "ok": True, "error": None, "seconds": 0} for k in raw]
    fin = engine.build_fin("COASTCORP.NS", raw, log, None)
    engine.read_annual_report(fin, log)
    res = engine.run_checks(fin, engine.sector_group(fin))
    for cid in TARGETS:
        assert res[cid]["status"] != NT, (cid, res[cid]["explanation"])
        assert res[cid]["source"] or res[cid]["evidence"], cid
    assert res["C23"]["status"] == "AMBER"                 # one customer at 32%
    assert res["C61"]["status"] == "GREEN" and res["C71"]["status"] == "GREEN"
    assert res["C62"]["status"] == "GREEN"
    assert res["C36"]["source"]["url"].endswith("#page=8")
    assert engine.data_gaps(fin, log, res) == []


def test_missing_sources_are_named(monkeypatch):
    pages = [p for p in _pages() if p not in (CARO, AGEING)]
    _with_annual(monkeypatch, pages)
    raw = _raw(with_yahoo=False)
    log = [{"source": k, "ok": True, "error": None, "seconds": 0} for k in raw] + \
          [{"source": "drishti_guidance", "ok": False, "error": "nothing found", "seconds": 0}]
    fin = engine.build_fin("COASTCORP.NS", raw, log, None)
    engine.read_annual_report(fin, log)
    res = engine.run_checks(fin, engine.sector_group(fin))
    assert res["C61"]["status"] == NT and "not found" in res["C61"]["explanation"]
    gaps = {g["source"]: g for g in engine.data_gaps(fin, log, res)}
    assert gaps["annual_report:caro"]["checks"] == ["C61", "C71"]
    assert gaps["annual_report:ageing"]["checks"] == ["C21"]
    assert "drishti_guidance" in gaps


def test_unreachable_annual_report_is_a_gap_not_a_pass(monkeypatch):
    monkeypatch.setattr(AR, "fetch_pdf", lambda url: (None, "HTTP 403 from www.bseindia.com"))
    raw = _raw(with_yahoo=False)
    log = [{"source": k, "ok": True, "error": None, "seconds": 0} for k in raw]
    fin = engine.build_fin("COASTCORP.NS", raw, log, None)
    engine.read_annual_report(fin, log)
    res = engine.run_checks(fin, engine.sector_group(fin))
    for cid in ("C21", "C61", "C62", "C71"):
        assert res[cid]["status"] == NT and "403" in res[cid]["explanation"]
    gap = next(g for g in engine.data_gaps(fin, log, res) if g["source"] == "annual_report")
    assert "C61" in gap["checks"]


def test_real_pdf_round_trip(monkeypatch):
    """The text pypdf extracts from a generated PDF goes through the same path as a filing."""
    canvas = pytest.importorskip("reportlab.pdfgen.canvas")
    import io
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    for page in _pages():
        y = 800
        for line in page.split("\n"):
            for i in range(0, max(len(line), 1), 110):
                c.drawString(30, y, line[i:i + 110].replace("₹", "Rs."))
                y -= 14
        c.showPage()
    c.save()
    monkeypatch.setattr(AR, "fetch_pdf", lambda url: (buf.getvalue(), None))
    ar = AR.analyse([{"title": "Annual Report 2025", "url": "a"}, {"title": "Annual Report 2026", "url": "b"}])
    assert ar.url == "b" and ar.error is None
    out = AR.parse_all(ar)
    assert out["caro"]["adverse"] == []
    assert out["ifc"]["opinion"].startswith("Adequate")
    assert out["ageing"]["total"] == pytest.approx(520)
    assert out["rpt"]["trade_cr"] == pytest.approx(555)
    assert out["governance"]["independent"] == 4
