"""
The structural half of a Learn map, from one LLM call (OpenRouter, LEARN_MODEL).

The model is asked for shape, not arithmetic: the industry's value chain and where
the company sits, what it sells, and how each filed cost bucket breaks down into raw
inputs -- each tied to a market proxy picked from catalog.CATALOG or to nothing.
factors.py computes every number shown against those inputs.

The answer is validated and normalised here (shares re-scaled to 100, unknown proxy
keys dropped, lists capped) so a sloppy reply degrades a map instead of breaking it.
"""
import json
import os
from typing import Any, Dict, List, Optional

from .catalog import CATALOG, prompt_list

SYSTEM = f"""You are a sell-side industry analyst teaching a student how a listed company makes money.
Return ONE JSON object, no prose, with exactly these keys:

"one_liner": what the company does, <= 16 words.
"industry": {{"name": str, "how_it_works": <= 30 words}}
"value_chain": 5 to 7 stages ordered from raw source to end customer. Each:
   {{"id": short_snake, "label": <= 3 words, "kind": "source"|"process"|"company"|"channel"|"customer",
    "does": <= 12 words, "players": up to 4 well-known companies at that stage,
    "margin": "thin"|"moderate"|"fat", "flow_out": <= 4 words naming what moves to the next stage}}
   Exactly one stage has kind "company" and it is where THIS company earns most of its profit.
"position": {{"edge": <= 16 words on why customers choose this company, "risk": <= 16 words on the biggest threat}}
"offerings": up to 6 of {{"name": str, "share": estimated % of revenue, "customer": <= 5 words}}
"inputs": for EACH cost bucket id given in the prompt, a list of 2 to 6 raw inputs:
   {{"bucket": bucket id, "name": <= 4 words, "share": estimated % of that bucket (a bucket's shares sum to 100),
    "chain": 2 to 4 steps from the most basic raw material to what the company buys, e.g. ["Iron ore", "Pellets", "Hot metal"],
    "proxy": one key from the list below or null when no market price tracks it,
    "pass_through": 0 to 1, how much of a price rise the company can pass to customers within a year,
    "lag_months": 0 to 12, months before a price move reaches the P&L,
    "drivers": up to 3 tags (<= 3 words each) that move this input's price,
    "outlook": "up"|"down"|"flat" over the next 6-12 months, "why": <= 14 words}}
{{"bucket_pct"}}

Proxy keys (use only these, never invent a ticker):
{prompt_list()}

Only give a proxy when its price genuinely moves that input's cost (palm oil -> soy_oil is fair,
tea -> wheat is not). A loose proxy is worse than null. Indian grid power is coal-priced.
Use only well-established facts. Be specific to THIS company, not the generic industry.
Labour, services, royalties and freight usually have no proxy (null); fuel and diesel do."""

_ESTIMATE_BUCKETS = (
    '"bucket_pct": no filed split is available, so estimate it: {"material": % of sales, '
    '"employee": % of sales, "other": % of sales, "opm": operating margin % of sales} summing to 100.'
)


def _prompt(listing: Dict[str, Any], facts: Optional[Dict[str, Any]], buckets: List[Dict[str, Any]]) -> str:
    lines = [f"Company: {listing.get('name') or listing['symbol']} ({listing['symbol']})"]
    if facts:
        for k in ("sector", "industry", "about", "key_points"):
            if facts.get(k):
                lines.append(f"{k.replace('_', ' ').title()}: {facts[k]}")
        lines.append(f"Operating margin: {facts.get('opm')}% of sales")
    lines.append("Cost buckets (id: label, % of sales; sub-lines where filed):")
    for b in buckets:
        sub = "; ".join(f"{s['label']} {s['pct']}%" for s in b.get("sub") or [])
        lines.append(f"- {b['id']}: {b['label']}, {b['pct'] if b.get('pct') is not None else 'estimate it'}%"
                     + (f" ({sub})" if sub else ""))
    return "\n".join(lines)


def _num(v: Any, lo: float, hi: float, default: float) -> float:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return default
    return min(max(f, lo), hi)


def _s(v: Any, n: int) -> str:
    return str(v or "").strip()[:n]


def _normalise(raw: Dict[str, Any], bucket_ids: List[str]) -> Dict[str, Any]:
    stages = []
    for st in (raw.get("value_chain") or [])[:7]:
        if not isinstance(st, dict) or not st.get("label"):
            continue
        kind = st.get("kind") if st.get("kind") in ("source", "process", "company", "channel", "customer") else "process"
        stages.append({"id": _s(st.get("id") or st["label"], 30), "label": _s(st["label"], 32), "kind": kind,
                       "does": _s(st.get("does"), 120), "players": [_s(p, 40) for p in (st.get("players") or [])[:4]],
                       "margin": st.get("margin") if st.get("margin") in ("thin", "moderate", "fat") else "moderate",
                       "flow_out": _s(st.get("flow_out"), 40)})
    if stages and not any(s["kind"] == "company" for s in stages):
        stages[len(stages) // 2]["kind"] = "company"

    # Models return either one flat list or {bucket_id: [...]}; accept both.
    flat = raw.get("inputs") or []
    if isinstance(flat, dict):
        flat = [dict(i, bucket=i.get("bucket") or b) for b, rows in flat.items() if isinstance(rows, list)
                for i in rows if isinstance(i, dict)]
    inputs = []
    for b in bucket_ids:
        rows = [i for i in flat if isinstance(i, dict) and i.get("bucket") == b and i.get("name")][:6]
        total = sum(_num(i.get("share"), 0, 100, 0) for i in rows) or 1
        for n, i in enumerate(rows):
            proxy = i.get("proxy") if i.get("proxy") in CATALOG else None
            inputs.append({
                "id": f"{b}_{n}", "bucket": b, "name": _s(i["name"], 40),
                "share": round(_num(i.get("share"), 0, 100, 0) / total * 100, 1),
                "chain": [_s(c, 28) for c in (i.get("chain") or [])[:4] if c],
                "proxy": proxy,
                "pass_through": round(_num(i.get("pass_through"), 0, 1, 0.5), 2),
                "lag_months": int(_num(i.get("lag_months"), 0, 12, 3)),
                "drivers": [_s(d, 24) for d in (i.get("drivers") or [])[:3]],
                "outlook": i.get("outlook") if i.get("outlook") in ("up", "down", "flat") else "flat",
                "why": _s(i.get("why"), 120),
            })

    offerings = [{"name": _s(o.get("name"), 40), "share": round(_num(o.get("share"), 0, 100, 0), 1),
                  "customer": _s(o.get("customer"), 40)}
                 for o in (raw.get("offerings") or [])[:6] if isinstance(o, dict) and o.get("name")]
    ind = raw.get("industry") if isinstance(raw.get("industry"), dict) else {}
    pos = raw.get("position") if isinstance(raw.get("position"), dict) else {}
    out = {
        "one_liner": _s(raw.get("one_liner"), 140),
        "industry": {"name": _s(ind.get("name"), 60), "how_it_works": _s(ind.get("how_it_works"), 220)},
        "value_chain": stages,
        "position": {"edge": _s(pos.get("edge"), 140), "risk": _s(pos.get("risk"), 140)},
        "offerings": offerings,
        "inputs": inputs,
    }
    bp = raw.get("bucket_pct")
    if isinstance(bp, dict):
        out["bucket_pct"] = {k: _num(bp.get(k), 0, 100, 0) for k in ("material", "employee", "other", "opm")}
    return out


def build(listing: Dict[str, Any], facts: Optional[Dict[str, Any]], buckets: List[Dict[str, Any]]) -> Dict[str, Any]:
    key = os.getenv("OPENROUTER_API_KEY")
    if not key:
        raise RuntimeError("Learn needs OPENROUTER_API_KEY to map a company.")
    from ..llm import make_openai_client, trace
    client = make_openai_client(api_key=key, base_url="https://openrouter.ai/api/v1", timeout=90, max_retries=1,
                                default_headers={"HTTP-Referer": "https://alphaboard.theunicornlabs.com", "X-Title": "AlphaBoard"})
    model = os.getenv("LEARN_MODEL") or os.getenv("SUMMARY_MODEL", "anthropic/claude-haiku-5.5")
    system = SYSTEM.replace('{"bucket_pct"}', _ESTIMATE_BUCKETS if not facts else "")
    resp = client.chat.completions.create(
        model=model, temperature=0.2, max_tokens=5000,
        messages=[{"role": "system", "content": system}, {"role": "user", "content": _prompt(listing, facts, buckets)}],
        extra_body={"reasoning": {"enabled": False}},
        **trace("learn_map", ticker=listing["symbol"]),
    )
    text = resp.choices[0].message.content or ""
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("The model returned no JSON.")
    out = _normalise(json.loads(text[start:end + 1]), [b["id"] for b in buckets])
    out["generated_by"] = model
    return out
