from app.voice_agent import AgentRequest, _context, sanitize


def test_keeps_wellformed_actions():
    out = sanitize({"status": "Opening the note", "actions": [
        {"type": "click", "id": "e12"},
        {"type": "type", "id": "e3", "text": "Margins held", "submit": True},
        {"type": "select", "id": "e4", "value": "Q2 FY27"},
        {"type": "wait", "ms": 99999, "gone": "Reading"},
    ]})
    assert out["status"] == "Opening the note"
    assert [a["type"] for a in out["actions"]] == ["click", "type", "select", "wait"]
    assert out["actions"][1] == {"type": "type", "id": "e3", "text": "Margins held", "clear": True, "submit": True}
    assert out["actions"][3]["ms"] == 20_000


def test_drops_bad_ids_paths_and_keys():
    out = sanitize({"status": "", "actions": [
        {"type": "click", "id": "button.save"},
        {"type": "navigate", "path": "https://evil.example"},
        {"type": "navigate", "path": "//evil.example"},
        {"type": "key", "key": "F12"},
        {"type": "explode"},
    ]})
    # Nothing usable: the turn ends with a done message instead of an empty batch.
    assert out["actions"] == [{"type": "done", "text": "Sorry, I couldn't work out how to do that."}]


def test_stops_after_turn_ending_action():
    out = sanitize({"status": "x", "actions": [
        {"type": "ask", "text": "Which quarter?"}, {"type": "click", "id": "e1"},
    ]})
    assert out["actions"] == [{"type": "ask", "text": "Which quarter?"}]


def test_note_write_needs_text_and_keeps_section():
    out = sanitize({"actions": [
        {"type": "note_write", "text": ""},
        {"type": "note_write", "text": "Cash flow looks strong", "section": "The numbers", "style": "bullet"},
    ]})
    assert out["actions"] == [{"type": "note_write", "text": "Cash flow looks strong", "style": "bullet", "section": "The numbers"}]


def test_context_lists_history_and_note():
    req = AgentRequest(goal="pull cash flow", today="2026-12-21", screen="Thinking Board",
                       elements='[e1] button "Cash flow"', note_open=True, note_sections=["Thesis", "The numbers"],
                       history=[{"status": "Opening", "actions": 'click "Thinking Board"', "result": ""}])
    ctx = _context(req)
    assert "Monday" in ctx and "Sections: " not in ctx
    assert "Its sections: Thesis, The numbers" in ctx
    assert '1. Opening | did: click "Thinking Board" | result: ok' in ctx


def _fake_model(monkeypatch, replies):
    """Stands in for the model: hands back the replies in order, and records the messages it was sent."""
    from app import voice_agent as va
    sent = []

    def ask(messages, screen):
        sent.append(list(messages))
        return replies[len(sent) - 1]
    monkeypatch.setattr(va, "_client", lambda: None)
    monkeypatch.setattr(va, "_ask_model", ask)
    return sent


def test_an_idle_wait_is_asked_again_with_the_reason(monkeypatch):
    from app import voice_agent as va
    sent = _fake_model(monkeypatch, [
        {"status": "Checking", "actions": [{"type": "wait", "ms": 500}]},
        {"status": "Already published", "actions": [{"type": "done", "text": "It is already published."}]},
    ])
    out = va.step(va.AgentRequest(goal="publish this log"))
    assert out["actions"] == [{"type": "done", "text": "It is already published."}]
    assert len(sent) == 2 and sent[1][-1]["content"] == va.RECHECK


def test_two_idle_waits_end_the_run(monkeypatch):
    from app import voice_agent as va
    _fake_model(monkeypatch, [{"status": "Checking", "actions": [{"type": "wait", "ms": 500}]}] * 2)
    out = va.step(va.AgentRequest(goal="publish this log"))
    assert [a["type"] for a in out["actions"]] == ["done"]


def test_a_wait_for_text_is_not_idle(monkeypatch):
    from app import voice_agent as va
    sent = _fake_model(monkeypatch, [{"status": "Pulling", "actions": [{"type": "wait", "ms": 20000, "gone": "Reading"}]}])
    out = va.step(va.AgentRequest(goal="pull the cash flow"))
    assert out["actions"][0]["gone"] == "Reading" and len(sent) == 1
