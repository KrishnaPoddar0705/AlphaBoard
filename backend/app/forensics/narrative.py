"""
Layer 6 -- the CA-style write-up. The model only interprets: it is given the computed
checks (values, statuses, evidence titles) and asked to explain them. It may not add
numbers, and every flag it discusses must be one the engine raised.

Without OPENROUTER_API_KEY (or if the call fails) a plain deterministic summary is
written instead, so a report is never blocked on the LLM.
"""
import json
import os
from typing import Any, Dict, List

SYSTEM = """You are a senior Chartered Accountant writing the summary page of a forensic financial screening report for a long-term investor.

You receive the output of a deterministic engine: checks with status (GREEN/AMBER/RED/CRITICAL/NOT_TESTABLE), computed values, explanations and evidence titles, plus triggered red-flag patterns.

Respond with only a JSON object:
{"summary": ["paragraph", ...],             // 3-5 short paragraphs
 "flags": {"<check id>": {"why": "...", "investigate": "..."}},   // for each id in top_flags
 "questions": ["...", ...],                  // 5-8 questions an investor must resolve, most important first
 "growth_reasoning": "..."}                  // 2-3 sentences on growth quality

Rules:
- Use only the numbers given. Never invent figures, dates, names or events.
- Never state or imply fraud. Say what the evidence shows and what must be verified. Keyword-screened items mean a source MENTIONS a topic.
- Connect related flags (e.g. receivables + cash conversion) -- that is the point of the report.
- Say plainly where coverage is thin (NOT_TESTABLE checks) and what that leaves unknown.
- If score.withheld is set, the screen is incomplete: open by saying so and why, never call the company low risk or clean, and keep it to 2 short paragraphs. GREEN keyword screens only mean no adverse mention was found.
- Plain, precise professional English. No markdown, no bullet characters inside strings."""


def _compact(report: Dict[str, Any], results: Dict[str, Dict[str, Any]]) -> str:
    flagged = [r for r in results.values() if r["status"] in ("AMBER", "RED", "CRITICAL")]
    payload = {
        "company": report["company"], "period": report["period"],
        "score": {k: report["score"][k] for k in ("overall", "band", "withheld", "coverage_pct", "tested", "applicable")},
        "listing": report.get("listing"), "sources": report.get("sources"), "data_gaps": report.get("data_gaps"),
        "counts": report["counts"],
        "top_flags": report["top_flags"],
        "flagged_checks": [{"id": r["id"], "name": r["name"], "status": r["status"], "value": r["value"],
                            "previous": r.get("previous"), "trend": r.get("trend"), "confidence": r.get("confidence"),
                            "proxy": r.get("proxy"), "explanation": r["explanation"],
                            "evidence": [e.get("title") for e in (r.get("evidence") or [])[:3]]} for r in flagged],
        "green_checks": [f"{r['id']} {r['name']}: {r['value']}" for r in results.values() if r["status"] == "GREEN"][:40],
        "patterns": [{"title": p["title"], "members": p["members"], "severity": p["severity"]} for p in report["patterns"]],
        "models": report["models"],
        "growth_label": report["growth"]["label"],
        "not_testable": [r["name"] for r in results.values() if r["status"] == "NOT_TESTABLE"],
    }
    return json.dumps(payload, default=str)[:60_000]


def _fallback(report: Dict[str, Any], results: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    c, sc = report["counts"], report["score"]
    name = report["company"]["name"] or report["company"]["ticker"]
    top = [results[i] for i in report["top_flags"]]
    if sc.get("withheld"):
        failed = [s["source"] for s in report.get("sources") or [] if not s.get("ok")]
        return {
            "summary": [f"{name}: {sc['withheld']}",
                        "Sources that returned nothing: " + (", ".join(failed) or "none") + ". "
                        "The checks that did run are listed below; re-run once statements are available."],
            "flags": {i: {"why": results[i]["explanation"], "investigate": ""} for i in report["top_flags"]},
            "questions": [], "growth_reasoning": None, "generated_by": "engine",
        }
    paras = [
        f"{name}: forensic risk {sc['overall'] if sc['overall'] is not None else 'not scored'}/100 ({sc['band'] or 'n/a'}), "
        f"from {sc['tested']} of {sc['applicable']} applicable checks ({sc['coverage_pct']}% coverage). "
        f"{c['CRITICAL']} critical, {c['RED']} red and {c['AMBER']} amber flags.",
    ]
    if report["patterns"]:
        paras.append("Correlated patterns: " + "; ".join(f"{p['title']} ({', '.join(p['members'])})" for p in report["patterns"]) + ".")
    if top:
        paras.append("Most material: " + " ".join(f"{r['name']} -- {r['explanation']}" for r in top[:3]))
    paras.append("This summary was generated without the AI write-up (not configured or unavailable); the checklist below carries the full calculations.")
    return {
        "summary": paras,
        # No generic "investigate" filler: without the write-up the explanation stands alone.
        "flags": {r["id"]: {"why": r["explanation"], "investigate": ""} for r in top},
        "questions": [f"{r['name']}: what explains {r['value']}?" for r in top[:6]],
        "growth_reasoning": None,
        "generated_by": "engine",
    }


def write(report: Dict[str, Any], results: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    key = os.getenv("OPENROUTER_API_KEY")
    if not key or report["score"].get("withheld"):
        # A withheld score has nothing for a CA to interpret; the engine text says what is missing.
        return _fallback(report, results)
    try:
        from ..llm import make_openai_client, trace
        client = make_openai_client(api_key=key, base_url="https://openrouter.ai/api/v1", timeout=60, max_retries=1,
                                    default_headers={"HTTP-Referer": "https://alphaboard.theunicornlabs.com", "X-Title": "AlphaBoard"})
        model = os.getenv("FORENSICS_MODEL") or os.getenv("SUMMARY_MODEL", "anthropic/claude-haiku-5.5")
        resp = client.chat.completions.create(
            model=model, temperature=0.2, max_tokens=3000,
            messages=[{"role": "system", "content": SYSTEM}, {"role": "user", "content": _compact(report, results)}],
            extra_body={"reasoning": {"enabled": False}},
            **trace("cc_forensics", ticker=report["company"]["ticker"]),
        )
        text = resp.choices[0].message.content or ""
        start, end = text.find("{"), text.rfind("}")
        data = json.loads(text[start:end + 1])
        allowed = set(report["top_flags"])
        flags = {k: v for k, v in (data.get("flags") or {}).items() if k in allowed and isinstance(v, dict)}
        out = {
            "summary": [p for p in (data.get("summary") or []) if isinstance(p, str) and p.strip()][:5],
            "flags": flags,
            "questions": [q for q in (data.get("questions") or []) if isinstance(q, str)][:8],
            "growth_reasoning": data.get("growth_reasoning") if isinstance(data.get("growth_reasoning"), str) else None,
            "generated_by": model,
        }
        if not out["summary"]:
            raise ValueError("empty summary")
        return out
    except Exception as e:
        print(f"[forensics] narrative failed: {e}")
        return _fallback(report, results)
