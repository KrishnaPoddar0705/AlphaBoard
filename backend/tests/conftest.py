import pytest


@pytest.fixture(autouse=True)
def _no_annual_report_downloads(monkeypatch):
    """Tests never download PDFs; a test that needs one patches annual_report itself."""
    from app.forensics import annual_report
    monkeypatch.setattr(annual_report, "fetch_pdf", lambda url: (None, "offline (tests)"))
