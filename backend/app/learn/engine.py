"""
Build one Learn map: listing -> filed facts -> model structure -> prices -> factor maths.

The result is one JSON document the frontend draws as three acts:
    value_chain / offerings / position     Act 1, the industry anatomy
    pnl / buckets / inputs[].cost_pct       Act 2, the cost teardown
    inputs[].stats / link / projection / margin   Act 3, the factor board
Every input carries `estimated` flags so the canvas can say which numbers were filed
and which the model guessed.
"""
import time
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional

from . import facts as _facts, factors, model, prices, resolve
from .catalog import CATALOG

VERSION = 1
STEPS = [("resolve", "Find the listing"), ("facts", "Read filed cost split"), ("model", "Map the value chain"),
         ("prices", "Pull commodity history"), ("factors", "Compute sensitivities")]

_DEFAULT_BUCKETS = [("material", "Material Cost"), ("employee", "Employee Cost"), ("other", "Other Expenses")]


class Progress:
    def __init__(self) -> None:
        self.steps = [{"key": k, "label": l, "status": "pending"} for k, l in STEPS]

    def set(self, key: str, status: str) -> None:
        for s in self.steps:
            if s["key"] == key:
                s["status"] = status

    def snapshot(self) -> List[Dict[str, str]]:
        return [dict(s) for s in self.steps]


def run(query: str, listing: Optional[Dict[str, Any]] = None,
        on_progress: Callable[[List[Dict[str, str]]], None] = lambda p: None) -> Dict[str, Any]:
    t0 = time.time()
    p = Progress()

    def step(key: str, status: str) -> None:
        p.set(key, status)
        on_progress(p.snapshot())

    step("resolve", "running")
    listing = listing or resolve.listing(query)
    if not listing:
        step("resolve", "failed")
        raise LookupError(f"No listed company matches “{query}”.")
    step("resolve", "done")

    step("facts", "running")
    f = _facts.get(listing["code"]) if listing.get("code") else None
    step("facts", "done" if f else "skipped")
    buckets = [dict(b, estimated=False) for b in (f or {}).get("buckets") or []]
    if not buckets:
        buckets = [{"id": i, "label": l, "pct": None, "sub": [], "history": [], "estimated": True} for i, l in _DEFAULT_BUCKETS]

    step("model", "running")
    m = model.build({**listing, "name": (f or {}).get("name") or listing.get("name")}, f, buckets)
    step("model", "done")

    opm = (f or {}).get("opm")
    est = m.get("bucket_pct") or {}
    for b in buckets:
        if b["pct"] is None:
            b["pct"] = est.get(b["id"])
    if opm is None:
        opm = est.get("opm")

    step("prices", "running")
    proxies = {i["proxy"] for i in m["inputs"] if i["proxy"]}
    series = prices.many([listing["symbol"]] + [CATALOG[k]["symbol"] for k in proxies])
    stock = series.get(listing["symbol"])
    step("prices", "done")

    step("factors", "running")
    pct_of = {b["id"]: b["pct"] or 0 for b in buckets}
    for i in m["inputs"]:
        i["cost_pct"] = round(pct_of.get(i["bucket"], 0) * i["share"] / 100, 2)
        i["estimated"] = True  # the split within a bucket always comes from the model
        px = CATALOG.get(i["proxy"]) if i["proxy"] else None
        s = series.get(px["symbol"]) if px else None
        if px and s:
            st = factors.stats(s)
            proj = factors.projection(s)
            i.update(proxy={"key": i["proxy"], **px}, stats=st, history=factors.history(s), projection=proj,
                     link=factors.link(stock, s) if stock else None,
                     margin=factors.margin(i["cost_pct"], i["pass_through"], opm, st["vol_ann"], proj["exp_chg_6m"]))
        else:
            i.update(proxy=None, stats=None, history=None, projection=None, link=None,
                     margin=factors.margin(i["cost_pct"], i["pass_through"], opm, None, None))
    risk_total = sum(i["margin"]["risk_pp"] or 0 for i in m["inputs"])
    for i in m["inputs"]:
        r = i["margin"]["risk_pp"]
        i["weight"] = round(r / risk_total * 100, 1) if r and risk_total else None
    step("factors", "done")

    return {
        "version": VERSION, "symbol": listing["symbol"], "code": listing.get("code"), "market": listing["market"],
        "name": (f or {}).get("name") or listing.get("name") or listing["symbol"],
        "sector": (f or {}).get("sector"), "industry_tag": (f or {}).get("industry"),
        "one_liner": m["one_liner"], "industry": m["industry"], "position": m["position"],
        "value_chain": m["value_chain"], "offerings": m["offerings"],
        "pnl": {"revenue": (f or {}).get("revenue"), "revenue_unit": (f or {}).get("revenue_unit"),
                "opm": opm, "opm_estimated": (f or {}).get("opm") is None,
                "basis": (f or {}).get("basis"), "source_url": (f or {}).get("url"),
                "revenue_history": (f or {}).get("revenue_history") or [], "opm_history": (f or {}).get("opm_history") or []},
        "buckets": buckets,
        "inputs": m["inputs"],
        "stock": {"symbol": listing["symbol"], "stats": factors.stats(stock) if stock else None,
                  "history": factors.history(stock) if stock else None},
        "generated_by": m.get("generated_by"),
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "duration_s": round(time.time() - t0, 1),
    }
