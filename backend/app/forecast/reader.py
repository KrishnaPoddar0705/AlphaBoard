"""
The two jobs given to the model, and the checks on what it returns.

    extract(doc)            every forward-looking statement management made in it
    find_evidence(doc, ..)  what a later document says about earlier promises

The model only ever copies words. A quote that is not in the document is thrown away,
a statement made by an analyst is thrown away, and target values and deadlines are read
from the quoted words by values.py and periods.py. It is never asked for a number.
"""
import json
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional, Tuple

from openai import APIStatusError

from ..llm import make_openai_client, trace
from . import periods as P, values as V
from .sources import Doc, managers_in

VERSION = 2

# metric -> (label, how it is checked). "filed" metrics are compared with the results tables.
METRICS = {
    "revenue_growth": ("Revenue growth", "filed"), "revenue_level": ("Revenue", "filed"),
    "ebitda_margin": ("EBITDA margin", "filed"), "ebitda_growth": ("EBITDA growth", "filed"),
    "ebitda_level": ("EBITDA", "filed"), "profit_growth": ("Net profit growth", "filed"),
    "profit_level": ("Net profit", "filed"),
    "volume_growth": ("Volume growth", "reported"), "capex": ("Capex", "reported"),
    "capacity": ("Capacity", "reported"), "order_book": ("Order book", "reported"),
    "debt": ("Debt", "reported"), "working_capital": ("Working capital", "reported"),
    "mix": ("Sales mix", "reported"), "network": ("Distribution", "reported"),
    "milestone": ("Project milestone", "reported"), "other": ("Other target", "reported"),
}
FIRMNESS = ("commitment", "guidance", "aspiration")
STATUSES = ("achieved", "on_track", "delayed", "not_achieved", "changed", "dropped")

_EXTRACT = """You read one Indian listed company's document and list every forward-looking claim its MANAGEMENT makes about the business: growth, margins, profit, volumes, capacity, plants, launches, capex, debt, order book, exports, market share, working capital.

Rules:
- A claim must be about the future at the moment it was said. Results already achieved, the current order book and what was spent last quarter are not claims. Guidance restated beside a past result ("in line with our guidance of 11% to 13%") IS a claim.
- Only management's own words about their own company. Never a number that only an analyst said. Never a forecast for the industry or market.
- Read the whole document, prepared remarks and every answer. Guidance is often restated in passing.
- "quote" is copied character for character from the document: ONE continuous passage, 8 to 60 words, containing the target and the deadline when they are said together. Never join two passages, never add words in brackets, never fix grammar, never use "...".
- "value_text": the exact words in the quote that state the target ("11% to 13%", "mid-teens", "₹ 600 crores"). null if there is no measurable target.
- "deadline_text": the exact words, in the quote or right beside it, that say by when ("this year", "by FY30", "second half of FY26", "in the next 18 months"). null if not said.
- "deadline": your reading of that as "Q3 FY26", "H2 FY26" or "FY26", else null. Fiscal years end in March.
- "metric": one of revenue_growth, revenue_level, ebitda_margin, ebitda_growth, ebitda_level, profit_growth, profit_level, volume_growth, capex, capacity, order_book, debt, working_capital, mix, network, milestone, other. Use milestone for a plant, product, approval or project that will be done or not done.
- "scope": "company" if it is about the whole company, otherwise the segment, product or plant name. Be strict: a cables, adhesives, exports or paints target is not "company".
- "subject": 2 to 6 words naming what is promised, worded the same way each time ("Halol EHV plant commissioning").
- "summary": one plain sentence, at most 18 words, stating the promise.
- "bound": "at_most" when staying below the number is the good outcome (debt, working capital days, capped spending), else "at_least".
- "firmness": "commitment" (we will), "guidance" (we expect, we are targeting), "aspiration" (we hope, we would like, we intend over the long term).
- "speaker": the name label the passage is under, or null.
- Include vague claims ("demand should improve") too, with value_text null, but at most 6 of the most important ones. Include every measurable or dated claim. Do not repeat a claim made twice in the document.

Respond with only JSON: {"claims": [{"quote","speaker","metric","scope","subject","summary","value_text","deadline_text","deadline","bound","firmness"}]}"""

# One pass over a 20-page call skims; two narrow ones do not.
_PASSES = (
    """

THIS PASS: only claims with a NUMBER or number-like target: growth, volume, revenue, EBITDA or margin guidance (company and every segment), capex, capacity, order book, debt, days, export or product share, payout. Go page by page. Skip anything without a target.""",
    """

THIS PASS: only claims WITHOUT a numeric target: plants, machines, trials, commissioning, launches, approvals, acquisitions, market entries, breakeven, and anything promised by a date. Use metric milestone for these. Then at most 5 of the most important vague claims.""",
)


class OutOfCredit(RuntimeError):
    pass


_EVIDENCE = """You check whether promises a company's management made EARLIER have come true, using only one LATER document from the same company.

For each promise in the list, look for a passage in the document that reports what actually happened to that specific promise. Skip a promise when the document says nothing definite about it. Most promises will have nothing: leave them out.

For each promise you do find:
- "id": the promise id.
- "quote": copied character for character from the document, one continuous passage of 6 to 60 words, that by itself shows the status. No "...".
- "status":
  "achieved" - the document says it has happened or the target level was reached
  "on_track" - progressing, not finished
  "delayed" - the date moved later
  "not_achieved" - the document says it was not reached
  "changed" - the target itself was replaced with a different one
  "dropped" - cancelled or shelved
- "value_text": the exact words in the quote giving the ACTUAL reported level of the same measure, for the same scope and full period the promise was about. null if the passage only repeats a target or covers a different period or measure.
- "deadline_text": for "delayed", the exact words giving the new date, else null.

When the document gives an actual figure for the promised measure (what was spent, reached, contributed or commissioned), quote that figure rather than a sentence repeating the target. You may return two entries for one promise. If one figure answers several promises, return it for each.

A repeated target is not evidence that it was achieved. Being asked about something by an analyst is not evidence. The same words about a different plant, product or period are not evidence.

Respond with only JSON: {"evidence": [{"id","quote","status","value_text","deadline_text"}]}"""

_usage = {"calls": 0, "input": 0, "output": 0, "cost": 0.0}
_usage_lock = threading.Lock()
_slots = threading.Semaphore(8)          # each request reserves credit while it runs


def usage() -> Dict[str, Any]:
    with _usage_lock:
        return dict(_usage)


def model_name() -> str:
    # On hand-labelled calls GPT-6 Luna found as many real promises as Sonnet 5.6 (45 of 53, 90%
    # precise) at a twentieth of the token price, and beat Haiku 5.5 on cost and speed.
    return os.getenv("FORECAST_MODEL") or "openai/gpt-6-luna"


def check_model() -> str:
    """The second opinion (check.py), asked three times and put to a vote."""
    return os.getenv("FORECAST_CHECK_MODEL") or "openai/gpt-6-luna"


def objects(text: str, key: str) -> List[Dict[str, Any]]:
    """The objects in `key`'s list; keeps the complete ones when the reply was cut off."""
    start, end = text.find("{"), text.rfind("}")
    if start < 0:
        raise ValueError("The model returned no JSON.")
    try:
        rows = json.loads(text[start:end + 1]).get(key) or []
        return [r for r in rows if isinstance(r, dict)]
    except (ValueError, AttributeError):
        dec, out = json.JSONDecoder(), []
        i = text.find("[", start)
        while 0 <= i < len(text) and (i := text.find("{", i)) >= 0:
            try:
                obj, i = dec.raw_decode(text, i)
                out.append(obj)
            except ValueError:
                i += 1
        return out


def rows(system: str, user: str, feature: str, ticker: str, key: str, tries: int = 3, **kw: Any) -> List[Dict[str, Any]]:
    """Ask, and read `key`'s list from the answer. A reply that is not JSON is asked for again."""
    for n in range(tries):
        text = ask(system, user, feature, ticker, **kw)
        try:
            return objects(text, key)
        except ValueError:
            print(f"[forecast] {feature} {ticker}: no JSON, try {n + 1} of {tries}: {text[:160]!r}")
    raise ValueError("The model returned no JSON.")


def ask(system: str, user: str, feature: str, ticker: str, model: Optional[str] = None, effort: str = "low") -> str:
    key = os.getenv("OPENROUTER_API_KEY")
    if not key:
        raise RuntimeError("Forecast needs OPENROUTER_API_KEY to read the calls.")
    client = make_openai_client(api_key=key, base_url="https://openrouter.ai/api/v1", timeout=150, max_retries=2,
                                default_headers={"HTTP-Referer": "https://alphaboard.theunicornlabs.com", "X-Title": "AlphaBoard"})
    for wait in (20, 45, None):
        try:
            with _slots:
                resp = _complete(client, model or model_name(), system, user, feature, ticker, effort)
            break
        except APIStatusError as e:
            if e.status_code != 402:
                raise
            # OpenRouter also answers 402 when requests in flight reserve more than the balance.
            if wait is None or "in_flight" not in str(e):
                raise OutOfCredit("The AI account is out of credit. What was already read is saved.") from None
            time.sleep(wait)
    choice, u = resp.choices[0], resp.usage
    if choice.finish_reason == "length":
        print(f"[forecast] {feature} {ticker}: the reply was cut off ({u.completion_tokens if u else '?'} tokens)")
    with _usage_lock:
        _usage["calls"] += 1
        if u:
            _usage["input"] += u.prompt_tokens or 0
            _usage["output"] += u.completion_tokens or 0
            _usage["cost"] += float(getattr(u, "cost", 0) or 0)
    return choice.message.content or ""


def _complete(client, model: str, system: str, user: str, feature: str, ticker: str, effort: str):
    return client.chat.completions.create(
        model=model, temperature=0, max_tokens=20000,
        messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
        # A little reasoning: without it small models let through twice the junk.
        extra_body={"reasoning": {"effort": effort}, "usage": {"include": True}},
        **trace(feature, ticker=ticker),
    )


# ---------------------------------------------------------------------------
# Finding a quote in the document
# ---------------------------------------------------------------------------

_LIGATURES = {"ﬁ": "fi", "ﬂ": "fl", "ﬀ": "ff", "ﬃ": "ffi", "ﬄ": "ffl"}


def _squash(s: str) -> Tuple[str, List[int]]:
    """Letters, digits, % and in-number points only, with each one's position in `s`.

    PDF text has stray spaces and line breaks, so quotes are compared without them. The
    point inside a number is kept: '1.5x' must not match '15x'.
    """
    out, pos = [], []
    for i, ch in enumerate(s):
        if ch in _LIGATURES:
            out.extend(_LIGATURES[ch])
            pos.extend([i] * len(_LIGATURES[ch]))
            continue
        if ch.isalnum() or ch == "%":
            out.append(ch.lower())
            pos.append(i)
        elif ch == "." and 0 < i < len(s) - 1 and s[i - 1].isdigit() and s[i + 1].isdigit():
            out.append(ch)
            pos.append(i)
    return "".join(out), pos


_NOT_A_NAME = re.compile(r"\b(business|plant|office|code|date|cin|tel|ph|email|web|sub|subject|isin|symbol|encl|mix|note|experience|highlights|"
                         r"management|moderators?|segment|division|total|revenue|margins?|capex|guidance|outlook|page|source)\b(?!$)|"
                         r"^(tel|cin|email|web|date|ph|isin|sub|subject|encl|note|c)\.?$", re.I)
_OUTSIDER = re.compile(r"(moderator|operator|participant|analyst|attendee|audience|questioner|unidentified|investor)s?\b")


def _same_person(a: str, b: str) -> bool:
    """"S Karlekar" and "Shrinidhi Karlekar"; "Gandharv" and "Gandharv Tongia"."""
    x, y = re.findall(r"[a-z]+", a), re.findall(r"[a-z]+", b)
    if not x or not y:
        return False
    if len(x) == 1 or len(y) == 1:
        one, many = (x[0], y) if len(x) == 1 else (y[0], x)
        return len(one) > 3 and one in many
    return x[-1] == y[-1] and x[0][0] == y[0][0] and (x[0] == y[0] or 1 in (len(x[0]), len(y[0])) or x[0][:4] == y[0][:4])


class Index:
    def __init__(self, doc: Doc) -> None:
        self.doc, self.text, self.starts = doc, "", []
        for n, t in doc.pages:
            self.starts.append((len(self.text), n))
            self.text += t + "\n"
        self.squashed, self.pos = _squash(self.text)
        self.turns = [(m.start(), m.group(1).strip()) for m in
                      re.finditer(r"(?:^|\n)[ \t]*((?:[A-Z][A-Za-z.'\-]*[ \t]*){1,5}?)\s*:\s", self.text) if not _NOT_A_NAME.search(m.group(1))]
        self.managers = managers_in(self.text) if doc.kind == "call" else set()

    def find(self, quote: str) -> Optional[Dict[str, Any]]:
        """Where the quote is, and the document's own words for it.

        Models trim or join passages. The longest run that really is in the document is
        used when it covers most of the quote; anything less is rejected.
        """
        q, _ = _squash(quote or "")
        if len(q) < 25:
            return None
        i, n = self.squashed.find(q), len(q)
        if i < 0:
            i, n = self._longest_run(q)
            if n < 40 or n < 0.6 * len(q):
                return None
        a, b = self.pos[i], self.pos[i + n - 1] + 1
        if n < len(q):                                      # do not start or end inside a word
            while a > 0 and self.text[a - 1].isalnum():
                a -= 1
            while b < len(self.text) and self.text[b].isalnum():
                b += 1
        page = next((n for s, n in reversed(self.starts) if s <= a), None)
        speaker = next((name for s, name in reversed(self.turns) if s <= a), None)
        flat = lambda t: re.sub(r"\s+", " ", t).strip()
        return {"start": a, "end": b, "page": page if self.doc.url else None, "speaker": speaker,
                "quote": flat(self.text[a:b]), "context": flat(self.text[max(0, a - 160):b + 160])}

    def _longest_run(self, q: str) -> Tuple[int, int]:
        best, step = (0, 0), 20
        for k in range(0, len(q) - step + 1, 5):
            at = self.squashed.find(q[k:k + step])
            while at >= 0:
                x, y = 0, step
                while k - x > 0 and at - x > 0 and q[k - x - 1] == self.squashed[at - x - 1]:
                    x += 1
                while k + y < len(q) and at + y < len(self.squashed) and q[k + y] == self.squashed[at + y]:
                    y += 1
                if x + y > best[1]:
                    best = (at - x, x + y)
                at = self.squashed.find(q[k:k + step], at + 1)
        return best

    def by_analyst(self, speaker: Optional[str]) -> bool:
        """True unless the words can be put down to management.

        With a MANAGEMENT list on the cover, anyone not on it is an outsider: broker hosts and
        analysts who were never introduced would otherwise pass. Without one, only people
        introduced as asking a question are known to be outsiders.
        """
        s = (speaker or "").lower().strip(" .")
        s = re.sub(r"^(mr|ms|mrs|dr|shri)\.? | speaks$", "", s)
        if not s:
            return False
        if _OUTSIDER.match(s):
            return True
        if re.match(r"(the )?(company )?(management|speaker)\b", s):
            return False
        if self.managers:
            return not any(_same_person(s, m) for m in self.managers)
        return any(_same_person(s, a) for a in self.doc.analysts or ())


def _within(part: Optional[str], whole: str) -> bool:
    p, _ = _squash(part or "")
    return bool(p) and p in _squash(whole)[0]


def _paged(doc: Doc) -> str:
    return "\n".join(f"[page {n}]\n{t}" for n, t in doc.pages)[:190_000]


# ---------------------------------------------------------------------------
# Claims
# ---------------------------------------------------------------------------

_OPEN_ENDED = re.compile(r"\b(long|medium|mid|longer)[- ]*(to[- ]*(long|mid)[- ]*)?(term|run)\b|\bover (a period of )?time\b|\beventually\b", re.I)


# "5% to 6% higher than the industry", "if the industry grows 5%, we will do 12%": no filed number tests these.
_VS_INDUSTRY = re.compile(r"\d\s*%?\s*(?:points? )?(?:higher|more|faster|better|above|over|ahead|plus)\s+(?:than |of )?(?:the )?(?:industry|market)\b|"
                          r"\bif (?:the )?(?:industry|market)\b|\b(?:outpace|beat|outperform)\w*\s+(?:the )?(?:industry|market)(?: growth)? by\b", re.I)


def label_q(s: Optional[str]) -> Optional[int]:
    return (P.deadline(s, 0) or (None,))[0] if re.match(r"^((Q[1-4]|H[12]) )?FY\d\d$", s or "") else None


def clean_claim(raw: Dict[str, Any], doc: Doc, ix: Index) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """A verified claim, or (None, why it was rejected)."""
    quote = re.sub(r"\s+", " ", str(raw.get("quote") or "")).strip()
    hit = ix.find(quote)
    if not hit:
        return None, "quote not found"
    quote = hit["quote"]
    if ix.by_analyst(hit["speaker"]):
        return None, "said by an analyst"
    metric = raw.get("metric") if raw.get("metric") in METRICS else "other"
    scope = str(raw.get("scope") or "company").strip()[:60]
    if scope.lower() in ("company", "whole company", "consolidated", "overall", "group"):
        scope = "company"
    value_text = raw.get("value_text") if _within(raw.get("value_text"), quote) else None
    value = None if metric == "milestone" else V.parse(value_text)
    kind = METRICS[metric][1] if scope == "company" else "reported"

    label = label_q(raw.get("deadline"))
    deadline_text = raw.get("deadline_text") if _within(raw.get("deadline_text"), hit["context"]) else None
    due, how = P.deadline(deadline_text or "", doc.q) or ((label, "read by AI") if label else None) or (None, None)
    if label and deadline_text and (due is None or (
            # On a Q4 call "next year" can mean the year just begun or the one after; only context tells.
            doc.q % 4 == 0 and re.search(r"\bnext (financial |fiscal )?year\b", deadline_text, re.I))):
        due, how = label, "read by AI"
    if due is not None and due <= doc.q:
        due, how = None, None              # a period that had already closed is not a deadline

    yearly = bool(re.search(r"\bannual(ly)?\b|\b(each|every|per) (financial |fiscal )?year\b", hit["context"], re.I)
                  and re.search(r"\bannual(ly)?\b|\b(each|every|per) (financial |fiscal )?year\b", quote, re.I))
    if metric in ("revenue_growth", "ebitda_margin", "ebitda_growth", "profit_growth", "volume_growth") and value:
        # "1.5x industry growth": no filed number tests it.
        value = (value[0], value[1], "%") if value[2] in ("%", None) else None
        if value and due is None and not _OPEN_ENDED.search(hit["context"]):
            due, how = P.make(P.fy(doc.q + 1), 4), "assumed: the year in progress"
    versus = metric.endswith("growth") and value is not None and bool(_VS_INDUSTRY.search(quote))
    if versus:
        value = None
    if yearly and value and not _OPEN_ENDED.search(hit["context"]) and (due is None or due > P.make(P.fy(doc.q + 1), 4)):
        due, how = P.make(P.fy(doc.q + 1), 4), "yearly target, tested on the year in progress"
    if (metric.endswith("_level") or metric == "capex") and value and value[2] != "₹ Cr":
        value = None
    why = None
    if metric != "milestone" and value is None:
        why = "measured against the industry, which is not filed" if versus else "no measurable target"
    elif due is None:
        why = "no deadline"
    elif due - doc.q > 24:
        why = "deadline more than six years away"
    summary = str(raw.get("summary") or "").strip()[:200]
    return {
        "doc": doc.id, "q": doc.q, "date": doc.date, "url": doc.link(hit["page"]), "page": hit["page"],
        "quote": quote, "context": hit["context"], "speaker": hit["speaker"] if doc.analysts or ix.managers else None,
        "metric": metric, "metric_label": METRICS[metric][0], "check": kind, "scope": scope,
        "subject": str(raw.get("subject") or summary).strip()[:80], "summary": summary,
        "value_text": value_text, "low": value[0] if value else None, "high": value[1] if value else None,
        "unit": value[2] if value else None, "due": due, "due_label": P.label(due) if due is not None else None,
        "due_how": how, "bound": "around" if metric == "capex" else "at_most" if raw.get("bound") == "at_most" else "at_least",
        "firmness": raw.get("firmness") if raw.get("firmness") in FIRMNESS else "guidance",
        "testable": why is None, "untestable_why": why,
    }, None


_CUE = re.compile(r"\b(guid(?:ance|ed)|target(?:s|ed|ing)?|goal|we (?:should|will|would|expect|intend|aim|plan)|(?:are|is|be) expect\w+|"
                  r"on track|aspir\w+|by (?:fy|the end|march|december|q[1-4]))\b", re.I)
_HAS_VALUE = re.compile(r"\d\s*%|\bcrores?\b|\bbillion\b|\bmillion\b|\bdouble[- ]digit|\bsingle[- ]digit|\bteens\b|\btonn?e?s?\b|"
                        r"\bfy\s*'?\s*\d\d|\bdays\b", re.I)


_GAPS = """

THIS PASS: you are given only sentences that may hold a claim missed earlier. Return a claim for each sentence that states management's own target, guidance or dated promise; skip results already achieved and industry forecasts."""


def uncovered(ix: Index, claims: List[Dict[str, Any]]) -> List[str]:
    """Management sentences that sound like a target but that no claim quotes."""
    spans = [(h["start"], h["end"]) for c in claims if (h := ix.find(c["quote"]))]
    out = []
    for m in re.finditer(r"[^.!?]{30,}?(?:[.!?](?=\s|$)|$)", ix.text):
        t = re.sub(r"\s+", " ", m.group(0)).strip()
        if not (_CUE.search(t) and _HAS_VALUE.search(t)) or any(a < m.end() and b > m.start() for a, b in spans):
            continue
        speaker = next((name for s, name in reversed(ix.turns) if s <= m.start()), None)
        if not ix.by_analyst(speaker) and not t.endswith("?"):
            out.append(t[:500])
    return out[:40]


def extract(doc: Doc, company: str, ticker: str) -> Dict[str, Any]:
    kind = {"call": "earnings call transcript", "presentation": "results presentation",
            "annual_report": "annual report (selected pages)"}[doc.kind]
    user = (f"Company: {company}\nDocument: {kind}, for results of {P.label(doc.q)}"
            f"{' (held ' + doc.date + ')' if doc.date else ''}. The fiscal year in progress is FY{P.fy(doc.q + 1) % 100:02d}.\n"
            + (f"Analysts on the call (not management): {', '.join(sorted(doc.analysts))}\n" if doc.analysts else "")
            + f"\n{_paged(doc)}")
    ix, out, rejected = Index(doc), [], []
    def read(part: str, text: str, tries: int = 3) -> List[Dict[str, Any]]:
        return rows(_EXTRACT + part, text, "forecast_claims", ticker, "claims", tries)

    with ThreadPoolExecutor(len(_PASSES)) as ex:
        raws = [r for found in ex.map(lambda part: read(part, user), _PASSES) for r in found]
    first = [c for r in raws if (c := clean_claim(r, doc, ix)[0])]
    if doc.kind != "annual_report" and (gaps := uncovered(ix, first)):
        head = user.split("\n\n", 1)[0]
        try:
            raws += read(_GAPS, head + "\n\n" + "\n".join(f"- {g}" for g in gaps), 1)
        except ValueError:
            pass                                 # it answered "none" in words
    for raw in raws:
        claim, why = clean_claim(raw, doc, ix)
        if claim:
            same = lambda c: all(c[k] == claim[k] for k in ("metric", "low", "high", "due")) and (
                c["quote"] == claim["quote"] or (claim["testable"] and c["scope"].lower() == claim["scope"].lower()
                                                 and (claim["metric"] != "milestone" or c["subject"] == claim["subject"])))
            if not any(same(c) for c in out):
                out.append(claim)
        else:
            rejected.append({"why": why, "quote": str(raw.get("quote") or "")[:300]})
    return {"claims": out, "rejected": rejected, "model": model_name()}


# ---------------------------------------------------------------------------
# Evidence
# ---------------------------------------------------------------------------

def find_evidence(doc: Doc, promises: List[Dict[str, Any]], company: str, ticker: str) -> List[Dict[str, Any]]:
    """Reads the document against every live promise, then once more for those that have just
    fallen due and got nothing: this is where they are settled, and long lists get skimmed."""
    out = _look(doc, promises, company, ticker)
    hit = {e["id"] for e in out}
    missed = [p for p in promises if doc.q - 1 <= p["due"] <= doc.q and p["id"] not in hit]
    if missed:
        try:
            out += _look(doc, missed, company, ticker)
        except OutOfCredit:
            raise
        except Exception as e:                            # the first look stands on its own
            print(f"[forecast] second look at {doc.id} failed: {type(e).__name__}")
    return out


def _look(doc: Doc, promises: List[Dict[str, Any]], company: str, ticker: str) -> List[Dict[str, Any]]:
    if not promises or not doc.pages:
        return []
    lines = [f"- {p['id']}: [{p['due_label']}] {p['summary']} (about: {p['scope']}; said in {P.label(p['q'])}: \"{p['quote'][:220]}\")"
             for p in promises]
    user = (f"Company: {company}\nPromises made earlier, each with its deadline:\n" + "\n".join(lines)
            + f"\n\nLATER document: {doc.title}{' (' + doc.date + ')' if doc.date else ''}\n\n{_paged(doc)}")
    known, ix, out = {p["id"] for p in promises}, Index(doc), []
    # Finding the one sentence that settles a promise is the hardest reading here, so it gets more thought.
    for raw in rows(_EVIDENCE, user, "forecast_evidence", ticker, "evidence", effort="medium"):
        quote = re.sub(r"\s+", " ", str(raw.get("quote") or "")).strip()
        hit = ix.find(quote)
        if raw.get("id") not in known or raw.get("status") not in STATUSES or not hit or ix.by_analyst(hit["speaker"]):
            continue
        quote = hit["quote"]
        vt = raw.get("value_text") if _within(raw.get("value_text"), quote) else None
        nd = raw.get("deadline_text") if _within(raw.get("deadline_text"), hit["context"]) else None
        new_due = (P.deadline(nd, doc.q) or (None,))[0] if nd else None
        out.append({"id": raw["id"], "q": doc.q, "doc": doc.id, "title": doc.title, "date": doc.date,
                    "url": doc.link(hit["page"]), "page": hit["page"], "quote": quote, "status": raw["status"],
                    "value_text": vt, "value": V.parse(vt), "new_due": new_due})
    return out
