"""
The second opinion: a small model, asked three times, on short inputs.

    review(claims)      is each one a real, checkable promise? what exactly does it cover?
                        which ones are the same promise said again?
    rule(pairs)         does this quote settle this promise?

It can only remove, relabel or group. It cannot add a claim, a quote or a number, and a
ruling it does not return leaves the evidence unused: silence never becomes a miss.

A large model does this in one go at about 20 times the price. A small one gets close with
three supports: code states the dates it would otherwise muddle, code checks the period it
says a figure covers, and a ruling counts only when two of three separate answers agree.
"""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional, Tuple

from . import periods as P, reader as R, values as V

RULINGS = ("done", "level", "part_level", "not_done", "later_date", "failed", "irrelevant")
VOTES = 3
BATCH = 20               # pairs per request: long lists get skimmed

_REVIEW = """You audit a list of forward-looking claims taken from one Indian company's earnings calls, before they are used to judge whether management keeps its word. Mistakes here are unfair to real people, so be strict.

For each claim return:
- "id"
- "keep": true only if a careful analyst could later say "this was done" or "this was not done". false when it is: a statement about the industry, the economy, government spending, peers or customers; a result already achieved; a description of present capacity or of how the business works; "we will have more clarity by", "we will see", "we will share plans"; a hope with no outcome; a direction with no size ("good growth", "substantial improvement", "healthy margins"); something that is not business performance (who will attend an investor meet); a number that makes no sense for its measure; or a passage whose meaning you cannot tell. Two things that ARE checkable and must be kept: guidance repeated beside a past result ("margin was 13%, in line with our guidance of 12% to 14%" keeps the guidance), and a number with a period said in soft words ("we are targeting", "should be around", "we are confident of").
- "metric": the measure the target is really about, from: revenue_growth, revenue_level, ebitda_margin, ebitda_growth, ebitda_level, profit_growth, profit_level, volume_growth, capex, capacity, order_book, debt, working_capital, mix, network, milestone, other. The listed one may be wrong: a cost ratio, an EBIT margin or a return on capital is "other", an order book is not revenue. For something that is simply done or not done use "milestone".
- "scope": "company" ONLY if the number covers the whole consolidated company. A target for a segment, product, plant, region or order book gets that name. If the quote or its context names a segment, it is not "company".
- "thing": 2 to 6 words naming what is promised, identical for every claim that is the same commitment. The same plant described as "greenfield plant", "new facility", "capacity expansion" or "E-beam facility" gets ONE name if the context shows it is the same project. Keep different stages of a project apart by ending the name with one of: "- commissioned", "- trials start", "- trials complete", "- construction", "- first revenue", "- launch", "- approval", "- full utilisation". Do not repeat numbers or dates in the name.
- "deadline": the deadline the words really give, as "Q3 FY26", "H2 FY26" or "FY26" (fiscal years end in March; the quarter and year in progress at the time are given), or null if the passage gives none or only says medium or long term. If the speaker gives a date and then a safer one ("by June, realistically count on Q2"), use the later. If the listed deadline is right, repeat it. For yearly guidance with no period named, use the fiscal year in progress.

Respond with only JSON: {"claims": [{"id","keep","metric","scope","thing","deadline"}]} with every id exactly once."""

_RULE = """You decide whether a quote from a company's later document settles a promise management made earlier. Being wrong accuses real people falsely or praises them wrongly. When unsure, answer "irrelevant".

Each pair states, worked out for you, which quarter had just closed, which fiscal year was in progress and which was the last full year when the later document was made, and whether the promise's deadline had passed. Use that to work out what "this year", "last year" and "the quarter" mean.

For each pair first write "covers": the period the quote's news is about, as "Q2 FY27", "H1 FY27" or "FY26", or null if it is not about a period. Then choose one "ruling", using only the quote:
- "done": the quote states that this exact thing happened or this target was reached.
- "level": the quote gives the actual level of the SAME measure, for the SAME segment, covering the WHOLE period promised. EBIT is not EBITDA. A quarter is not a year. Orders are not revenue. A restated target is not a level. A result for a year after the promised one is "irrelevant". When a quote gives one figure for each of several years, use the one for the promised year. On a quarterly results call, "last year it was 38 crores, this year it is 36 crores" compares the quarter with the SAME QUARTER a year before: both cover a quarter, never the full year, unless the quote says "full year", "annual" or "FY".
- "part_level": same measure and segment, but only part of the promised period.
- "not_done": the quote makes clear this exact thing was still unfinished at the time of the later document.
- "later_date": management now gives a later date than promised for this exact thing.
- "failed": the quote says this exact thing was missed, cancelled or dropped.
Stages are different things: starting trials, completing trials, finishing construction, installing machines and commercial production do not settle each other, except that a later stage being done means the earlier ones are done. One phase or line being done does not settle a promise about the whole project or a later phase: that is "irrelevant". A promise to return to growth or profit is "done" if the quote reports growth or profit in the promised period.
- "irrelevant": anything else, including good or bad news on a neighbouring topic.

For "level" and "part_level" also return "figure": the exact words in the quote that give the actual for the promised period, number and unit only ("INR75 crores", "51 days"). Never a target, a change, or a figure for another period. If the quote has no such figure, the ruling is "irrelevant".

Respond with only JSON: {"rulings": [{"n","covers","ruling","figure"}]} with every n exactly once."""


def _when(q: int) -> str:
    return f"said on the {P.label(q)} call, {P.label(q + 1)} and FY{P.fy(q + 1) % 100:02d} in progress"


def _votes(system: str, user: str, feature: str, ticker: str, key: str) -> List[List[Dict[str, Any]]]:
    """The same question asked VOTES times. Every item must come back, so an empty answer is a
    failed one. One usable answer alone decides nothing."""
    def one(_: int) -> List[Dict[str, Any]]:
        for _try in range(2):
            try:
                if rows := R.rows(system, user, feature, ticker, key, tries=1, model=R.check_model()):
                    return rows
            except ValueError:
                pass
        return []
    with ThreadPoolExecutor(VOTES) as ex:
        out = [rows for rows in ex.map(one, range(VOTES)) if rows]
    if len(out) < 2:
        raise ValueError("The model returned no usable JSON.")
    return out


def _dates(p: Dict[str, Any], q: int) -> str:
    now = P.fy(q + 1)
    gap = q - p["due"]
    due = "the deadline is still ahead" if gap < 0 else "the deadline had just passed" if gap == 0 else f"the deadline had passed {gap} quarter{'s' * (gap > 1)} earlier"
    return f"{P.label(q)} had just closed; year in progress FY{now % 100:02d}; last full year FY{(now - 1) % 100:02d}; {due}"


def review(claims: List[Dict[str, Any]], company: str, ticker: str) -> Tuple[List[Dict[str, Any]], int]:
    """(claims with corrections applied, how many were set aside). Untestable claims pass through."""
    todo = [(f"c{n}", c) for n, c in enumerate(claims) if c["testable"]]
    lines = [f"{i} | {_when(c['q'])} | {c['metric']} | scope: {c['scope']} | target: "
             f"{V.fmt_range(c['low'], c['high'], c['unit']) if c['low'] is not None else 'to be done'} | deadline: {c['due_label']} ({c['due_how']})\n"
             f"   passage: {c.get('context') or c['quote']}\n   claim: {c['quote']}" for i, c in todo]
    got: Dict[str, Dict[str, Any]] = {}
    # One call sees everything when it fits, so names stay the same across the years.
    for k in range(0, len(lines), 90):
        names = sorted({str(r.get("thing")) for r in got.values() if r.get("thing")})
        user = f"Company: {company}\n" + (f"Names already used: {'; '.join(names)}\n" if names else "") + "\n".join(lines[k:k + 90])
        ballots = [{str(r.get("id")): r for r in rows} for rows in _votes(_REVIEW, user, "forecast_review", ticker, "claims")]
        keeps = lambda i: 2 * sum((b.get(i) or {}).get("keep") is True for b in ballots) > len(ballots)
        ids = [i for i, _ in todo[k:k + 90]]
        # Names have to match across claims, so wording comes from one ballot: the most typical.
        base = max(ballots, key=lambda b: sum(((b.get(i) or {}).get("keep") is True) == keeps(i) for i in ids))
        for i in ids:
            if r := base.get(i) or next((b[i] for b in ballots if i in b), None):
                got[i] = {**r, "keep": keeps(i)}
    out, dropped = [c for c in claims if not c["testable"]], 0
    for i, c in todo:
        r = got.get(i)
        due = R.label_q(r.get("deadline")) if r else None
        if not r or r.get("keep") is not True or due is None or due <= c["q"] or due - c["q"] > 24:
            why = "not a checkable promise" if not r or r.get("keep") is not True else "no deadline"
            out.append({**c, "testable": False, "untestable_why": why})
            dropped += 1
            continue
        metric = r.get("metric") if r.get("metric") in R.METRICS else c["metric"]
        percent = metric.endswith("growth") or metric == "ebitda_margin"
        if metric != c["metric"] and (c["low"] is None and metric != "milestone" or percent and c["unit"] != "%"
                                      or metric.endswith("_level") and c["unit"] != "₹ Cr"):
            metric = "other" if c["low"] is not None else "milestone"
        if metric == "milestone":
            c = {**c, "low": None, "high": None, "unit": None}
        scope = str(r.get("scope") or c["scope"]).strip()[:60]
        scope = "company" if scope.lower() in ("company", "whole company", "consolidated") else scope
        kind = R.METRICS[metric][1] if scope == "company" else "reported"
        moved = P.make(P.fy(due), 4) != P.make(P.fy(c["due"]), 4) or (c["due"] % 4 and due != c["due"])
        out.append({**c, "metric": metric, "metric_label": R.METRICS[metric][0], "scope": scope, "check": kind, "thing": str(r.get("thing") or c["subject"]).strip().lower()[:80],
                    **({"due": due, "due_label": P.label(due), "due_how": "read by AI"} if moved else {})})
    return sorted(out, key=lambda c: c["q"]), dropped


def rule(pairs: List[Tuple[Dict[str, Any], Dict[str, Any]]], company: str, ticker: str) -> List[Dict[str, Any]]:
    """Evidence rows whose quote does bear on the promise, each with its ruling."""
    def batch(k: int) -> List[Dict[str, Any]]:
        part = pairs[k:k + BATCH]
        lines = [f"{n}. PROMISE ({_when(p['q'])}; deadline {p['due_label']}): {p['summary']} | about: {p['scope']}, {p['metric_label']}"
                 f"{', target ' + p['target'] if p['target'] else ''} | words: \"{p['quote'][:260]}\"\n"
                 f"   LATER, on {e['title']} ({_dates(p, e['q'])}): \"{e['quote'][:420]}\"" for n, (p, e) in enumerate(part)]
        ballots = _votes(_RULE, f"Company: {company}\n" + "\n".join(lines), "forecast_ruling", ticker, "rulings")
        answers: List[List[Dict[str, Any]]] = [[] for _ in part]
        for rows in ballots:
            for n, r in {r.get("n"): r for r in rows}.items():
                if isinstance(n, int) and 0 <= n < len(part) and (a := _answer(*part[n], r)):
                    answers[n].append(a)
        out = []
        for got in answers:
            ruling, votes = Counter(a["ruling"] for a in got).most_common(1)[0] if got else (None, 0)
            if 2 * votes > len(ballots):
                same = [a for a in got if a["ruling"] == ruling]
                text = Counter(a["value_text"] for a in same).most_common(1)[0][0]
                out.append(next(a for a in same if a["value_text"] == text))
        return out

    with ThreadPoolExecutor(3) as ex:
        return [e for rows in ex.map(batch, range(0, len(pairs), BATCH)) for e in rows]


def _answer(p: Dict[str, Any], e: Dict[str, Any], r: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """One model answer, checked in code. None when it does not bear on the promise."""
    ruling = r.get("ruling")
    if ruling not in RULINGS or ruling == "irrelevant":
        return None
    if ruling in ("level", "part_level"):
        figure = r.get("figure")
        if not R._within(figure, e["quote"]):
            return None                                   # not in the quote's own words
        e = {**e, "value_text": str(figure).strip(), "value": V.parse(str(figure))}
        if _level(p, e) is None:
            return None                                   # nothing comparable in it
    covers = R.label_q(r.get("covers"))
    if covers is not None and p["low"] is not None and p["metric"] not in ("capacity", "network") and ruling in ("done", "level", "part_level"):
        if covers > p["due"]:
            return None                                   # a later period's figure says nothing about this one
        if ruling != "part_level" and (covers < p["due"] or not _whole(p, r["covers"])):
            ruling = "part_level"
            if _level(p, e) is None:
                return None
    return {**e, "ruling": ruling}


def _whole(p: Dict[str, Any], covers: str) -> bool:
    """A quarter or half is not the year: "Q4 FY26" does not cover a target for FY26."""
    return p["due"] % 4 != 0 or covers.strip().upper().startswith("FY") or p["metric"] in ("order_book", "debt", "working_capital")


def pairs(found: List[Dict[str, Any]], promises: List[Dict[str, Any]], q: int) -> List[Tuple[Dict[str, Any], Dict[str, Any]]]:
    """Each quote with its promise, and a reported number with every live promise on the same measure.

    The reader files "FY25 capex was 960 crore" under one of several capex promises, not
    always the right one. rule() then decides which of them it settles.
    """
    by_id, out, seen = {p["id"]: p for p in promises}, [], set()
    for e in found:
        src = by_id.get(e["id"])
        if not src:
            continue
        same = [p for p in promises if e.get("value") and p is not src and p["check"] == "reported" and p["metric"] == src["metric"]
                and p["q"] < q <= p["due"] + 2 and (p["thing"] == src["thing"] or p["scope"].lower() == src["scope"].lower())]
        for p in [src] + same:
            if (p["id"], e["quote"]) not in seen:
                seen.add((p["id"], e["quote"]))
                out.append((p, {**e, "id": p["id"]}))
    return out


def _level(p: Dict[str, Any], e: Dict[str, Any]) -> Optional[float]:
    v = e.get("value")
    if not v or p["low"] is None or (v[2] or p["unit"]) != p["unit"]:
        return None
    got = v[0] if v[1] is None or v[0] == v[1] else (v[0] + v[1]) / 2
    # "Up by 200 crore" against "now 1,150 crore": an increase set against a total.
    return None if p["unit"] == "₹ Cr" and p["low"] > 0 and got > 3 * (p["high"] or p["low"]) else got
