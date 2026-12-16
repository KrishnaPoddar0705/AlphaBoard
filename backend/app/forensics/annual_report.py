"""
Layer 1b -- the latest annual report, read for what only it discloses.

Screener lists each company's annual reports (BSE / NSE PDFs). The newest is downloaded
and its text extracted page by page (pypdf), then these sections are located:

    auditor      Independent Auditor's Report (standalone) -- opinion, emphasis, KAMs
    caro         Annexure: Companies (Auditor's Report) Order, 2020
    ifc          Annexure: report on internal financial controls
    governance   Report on Corporate Governance
    ageing       Trade receivables ageing schedule (Schedule III)
    inventory    Inventories note (write-downs, obsolescence)
    rpt          Related party disclosures (Ind AS 24)
    pnl          Statement of profit and loss (cost of materials, purchases, inventory change)

Everything here is deterministic text parsing: regular expressions over extracted text,
numbers read as printed and converted from the stated unit to ₹ crore. Annual reports
are laid out freely, so every finding carries the page it came from and the parsers say
when they could not read a section rather than guessing. Extraction stops as soon as
every section has been found (the standalone statements come first), which keeps a
300-page report inside the run's time budget.
"""
import io
import re
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Tuple

import httpx

MAX_BYTES = 80 * 1024 * 1024
MAX_PAGES = 520
READ_BUDGET_S = 95
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/126.0 Safari/537.36")

# One PDF in memory at a time: the backend is a single 1 GB machine and reports run 20-80 MB.
_READ_LOCK = threading.Semaphore(1)

SECTIONS = ("auditor", "kam", "caro", "ifc", "governance", "ageing", "inventory", "rpt", "pnl", "segment")


@dataclass
class Section:
    page: int            # 1-based, as printed in a PDF viewer
    text: str
    unit: Optional[float] = None   # multiplier to ₹ crore, when the section states its unit


@dataclass
class AnnualReport:
    title: str
    url: str
    pages_read: int = 0
    pages_total: int = 0
    sections: Dict[str, Section] = field(default_factory=dict)
    error: Optional[str] = None
    concentration: Optional[Dict[str, Any]] = None

    def missing(self) -> List[str]:
        return [s for s in SECTIONS if s not in self.sections]

    def cite(self, name: str) -> Optional[Dict[str, Any]]:
        s = self.sections.get(name)
        if not s:
            return None
        return {"name": f"{self.title} (annual report), p. {s.page}", "url": f"{self.url}#page={s.page}",
                "basis": "Standalone, as printed", "unit": "₹ Cr"}


# ---------------------------------------------------------------------------
# Fetch and read
# ---------------------------------------------------------------------------

def _year_of(title: str) -> int:
    m = re.search(r"(20\d{2})", title or "")
    return int(m.group(1)) if m else 0


def pick_latest(reports: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    links = [r for r in reports or [] if r.get("url")]
    return max(links, key=lambda r: _year_of(r.get("title") or ""), default=None)


def fetch_pdf(url: str) -> Tuple[Optional[bytes], Optional[str]]:
    headers = {"User-Agent": UA, "Accept": "application/pdf,*/*", "Referer": "https://www.bseindia.com/"}
    try:
        with httpx.Client(timeout=httpx.Timeout(60.0, connect=15.0), follow_redirects=True, headers=headers) as c:
            with c.stream("GET", url) as res:
                if res.status_code != 200:
                    return None, f"HTTP {res.status_code} from {httpx.URL(url).host}"
                buf = bytearray()
                for chunk in res.iter_bytes():
                    buf.extend(chunk)
                    if len(buf) > MAX_BYTES:
                        return None, f"larger than {MAX_BYTES // (1024 * 1024)} MB"
        data = bytes(buf)
        if not data.startswith(b"%PDF"):
            return None, "the link did not return a PDF"
        return data, None
    except httpx.HTTPError as e:
        return None, f"download failed ({type(e).__name__})"


def _norm(t: str) -> str:
    t = t.replace("’", "'").replace("‘", "'").replace("–", "-").replace("—", "-")
    return re.sub(r"[ \t]+", " ", t)


_UNIT = re.compile(r"(?:₹|rs\.?|inr|rupees)\s*(?:in\s+)?(crores?|lakhs?|lacs?|millions?|mn|thousands?)\b|"
                   r"\((?:₹|rs\.?|inr)?\s*in\s+(crores?|lakhs?|lacs?|millions?|mn)\)|"
                   r"all amounts? (?:are )?in (?:₹|rs\.?|inr)?\s*(crores?|lakhs?|lacs?|millions?)", re.I)


def unit_factor(text: str) -> Optional[float]:
    m = _UNIT.search(text or "")
    if not m:
        return None
    u = next(g for g in m.groups() if g).lower()
    if u.startswith("crore"):
        return 1.0
    if u.startswith(("lakh", "lac")):
        return 0.01
    if u.startswith(("million", "mn")):
        return 0.1
    if u.startswith("thousand"):
        return 0.0001
    return None


def read(pdf: bytes, on_page: Optional[Callable[[int, int], None]] = None) -> Tuple[List[str], int, Optional[str]]:
    """Text of each page, stopping early once every section is located (see locate())."""
    from pypdf import PdfReader
    try:
        reader = PdfReader(io.BytesIO(pdf))
        total = len(reader.pages)
    except Exception as e:
        return [], 0, f"unreadable PDF ({type(e).__name__})"
    pages: List[str] = []
    t0 = time.time()
    found: Dict[str, Section] = {}
    for i in range(min(total, MAX_PAGES)):
        try:
            pages.append(_norm(reader.pages[i].extract_text() or ""))
        except Exception:
            pages.append("")
        if on_page and i % 20 == 0:
            on_page(i + 1, total)
        if i % 10 == 9:
            found = locate(pages)
            if all(s in found for s in SECTIONS):
                break
        if time.time() - t0 > READ_BUDGET_S:
            break
    return pages, total, None


# ---------------------------------------------------------------------------
# Locate sections
# ---------------------------------------------------------------------------

def _first(pages: List[str], test: Callable[[str], bool], start: int = 0) -> Optional[int]:
    for i in range(start, len(pages)):
        if test(pages[i].lower()):
            return i
    return None


def _span(pages: List[str], i: int, n: int) -> str:
    return "\n".join(pages[i:i + n])


def _between(text: str, start: str, ends: List[str], limit: int = 12000) -> Optional[str]:
    low = text.lower()
    a = low.find(start)
    if a < 0:
        return None
    b = min([j for j in (low.find(e, a + len(start)) for e in ends) if j > 0] or [a + limit])
    return text[a:min(b, a + limit)]


def locate(pages: List[str]) -> Dict[str, Section]:
    s: Dict[str, Section] = {}
    aud = _first(pages, lambda p: "report on the audit of the standalone financial statements" in p and "opinion" in p)
    if aud is None:
        aud = _first(pages, lambda p: "independent auditor" in p and "standalone financial statements" in p and "opinion" in p)
    if aud is None:
        aud = _first(pages, lambda p: "independent auditor" in p and "report on the audit" in p)
    if aud is not None:
        block = _span(pages, aud, 8)
        s["auditor"] = Section(aud + 1, block)
        kam = _between(block, "key audit matter", ["information other than", "other information",
                                                    "management's responsibilit", "responsibilities of management",
                                                    "board of directors' responsibilit"])
        if kam:
            kp = _first(pages[: aud + 8], lambda p: "key audit matter" in p, aud)
            s["kam"] = Section((kp if kp is not None else aud) + 1, kam)
        caro = _first(pages, lambda p: "auditor's report) order" in p and ("annexure" in p or "referred to in" in p), aud)
        if caro is not None and caro - aud < 30:
            s["caro"] = Section(caro + 1, _span(pages, caro, 7))
        ifc = _first(pages, lambda p: "internal financial control" in p and ("annexure" in p or "report on the internal" in p)
                     and "opinion" in p, aud)
        if ifc is not None and ifc - aud < 30:
            s["ifc"] = Section(ifc + 1, _span(pages, ifc, 4))
    gov = _first(pages, lambda p: ("report on corporate governance" in p or "corporate governance report" in p)
                 and ("board of directors" in p or "composition" in p))
    if gov is not None:
        s["governance"] = Section(gov + 1, _span(pages, gov, 14))
    start = aud or 0
    pnl = _first(pages, lambda p: "statement of profit and loss" in p and "cost of materials consumed" in p, start)
    if pnl is None:
        pnl = _first(pages, lambda p: "statement of profit and loss" in p and ("purchases of stock" in p or "purchase of stock" in p), start)
    if pnl is not None:
        s["pnl"] = Section(pnl + 1, pages[pnl], unit_factor(pages[pnl]) or unit_factor(_span(pages, max(pnl - 1, 0), 2)))
    age = _first(pages, lambda p: "trade receivable" in p and "ageing" in p and "undisputed" in p, start)
    if age is not None:
        s["ageing"] = Section(age + 1, _span(pages, age, 2), unit_factor(_span(pages, max(age - 2, 0), 3)))
    inv = _first(pages, lambda p: "inventor" in p and ("write-down" in p or "written down" in p or "write down" in p
                                                    or "obsolete" in p or "slow moving" in p or "slow-moving" in p), start)
    if inv is not None:
        s["inventory"] = Section(inv + 1, _span(pages, inv, 2), unit_factor(_span(pages, max(inv - 2, 0), 3)))
    seg = _first(pages, lambda p: "segment" in p and "customer" in p and
                 any(k in p for k in ("10%", "10 %", "ten percent", "ten per cent", "10 per cent")), start)
    if seg is not None:
        s["segment"] = Section(seg + 1, _span(pages, seg, 2))
    rpt = _first(pages, lambda p: "related part" in p and ("ind as 24" in p or "related party disclosure" in p
                                                        or "related party transactions" in p) and "nature of relationship" in p, start)
    if rpt is None:
        rpt = _first(pages, lambda p: "related part" in p and "ind as 24" in p, start)
    if rpt is not None:
        s["rpt"] = Section(rpt + 1, _span(pages, rpt, 6), unit_factor(_span(pages, max(rpt - 3, 0), 9)))
    return s


def analyse(reports: List[Dict[str, Any]], note: Optional[Callable[[str], None]] = None) -> AnnualReport:
    pick = pick_latest(reports)
    if not pick:
        return AnnualReport("", "", error="no annual report is listed for this company on Screener")
    ar = AnnualReport(pick.get("title") or "Annual report", pick["url"])
    if note:
        note(f"Downloading {ar.title}")
    data, err = fetch_pdf(ar.url)
    if err:
        ar.error = err
        return ar
    if note:
        note(f"Reading {ar.title} ({len(data) // (1024 * 1024)} MB)")
    with _READ_LOCK:
        pages, total, err = read(data, (lambda i, n: note(f"Reading {ar.title}: page {i} of {n}")) if note else None)
    del data
    ar.pages_total, ar.pages_read = total, len(pages)
    if err:
        ar.error = err
        return ar
    if sum(len(p) for p in pages) < 2000:
        ar.error = "the PDF has no text layer (scanned images)"
        return ar
    ar.sections = locate(pages)
    aud = ar.sections.get("auditor")
    ar.concentration = parse_concentration("\n".join(pages[(aud.page - 1) if aud else 0:]))
    return ar


# ---------------------------------------------------------------------------
# Numbers
# ---------------------------------------------------------------------------

_AMOUNT = re.compile(r"^\(?-?(?:\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+\.\d+)\)?[,;]?$")
_DASH = ("-", "–", "—")


def numbers(line: str) -> List[float]:
    """Amounts printed on a line: 1,23,456.78 / (12.34) negative / '-' nil. Bare integers
    (years, note numbers) are skipped, and a dash counts as nil only inside a run of
    amounts -- 'Undisputed - considered good' is a label, not a zero."""
    toks = line.split()
    is_amt = [bool(_AMOUNT.match(t)) for t in toks]
    is_dash = [t in _DASH for t in toks]
    out: List[float] = []
    for i, t in enumerate(toks):
        if is_amt[i]:
            neg = t.startswith("(") and t.rstrip(",;").endswith(")")
            v = float(t.rstrip(",;").strip("()").replace(",", ""))
            out.append(-v if neg else v)
        elif is_dash[i]:
            prev_ok = i > 0 and (is_amt[i - 1] or is_dash[i - 1])
            next_ok = i + 1 < len(toks) and (is_amt[i + 1] or is_dash[i + 1])
            if prev_ok or next_ok or (i + 1 == len(toks) and i > 0 and not toks[i - 1].isalpha()):
                out.append(0.0)
    return out


WORDS = {w: i for i, w in enumerate("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen "
                                    "fifteen sixteen seventeen eighteen nineteen twenty".split())}


def count_word(tok: str) -> Optional[int]:
    tok = (tok or "").lower().strip("()")
    if tok.isdigit():
        return int(tok)
    return WORDS.get(tok)


def _lines_with(text: str, pat: str, take_next: int = 2) -> List[str]:
    lines = text.split("\n")
    out = []
    rx = re.compile(pat, re.I)
    for i, l in enumerate(lines):
        if rx.search(l):
            out.append(" ".join(lines[i:i + 1 + take_next]) if len(numbers(l)) < 3 else l)
    return out


# ---------------------------------------------------------------------------
# Parsers -- each returns a dict of findings, or {"error": why}
# ---------------------------------------------------------------------------

def parse_ageing(sec: Section) -> Dict[str, Any]:
    """Schedule III ageing: Not due | <6m | 6m-1y | 1-2y | 2-3y | >3y | Total (first table = current year)."""
    rows = {}
    for key, pat in (("good", r"undisputed.{0,40}considered good"), ("sicr", r"undisputed.{0,60}significant increase"),
                     ("impaired", r"undisputed.{0,40}credit impaired"), ("disp_good", r"(?<!un)disputed.{0,40}considered good"),
                     ("disp_sicr", r"(?<!un)disputed.{0,60}significant increase"), ("disp_imp", r"(?<!un)disputed.{0,40}credit impaired")):
        hits = _lines_with(sec.text, pat)
        if hits:
            n = numbers(hits[0])
            if len(n) >= 6:
                rows[key] = n[-7:] if len(n) >= 7 else [0.0] + n[-6:]
    good = rows.get("good")
    if not good:
        return {"error": "the ageing table's 'undisputed, considered good' row could not be read"}
    total = sum(r[-1] for r in rows.values())
    buckets = [sum(r[i] for r in rows.values()) for i in range(6)]   # not due, <6m, 6m-1y, 1-2y, 2-3y, >3y
    if total <= 0 or abs(sum(buckets) - total) > max(0.03 * total, 1.0):
        return {"error": "the ageing columns do not add up to the printed total, so the layout was not read reliably"}
    disputed = sum(rows[k][-1] for k in ("disp_good", "disp_sicr", "disp_imp") if k in rows)
    return {"total": total, "unit": sec.unit, "over_6m_pct": (buckets[2] + buckets[3] + buckets[4] + buckets[5]) / total * 100,
            "over_1y_pct": (buckets[3] + buckets[4] + buckets[5]) / total * 100, "over_3y_pct": buckets[5] / total * 100,
            "disputed_pct": disputed / total * 100, "impaired": sum(rows[k][-1] for k in ("impaired", "disp_imp") if k in rows),
            "buckets": buckets}


_CONC = [
    (re.compile(r"(?:top|largest)\s+(\w+)?\s*customers?[^.]{0,180}?(\d{1,3}(?:\.\d+)?)\s?%", re.I), "top"),
    (re.compile(r"(\w+)\s+(?:single\s+|external\s+|major\s+)?customers?[^.]{0,160}?(?:account(?:ed|s)?\s+for|contribut\w*|represent\w*|amount\w*\s+to|constitut\w*)[^.]{0,60}?(\d{1,3}(?:\.\d+)?)\s?%", re.I), "named"),
]
_NO_CONC = re.compile(r"no (?:single )?customer[^.]{0,140}?(?:10|ten)\s?%|"
                      r"(?:none of the|no) customers?[^.]{0,80}?(?:more than|in excess of|exceed\w*)\s?(?:10|ten)\s?%", re.I)


def parse_concentration(pages_text: str) -> Dict[str, Any]:
    """Ind AS 108 ¶34: revenue from any one customer ≥ 10% must be disclosed."""
    best = None
    for rx, kind in _CONC:
        for m in rx.finditer(pages_text):
            share = float(m.group(2))
            sentence = pages_text[max(pages_text.rfind(".", 0, m.start()), 0): m.start() + 40]
            if re.search(r"\b(no|none|not)\b", sentence, re.I):
                continue
            if 10 <= share <= 100 and (best is None or share > best[0]):
                n = count_word(m.group(1) or "") if kind == "top" else 1
                best = (share, pages_text[max(m.start() - 40, 0): m.end() + 40].strip(), kind, n)
    if best:
        return {"share": best[0], "none_over_10": False, "quote": best[1], "kind": best[2], "customers": best[3]}
    m = _NO_CONC.search(pages_text)
    if m:
        return {"share": None, "none_over_10": True, "quote": pages_text[max(m.start() - 40, 0): m.end() + 40].strip()}
    return {"share": None, "none_over_10": None, "quote": None}


def parse_inventory(sec: Section) -> Dict[str, Any]:
    t = sec.text
    m = re.search(r"(?:write[- ]?downs?|written down)[^.]{0,160}?(?:₹|rs\.?|inr)?\s*(\(?\d[\d,]*\.\d+\)?)", t, re.I)
    amount = numbers(m.group(1))[0] if m else None
    if amount is not None and sec.unit:
        amount = abs(amount) * sec.unit
    rev = re.search(r"reversal[^.]{0,120}write[- ]?down", t, re.I)
    obs = re.search(r"obsolete|slow[- ]moving|non[- ]moving", t, re.I)
    return {"write_down_cr": amount if sec.unit else None, "write_down_raw": None if sec.unit else amount,
            "reversal": bool(rev), "obsolescence_language": bool(obs),
            "quote": t[max(m.start() - 60, 0): m.end() + 60].strip() if m else None}


_RPT_TXN = re.compile(r"^\s*(?:\(?[ivx\d]+\)?[.)]?\s*)?(sale|sales|revenue from|purchase|purchases|services? rendered|"
                      r"services? received|rendering of services|receiving of services|royalty|rent|commission|"
                      r"job work|reimbursement)", re.I)
_RPT_BAL = re.compile(r"^\s*(?:\(?[ivx\d]+\)?[.)]?\s*)?(trade receivables?|receivables?|loans? (?:given|receivable|to)|"
                      r"advances?|amounts? receivable|other receivables?|deposits? (?:given|paid))", re.I)
_RPT_SKIP = re.compile(r"remuneration|sitting fee|commission to (?:non|independent)|dividend|contribution to|"
                       r"key managerial|kmp|short[- ]term employee", re.I)


def parse_rpt(sec: Section) -> Dict[str, Any]:
    """Sum the current-year figure (first amount) of trading rows, and of balance rows after
    an 'outstanding' heading. KMP pay and dividends are excluded (not trading)."""
    if sec.unit is None:
        return {"error": "the related-party note does not state its unit, so its amounts cannot be converted"}
    lines = sec.text.split("\n")
    trade, bal, rows_t, rows_b = 0.0, 0.0, 0, 0
    in_bal = False
    for l in lines:
        low = l.lower()
        if re.search(r"(balances?|amounts?) outstanding|outstanding balances?|closing balances?", low):
            in_bal = True
        if _RPT_SKIP.search(l):
            continue
        n = numbers(l)
        if not n:
            continue
        if in_bal and _RPT_BAL.search(l):
            bal += abs(n[0]); rows_b += 1
        elif not in_bal and _RPT_TXN.search(l):
            trade += abs(n[0]); rows_t += 1
    if rows_t == 0 and rows_b == 0:
        return {"error": "no trading or balance rows could be read from the related-party note"}
    return {"trade_cr": trade * sec.unit if rows_t else None, "balances_cr": bal * sec.unit if rows_b else None,
            "rows_trade": rows_t, "rows_balance": rows_b}


_CARO_ADVERSE = [
    ("vii(a)", "undisputed statutory dues outstanding over six months",
     re.compile(r"undisputed[^.]{0,200}?(?:outstanding|in arrears)[^.]{0,120}?(?:more than|exceeding) six months[^.]{0,80}?(?:are as follows|as under|given below|details)", re.I)),
    ("vii(a)", "statutory dues not regularly deposited",
     re.compile(r"(?:has|have) not been (?:regular|regularly deposit)|not been regular in depositing|serious delays|"
                r"(?:delays?|delayed) in (?:a few|some|certain|several) cases", re.I)),
    ("ix", "default in repayment of borrowings", re.compile(r"(?:has|have) defaulted|default(?:s|ed)? in (?:the )?repayment[^.]{0,80}?(?:as under|as follows|details)", re.I)),
    ("ix", "wilful defaulter", re.compile(r"declared (?:a )?wil[l]?ful defaulter(?! by any)", re.I)),
    ("ix", "short-term funds used for long-term purposes", re.compile(r"short[- ]term basis have been used for long[- ]term purposes(?!.{0,20}not)", re.I)),
    ("xi", "fraud noticed or reported", re.compile(r"(?<!no )fraud (?:by|on) the company (?:has been|was) noticed(?! or reported during)|"
                                                     r"following (?:instances of )?fraud", re.I)),
    ("xvii", "cash losses", re.compile(r"(?:has|had) incurred cash loss(?:es)? of", re.I)),
    ("xviii", "statutory auditor resigned", re.compile(r"there has been (?:a |any )?resignation of the (?:previous )?statutory auditors?(?!.{0,40}(?:no|not))", re.I)),
    ("xix", "material uncertainty about meeting liabilities", re.compile(r"(?<!no )material uncertainty exists", re.I)),
    ("i(c)", "title deeds not held in the company's name", re.compile(r"title deeds[^.]{0,120}?not held in the name", re.I)),
    ("ii(b)", "quarterly returns to banks do not agree with books", re.compile(r"returns[^.]{0,120}?(?:not in agreement|(?<!no )(?<!no material )discrepanc|differences? (?:were|have been) (?:noted|observed))", re.I)),
]
_CARO_CLEAN_VII = re.compile(r"no undisputed amounts? payable[^.]{0,200}?(?:were|was) (?:in arrears|outstanding)", re.I)


def parse_caro(sec: Section) -> Dict[str, Any]:
    t = sec.text
    hits = []
    for clause, label, rx in _CARO_ADVERSE:
        m = rx.search(t)
        if m and not (clause == "vii(a)" and "over six months" in label and _CARO_CLEAN_VII.search(t)):
            hits.append({"clause": clause, "finding": label, "quote": t[max(m.start() - 80, 0): m.end() + 120].strip()})
    disputed = re.search(r"(?:dues?|amounts?)[^.]{0,160}?not been deposited (?:on account of|due to) (?:any )?dispute", t, re.I)
    no_disputed = re.search(r"no (?:dues?|statutory dues)[^.]{0,200}?not been deposited (?:on account of|due to) (?:any )?dispute|"
                            r"there are no (?:dues?|statutory dues)[^.]{0,200}?dispute", t, re.I)
    clauses = len(set(re.findall(r"\((x{0,2}i{0,3}v?i{0,3}|ix|x|xi{1,3}|xiv|xv|xvi{0,3}|xix|xx|xxi)\)", t, re.I)))
    return {"adverse": hits, "disputed_dues": bool(disputed) and not no_disputed,
            "statutory_clean": bool(_CARO_CLEAN_VII.search(t)), "clauses_seen": clauses}


def parse_ifc(sec: Section) -> Dict[str, Any]:
    t = sec.text
    if re.search(r"material weakness(?:es)? (?:has|have) been identified|following material weakness|"
                 r"qualified opinion|adverse opinion|disclaimer of opinion", t, re.I) and not re.search(
            r"no material weakness", t, re.I):
        return {"opinion": "Weakness reported", "quote": _quote(t, r"material weakness|qualified opinion|adverse opinion|disclaimer")}
    if re.search(r"adequate internal financial controls?[^.]{0,200}?operating effectively", t, re.I | re.S):
        return {"opinion": "Adequate and operating effectively", "quote": _quote(t, r"adequate internal financial control")}
    return {"error": "the internal financial controls opinion paragraph was not recognised"}


_KAM_TOPICS = [
    ("Revenue recognition", r"revenue recognition|recognition of revenue"),
    ("Receivables / credit loss", r"trade receivable|expected credit loss|recoverab"),
    ("Inventory valuation", r"inventor(?:y|ies) (?:valuation|existence)|valuation of inventor"),
    ("Impairment (goodwill, investments, assets)", r"impairment"),
    ("Litigation, provisions & contingent liabilities", r"contingent liabilit|litigation|provisions? for"),
    ("Tax positions", r"uncertain tax|income tax|deferred tax"),
    ("IT systems & controls", r"information technology|it systems|it general controls"),
    ("Capitalisation / capital work-in-progress", r"capitali[sz]ation|capital work"),
    ("Going concern", r"going concern"),
    ("Business combinations", r"business combination|acquisition"),
    ("Related parties", r"related part"),
]
_ROUTINE = {"Revenue recognition", "IT systems & controls", "Tax positions"}


def parse_auditor(sec: Section, kam: Optional[Section]) -> Dict[str, Any]:
    t = sec.text
    opinion = ("Disclaimer" if re.search(r"disclaimer of opinion", t, re.I) else
               "Adverse" if re.search(r"basis for adverse opinion", t, re.I) else
               "Qualified" if re.search(r"basis for qualified opinion", t, re.I) else "Unmodified")
    emphasis = bool(re.search(r"emphasis of matter", t, re.I))
    going = bool(re.search(r"material uncertainty related to going concern", t, re.I))
    topics, none = [], False
    if kam:
        none = bool(re.search(r"(?:no|not any) key audit matters?|determined that there are no key audit", kam.text, re.I))
        topics = [name for name, pat in _KAM_TOPICS if re.search(pat, kam.text, re.I)]
    return {"opinion": opinion, "emphasis": emphasis, "going_concern": going, "kam_topics": topics, "no_kams": none,
            "kam_found": kam is not None,
            "nonroutine": [k for k in topics if k not in _ROUTINE],
            "quote": _quote(t, r"basis for (?:qualified|adverse) opinion|emphasis of matter|material uncertainty") if (opinion != "Unmodified" or emphasis or going) else None}


def parse_governance(sec: Section) -> Dict[str, Any]:
    t = sec.text
    out: Dict[str, Any] = {}
    m = re.search(r"(?:comprises?|consists?|composed)\s+(?:of\s+)?(\w+)\s+(?:\(\d+\)\s+)?directors", t, re.I)
    board = count_word(m.group(1)) if m else None
    m2 = re.search(r"(\w+)\s+(?:\(\d+\)\s+)?(?:are\s+|of whom\s+|including\s+)?(?:non-executive\s+)?independent directors", t, re.I)
    ind = count_word(m2.group(1)) if m2 else None
    if board and ind is not None and ind <= board:
        out["board"], out["independent"] = board, ind
    m3 = re.search(r"audit committee[^.]{0,300}?(?:met|meetings? (?:were|was) held)\s+(\w+)\s+times|"
                   r"(\w+)\s+(?:\(\d+\)\s+)?meetings of the audit committee (?:were|was) held", t, re.I | re.S)
    if m3:
        out["audit_meetings"] = count_word(m3.group(1) or m3.group(2))
    w = re.search(r"woman director|women directors?", t, re.I)
    out["woman_director"] = bool(w)
    if not {"board", "audit_meetings"} & set(out):
        return {"error": "board composition and audit committee meetings were not recognised in the governance report"}
    return out


def parse_pnl_costs(sec: Section) -> Dict[str, Any]:
    """Current and previous year: revenue from operations, materials, stock-in-trade, inventory change."""
    lines = sec.text.split("\n")

    def two(pat: str) -> Optional[List[float]]:
        """[current year, previous year]: the first two amounts on the line (wrapped labels
        take the amounts from the next line)."""
        rx = re.compile(pat, re.I)
        for i, l in enumerate(lines):
            if rx.search(l):
                n = numbers(l)
                if len(n) < 2 and i + 1 < len(lines):
                    n = n + numbers(lines[i + 1])
                if len(n) >= 2:
                    return n[:2]
        return None
    rev = two(r"revenue from operations")
    mat = two(r"cost of materials? consumed")
    pur = two(r"purchases? of stock[- ]in[- ]trade")
    chg = two(r"changes? in inventor")
    if not rev or not (mat or pur):
        return {"error": "revenue and material cost lines were not read from the statement of profit and loss"}
    cogs = [sum(v[i] for v in (mat, pur, chg) if v) for i in range(2)]
    return {"revenue": rev, "cogs": cogs, "unit": sec.unit,
            "gross_margin": [None if r == 0 else (r - c) / r * 100 for r, c in zip(rev, cogs)]}


def _quote(t: str, pat: str) -> Optional[str]:
    m = re.search(pat, t, re.I)
    return t[max(m.start() - 60, 0): m.end() + 200].strip() if m else None


def parse_all(ar: AnnualReport) -> Dict[str, Any]:
    s = ar.sections
    out: Dict[str, Any] = {}
    for name, fn in (("ageing", parse_ageing), ("inventory", parse_inventory), ("rpt", parse_rpt), ("caro", parse_caro),
                     ("ifc", parse_ifc), ("governance", parse_governance), ("pnl", parse_pnl_costs)):
        if name in s:
            try:
                out[name] = fn(s[name])
            except Exception as e:  # a parser bug must not sink the run
                out[name] = {"error": f"parser failed ({type(e).__name__})"}
    if "auditor" in s:
        out["auditor"] = parse_auditor(s["auditor"], s.get("kam"))
    out["concentration"] = ar.concentration or {"share": None, "none_over_10": None, "quote": None}
    return out
