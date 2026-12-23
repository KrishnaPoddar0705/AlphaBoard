"""Forecast: claims, verdicts, score, backtest, sealing and the watcher. All offline."""
import copy
import hashlib
import json
import threading
from datetime import date

import pytest

from app import screener
from app.forecast import api, check, dates, engine, model, periods as P, promises as PR, reader, score as SC, seal, store, values as V, watch
from app.forecast.facts import Facts
from app.forecast.sources import Doc, analysts_in, managers_in

Q = lambda fy, n: P.make(fy, n)
NOW = Q(2027, 2)


# -- builders ------------------------------------------------------------------

def facts(growth=20.0, margin=12.0, first=NOW - 15, last=NOW):
    sales, op = {}, {}
    for q in range(first, last + 1):
        sales[q] = 1000.0 if q - 4 not in sales else sales[q - 4] * (1 + growth / 100)
        op[q] = sales[q] * margin / 100
    fy = [q for q in sales if q % 4 == 0 and q - 3 in sales]
    tot = lambda d: {q: sum(d[q - k] for k in range(4)) for q in fy}
    return Facts(sales=sales, op=op, pat={q: v / 2 for q, v in op.items()}, fy_sales=tot(sales), fy_op=tot(op), fy_pat={}, basis="Consolidated")


def claim(q, due, metric="milestone", low=None, high=None, unit=None, scope="company", thing="plant - commissioned", bound="at_least", quote=None, **kw):
    kind = reader.METRICS[metric][1] if scope == "company" else "reported"
    return {"doc": f"call-{q}", "q": q, "date": None, "url": "u", "page": 1, "quote": quote or f"said in {P.label(q)} about {metric} {low}",
            "context": "", "speaker": "CEO", "metric": metric, "metric_label": reader.METRICS[metric][0], "check": kind, "scope": scope,
            "subject": thing, "thing": thing, "summary": "s", "value_text": str(low), "low": low, "high": high if high is not None else low,
            "unit": unit, "due": due, "due_label": P.label(due), "due_how": "stated", "bound": bound, "firmness": "guidance",
            "testable": True, "untestable_why": None, **kw}


def proof(p, q, ruling, value=None, new_due=None, doc=None):
    return {"id": p["id"], "q": q, "doc": doc or f"call-{q}", "title": f"{P.label(q)} earnings call", "date": None, "url": "u", "page": 2,
            "quote": "later words", "value_text": str(value), "value": (value, value, p["unit"]) if value is not None else None,
            "new_due": new_due, "ruling": ruling}


def status(claims, ev=lambda ps: [], as_of=NOW, f=None):
    ps = PR.build(claims)
    return [j["verdict"] for j in PR.judge(ps, f or facts(), ev(ps), as_of, as_of)]


# -- reading periods and numbers -------------------------------------------------

@pytest.mark.parametrize("text,want", [
    ("H2 FY26", Q(2026, 4)), ("by the end of this fiscal year", Q(2026, 4)), ("Q4 of next fiscal", Q(2027, 4)),
    ("FY30", Q(2030, 4)), ("March 2027", Q(2027, 4)), ("in 18 months", Q(2028, 1)), ("in six months", Q(2027, 1)),
])
def test_deadlines_from_a_q2_fy26_call(text, want):
    assert P.deadline(text, Q(2026, 2))[0] == want


@pytest.mark.parametrize("text,want", [
    ("8% to 10%", (8, 10, "%")), ("mid-teens", (14, 16, "%")), ("Rs. 12 billion - Rs. 16 billion", (1200, 1600, "₹ Cr")),
    ("₹1,200 crores", (1200, 1200, "₹ Cr")), ("18 months", None), ("USD 5 million", None),
])
def test_values(text, want):
    assert V.parse(text) == want


def test_screener_headers_with_a_standalone_marker_are_kept():
    assert screener._clean_period("Dec 2025 \n (S)") == "Dec 2025"


# -- claims: no quote, no claim ----------------------------------------------------

TEXT = ("Moderator: Welcome to the call. The first question is from the line of Ravi Shah from Alpha Capital.\n"
        "Ravi Shah: I think you will do margins of 15% in FY27, is that right?\n"
        "Anil Kumar: We expect our EBITDA margin to be 10% to 11% for FY27. The new plant will be commissioned by March 2027. ")


def _doc():
    return Doc(f"call-{Q(2026, 4)}", "call", Q(2026, 4), "Q4 FY26 earnings call", "u", "2026-05-10", [(1, TEXT)], analysts_in(TEXT))


def _raw(**kw):
    return {"quote": "We expect our EBITDA margin to be 10% to 11% for FY27", "metric": "ebitda_margin", "scope": "company", "value_text": "10% to 11%",
            "deadline_text": "FY27", "deadline": "FY27", "firmness": "guidance", "bound": "at_least", "summary": "Margin of 10-11%", **kw}


def test_a_real_quote_becomes_a_claim():
    doc = _doc()
    c, why = reader.clean_claim(_raw(), doc, reader.Index(doc))
    assert why is None and c["testable"] and (c["low"], c["high"], c["due"]) == (10, 11, Q(2027, 4))


def test_an_invented_quote_is_rejected():
    doc = _doc()
    assert reader.clean_claim(_raw(quote="We guarantee EBITDA margin of 25% in every quarter from now on"), doc, reader.Index(doc))[0] is None


def test_an_analysts_words_are_never_managements():
    doc = _doc()
    c, why = reader.clean_claim(_raw(quote="I think you will do margins of 15% in FY27", value_text="15%"), doc, reader.Index(doc))
    assert c is None and why == "said by an analyst"


def test_with_a_management_list_only_those_people_count():
    cover = ("MANAGEMENT: MR. ANIL KUMAR - MANAGING DIRECTOR - X LIMITED\nMR. GANDHARV TONGIA - CFO - X LIMITED\nMODERATOR: MS. NATASHA JAIN - BROKER\n"
             "Moderator: Good day.\nNatasha Jain: The company expects revenue growth of 40% in FY27, let me hand over.\n"
             "Gandharv Tongia: We expect revenue growth of 20% in FY27 for the company.\n")
    doc = Doc("call-1", "call", Q(2026, 4), "t", "u", None, [(1, cover)], [])
    ix = reader.Index(doc)
    assert ix.managers == {"anil kumar", "gandharv tongia"}
    assert ix.by_analyst(ix.find("expects revenue growth of 40% in FY27, let me hand over")["speaker"])
    assert not ix.by_analyst(ix.find("We expect revenue growth of 20% in FY27 for the company")["speaker"])
    assert ix.by_analyst("Attendee") and not ix.by_analyst("Management")
    assert reader._same_person("s karlekar", "shrinidhi karlekar") and not reader._same_person("pranav mehta", "pranay shah")


def test_cover_names_without_punctuation_and_the_host():
    assert managers_in("MANAGEMENT: MR NIYANT MARU CHIEF FINANCIAL OFFICER MR. SHASHANK YAGNICK HEAD, STRATEGY X LIMITED Moderator: Hi") == {"niyant maru", "shashank yagnick"}
    assert "ritesh shah" in analysts_in("I now hand the conference over to Mr. Ritesh Shah - Joint Head of Research. Thank you")
    assert not analysts_in("I now hand the conference over to Mr. Gandharv Tongia, Chief Financial Officer, Polycab India Limited. Thank you")


def test_a_number_that_is_not_in_the_quote_is_not_used():
    doc = _doc()
    c, _ = reader.clean_claim(_raw(value_text="14%"), doc, reader.Index(doc))
    assert not c["testable"] and c["low"] is None


# -- the second check can only take away --------------------------------------------

def test_review_drops_what_it_does_not_return(monkeypatch):
    cs = [claim(NOW - 4, NOW), claim(NOW - 3, NOW, thing="other - launch")]
    monkeypatch.setattr(reader, "ask", lambda *a, **k: '{"claims":[{"id":"c0","keep":true,"metric":"milestone","scope":"company","thing":"x - launch","deadline":"%s"}]}' % P.label(NOW))
    out, dropped = check.review(cs, "Co", "CO")
    assert dropped == 1 and [c["testable"] for c in out] == [True, False]


def test_ruling_ignores_unknown_pairs_and_irrelevant_quotes(monkeypatch):
    p = PR.build([claim(NOW - 4, NOW - 1)])[0]
    e = {k: v for k, v in proof(p, NOW - 1, "done").items() if k != "ruling"}
    monkeypatch.setattr(reader, "ask", lambda *a, **k: '{"rulings":[{"n":0,"ruling":"irrelevant"},{"n":7,"ruling":"done"},{"n":1,"ruling":"nonsense"}]}')
    assert check.rule([(p, e), (p, e)], "Co", "CO") == []


def test_a_ruling_must_name_a_figure_that_is_in_the_quote(monkeypatch):
    p = PR.build([claim(NOW - 6, NOW - 2, metric="mix", low=75, high=80, unit="₹ Cr", bound="around")])[0]
    e = {**{k: v for k, v in proof(p, NOW - 1, "level", 120).items() if k != "ruling"},
         "quote": "Last year our turnover was INR75 crores. We are looking at INR120 crores plus this year"}
    say = lambda fig: monkeypatch.setattr(reader, "ask", lambda *a, **k: json.dumps({"rulings": [{"n": 0, "ruling": "level", "figure": fig}]}))
    say("INR75 crores")
    assert check.rule([(p, e)], "Co", "CO")[0]["value"][0] == 75
    for bad in ("INR78 crores", None, "turnover"):
        say(bad)
        assert check.rule([(p, e)], "Co", "CO") == []


def _ballots(monkeypatch, *answers):
    """Each request gets the next answer, whichever thread asks."""
    it, lock = iter(answers), threading.Lock()
    def ask(*a, **k):
        with lock:
            return next(it)
    monkeypatch.setattr(reader, "ask", ask)


def test_a_ruling_needs_two_of_three_votes(monkeypatch):
    p = PR.build([claim(NOW - 4, NOW - 1)])[0]
    e = {k: v for k, v in proof(p, NOW - 1, "done").items() if k != "ruling"}
    say = lambda r: json.dumps({"rulings": [{"n": 0, "ruling": r}]})
    _ballots(monkeypatch, say("done"), say("irrelevant"), say("done"))
    assert [x["ruling"] for x in check.rule([(p, e)], "Co", "CO")] == ["done"]
    _ballots(monkeypatch, say("done"), say("failed"), say("irrelevant"))
    assert check.rule([(p, e)], "Co", "CO") == []
    _ballots(monkeypatch, "sorry", '{"rulings":[]}', say("done"), say("done"), say("done"))
    assert len(check.rule([(p, e)], "Co", "CO")) == 1
    _ballots(monkeypatch, *["sorry"] * 5, say("done"))
    with pytest.raises(ValueError):
        check.rule([(p, e)], "Co", "CO")


def test_a_reply_that_is_not_json_is_asked_for_again(monkeypatch):
    _ballots(monkeypatch, "", "Nothing was found.", '{"evidence":[]}')
    assert reader.rows("s", "u", "f", "CO", "evidence") == []
    _ballots(monkeypatch, "", "", "")
    with pytest.raises(ValueError):
        reader.rows("s", "u", "f", "CO", "evidence")


def test_a_claim_is_kept_only_by_a_majority(monkeypatch):
    say = lambda *keep: json.dumps({"claims": [{"id": f"c{n}", "keep": k, "metric": "milestone", "scope": "company", "thing": f"t{n} - launch",
                                                "deadline": P.label(NOW)} for n, k in enumerate(keep)]})
    _ballots(monkeypatch, say(True, True), say(True, False), say(False, False))
    out, dropped = check.review([claim(NOW - 4, NOW, thing="a"), claim(NOW - 4, NOW, thing="b")], "Co", "CO")
    assert dropped == 1 and {c["thing"]: c["testable"] for c in out} == {"t0 - launch": True, "b": False}


@pytest.mark.parametrize("covers,want", [
    ("FY26", "level"), ("Q4 FY26", "part_level"), ("H1 FY26", "part_level"), ("FY27", None), ("Q1 FY27", None), (None, "level"), ("last year", "level"),
])
def test_a_figure_only_settles_the_period_it_covers(covers, want):
    p = PR.build([claim(Q(2025, 4), Q(2026, 4), metric="capex", low=100, unit="₹ Cr", bound="around", thing="capex")])[0]
    e = {**{k: v for k, v in proof(p, Q(2027, 1), "level", 96).items() if k != "ruling"}, "quote": "we did a capex of INR96 crores there"}
    got = check._answer(p, e, {"ruling": "level", "figure": "INR96 crores", "covers": covers})
    assert (got and got["ruling"]) == want


def test_the_scan_reports_what_it_did_in_order():
    p = engine.Progress()
    p.note("read", "one")
    p.note("claims", "two", "a quote")
    assert [(r["n"], r["text"], r["quote"]) for r in p.log] == [(0, "one", None), (1, "two", "a quote")]


@pytest.mark.parametrize("text,want", [
    ("We just commissioned September '24", Q(2025, 2)), ("already in operation on the 30th of May this year", Q(2026, 1)),
    ("it may take time", None), ("already launched in the market", None), ("started on sixth of September, full production in November", None), ("done in December", Q(2025, 3)),
])
def test_the_date_a_quote_gives_for_something_done(text, want):
    assert P.happened(text, Q(2026, 1)) == want


def test_market_is_not_march():
    assert P.deadline("launch in the market", Q(2026, 1)) is None and P.deadline("by March", Q(2026, 1))[0] == Q(2026, 4)


def test_done_with_a_later_date_in_the_quote_is_late():
    c = [claim(NOW - 6, NOW - 2)]
    say = lambda words: status(c, lambda ps: [{**proof(ps[0], NOW - 1, "done"), "quote": words}])[0]
    assert say("the plant has been commissioned")["status"] == "delivered"
    assert say("commissioned in March 2026")["status"] == "delivered"
    late = say("commissioned on the 30th of May 2026")
    assert late["status"] == "partly" and "after the" in late["why"]


@pytest.mark.parametrize("quote,hit", [
    ("we will be growing 5% to 6% higher than the industry", True), ("If Industry will grow by 5%, 6% next year, we will be growing 12%", True),
    ("We will outpace the industry by 6%", True), ("we will grow 12% this year, and the industry is recovering", False),
    ("we expect 15% growth, more so in the domestic market", False),
])
def test_targets_set_against_the_industry_are_not_tested(quote, hit):
    assert bool(reader._VS_INDUSTRY.search(quote)) == hit


# -- every verdict -------------------------------------------------------------------

G = dict(metric="revenue_growth", unit="%")


def test_filed_delivered_partly_missed():
    v = lambda low: status([claim(Q(2025, 4), Q(2026, 4), low=low, **G)])[0]
    assert v(18)["status"] == "delivered" and v(25)["status"] == "partly" and v(45)["status"] == "missed"
    assert v(18)["actual"] == 20.0 and 0 < v(25)["credit"] < 1


def test_reported_verdicts():
    c = [claim(NOW - 5, NOW - 2)]
    at = lambda q, r, **k: status(c, lambda ps: [proof(ps[0], q, r, **k)])[0]
    assert at(NOW - 3, "done")["status"] == "delivered"
    assert at(NOW, "done")["credit"] == PR.LATE_CREDIT                         # finished late
    assert at(NOW - 2, "not_done")["status"] == "missed"
    assert at(NOW - 3, "later_date", new_due=NOW + 2)["status"] == "walked_back"
    assert at(NOW - 3, "failed")["status"] == "missed"
    assert at(NOW - 4, "not_done")["status"] == "no_proof"                     # unfinished before the deadline proves nothing
    assert status(c)[0]["status"] == "no_proof" and status(c)[0]["credit"] is None


def test_open_and_on_track_are_not_scored():
    c = [claim(NOW - 2, NOW + 4)]
    assert status(c)[0]["status"] == "open"
    v = status(c, lambda ps: [proof(ps[0], NOW - 1, "not_done")])[0]
    assert v["status"] == "on_track" and v["credit"] is None


def test_delivery_on_time_undoes_a_later_date_but_late_delivery_does_not():
    c = [claim(NOW - 6, NOW - 3)]
    later = lambda p: {**proof(p, NOW - 5, "later_date"), "new_due": NOW - 1}
    assert status(c, lambda ps: [later(ps[0]), proof(ps[0], NOW - 3, "done")])[0]["status"] == "delivered"
    assert status(c, lambda ps: [later(ps[0]), proof(ps[0], NOW - 1, "done")])[0]["status"] == "walked_back"
    assert status(c, lambda ps: [later(ps[0])])[0]["status"] == "walked_back"


def test_a_promise_just_due_with_no_hit_gets_a_second_look(monkeypatch):
    asked = []
    monkeypatch.setattr(reader, "_look", lambda d, ps, *a: asked.append([p["id"] for p in ps]) or [{"id": "a"}])
    d = Doc("call-1", "call", NOW, "t", "u", None, [(1, "x")], [])
    reader.find_evidence(d, [{"id": "a", "due": NOW}, {"id": "b", "due": NOW}, {"id": "c", "due": NOW + 4}], "Co", "CO")
    assert asked == [["a", "b", "c"], ["b"]]


def test_part_of_a_year_is_not_held_against_a_yearly_total():
    c = [claim(NOW - 2, NOW + 2, metric="capex", low=1200, high=1600, unit="₹ Cr", bound="around", thing="capex")]
    v = status(c, lambda ps: [proof(ps[0], NOW - 1, "part_level", 320)])[0]
    assert v["status"] == "open" and "320" in v["why"]


def test_an_increase_is_not_compared_with_a_total():
    p = PR.build([claim(NOW - 6, NOW - 1, metric="capacity", low=200, unit="₹ Cr")])[0]
    assert check._level(p, proof(p, NOW - 3, "level", 1150)) is None and check._level(p, proof(p, NOW - 3, "level", 210)) == 210
    v = status([claim(NOW - 6, NOW - 1, metric="capacity", low=200, unit="₹ Cr")], lambda ps: [proof(ps[0], NOW - 3, "level", 1150)])[0]
    assert v["status"] == "no_proof"


def test_a_number_is_offered_to_every_promise_on_the_same_measure():
    ps = PR.build([claim(NOW - 6, NOW - 2, metric="capex", low=600, unit="₹ Cr", bound="around", thing="capex"),
                   claim(NOW - 5, NOW - 1, metric="capex", low=1000, unit="₹ Cr", bound="around", thing="capex"),
                   claim(NOW - 5, NOW - 1, thing="x - launch")])
    got = check.pairs([proof(ps[0], NOW - 1, "level", 960)], ps, NOW - 1)
    assert {p["id"] for p, _ in got} == {ps[0]["id"], ps[1]["id"]} and all(e["id"] == p["id"] for p, e in got)


def test_an_annual_report_cannot_show_a_deadline_in_its_own_quarter_was_missed():
    c = [claim(NOW - 5, NOW - 1)]
    assert status(c, lambda ps: [proof(ps[0], NOW - 1, "not_done", doc="ar-2026")])[0]["status"] == "no_proof"


def test_repeats_merge_and_a_pushed_date_is_walked_back():
    ps = PR.build([claim(NOW - 6, NOW - 3), claim(NOW - 5, NOW - 3), claim(NOW - 4, NOW + 1)])
    assert [len(p["mentions"]) for p in ps] == [2, 1]
    js = PR.judge(ps, facts(), [], NOW, NOW)
    assert js[0]["verdict"]["status"] == "walked_back" and js[1]["verdict"]["status"] == "open"


def test_a_cut_target_is_walked_back_only_if_the_first_was_not_met():
    cut = lambda first: status([claim(Q(2025, 4), Q(2026, 4), low=first, **G), claim(Q(2026, 2), Q(2026, 4), low=first - 6, **G)])
    assert cut(24)[0]["status"] == "partly"                                    # close enough for part credit
    assert cut(45)[0]["status"] == "walked_back"
    assert cut(20)[0]["status"] == "delivered"                                 # cut, then met the original anyway


def test_a_wider_range_round_the_same_middle_is_not_a_cut():
    ps = PR.build([claim(Q(2025, 4), Q(2026, 4), low=15, **G), claim(Q(2026, 1), Q(2026, 4), low=13, high=17, **G)])
    assert len(ps) == 1 and not ps[0]["changes"]
    ps = PR.build([claim(Q(2025, 4), Q(2026, 4), low=15, high=20, **G), claim(Q(2026, 1), Q(2026, 4), low=10, high=15, **G)])
    assert ps[0]["changes"][0]["kind"] == "cut"


def test_a_similar_promise_years_later_is_not_a_pushed_date():
    ps = PR.build([claim(NOW - 10, NOW - 8), claim(NOW - 1, NOW + 1)])
    assert len(ps) == 2 and not ps[0]["changes"]


def test_a_raised_target_is_a_new_promise():
    assert len(PR.build([claim(Q(2025, 4), Q(2026, 4), low=15, **G), claim(Q(2026, 2), Q(2026, 4), low=25, **G)])) == 2


# -- score ------------------------------------------------------------------------------

def _judged(n, cr):
    return [{"firmness": "commitment", "metric": "milestone", "check": "reported", "verdict": {
        "status": "delivered" if cr else "missed", "credit": cr, "resolved_q": NOW, "actual": None}} for _ in range(n)]


def test_no_score_under_five_and_thin_records_are_pulled_to_fifty():
    assert SC.score(_judged(4, 1.0), NOW)["score"] is None
    few, many = SC.score(_judged(5, 1.0), NOW)["score"], SC.score(_judged(40, 1.0), NOW)["score"]
    assert 50 < few < many <= 100 and SC.score(_judged(5, 0.0), NOW)["score"] < 50


# -- no hindsight --------------------------------------------------------------------------

def _story():
    cs = [claim(q, P.make(P.fy(q + 1), 4), low=18, high=20, **G) for q in range(NOW - 12, NOW - 1, 4)]
    cs += [claim(q, P.make(P.fy(q + 1), 4), low=9, high=9, **G) for q in range(NOW - 9, NOW, 4)]          # later cuts
    cs += [claim(q, q + 2, thing=f"thing {q} - launch") for q in range(NOW - 12, NOW - 2)]
    ps = PR.build(cs)
    return ps, [proof(p, p["due"], "done" if n % 3 else "not_done") for n, p in enumerate(ps) if p["check"] == "reported"]


def test_nothing_after_a_quarter_changes_the_forecast_for_it():
    ps, ev = _story()
    f = facts()
    for t in range(NOW - 6, NOW + 1):
        as_of = t - 1
        row = next(r for r in model.backtest(f, ps, ev, NOW)["rows"] if r["q"] == t)
        g = copy.deepcopy(f)
        for d in (g.sales, g.op, g.pat, g.fy_sales, g.fy_op):
            for q in d:
                if q > t or (q == t and d is not g.sales and d is not g.op):
                    d[q] *= 3                                  # rewrite the future
        ps2 = [PR.as_known(p, as_of) for p in ps if p["q"] <= as_of]
        ev2 = [e for e in ev if e["q"] <= as_of]
        row2 = next(r for r in model.backtest(g, ps2, ev2, NOW)["rows"] if r["q"] == t)
        assert {k: row[k] for k in ("score", "ours", "band", "error")} == {k: row2[k] for k in ("score", "ours", "band", "error")}


def test_a_later_cut_is_invisible_earlier():
    p = PR.build([claim(Q(2026, 1), Q(2026, 4), low=20, **G), claim(Q(2026, 3), Q(2026, 4), low=9, **G)])[0]
    assert p["now_low"] == 9
    then = PR.as_known(p, Q(2026, 2))
    assert then["now_low"] == 20 and not then["changes"] and len(then["mentions"]) == 1
    assert PR.as_known(p, Q(2026, 3))["now_low"] == 9


def test_forecast_is_sane_and_lenders_get_none():
    ps, ev = _story()
    f = facts()
    bt = model.backtest(f, ps, ev, NOW)
    fc = model.forecast(f, PR.judge(ps, f, ev, NOW, NOW), bt)
    assert fc["period"] == P.period(NOW + 1) and fc["revenue"]["low"] < fc["revenue"]["mid"] < fc["revenue"]["high"]
    f.lender = True
    assert model.forecast(f, [], bt) is None


# -- dates -----------------------------------------------------------------------------------

def test_estimated_date_is_labelled_and_a_notice_wins(monkeypatch):
    monkeypatch.setattr(dates, "_calendar", lambda *a: None)
    monkeypatch.setattr(dates, "_yahoo", lambda *a: None)
    filed = {NOW - 3: "2026-01-16T08:00:00+00:00"}
    got = dates.next_results("X", "X.NS", {"documents": {}}, NOW, filed, {}, date(2026, 12, 23))
    assert (got["date"], got["status"], got["q"]) == ("2027-01-15", "estimated", NOW + 1)
    co = {"documents": {"announcements": [{"title": "Board Meeting Intimation for considering financial results on 21/01/2027", "summary": "", "url": "u"}]}}
    got = dates.next_results("X", "X.NS", co, NOW, filed, {}, date(2026, 12, 23))
    assert (got["date"], got["status"]) == ("2027-01-21", "confirmed")


# -- sealing and the watcher, against an in-memory stand-in for the tables ----------------------

class Tables:
    """Behaves like migration_add_forecasts.sql: append-only, one outcome per quarter."""

    def __init__(self):
        self.f, self.o, self.clock = [], [], 0

    def install(self, mp):
        mp.setattr(store, "KEY", "k")
        mp.setattr(store, "_missing", False)
        for name in ("seal", "sealed", "outcomes", "add_outcome", "tracked"):
            mp.setattr(store, name, getattr(self, name))

    def seal(self, row):
        self.clock += 1
        assert hashlib.sha256(row["canonical"].encode()).hexdigest() == row["sha256"]
        row = {**row, "id": f"f{self.clock}", "sealed_at": f"2027-01-0{self.clock}T00:00:00Z"}
        self.f.append(row)
        return row

    def sealed(self, symbol=None, quarter=None, before=None):
        return [r for r in reversed(self.f) if symbol in (None, r["symbol"]) and quarter in (None, r["quarter"]) and (not before or r["sealed_at"] < before)]

    def outcomes(self, symbol=None):
        return [{**o, "forecast": next(r for r in self.f if r["id"] == o["forecast_id"])} for o in self.o if symbol in (None, o["symbol"])]

    def add_outcome(self, row):
        if any((o["symbol"], o["quarter"]) == (row["symbol"], row["quarter"]) for o in self.o):
            return False
        self.o.append(row)
        return True

    def tracked(self):
        return [{"symbol": "X.NS", "name": "X", "next_date": "2027-01-15", "date_status": "estimated", "next_quarter": P.period(NOW + 1), "generated_at": ""}]


def _report(f):
    ps, ev = _story()
    ju = PR.judge(ps, f, ev, f.latest, f.latest)
    bt = model.backtest(f, ps, ev, f.latest)
    return {"version": engine.VERSION, "symbol": "X.NS", "name": "X", "documents": [{"id": "call-1", "read": True, "kind": "call"}],
            "forecast": model.forecast(f, ju, bt), "promises": ju, "score": SC.score(ju, f.latest), "counts": {"claims": 9}, "backtest": bt,
            "untestable": [{"quote": "vague"}], "next_results": {"date": "2027-01-15"}, "generated_at": "2027-01-01T00:00:00+00:00",
            "no_forecast_why": None, "seal": None}


def test_seal_once_and_never_after_results(monkeypatch):
    t = Tables()
    t.install(monkeypatch)
    r = _report(facts())
    a, b = seal.seal(r, {}), seal.seal(r, {})
    assert a["sealed"] and b["receipt"]["sha256"] == a["receipt"]["sha256"] and len(t.f) == 1
    late = seal.seal(r, {NOW + 1: "2027-01-15T08:00:00+00:00"})
    assert not late["sealed"] and "already out" in late["reason"]


def test_without_a_key_nothing_is_sealed_and_it_says_so(monkeypatch):
    monkeypatch.setattr(store, "KEY", "")
    got = seal.seal(_report(facts()), {})
    assert not got["sealed"] and "not been switched on" in got["reason"]


def test_watcher_scores_once_with_the_last_forecast_before_the_filing(monkeypatch):
    t = Tables()
    t.install(monkeypatch)
    r = _report(facts())
    seal.seal(r, {})
    r["forecast"]["revenue"]["mid"] += 10
    seal.seal(r, {})                                            # f2, still before the filing
    t.f.append({**t.f[0], "id": "late", "sealed_at": "2027-01-16T00:00:00Z"})
    filed, page = {}, {"f": facts()}
    monkeypatch.setattr(dates, "filed_dates", lambda code: filed)
    monkeypatch.setattr(watch, "_fresh_page", lambda code: {"x": 1})
    monkeypatch.setattr(watch.Facts, "of", classmethod(lambda cls, c: page["f"]))
    runs = []
    monkeypatch.setattr(api, "work", lambda listing: runs.append(listing["symbol"]) or {"ok": 1})

    assert watch.check(date(2027, 1, 5)) == [] and not t.o       # too early to look
    assert watch.check(date(2027, 1, 14)) == ["X.NS: not out"]
    filed[NOW + 1] = "2027-01-15T08:00:00+00:00"
    assert "waiting" in watch.check(date(2027, 1, 15))[0] and not t.o
    page["f"] = facts(last=NOW + 1)
    watch.check(date(2027, 1, 15))
    watch.check(date(2027, 1, 15))
    assert len(t.o) == 1 and t.o[0]["forecast_id"] == "f2" and len(runs) == 2
    res = t.o[0]["result"]
    assert res["actual"]["revenue"] == page["f"].sales[NOW + 1] and res["basis_matches"]
    rec = seal.record("X.NS")
    assert rec["summary"]["scored"] == 1 and rec["open"] == []


# -- the public teaser ---------------------------------------------------------------------------

def test_teaser_is_off_by_default_and_holds_no_ledger(monkeypatch):
    r = _report(facts())
    monkeypatch.setitem(api._jobs, "X.NS", {"status": "ready", "report": r, "progress": None, "error": None})
    monkeypatch.delenv("FORECAST_PUBLIC", raising=False)
    with pytest.raises(Exception) as e:
        api.teaser("X.NS")
    assert e.value.status_code == 404
    monkeypatch.setenv("FORECAST_PUBLIC", "true")
    out = api.teaser("X.NS")
    assert len(out["promises"]) == 3 < len(r["promises"])
    assert not {"backtest", "untestable", "documents", "record"} & set(out) and "how" not in out["forecast"]
    assert all("mentions" not in p and "timeline" not in p for p in out["promises"])
