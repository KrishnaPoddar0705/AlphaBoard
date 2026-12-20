"""
Voice assistant fallback: turns a spoken command the browser could not place into ONE
structured action from a fixed list. It never executes anything -- the browser runs the
action as the signed-in user (navigation, or a Command Center write after an on-screen
confirm), and re-validates it first (frontend/src/lib/voice/validate.ts).

Most commands never reach this module: the browser's fast path handles navigation and
opening stocks with no network call. This is for the rest, mainly "log a call with
Infosys IR today, margins steady, neutral", where fields have to be extracted.

Latency: one small model call with reasoning off and a tight token cap, over a pooled
client. Model via OpenRouter (OPENROUTER_API_KEY), overridable with VOICE_MODEL.

Imports nothing from app.db, so it can be unit-tested without Supabase credentials.
"""
import json
import os
import time
from datetime import date
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field

from . import voice_actions
from .llm import make_openai_client, trace

OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"
# Fast and cheap, with dependable tool calling; already used by takeaway_summary.py.
# Override with VOICE_MODEL.
DEFAULT_MODEL = "anthropic/claude-haiku-5.5"
MODEL = os.getenv("VOICE_MODEL", DEFAULT_MODEL)
# VOICE_DEBUG=1 logs each call's context summary and the model's raw answer (local use:
# it prints what the user said).
DEBUG = os.getenv("VOICE_DEBUG", "").strip().lower() in ("1", "true", "yes")

# The actions themselves, their schemas and sanitize() live in voice_actions.py.
ACTIONS = voice_actions.ACTIONS


class VoiceUnavailable(Exception):
    """No API key, or the model call failed."""


# ---------------------------------------------------------------------------
# Request shape. The browser sends what it can reach (destinations, covered stocks,
# event types) so the model picks from real ids; everything is length-capped.
# ---------------------------------------------------------------------------
class _Dest(BaseModel):
    id: str = Field(..., max_length=60)
    label: str = Field(..., max_length=80)


class _Stock(BaseModel):
    ticker: str = Field(..., max_length=40)
    name: str = Field("", max_length=160)


class _EventType(BaseModel):
    id: str = Field(..., max_length=40)
    label: str = Field(..., max_length=60)


class VoiceRequest(BaseModel):
    transcript: str = Field(..., min_length=1, max_length=2000)
    today: Optional[str] = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    screen: str = Field("", max_length=80)
    # True when the mic is always on: the text may be room conversation, not a command.
    ambient: bool = False
    destinations: List[_Dest] = Field(default_factory=list, max_length=80)
    stocks: List[_Stock] = Field(default_factory=list, max_length=400)
    event_types: List[_EventType] = Field(default_factory=list, max_length=30)
    # A Thinking Board note is open, and its section headings (for "write under ...").
    note_open: bool = False
    note_sections: List[str] = Field(default_factory=list, max_length=40)
    sectors: List[str] = Field(default_factory=list, max_length=80)
    brokers: List[str] = Field(default_factory=list, max_length=150)
    # Shown the generate_brief tool; the backend's brief route checks the role again.
    can_brief: bool = False
    # The transcript answers a question the assistant asked about this earlier command.
    previous_command: str = Field("", max_length=2000)
    assistant_question: str = Field("", max_length=300)


SYSTEM_PROMPT = """You map one spoken command for AlphaBoard, an equity research app, to exactly one tool call.

Rules:
- Always answer with a single tool call, never prose.
- Pick destinations, event types and stocks only from the lists given. Match spoken company names to the covered ticker (e.g. "Infosys" -> INFY.NS).
- "Log/record/note ..." describing a meeting, call or report means log_entry. A call with management or IR is type "call"; an earnings call is "concall".
- thesis_impact only when the user says positive / neutral / negative (or plainly equivalent words like bullish, steady, bearish). Otherwise leave it out.
- kta holds only what the user said. Do not add facts, numbers or opinions.
- log_entry, new_note, add_contact and run_forensics need a covered stock; if it is not in the list, use clarify. add_recommendation, add_watchlist and add_coverage may name any listed company.
- "Write / add / put ... in the note", "add a bullet ...", "under <section> write ...", "under the thesis I want to say that ...", "<section>: ..." while a note is open means note_write, with section set to the heading named; keep the user's words but drop the lead-in ("I want to say that", "write that"), and split separate points into lines for bullets and tasks.
- "Start a note for X ..." means new_note; put anything they dictated in text. "New note" / "new thinking board" with no stock means new_note without a stock.
- With a note open: "start dictating" / "take notes" means dictation start; "undo that" / "scratch that" means note_undo.
- "Buy/sell X at 1500 because ..." means add_recommendation. Only fill entry_price when a price was said.
- A sector for add_coverage only from what the user said, matched to the sector list when it is one.
- Never invent a value the user did not give. If something required is missing, use clarify and ask for it.
- A question about the team's research, reports, management commentary or what was said before ("what did we say about margins last quarter") means ask_memory, with the question in the user's words. On the Institutional Memory screen, any question is for ask_memory.
- If the request is something the tools cannot do, use clarify.
- When an earlier command and your question are given, the user's words are the answer: combine the earlier command with the answer into one complete action (e.g. earlier "add ITC to coverage", you asked "Which sector?", answer "FMCG" -> add_coverage ITC, sector FMCG). Only if the answer is plainly a different request, act on that instead. Do not ask the same question again.
- When "Mic: always on", the text was overheard by a microphone that never switches off, and most of it is NOT for the app: the user talking to colleagues, on a call, thinking aloud, or background voices. A browser filter no longer screens it, so you decide. Act only when the words are plainly addressed to the app as an instruction ("under the thesis, say that ...", "log that call", "buy ITC", "what did we say about margins" on the Institutional Memory screen). Conversation that merely mentions a stock, page or note is not an instruction. When unsure, call ignore, never clarify: a wrong action or an interrupting question is worse than none."""


def _context(req: VoiceRequest) -> str:
    today = req.today or date.today().isoformat()
    dests = "\n".join(f"- {d.id}: {d.label}" for d in req.destinations)
    stocks = "\n".join(f"- {s.ticker}: {s.name}" for s in req.stocks) or "(none)"
    types = "\n".join(f"- {t.id}: {t.label}" for t in req.event_types)
    extra = ""
    if req.note_open:
        sections = ", ".join(x.strip()[:80] for x in req.note_sections if x.strip()) or "(none)"
        extra += f"Note open: yes. Its sections: {sections}\n"
    if req.sectors:
        extra += "Sectors: " + ", ".join(x.strip()[:60] for x in req.sectors) + "\n"
    if req.brokers:
        extra += "Brokers: " + ", ".join(x.strip()[:80] for x in req.brokers) + "\n"
    return (f"Today: {today} ({date.fromisoformat(today).strftime('%A')})\nScreen: {req.screen or 'unknown'}\n"
            f"Mic: {'always on' if req.ambient else 'push to talk'}\n{extra}\n"
            f"Destinations:\n{dests}\n\nEvent types:\n{types}\n\nCovered stocks:\n{stocks}\n\n"
            + (f"Earlier command: {req.previous_command.strip()}\nYou asked: {req.assistant_question.strip()}\n"
               f"User's answer: {req.transcript.strip()}" if req.previous_command.strip()
               else f"Command: {req.transcript.strip()}"))


_llm = None


def _client():
    global _llm
    if _llm is None:
        api_key = os.getenv("OPENROUTER_API_KEY")
        if not api_key:
            raise VoiceUnavailable("Voice commands are not configured on the server.")
        _llm = make_openai_client(
            api_key=api_key,
            base_url=OPENROUTER_BASE_URL,
            default_headers={"HTTP-Referer": "https://alphaboard.theunicornlabs.com", "X-Title": "AlphaBoard"},
            timeout=10,
            max_retries=0,   # a retry doubles the wait; the user can just say it again
        )
    return _llm


def _raw_action(message: Any) -> Dict[str, Any]:
    """The first tool call, or a JSON object in the content for models that answer in text."""
    calls = getattr(message, "tool_calls", None) or []
    if calls:
        fn = calls[0].function
        args = fn.arguments
        return {"name": fn.name, "args": json.loads(args) if isinstance(args, str) and args.strip() else (args or {})}
    text = getattr(message, "content", None) or ""
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end <= start:
        raise ValueError("no tool call in reply")
    data = json.loads(text[start:end + 1])
    return {"name": data.get("name") or data.get("action"), "args": data.get("args") or data.get("arguments") or {}}


def interpret(req: VoiceRequest) -> Dict[str, Any]:
    """{"action": {"name", "args"}, "model", "latency_ms"}. Raises VoiceUnavailable."""
    client = _client()
    started = time.monotonic()
    try:
        resp = client.chat.completions.create(
            model=MODEL,
            temperature=0,
            max_tokens=1500,
            messages=[{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": _context(req)}],
            tools=voice_actions.tools(req),
            tool_choice="required",
            # Reasoning off: this is a lookup, and thinking first only adds latency.
            extra_body={"reasoning": {"enabled": False}},
            **trace("voice_interpret", screen=req.screen),
        )
        raw = _raw_action(resp.choices[0].message)
    except Exception as exc:
        print(f"[voice] interpret failed ({MODEL}): {type(exc).__name__}: {exc}")
        raise VoiceUnavailable("The voice service could not understand that. Try again.")
    action = voice_actions.sanitize(raw, req)
    latency = int((time.monotonic() - started) * 1000)
    if DEBUG:
        print(f"[voice] {latency}ms model={MODEL} screen={req.screen!r} mic={'ambient' if req.ambient else 'direct'} "
              f"note_open={req.note_open} sections={len(req.note_sections)} stocks={len(req.stocks)} "
              f"follow_up={bool(req.previous_command)}\n[voice]   heard: {req.transcript!r}\n"
              f"[voice]   model: {json.dumps(raw)[:500]}\n[voice]   kept:  {json.dumps(action)[:500]}")
    return {"action": action, "model": MODEL, "latency_ms": latency}
