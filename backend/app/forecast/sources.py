"""
The documents a scan reads: up to 12 earnings calls and the outlook pages of the last
three annual reports, each tagged with the quarter in which it became public (`q`).

Calls come from Screener's transcript links. Drishti fills a missing transcript (a
credit each), and a results presentation stands in when neither has one. Page
numbers are kept: every quote in the report links to the page it was read from.
"""
import gc
import hashlib
import io
import re
import threading
import time
from collections import Counter
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Dict, List, Optional, Set, Tuple

from ..forensics import annual_report
from . import periods as P

MAX_CALLS = 12
MAX_REPORTS = 3
CALL_BUDGET_S = 60
REPORT_BUDGET_S = 45

_DATE = re.compile(r"\b(January|February|March|April|May|June|July|August|September|October|November|December)"
                   r"\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b|"
                   r"\b(\d{1,2})(?:st|nd|rd|th)?\s+(January|February|March|April|May|June|July|August|September|"
                   r"October|November|December),?\s+(20\d{2})\b|\b(\d{2})[./-](\d{2})[./-](20\d{2})\b", re.I)
_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
          "november", "december"]
_OUTLOOK = re.compile(r"\b(outlook|guidance|going forward|targets?|aims? to|plans? to|expected to|on track|"
                      r"by fy|commission(?:ed|ing)|capital expenditure|capex|roadmap)\b", re.I)


@dataclass
class Doc:
    id: str
    kind: str                       # call | presentation | annual_report
    q: int                          # quarter whose results it accompanies; known from then on
    title: str
    url: Optional[str]
    date: Optional[str] = None
    pages: List[Tuple[int, str]] = field(default_factory=list)   # (page number, text)
    analysts: Set[str] = field(default_factory=set)
    source: str = "Screener.in"
    error: Optional[str] = None

    @property
    def text(self) -> str:
        return "\n".join(t for _, t in self.pages)

    @property
    def sha(self) -> str:
        return hashlib.sha256(self.text.encode()).hexdigest()

    def link(self, page: Optional[int]) -> Optional[str]:
        return f"{self.url}#page={page}" if self.url and page else self.url

    def meta(self) -> Dict[str, Any]:
        return {"id": self.id, "kind": self.kind, "quarter": P.label(self.q), "q": self.q, "title": self.title,
                "url": self.url, "date": self.date, "source": self.source, "error": self.error,
                "pages": len(self.pages), "read": bool(self.pages)}


def _tidy(t: str) -> str:
    t = t.replace("\u00a0", " ").replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    return re.sub(r"[ \t]+", " ", t.replace("–", "-").replace("—", "-"))


def _strip_furniture(pages: List[Tuple[int, str]]) -> List[Tuple[int, str]]:
    """Drop headers and footers, which otherwise land in the middle of a sentence."""
    if len(pages) < 4:
        return pages
    mask = lambda line: re.sub(r"\d+", "#", line.strip().lower())
    seen: Counter = Counter()
    for _, t in pages:
        seen.update({mask(line) for line in t.split("\n") if 0 < len(line.strip()) < 90})
    common = {k for k, n in seen.items() if n >= max(4, len(pages) * 0.5)}
    return [(n, "\n".join(line for line in t.split("\n") if mask(line) not in common)) for n, t in pages]


def read_pages(pdf: bytes, budget: float, keep=None) -> List[Tuple[int, str]]:
    from pypdf import PdfReader
    out, t0 = [], time.time()
    with annual_report._READ_LOCK:          # one PDF in memory at a time on a 1 GB machine
        reader = PdfReader(io.BytesIO(pdf))
        for i, page in enumerate(reader.pages):
            if time.time() - t0 > budget:
                break
            try:
                t = _tidy(page.extract_text() or "")
            except Exception:
                continue
            if t.strip() and (keep is None or keep(t)):
                out.append((i + 1, t))
        del reader
    gc.collect()
    return out


def analysts_in(text: str) -> Set[str]:
    """Everyone the moderator introduces as asking a question."""
    flat = re.sub(r"\s+", " ", text)
    found = re.findall(r"(?:from the line of|question (?:is |comes )?from|next participant is)\s+(?:the line of\s+)?"
                       r"(?:Mr\.?|Ms\.?|Mrs\.?)?\s*([A-Z][\w.'-]+(?: [A-Z][\w.'-]*){0,3})", flat)
    # The broker who hosts the call speaks first and is not introduced as a questioner.
    found += re.findall(r"hand (?:the (?:conference|call|floor) )?over (?:the (?:conference|call|floor) )?to\s+(?:Mr\.?|Ms\.?|Mrs\.?)?\s*"
                        r"([A-Z][\w.'-]+(?: [A-Z][\w.'-]*){0,3})(?=.{0,70}\b(?:Securities|Capital|Broking|Equit\w+|Research|Institutional|Investec|Elara|"
                        r"HSBC|Nomura|Jefferies|Ambit|Nuvama|Emkay|Antique|Kotak Inst\w+|Advisors|Wealth)\b)", flat)
    return {re.sub(r"\s+(from|with|of)$", "", n).strip(" .").lower() for n in found}


def managers_in(text: str) -> Set[str]:
    """The names listed under MANAGEMENT on a transcript's cover, or none if there is no such list."""
    flat = re.sub(r"\s+", " ", text[:12000])
    m = re.search(r"\bMANAGEMENT(?: TEAM)?\s*:?\s*((?:MR|MS|MRS|DR|SHRI)\b.*?)(?=\bMODERATORS?\b|\bModerator\s*:|\bANALYSTS?\b\s*:|\bLadies and gentlemen\b|$)", flat)
    names = re.findall(r"\b(?:MR|MS|MRS|DR|SHRI)\b\.?\s*([A-Z][A-Z.'\- ]+?)(?=\s*(?:[-,:(]|\b(?:MR|MS|MRS|DR|SHRI|CHIEF|CHAIR\w+|MANAGING|EXECUTIVE|"
                       r"NON|WHOLE|JOINT|DEPUTY|VICE|SENIOR|GENERAL|GROUP|HEAD|PRESIDENT|DIRECTOR|COMPANY|INVESTOR|CEO|CFO|COO|PROMOTER|FOUNDER|CO)\b|$))", m.group(1)[:2500]) if m else []
    return {n.strip(" .").lower() for n in names if len(n.strip()) > 4}


def _date_near(text: str, q: int) -> Optional[str]:
    """The call date printed on the first pages: the latest one inside the reporting window."""
    end, hits = P.end_date(q), []
    for m in _DATE.finditer(text[:6000]):
        g = m.groups()
        try:
            d = (date(int(g[2]), _NAMES.index(g[0].lower()) + 1, int(g[1])) if g[0] else
                 date(int(g[5]), _NAMES.index(g[4].lower()) + 1, int(g[3])) if g[3] else
                 date(int(g[8]), int(g[7]), int(g[6])))
        except ValueError:
            continue
        if 0 < (d - end).days <= 100:
            hits.append(d)
    return min(hits).isoformat() if hits else None


def list_calls(company: Dict[str, Any]) -> List[Dict[str, Any]]:
    """One entry per reported quarter, newest first. Off-cycle calls are dropped."""
    best: Dict[int, Dict[str, Any]] = {}
    for c in (company.get("documents") or {}).get("concalls") or []:
        m = re.search(r"([A-Z][a-z]{2}) (\d{4})", c.get("title") or "")
        if not m or m.group(1).lower() not in P._MONTHS:
            continue
        month = P._MONTHS.index(m.group(1).lower()) + 1
        q = P.of_call(int(m.group(2)), month)
        links = c.get("links") or {}
        row = {"q": q, "month": month, "transcript": links.get("Transcript"), "ppt": links.get("PPT"),
               "when": f"{m.group(1)} {m.group(2)}"}
        had = best.get(q)
        # The results call is the first of the quarter; a later one is a deal or strategy call.
        if had is None or (month < had["month"] and (row["transcript"] or not had["transcript"])) or \
                (row["transcript"] and not had["transcript"]):
            best[q] = row
    newest = max(best, default=0)
    return [best[q] for q in sorted(best, reverse=True) if q > newest - MAX_CALLS]


def _from_drishti(code: str, q: int) -> Optional[Doc]:
    from .. import research_sources as rs
    ident = {"scrip_code": code} if code.isdigit() else {"symbol": code}
    body = rs._drishti("/concalls/transcript/json", {**ident, "quarter": P.drishti(q)})
    d = (body or {}).get("data", body) or {}
    turns = d.get("turns") or []
    if not turns:
        return None
    lines = [f"{t.get('speaker_name') or 'Speaker'}: {_tidy(t.get('spoken_text') or '')}" for t in turns]
    asks = {(t.get("speaker_name") or "").lower() for t in turns if t.get("speaker_type") in ("analyst", "host")}
    return Doc(f"call-{q}", "call", q, f"{P.label(q)} earnings call", None, (d.get("date") or "")[:10] or None,
               [(1, "\n".join(lines))], asks - {""}, "Drishti")


def fetch_call(code: str, row: Dict[str, Any]) -> Doc:
    q, err = row["q"], None
    title = f"{P.label(q)} earnings call"
    if row.get("transcript"):
        pdf, err = annual_report.fetch_pdf(row["transcript"])
        if pdf:
            raw = read_pages(pdf, CALL_BUDGET_S)
            when = _date_near("\n".join(t for _, t in raw[:4]), q)      # the date is often in the page header
            pages = _strip_furniture(raw)
            text = "\n".join(t for _, t in pages)
            if len(text) > 4000:
                return Doc(f"call-{q}", "call", q, title, row["transcript"], when, pages, analysts_in(text))
            err = "the transcript is a scanned image"
    d = _from_drishti(code, q)
    if d:
        return d
    if row.get("ppt"):
        pdf, perr = annual_report.fetch_pdf(row["ppt"])
        if pdf:
            pages = _strip_furniture(read_pages(pdf, CALL_BUDGET_S))
            if sum(len(t) for _, t in pages) > 1500:
                return Doc(f"call-{q}", "presentation", q, f"{P.label(q)} results presentation", row["ppt"],
                           _date_near("\n".join(t for _, t in pages), q), pages)
        err = err or perr
    return Doc(f"call-{q}", "call", q, title, row.get("transcript") or row.get("ppt"), error=err or "no transcript filed")


def list_reports(company: Dict[str, Any], oldest_q: int) -> List[Dict[str, Any]]:
    out = []
    for r in (company.get("documents") or {}).get("annual_reports") or []:
        y = annual_report._year_of(r.get("title") or "")
        # Published a few months after March, so treat it as known with the June quarter.
        if y and r.get("url") and P.make(y, 4) + 1 >= oldest_q:
            out.append({"year": y, "q": P.make(y, 4) + 1, "url": r["url"]})
    return sorted({r["year"]: r for r in out}.values(), key=lambda r: -r["year"])[:MAX_REPORTS]


_REPORT_LOCK = threading.Lock()          # a report can be 80 MB, and the machine has 1 GB


def fetch_report(row: Dict[str, Any]) -> Doc:
    with _REPORT_LOCK:
        return _fetch_report(row)


def _fetch_report(row: Dict[str, Any]) -> Doc:
    doc = Doc(f"ar-{row['year']}", "annual_report", row["q"], f"Annual report FY{row['year'] % 100:02d}", row["url"])
    pdf, doc.error = annual_report.fetch_pdf(row["url"])
    if pdf:
        keep = lambda t: len(_OUTLOOK.findall(t)) >= 3 and re.search(r"\d", t) and len(t) > 600
        pages = read_pages(pdf, REPORT_BUDGET_S, keep)
        ranked = sorted(pages, key=lambda p: -len(_OUTLOOK.findall(p[1])))[:14]
        doc.pages = sorted(ranked)
        if not doc.pages:
            doc.error = "no outlook pages could be read"
    return doc
