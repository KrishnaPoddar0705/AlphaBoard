"""
The measured half of a Learn map: what Screener's filed statements say about a company.

From the company page: name, the "about" and key-points text (which grounds the model),
sector and industry, revenue and operating margin. From Screener's schedules API: the
expense split as % of sales (material, employee, other ...) and, one level down, the
split of material cost (raw materials, purchased goods, inventory change).

Nothing here is estimated. A bucket the model later splits further is labelled as an
estimate on its own; the bucket percentages themselves are filed numbers.
"""
import re
from typing import Any, Dict, List, Optional

import httpx
from bs4 import BeautifulSoup

from ..screener import BASE, USER_AGENT, _fetch, parse_company_page

_H = {"User-Agent": USER_AGENT, "Accept": "application/json"}


def _pct(v: Any) -> Optional[float]:
    if isinstance(v, (int, float)):
        return float(v)
    m = re.match(r"^\s*(-?[\d.,]+)\s*%?\s*$", str(v or ""))
    return float(m.group(1).replace(",", "")) if m else None


def _slug(label: str) -> str:
    s = re.sub(r"\s*%$", "", label).strip().lower()
    for word, key in (("material", "material"), ("employee", "employee"), ("manufactur", "other"), ("other", "other")):
        if word in s:
            return key
    return re.sub(r"[^a-z0-9]+", "_", s).strip("_") or "other"


def _schedule(cid: str, parent: str, consolidated: bool) -> Dict[str, Dict[str, Any]]:
    params = {"parent": parent, "section": "profit-loss"}
    if consolidated:
        params["consolidated"] = ""
    try:
        with httpx.Client(timeout=10, headers=_H) as c:
            res = c.get(f"{BASE}/api/company/{cid}/schedules/", params=params)
        if res.status_code == 200 and res.text.lstrip().startswith("{"):
            return res.json()
    except (httpx.HTTPError, ValueError) as e:
        print(f"[learn] schedule {parent!r} failed: {type(e).__name__}")
    return {}


def _latest(row: Dict[str, Any]) -> Optional[float]:
    for k in ("TTM", *sorted((k for k in row if re.match(r"^[A-Z][a-z]{2} \d{4}$", k)),
                             key=lambda k: int(k[-4:]), reverse=True)):
        v = _pct(row.get(k))
        if v is not None:
            return v
    return None


def _years(row: Dict[str, Any]) -> List[List[Any]]:
    out = []
    for k, v in row.items():
        if re.match(r"^[A-Z][a-z]{2} \d{4}$", k) and _pct(v) is not None:
            out.append([k[-4:], _pct(v)])
    return out[-8:]


def _row(table: Optional[Dict[str, Any]], *names: str) -> Optional[List[Any]]:
    for r in (table or {}).get("rows", []):
        if r and str(r[0]).strip() in names:
            return r[1:]
    return None


def _last_num(vals: Optional[List[Any]]) -> Optional[float]:
    for v in reversed(vals or []):
        n = _pct(v)
        if n is not None:
            return n
    return None


def get(code: str) -> Optional[Dict[str, Any]]:
    """Facts for a Screener page code, consolidated first. None when Screener has no statements."""
    for suffix, consolidated in (("consolidated/", True), ("", False)):
        url = f"{BASE}/company/{code}/{suffix}"
        html = _fetch(url)
        if not html:
            continue
        page = parse_company_page(html, url)
        pl = page["tables"].get("profit-loss")
        if not pl:
            continue
        soup = BeautifulSoup(html, "lxml")
        m = re.search(r'data-company-id="(\d+)"', html)
        about = soup.select_one(".company-profile .about p") or soup.select_one(".about p")
        points = soup.select_one(".company-profile .commentary")
        tags = {a.get("title"): a.get_text(strip=True) for a in soup.select('#peers a[href^="/market/"]')}

        cols = pl["columns"][1:]
        sales = _row(pl, "Sales", "Revenue", "Sales +", "Revenue +")
        opm_row = _row(pl, "OPM %", "Financing Margin %")
        buckets: List[Dict[str, Any]] = []
        if m:
            top = _schedule(m.group(1), "Expenses", consolidated)
            for label, row in top.items():
                if not isinstance(row, dict):
                    continue
                b = {"id": _slug(label), "label": re.sub(r"\s*%$", "", label), "pct": _latest(row),
                     "history": _years(row), "sub": []}
                if b["pct"] is None:
                    continue
                if row.get("isExpandable"):
                    for sl, srow in _schedule(m.group(1), label, consolidated).items():
                        if isinstance(srow, dict) and _latest(srow) is not None:
                            b["sub"].append({"label": re.sub(r"\s*%$", "", sl), "pct": _latest(srow)})
                buckets.append(b)

        opm = _last_num(opm_row)
        if opm is None and buckets:
            opm = round(100 - sum(b["pct"] for b in buckets), 2)
        return {
            "source": "screener", "url": url, "basis": "Consolidated" if consolidated else "Standalone",
            "name": page.get("name"),
            "about": about.get_text(" ", strip=True)[:1200] if about else None,
            "key_points": points.get_text(" ", strip=True)[:2000] if points else None,
            "sector": tags.get("Broad Industry") or tags.get("Sector"),
            "industry": tags.get("Industry") or tags.get("Basic Industry"),
            "revenue": _last_num(sales), "revenue_unit": "₹ Cr",
            "revenue_history": [[c[-4:], _pct(v)] for c, v in zip(cols, sales or []) if _pct(v) is not None][-8:],
            "opm": opm,
            "opm_history": [[c[-4:], _pct(v)] for c, v in zip(cols, opm_row or []) if _pct(v) is not None][-8:],
            "buckets": buckets,
            "estimated": False,
        }
    return None
