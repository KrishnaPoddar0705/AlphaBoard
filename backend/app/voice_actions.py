"""
The fixed list of actions the voice model may return (see app/voice.py), as tool
schemas, and `sanitize`, which reduces whatever the model answered to one of them with
well-typed arguments. Nothing here executes anything: the browser runs the action as the
signed-in user, after an on-screen confirm for every write, and validates it again
(frontend/src/lib/voice/validate.ts mirrors this list).
"""
import re
from datetime import date
from typing import Any, Dict, List

ACTIONS = (
    "navigate", "open_stock", "search_stock", "log_entry", "note_write", "new_note",
    "add_recommendation", "add_watchlist", "add_coverage", "add_contact",
    "run_forensics", "generate_brief", "ask_memory", "search_memory", "dictation", "note_undo", "clarify", "ignore",
)
IMPACTS = ("positive", "neutral", "negative")
NOTE_STYLES = ("paragraph", "bullet", "heading", "task")
DESIGNATIONS = ("IR", "CSO", "CFO", "MD", "CEO", "COO", "Chairman", "Other")
MAX_KTA = 4000
MAX_NOTE = 4000
PERIOD = re.compile(r"^(Q[1-4] )?(FY|CY)[0-9]{2}([0-9]{2})?$")


def _fn(name: str, description: str, properties: Dict[str, Any], required: List[str]) -> Dict[str, Any]:
    return {"type": "function", "function": {
        "name": name, "description": description,
        "parameters": {"type": "object", "properties": properties, "required": required, "additionalProperties": False},
    }}


STOCK = {"type": "string", "description": "Ticker or company name as the user means it; a covered ticker from the list when it is one"}


def tools(req: Any) -> List[Dict[str, Any]]:
    dest_ids = [d.id for d in req.destinations] or ["none"]
    type_ids = [t.id for t in req.event_types] or ["other"]
    out = [
        _fn("navigate", "Open a page or view of the app.",
            {"destination": {"type": "string", "enum": dest_ids}}, ["destination"]),
        _fn("open_stock", "Open a stock. Use surface 'thinking' when the user asks for its Thinking Board / notes.",
            {"query": STOCK, "surface": {"type": "string", "enum": ["coverage", "thinking"]}}, ["query"]),
        _fn("search_stock", "Search for a stock that is not in the covered list.",
            {"query": {"type": "string"}}, ["query"]),
        _fn("log_entry", "Log a research entry (meeting, call, concall, report...) against a covered stock.",
            {"stock": {"type": "string", "description": "Ticker of the covered stock, from the list"},
             "type_id": {"type": "string", "enum": type_ids},
             "title": {"type": "string", "description": "Short title, at most 8 words; empty to use the default"},
             "date": {"type": "string", "description": "YYYY-MM-DD; resolve 'today', 'yesterday', weekdays against today's date"},
             "kta": {"type": "string", "description": "The key takeaways, in the user's words, lightly cleaned up. Never invent content."},
             "thesis_impact": {"type": "string", "enum": list(IMPACTS)},
             "is_scheduled": {"type": "boolean", "description": "True only for a future, not-yet-happened event"},
             "period": {"type": "string", "description": "Results period for concalls/results/AGMs, as 'Q2 FY26' or 'FY25'"},
             "broker": {"type": "string", "description": "Broker or host named by the user, for conferences and broker meetings"},
             "contacts": {"type": "array", "items": {"type": "string"}, "description": "Names of people met, as said"},
             "open_questions": {"type": "string", "description": "Follow-ups or open questions the user mentioned"}},
            ["stock", "type_id", "date", "kta"]),
        _fn("new_note", "Start a new Thinking Board note for a covered stock, optionally with first text for its thesis. Without a stock, opens the stock picker.",
            {"stock": STOCK, "text": {"type": "string", "description": "What the user dictated for the note, in their words"}},
            []),
        _fn("add_recommendation", "Open a new BUY or SELL recommendation (a stock call).",
            {"stock": STOCK, "action": {"type": "string", "enum": ["BUY", "SELL"]},
             "entry_price": {"type": "number", "description": "Only if the user said a price"},
             "thesis": {"type": "string", "description": "The reason, in the user's words"}},
            ["stock", "action"]),
        _fn("add_watchlist", "Add a stock to the user's watchlist.", {"stock": STOCK}, ["stock"]),
        _fn("add_coverage", "Add a stock to the desk's coverage.",
            {"stock": STOCK, "sector": {"type": "string", "description": "Sector, preferably one from the list"}},
            ["stock"]),
        _fn("add_contact", "Save a company contact (management or IR person) for a covered stock.",
            {"stock": STOCK, "name": {"type": "string"},
             "designation": {"type": "string", "enum": list(DESIGNATIONS)},
             "email": {"type": "string"}, "phone": {"type": "string"}},
            ["stock", "name", "designation"]),
        _fn("run_forensics", "Run the forensic accounting check on a covered stock.", {"stock": STOCK}, ["stock"]),
        _fn("ask_memory", "Ask Institutional Memory (the team's research library and its AI) a question. Opens it and asks.",
            {"question": {"type": "string", "description": "The question in the user's words"}}, ["question"]),
        _fn("search_memory", "Search the research library's reports for words or a company.",
            {"query": {"type": "string"}}, ["query"]),
        _fn("clarify", "Use when the command is unclear, a required detail is missing, or none of the other actions fit. One short sentence.",
            {"message": {"type": "string"}}, ["message"]),
        _fn("ignore", "The text is conversation, thinking aloud or a fragment, not an instruction to the app.", {}, []),
    ]
    if req.note_open:
        out.append(_fn("note_write", "Write into the Thinking Board note that is open on screen.",
                       {"text": {"type": "string", "description": "Exactly what the user wants written, in their words. Never add content."},
                        "style": {"type": "string", "enum": list(NOTE_STYLES)},
                        "section": {"type": "string", "description": "A section heading of the note to write under, if the user named one"}},
                       ["text"]))
        out.append(_fn("dictation", "Start or stop dictation: while on, everything the user says is written into the open note.",
                       {"mode": {"type": "string", "enum": ["start", "stop"]}}, ["mode"]))
        out.append(_fn("note_undo", "Undo the last change in the open note (\"undo that\", \"scratch that\").", {}, []))
    if req.can_brief:
        out.append(_fn("generate_brief", "Generate the desk's daily or weekly brief now.",
                       {"kind": {"type": "string", "enum": ["daily", "weekly"]}}, ["kind"]))
    return out


def _s(v: Any, limit: int) -> str:
    return v.strip()[:limit] if isinstance(v, str) else ""


def _clarify(message: str) -> Dict[str, Any]:
    return {"name": "clarify", "args": {"message": message}}


def _period(v: Any) -> str:
    p = re.sub(r"\s+", " ", _s(v, 20).upper())
    return p if PERIOD.match(p) else ""


def sanitize(raw: Dict[str, Any], req: Any) -> Dict[str, Any]:
    """Keep only a known action with known, well-typed arguments; anything else is a clarify."""
    name = raw.get("name")
    args = raw.get("args") if isinstance(raw.get("args"), dict) else {}
    if name not in ACTIONS:
        return _clarify("Sorry, I can't do that yet.")
    if name == "ignore":
        return {"name": "ignore", "args": {}}

    if name == "navigate":
        dest = _s(args.get("destination"), 60)
        return {"name": name, "args": {"destination": dest}} if dest in {d.id for d in req.destinations} else _clarify("Sorry, I can't do that yet.")

    if name in ("ask_memory", "search_memory"):
        key = "question" if name == "ask_memory" else "query"
        text = _s(args.get(key) or args.get("question") or args.get("query"), 1000)
        return {"name": name, "args": {key: text}} if text else _clarify("What should I ask?")

    if name in ("dictation", "note_undo"):
        if not req.note_open:
            return _clarify("Open a Thinking Board note first.")
        return {"name": name, "args": {"mode": "stop" if args.get("mode") == "stop" else "start"} if name == "dictation" else {}}

    stock = _s(args.get("stock") if "stock" in args else args.get("query"), 120)
    if name == "new_note" and not stock:
        return {"name": name, "args": {}}
    needs_stock = name not in ("note_write", "generate_brief", "clarify")
    if needs_stock and not stock:
        return _clarify("Which stock?")

    if name in ("open_stock", "search_stock"):
        out: Dict[str, Any] = {"query": stock}
        if name == "open_stock" and args.get("surface") in ("coverage", "thinking"):
            out["surface"] = args["surface"]
        return {"name": name, "args": out}

    if name == "log_entry":
        type_ids = {t.id for t in req.event_types}
        type_id = _s(args.get("type_id"), 40)
        when = _s(args.get("date"), 10)
        out = {
            "stock": stock[:40],
            "type_id": type_id if type_id in type_ids else "other",
            "title": _s(args.get("title"), 200),
            "date": when if re.fullmatch(r"\d{4}-\d{2}-\d{2}", when) else (req.today or date.today().isoformat()),
            "kta": _s(args.get("kta"), MAX_KTA),
            "is_scheduled": args.get("is_scheduled") is True,
        }
        if args.get("thesis_impact") in IMPACTS:
            out["thesis_impact"] = args["thesis_impact"]
        if _period(args.get("period")):
            out["period"] = _period(args.get("period"))
        if _s(args.get("broker"), 80):
            out["broker"] = _s(args.get("broker"), 80)
        contacts = [_s(c, 80) for c in args.get("contacts") or [] if _s(c, 80)] if isinstance(args.get("contacts"), list) else []
        if contacts:
            out["contacts"] = contacts[:10]
        if _s(args.get("open_questions"), 1000):
            out["open_questions"] = _s(args.get("open_questions"), 1000)
        return {"name": name, "args": out}

    if name == "note_write":
        text = _s(args.get("text"), MAX_NOTE)
        if not req.note_open:
            return _clarify("Open a Thinking Board note first.")
        if not text:
            return _clarify("What should I write?")
        out = {"text": text, "style": args.get("style") if args.get("style") in NOTE_STYLES else "paragraph"}
        if _s(args.get("section"), 120):
            out["section"] = _s(args.get("section"), 120)
        return {"name": name, "args": out}

    if name == "new_note":
        out = {"stock": stock}
        if _s(args.get("text"), MAX_NOTE):
            out["text"] = _s(args.get("text"), MAX_NOTE)
        return {"name": name, "args": out}

    if name == "add_recommendation":
        if args.get("action") not in ("BUY", "SELL"):
            return _clarify("Buy or sell?")
        out = {"stock": stock, "action": args["action"], "thesis": _s(args.get("thesis"), 2000)}
        price = args.get("entry_price")
        if isinstance(price, (int, float)) and not isinstance(price, bool) and price > 0:
            out["entry_price"] = float(price)
        return {"name": name, "args": out}

    if name in ("add_watchlist", "run_forensics"):
        return {"name": name, "args": {"stock": stock}}

    if name == "add_coverage":
        out = {"stock": stock}
        if _s(args.get("sector"), 60):
            out["sector"] = _s(args.get("sector"), 60)
        return {"name": name, "args": out}

    if name == "add_contact":
        person = _s(args.get("name"), 120)
        if not person:
            return _clarify("What's the contact's name?")
        designation = args.get("designation") if args.get("designation") in DESIGNATIONS else "Other"
        out = {"stock": stock, "name": person, "designation": designation}
        for key, limit in (("email", 200), ("phone", 40)):
            if _s(args.get(key), limit):
                out[key] = _s(args.get(key), limit)
        return {"name": name, "args": out}

    if name == "generate_brief":
        if not req.can_brief:
            return _clarify("Only admins can generate briefs.")
        return {"name": name, "args": {"kind": "weekly" if args.get("kind") == "weekly" else "daily"}}

    return _clarify(_s(args.get("message"), 300) or "Sorry, I didn't catch that.")
