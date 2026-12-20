"""Offline tests for Learn: the factor maths and the model-output normaliser (no network)."""
import math

from app.learn import factors, model

WEEK = 7 * 86400


def _series(values, start=1_700_000_000):
    return [(start + n * WEEK, v) for n, v in enumerate(values)]


def test_margin_arithmetic():
    # Input is 15% of sales, 40% passed through, 15% operating margin.
    m = factors.margin(15.0, 0.4, 15.0, 20.0, 10.0)
    assert m["bps_per_10"] == -90          # 10% x 9pp kept = 0.9pp = 90 bps
    assert m["ebitda_per_10"] == -6.0      # 0.9pp of a 15pp margin
    assert m["risk_pp"] == 1.8             # 9pp x 20% vol
    assert m["ebitda_at_risk"] == 12.0
    assert m["forecast_bps"] == -90        # +10% expected move


def test_margin_without_margin_or_vol():
    m = factors.margin(5.0, 0.0, None, None, None)
    assert m["ebitda_per_10"] is None and m["risk_pp"] is None and m["forecast_bps"] is None
    assert m["bps_per_10"] == -50


def test_link_perfectly_correlated():
    base = [100 * math.exp(0.01 * math.sin(n) + 0.002 * n) for n in range(120)]
    stock = _series([v ** 2 for v in base])     # log returns exactly 2x the proxy's
    proxy = _series(base, start=1_700_000_000 - 3600)  # an hour off: still the same week
    out = factors.link(stock, proxy)
    assert out["corr_3y"] == 1.0
    assert out["beta"] == 2.0


def test_projection_reverts_toward_mean():
    vals = [100 + 10 * math.sin(n / 6) for n in range(150)] + [130] * 5
    p = factors.projection(_series(vals))
    pts = p["points"]
    assert pts[0]["mid"] == 130
    assert pts[-1]["mid"] < 130            # pulled back toward ~100
    assert all(q["lo2"] <= q["lo1"] <= q["mid"] <= q["hi1"] <= q["hi2"] for q in pts)


def test_stats_range_position():
    s = factors.stats(_series([10, 20, 15, 30, 20] * 12))
    assert s["last"] == 20 and s["lo_3y"] == 10 and s["hi_3y"] == 30 and s["range_pos"] == 50


def test_normalise_accepts_grouped_inputs_and_rescales():
    raw = {
        "value_chain": [{"label": "Mine", "kind": "source"}, {"label": "Mill", "kind": "weird"}],
        "inputs": {"material": [{"name": "Ore", "share": 30, "proxy": "iron_ore"},
                                {"name": "Coal", "share": 10, "proxy": "NOT_A_KEY"}]},
    }
    out = model._normalise(raw, ["material", "employee"])
    assert [i["share"] for i in out["inputs"]] == [75.0, 25.0]
    assert out["inputs"][1]["proxy"] is None            # invented ticker dropped
    assert out["value_chain"][1]["kind"] == "company"   # one stage is always the company
