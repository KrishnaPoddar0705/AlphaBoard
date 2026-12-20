"""Voice fallback (app/voice.py) with OpenRouter mocked: no network, no Supabase."""
import json
from types import SimpleNamespace

import pytest

from app import voice, voice_actions


def _req(**over):
    base = dict(
        transcript="log a call with infosys IR today, margins steady, neutral",
        today="2026-12-20",
        screen="Today",
        destinations=[{"id": "cc:thinking", "label": "Thinking Board"}, {"id": "recommendations", "label": "Recommendations"}],
        stocks=[{"ticker": "INFY.NS", "name": "Infosys Ltd"}, {"ticker": "TCS.NS", "name": "Tata Consultancy Services"}],
        event_types=[{"id": "call", "label": "Call"}, {"id": "concall", "label": "Concall"}, {"id": "other", "label": "Other"}],
    )
    base.update(over)
    return voice.VoiceRequest(**base)


def _tool_reply(name, args):
    call = SimpleNamespace(function=SimpleNamespace(name=name, arguments=json.dumps(args)))
    return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(tool_calls=[call], content=None))])


class FakeClient:
    def __init__(self, reply=None, error=None):
        self.reply, self.error, self.calls = reply, error, []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    def _create(self, **kwargs):
        self.calls.append(kwargs)
        if self.error:
            raise self.error
        return self.reply


@pytest.fixture
def fake(monkeypatch):
    def install(reply=None, error=None):
        client = FakeClient(reply, error)
        monkeypatch.setattr(voice, "_client", lambda: client)
        return client
    return install


def test_log_entry_is_extracted_and_passed_through(fake):
    client = fake(_tool_reply("log_entry", {
        "stock": "INFY.NS", "type_id": "call", "date": "2026-12-20",
        "kta": "Margins steady.", "thesis_impact": "neutral", "title": "Call with IR",
    }))
    out = voice.interpret(_req())
    assert out["action"] == {"name": "log_entry", "args": {
        "stock": "INFY.NS", "type_id": "call", "title": "Call with IR", "date": "2026-12-20",
        "kta": "Margins steady.", "is_scheduled": False, "thesis_impact": "neutral",
    }}
    assert out["model"] == voice.MODEL
    sent = client.calls[0]
    assert sent["tool_choice"] == "required"
    assert sent["extra_body"] == {"reasoning": {"enabled": False}}
    # Note actions are only offered with a note open; generate_brief only to admins.
    assert {t["function"]["name"] for t in sent["tools"]} == set(voice.ACTIONS) - {"note_write", "dictation", "note_undo", "generate_brief"}
    # The model only sees ids it may pick from.
    nav = next(t for t in sent["tools"] if t["function"]["name"] == "navigate")
    assert nav["function"]["parameters"]["properties"]["destination"]["enum"] == ["cc:thinking", "recommendations"]
    assert "INFY.NS: Infosys Ltd" in sent["messages"][1]["content"]
    assert "Sunday" in sent["messages"][1]["content"]   # 2026-12-20 resolved for "today"/weekdays


def test_unknown_destination_becomes_clarify(fake):
    fake(_tool_reply("navigate", {"destination": "admin-secret"}))
    assert voice.interpret(_req(transcript="open admin"))["action"]["name"] == "clarify"


def test_known_destination_navigates(fake):
    fake(_tool_reply("navigate", {"destination": "recommendations"}))
    assert voice.interpret(_req(transcript="show my ideas"))["action"] == {
        "name": "navigate", "args": {"destination": "recommendations"}}


def test_unknown_action_is_never_returned(fake):
    fake(_tool_reply("delete_everything", {}))
    assert voice.interpret(_req())["action"]["name"] == "clarify"


def test_log_entry_bad_fields_are_normalised(fake):
    fake(_tool_reply("log_entry", {
        "stock": "INFY.NS", "type_id": "party", "date": "tomorrow-ish", "kta": "x" * 9000,
        "thesis_impact": "very good", "is_scheduled": "yes",
    }))
    args = voice.interpret(_req())["action"]["args"]
    assert args["type_id"] == "other"
    assert args["date"] == "2026-12-20"
    assert len(args["kta"]) == voice_actions.MAX_KTA
    assert "thesis_impact" not in args
    assert args["is_scheduled"] is False


def test_json_content_fallback_when_model_skips_tools(fake):
    reply = SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(
        tool_calls=None, content='Sure: {"name": "open_stock", "args": {"query": "TCS", "surface": "thinking"}}'))])
    fake(reply)
    assert voice.interpret(_req(transcript="tcs notes"))["action"] == {
        "name": "open_stock", "args": {"query": "TCS", "surface": "thinking"}}


def test_model_failure_raises_unavailable(fake):
    fake(error=RuntimeError("boom"))
    with pytest.raises(voice.VoiceUnavailable):
        voice.interpret(_req())


def test_missing_key_raises_unavailable(monkeypatch):
    monkeypatch.setattr(voice, "_llm", None)
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    with pytest.raises(voice.VoiceUnavailable):
        voice.interpret(_req())


def test_request_limits():
    with pytest.raises(Exception):
        _req(transcript="x" * 2001)
    with pytest.raises(Exception):
        _req(today="20 Dec")


def test_ignore_is_passed_through(fake):
    fake(_tool_reply("ignore", {}))
    assert voice.interpret(_req(transcript="add to that, I think margins hold", ambient=True))["action"] == {
        "name": "ignore", "args": {}}


def test_ambient_flag_reaches_the_model(fake):
    client = fake(_tool_reply("ignore", {}))
    voice.interpret(_req(ambient=True))
    assert "Mic: always on" in client.calls[0]["messages"][1]["content"]
    voice.interpret(_req())
    assert "Mic: push to talk" in client.calls[1]["messages"][1]["content"]


def _sanitize(name, args, **over):
    return voice_actions.sanitize({"name": name, "args": args}, _req(**over))


def test_note_write_only_offered_with_a_note_open(fake):
    client = fake(_tool_reply("note_write", {"text": "margins expanding", "style": "bullet", "section": "What changed"}))
    out = voice.interpret(_req(transcript="add a bullet under what changed: margins expanding",
                               note_open=True, note_sections=["Thesis", "What changed"]))
    assert out["action"] == {"name": "note_write", "args": {
        "text": "margins expanding", "style": "bullet", "section": "What changed"}}
    sent = client.calls[0]
    assert "note_write" in {t["function"]["name"] for t in sent["tools"]}
    assert "Its sections: Thesis, What changed" in sent["messages"][1]["content"]
    # Without an open note, the same answer cannot write anywhere.
    assert _sanitize("note_write", {"text": "x"})["name"] == "clarify"


def test_generate_brief_needs_admin():
    assert _sanitize("generate_brief", {"kind": "weekly"})["name"] == "clarify"
    assert _sanitize("generate_brief", {"kind": "weekly"}, can_brief=True) == {
        "name": "generate_brief", "args": {"kind": "weekly"}}


def test_recommendation_fields():
    assert _sanitize("add_recommendation", {"stock": "ITC", "action": "BUY", "entry_price": 450, "thesis": "FMCG margins"}) == {
        "name": "add_recommendation", "args": {"stock": "ITC", "action": "BUY", "thesis": "FMCG margins", "entry_price": 450.0}}
    # No invented price; a bad action asks instead of guessing.
    assert "entry_price" not in _sanitize("add_recommendation", {"stock": "ITC", "action": "SELL", "entry_price": "cheap"})["args"]
    assert _sanitize("add_recommendation", {"stock": "ITC", "action": "HOLD"})["name"] == "clarify"
    assert _sanitize("add_recommendation", {"action": "BUY"}) == {"name": "clarify", "args": {"message": "Which stock?"}}


def test_log_entry_extra_fields():
    args = _sanitize("log_entry", {
        "stock": "INFY.NS", "type_id": "concall", "date": "2026-12-20", "kta": "ok",
        "period": "q2 fy26", "broker": "Kotak", "contacts": ["Jayesh", "", 5], "open_questions": "capex?",
    })["args"]
    assert args["period"] == "Q2 FY26"
    assert args["broker"] == "Kotak"
    assert args["contacts"] == ["Jayesh"]
    assert args["open_questions"] == "capex?"
    assert "period" not in _sanitize("log_entry", {"stock": "INFY.NS", "type_id": "call", "date": "2026-12-20",
                                                   "kta": "ok", "period": "second quarter"})["args"]


def test_contact_and_coverage():
    assert _sanitize("add_contact", {"stock": "TCS.NS", "name": "Ravi", "designation": "Treasurer"})["args"]["designation"] == "Other"
    assert _sanitize("add_contact", {"stock": "TCS.NS", "designation": "CFO"})["name"] == "clarify"
    assert _sanitize("add_coverage", {"stock": "HDFC Bank", "sector": "Banks"}) == {
        "name": "add_coverage", "args": {"stock": "HDFC Bank", "sector": "Banks"}}


def test_follow_up_answer_is_sent_with_the_question(fake):
    client = fake(_tool_reply("add_coverage", {"stock": "ITC", "sector": "FMCG"}))
    out = voice.interpret(_req(transcript="FMCG", previous_command="add ITC to coverage",
                               assistant_question="Which sector is ITC in?"))
    assert out["action"] == {"name": "add_coverage", "args": {"stock": "ITC", "sector": "FMCG"}}
    content = client.calls[0]["messages"][1]["content"]
    assert "Earlier command: add ITC to coverage\nYou asked: Which sector is ITC in?\nUser's answer: FMCG" in content
    assert "Command:" not in content


def test_ask_memory(fake):
    fake(_tool_reply("ask_memory", {"question": "What did management say about margins?"}))
    assert voice.interpret(_req(transcript="what did management say about margins", screen="Institutional Memory"))["action"] == {
        "name": "ask_memory", "args": {"question": "What did management say about margins?"}}
    assert _sanitize("ask_memory", {}) == {"name": "clarify", "args": {"message": "What should I ask?"}}
    assert _sanitize("search_memory", {"query": "Kotak capex"}) == {"name": "search_memory", "args": {"query": "Kotak capex"}}


def test_dictation_and_undo_need_an_open_note():
    assert _sanitize("dictation", {"mode": "start"}, note_open=True) == {"name": "dictation", "args": {"mode": "start"}}
    assert _sanitize("dictation", {"mode": "stop"}, note_open=True) == {"name": "dictation", "args": {"mode": "stop"}}
    assert _sanitize("note_undo", {}, note_open=True) == {"name": "note_undo", "args": {}}
    assert _sanitize("dictation", {"mode": "start"})["name"] == "clarify"
    tools = {t["function"]["name"] for t in voice_actions.tools(_req(note_open=True))}
    assert {"note_write", "dictation", "note_undo"} <= tools
    assert not {"note_write", "dictation", "note_undo"} & {t["function"]["name"] for t in voice_actions.tools(_req())}


def test_new_note_without_a_stock_opens_the_picker():
    assert _sanitize("new_note", {}) == {"name": "new_note", "args": {}}
