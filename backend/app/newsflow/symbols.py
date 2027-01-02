"""
Who a covered stock is, for news purposes: its full and short names, the acronym the
press uses ("TCS", "SBI", "L&T"), its NSE symbol and BSE code, and whether a piece of
text is about it.

The NSE symbol and BSE code come from the stock's Screener page, which links to both
exchanges; the BSE code is what BSE's filings feed carries (Phase 2). Without Screener
the coverage row's own name and ticker are used.
"""
import html
import re
from typing import Dict, List, Optional

from ..screener import BASE, _fetch, search_codes

# Company-form words dropped from the end of a name: "Tata Consultancy Services Ltd".
_SUFFIX = re.compile(r"[\s,.]+(ltd|limited|pvt|private|co|company|corp|corporation|inc|plc)\.?$", re.I)
# Skipped when building an acronym: "State Bank of India" -> SBI.
_MINOR = {"of", "the", "and", "for", "&"}
# Symbols and acronyms that are also ordinary words or market jargon: too noisy to match.
_NOISY = {"ALL", "ONE", "NEW", "AND", "FOR", "BUY", "SELL", "IPO", "CEO", "CFO", "GDP", "RBI", "SEBI",
          "NSE", "BSE", "FII", "DII", "EPS", "USA", "AI", "IT", "THE", "ARE", "CAN", "HAS", "BIG", "TOP"}
# Names no shorter than this are matched on their own; shorter ones ("ITC", "ACC") only
# as exact-case words, like acronyms.
_MIN_NAME = 5


def short_name(name: str) -> str:
    """'Tata Consultancy Services Ltd' -> 'Tata Consultancy Services'."""
    out = (name or "").strip()
    while True:
        cut = _SUFFIX.sub("", out).strip()
        if cut == out or not cut:
            break
        out = cut
    return re.sub(r"^the\s+", "", out, flags=re.I)


def acronym(name: str) -> Optional[str]:
    """Initials of a name of three or more words: 'Larsen & Toubro' -> 'L&T', 'State Bank of India' -> 'SBI'."""
    words = [w for w in re.split(r"\s+", short_name(name)) if w]
    if "&" in words and len(words) == 3:
        return f"{words[0][0]}&{words[2][0]}".upper()
    initials = "".join(w[0] for w in words if w.lower() not in _MINOR and w[0].isalpha()).upper()
    return initials if len(initials) >= 3 and initials not in _NOISY else None


def build(ticker: str, name: Optional[str], nse_symbol: Optional[str] = None,
          bse_code: Optional[str] = None, source: str = "coverage") -> Dict:
    """A news_symbols row from whatever is known about the stock."""
    base = ticker.split(".")[0].upper()
    if not nse_symbol and not base.isdigit():
        nse_symbol = base
    if not bse_code and base.isdigit():
        bse_code = base
    short = short_name(name or "") or None
    names = []
    if short:
        names.append(short)
        if "&" in short:
            names.append(short.replace("&", "and"))
        elif " and " in short.lower():
            names.append(re.sub(r"\s+and\s+", " & ", short, flags=re.I))
    codes = []
    for code in (acronym(short or ""), nse_symbol):
        if code and code.isascii() and 3 <= len(code) <= 12 and code not in _NOISY and code not in codes \
                and not code.isdigit():
            codes.append(code)
    return {"ticker": ticker, "name": name or short or base, "short_name": short,
            "nse_symbol": nse_symbol, "bse_code": bse_code,
            "aliases": names, "codes": codes, "source": source}


_NSE = re.compile(r"nseindia\.com/get-quotes/equity\?symbol=([A-Z0-9&%\-]+)")
_BSE = re.compile(r"bseindia\.com/stock-share-price/[^\"']*?/(\d{6})/")
_H1 = re.compile(r"<h1[^>]*>.*?<span class=\"min-width-0[^\"]*\">\s*(.*?)\s*</span>", re.S)


def lookup(ticker: str, company_name: Optional[str]) -> Dict:
    """The stock's row, from Screener when it answers, else from the coverage row."""
    base = ticker.split(".")[0].upper()
    try:
        codes = search_codes(base)
        code = base if base in codes else (codes[0] if codes else None)
        page = _fetch(f"{BASE}/company/{code}/") if code else None
    except Exception as e:  # a lookup failure must never stop the run
        print(f"[newsflow] screener lookup {ticker}: {type(e).__name__}: {e}")
        page = None
    if page:
        nse = _NSE.search(page)
        bse = _BSE.search(page)
        h1 = _H1.search(page)
        name = html.unescape(re.sub(r"<[^>]+>", "", h1.group(1))).strip() if h1 else None
        return build(ticker, name or company_name, nse.group(1).replace("%26", "&") if nse else None,
                     bse.group(1) if bse else None, source="screener")
    return build(ticker, company_name)


# A code followed by one of these is a different (often separately listed) business:
# "SBI Life", "SBI Cards", "HDFC AMC", "SBI Mutual Fund".
_OTHER_BUSINESS = r"(?!\s+(?:Life|Cards?|General|Mutual|MF|AMC|Securities|Capital|Funds?|Pension|Caps|Ventures)\b)"
# Codes that are also everyday words in some articles: the code counts only when the
# text does not carry the other meaning.
_CODE_CLASH = {
    "TCS": re.compile(r"\bTDS\b|\btax\b|\bGST\b|\bITR\b|collected at source", re.I),
    "ITC": re.compile(r"\bGST\b|input tax|tax credit|\bITR\b|\bTDS\b", re.I),
}


def _exact(term: str, text: str) -> bool:
    """An exact-case whole-word match that is not another business or another meaning."""
    clash = _CODE_CLASH.get(term)
    if clash and clash.search(text):
        return False
    return bool(re.search(rf"(?<![A-Za-z0-9&]){re.escape(term)}(?![A-Za-z0-9&]){_OTHER_BUSINESS}", text))


def _norm(text: str) -> str:
    return " " + re.sub(r"[^a-z0-9&]+", " ", text.lower()).strip() + " "


def mentions(text: Optional[str], sym: Dict) -> bool:
    """Is the stock named in the text? Names match any case; codes only as exact-case words."""
    if not text:
        return False
    low = _norm(text)
    for name in sym.get("aliases") or []:
        n = _norm(name)
        if len(n.strip()) >= _MIN_NAME and n in low:
            return True
        if len(n.strip()) < _MIN_NAME and _exact(name, text):
            return True
    return any(_exact(code, text) for code in sym.get("codes") or [])


def relevance(item: Dict, sym: Dict) -> float:
    """1.0 named in the headline, 0.6 only in the summary, else 0.

    An article the stock's own Google search found without naming it is not kept: on a
    live run those were almost all noise ("Bank holidays in January" for a bank).
    """
    if mentions(item.get("title"), sym):
        return 1.0
    if mentions(item.get("summary"), sym):
        return 0.6
    return 0.0


def google_names(sym: Dict) -> List[str]:
    """What the stock's Google search asks for: its short name, and its press acronym.

    Not the NSE symbol on its own: Google ignores case, so "RELIANCE" would also find
    every other Reliance company.
    """
    names = list((sym.get("aliases") or [])[:1])
    short = acronym(sym.get("short_name") or "")
    if short and short not in names:
        names.append(short)
    return names or [sym["ticker"].split(".")[0]]
