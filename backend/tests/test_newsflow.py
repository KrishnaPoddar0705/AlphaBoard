"""Newsflow: parsing, matching, grouping, labelling and one full run, all offline."""
from datetime import datetime, timedelta, timezone

import pytest

from app.newsflow import feeds, pipeline, stories
from app.newsflow import symbols as syms

NOW = datetime(2027, 1, 2, 6, 0, tzinfo=timezone.utc)   # 11:30 IST

GOOGLE_RSS = b"""<?xml version="1.0"?><rss version="2.0"><channel>
<item><title>TCS Q3 results: net profit rises 8% - The Economic Times</title>
<link>https://news.google.com/rss/articles/abc</link>
<pubDate>Sat, 02 Jan 2027 05:00:00 GMT</pubDate>
<description>&lt;a href="x"&gt;TCS Q3 results&lt;/a&gt;</description>
<source url="https://economictimes.indiatimes.com">The Economic Times</source></item>
<item><title>IT stocks rally as rupee weakens - Mint</title>
<link>https://news.google.com/rss/articles/def</link>
<pubDate>Sat, 02 Jan 2027 04:00:00 GMT</pubDate>
<source url="https://livemint.com">Mint</source></item>
</channel></rss>"""

PUBLISHER_RSS = b"""<?xml version="1.0"?><rss version="2.0"><channel>
<item><title><![CDATA[Infosys bags $1.5 billion order from European client]]></title>
<link>https://example.com/infy-order</link>
<description><![CDATA[<p>The deal is the largest this year.</p>]]></description>
<pubDate>Sat, 02 Jan 2027 10:15:00 +0530</pubDate></item>
<item><title><![CDATA[Gold prices ease in early trade]]></title>
<link>https://example.com/gold</link>
<pubDate>Sat, 02 Jan 2027 10:00:00 +0530</pubDate></item>
</channel></rss>"""


# --- parsing ---------------------------------------------------------------------------

def test_google_titles_lose_the_publisher_and_keep_the_query_ticker():
    items = feeds.parse_feed(GOOGLE_RSS, "google", query_ticker="TCS")
    assert items[0]["title"] == "TCS Q3 results: net profit rises 8%"
    assert items[0]["publisher"] == "The Economic Times"
    assert items[0]["summary"] is None                      # Google's description is only a link
    assert items[0]["published_at"] == "2027-01-02T05:00:00+00:00"
    assert items[1]["publisher"] == "Mint" and items[1]["query_ticker"] == "TCS"


def test_publisher_items_have_clean_summaries_and_utc_times():
    items = feeds.parse_feed(PUBLISHER_RSS, "publisher", publisher="Livemint")
    assert items[0]["summary"] == "The deal is the largest this year."
    assert items[0]["published_at"] == "2027-01-02T04:45:00+00:00"
    assert items[0]["publisher"] == "Livemint"


def test_google_query_quotes_each_name():
    assert feeds.google_query(["Tata Consultancy Services", "TCS"]) == '"Tata Consultancy Services" OR "TCS" when:2d'


def test_clean_text_cuts_long_text_at_a_word():
    out = feeds.clean_text("word " * 200, limit=30)
    assert out.endswith("…") and len(out) <= 31


# --- names and matching -------------------------------------------------------------------

@pytest.mark.parametrize("name,short,acr", [
    ("Tata Consultancy Services Ltd", "Tata Consultancy Services", "TCS"),
    ("State Bank of India", "State Bank of India", "SBI"),
    ("Larsen & Toubro Ltd.", "Larsen & Toubro", "L&T"),
    ("Infosys Limited", "Infosys", None),
    ("Reliance Industries Ltd", "Reliance Industries", None),
])
def test_short_names_and_acronyms(name, short, acr):
    assert syms.short_name(name) == short
    assert syms.acronym(name) == acr


def test_build_from_a_bse_code_and_from_an_nse_ticker():
    bse = syms.build("532540.BO", "Tata Consultancy Services Ltd")
    assert bse["bse_code"] == "532540" and bse["nse_symbol"] is None
    nse = syms.build("SBIN.NS", "State Bank of India")
    assert nse["nse_symbol"] == "SBIN" and nse["codes"] == ["SBI", "SBIN"]
    lt = syms.build("LT", "Larsen & Toubro Ltd")
    assert "Larsen and Toubro" in lt["aliases"] and "L&T" in lt["codes"]


def test_mentions_names_any_case_codes_exact_case():
    tcs = syms.build("TCS", "Tata Consultancy Services Ltd")
    assert syms.mentions("tata consultancy services wins deal", tcs)
    assert syms.mentions("TCS shares climb", tcs)
    assert not syms.mentions("tcs is lowercase here", tcs)          # a code needs its case
    itc = syms.build("ITC", "ITC Ltd")
    assert syms.mentions("ITC hikes cigarette prices", itc)
    assert not syms.mentions("Kitchen sales rise", itc)              # not inside another word
    lt = syms.build("LT", "Larsen & Toubro Ltd")
    assert syms.mentions("L&T bags order", lt) and syms.mentions("Larsen and Toubro order", lt)


def test_other_businesses_and_clashing_meanings_do_not_count():
    sbi = syms.build("SBIN", "State Bank of India")
    assert syms.mentions("SBI raises deposit rates", sbi)
    assert not syms.mentions("SBI Life Q3 profit rises", sbi)
    assert not syms.mentions("SBI Cards adds 1 million users", sbi)
    tcs = syms.build("TCS", "Tata Consultancy Services Ltd")
    assert not syms.mentions("January tax calendar: Income Tax, TDS, TCS due dates", tcs)
    assert syms.mentions("Tata Consultancy Services tax demand of Rs 100 crore", tcs)   # by name
    itc = syms.build("ITC", "ITC Ltd")
    assert not syms.mentions("Mankind Pharma faces GST penalty for ITC mismatch", itc)
    assert syms.mentions("ITC hotels demerger record date set", itc)


@pytest.mark.parametrize("title,news", [
    ("SBI MSCI India ETF FOF Regular Growth", False),
    ("SBI ESG Exclusionary Strategy Reg IDCW-R (0P0001BB7O.BO) Seasonal Returns Chart", False),
    ("(TCS) Investment Report (TCS:CA)", False),
    ("Infosys Share Price Today", False),
    ("Infosys share price falls 4% after guidance cut", True),
    ("TCS Q3 results: net profit rises 8%", True),
])
def test_listing_pages_are_not_news(title, news):
    assert feeds.is_news(title) is news


def test_relevance_headline_summary_and_own_search():
    infy = syms.build("INFY", "Infosys Ltd")
    assert syms.relevance({"title": "Infosys hires 5,000", "summary": None}, infy) == 1.0
    assert syms.relevance({"title": "IT hiring picks up", "summary": "Infosys leads"}, infy) == 0.6
    assert syms.relevance({"title": "IT hiring picks up", "summary": None, "query_ticker": "INFY"}, infy) == 0.0
    assert syms.relevance({"title": "Gold eases", "summary": None}, infy) == 0.0


def test_google_searches_the_name_and_acronym_never_a_bare_word_symbol():
    assert syms.google_names(syms.build("TCS", "Tata Consultancy Services Ltd")) == ["Tata Consultancy Services", "TCS"]
    assert syms.google_names(syms.build("RELIANCE", "Reliance Industries Ltd")) == ["Reliance Industries"]


# --- labels and grouping ------------------------------------------------------------------

@pytest.mark.parametrize("title,tier,reason", [
    ("TCS Q3 results: net profit rises 8%", "attention", "Results"),
    ("Infosys bags $1.5 billion order from European client", "attention", "Order win"),
    ("Moody's downgrades Vedanta", "attention", "Rating change"),
    ("HDFC Bank CFO resigns", "attention", "Management change"),
    ("SEBI imposes penalty on XYZ", "attention", "Regulatory"),
    ("Motilal Oswal sets target price of Rs 4,500 on TCS", "interesting", "Analyst view"),
    ("Tata Steel to expand Kalinganagar capacity", "interesting", "Business update"),
    ("Stocks to watch: TCS, Infosys, HDFC Bank", "general", "Market roundup"),
    ("TCS named leader by Gartner", "general", "News"),
    ("L&T wins order in Oman", "attention", "Order win"),
    ("Infosys guides 1-2% revenue growth", "attention", "Guidance"),
    ("Infosys shares drop over 1% even as market gains", "interesting", "Price move"),
])
def test_labels(title, tier, reason):
    assert stories.label(title) == (tier, reason)


def test_same_story_across_outlets_but_not_different_events():
    assert stories.same_story("TCS Q3 results: net profit rises 8% to Rs 12,380 crore",
                              "TCS Q3 net profit rises 8% to Rs 12,380 crore")
    assert not stories.same_story("TCS Q3 results: net profit rises 8%", "TCS wins Gartner award")


def test_find_story_needs_a_shared_stock_and_the_window():
    story = {"id": "s1", "title": "TCS Q3 net profit rises 8%", "tickers": ["TCS"], "published_at": NOW.isoformat()}
    item = {"title": "TCS Q3 results: net profit rises 8%", "published_at": NOW.isoformat()}
    assert stories.find_story(item, ["TCS"], [story]) is story
    assert stories.find_story(item, ["INFY"], [story]) is None
    old = {**story, "published_at": (NOW - timedelta(days=3)).isoformat()}
    assert stories.find_story(item, ["TCS"], [old]) is None


# --- timing -------------------------------------------------------------------------------

def test_runs_every_tick_in_the_day_and_every_fifteen_minutes_overnight():
    day = datetime(2027, 1, 2, 6, 0, tzinfo=timezone.utc)      # 11:30 IST
    night = datetime(2027, 1, 2, 20, 0, tzinfo=timezone.utc)   # 01:30 IST
    assert pipeline.due(day, day.timestamp() - 120)
    assert not pipeline.due(night, night.timestamp() - 120)
    assert pipeline.due(night, night.timestamp() - 16 * 60)
    assert pipeline.due(night, 0)


# --- a whole run ------------------------------------------------------------------------

class FakeStore:
    def __init__(self, coverage, symbols=None, known=(), stories_=None):
        self._coverage, self._symbols = coverage, list(symbols or [])
        self._known, self._stories = set(known), list(stories_ or [])
        self.saved_symbols, self.searched, self.added, self.updated, self.items = [], [], [], {}, []

    def coverage(self): return self._coverage
    def symbols(self): return self._symbols
    def save_symbols(self, rows): self.saved_symbols += rows
    def mark_searched(self, tickers): self.searched += tickers
    def known_hashes(self, hashes): return {h for h in hashes if h in self._known}
    def recent_stories(self, since): return list(self._stories)
    def add_stories(self, rows): self.added += rows
    def update_story(self, sid, patch): self.updated[sid] = patch
    def add_items(self, rows): self.items += rows


COVERAGE = [{"ticker": "TCS", "company_name": "Tata Consultancy Services Ltd"},
            {"ticker": "INFY", "company_name": "Infosys Ltd"}]


def _lookup(ticker, name):
    return syms.build(ticker, name, source="test")


def _run(store, google=None, publishers=None):
    google = google or (lambda t, names: (200, feeds.parse_feed(GOOGLE_RSS, "google", query_ticker=t) if t == "TCS" else []))
    publishers = publishers or (lambda: feeds.parse_feed(PUBLISHER_RSS, "publisher", publisher="Livemint"))
    return pipeline.run_once(store, now=NOW, fetch_google=google, fetch_publishers=publishers, lookup=_lookup, pause=0,
                             find_icon=lambda site: None)


def test_a_run_matches_groups_and_labels():
    store = FakeStore(COVERAGE)
    stats = _run(store)
    assert {r["ticker"] for r in store.saved_symbols} == {"TCS", "INFY"}
    assert sorted(store.searched) == ["INFY", "TCS"]
    by_title = {s["title"]: s for s in store.added}
    results = by_title["TCS Q3 results: net profit rises 8%"]
    assert results["tickers"] == ["TCS"] and results["primary_tickers"] == ["TCS"]
    assert (results["tier"], results["tier_reason"]) == ("attention", "Results")
    order = by_title["Infosys bags $1.5 billion order from European client"]
    assert order["tickers"] == ["INFY"] and order["tier"] == "attention"
    # Found by TCS's own search but never naming it: dropped, as is news about no covered stock.
    assert "IT stocks rally as rupee weakens" not in by_title
    assert "Gold prices ease in early trade" not in by_title
    assert stats["new_stories"] == 2 and stats["new_articles"] == 2
    assert all(i["story_id"] in {s["id"] for s in store.added} for i in store.items)


def test_articles_seen_before_are_skipped():
    from app.newsflow.store import url_hash
    store = FakeStore(COVERAGE, known={url_hash("https://example.com/infy-order")})
    _run(store)
    assert "https://example.com/infy-order" not in {i["url"] for i in store.items}


def test_a_second_outlet_joins_the_existing_story_and_can_raise_its_label():
    existing = {"id": "s1", "title": "TCS Q3 net profit rises 8%", "tickers": ["TCS"], "primary_tickers": ["TCS"],
                "tier": "general", "tier_reason": "News", "source_count": 1, "published_at": NOW.isoformat()}
    store = FakeStore(COVERAGE, stories_=[existing])
    _run(store)
    assert "s1" in store.updated
    assert store.updated["s1"]["source_count"] == 2
    assert store.updated["s1"]["tier"] == "attention"
    assert all(s["title"] != "TCS Q3 results: net profit rises 8%" for s in store.added)


def test_google_throttling_stops_searching_for_this_run():
    calls = []

    def throttled(ticker, names):
        calls.append(ticker)
        return 429, []

    store = FakeStore(COVERAGE)
    stats = _run(store, google=throttled)
    assert len(calls) == 1 and store.searched == [] and stats["searched"] == 0


def test_stocks_searched_longest_ago_go_first():
    syms_ = [{"ticker": "A", "last_searched_at": "2027-01-02T05:00:00+00:00"},
             {"ticker": "B", "last_searched_at": None},
             {"ticker": "C", "last_searched_at": "2027-01-02T04:00:00+00:00"},
             {"ticker": "D", "last_searched_at": "2027-01-02T05:30:00+00:00"}]
    assert [s["ticker"] for s in pipeline.next_batch(syms_)] == ["B", "C", "A"]


def test_fresh_symbols_are_not_looked_up_again():
    saved = [{**syms.build("TCS", "Tata Consultancy Services Ltd"), "refreshed_at": NOW.isoformat()}]
    looked = []
    store = FakeStore(COVERAGE, symbols=saved)
    pipeline.refresh_symbols(store, COVERAGE, NOW, lambda t, n: looked.append(t) or syms.build(t, n))
    assert looked == ["INFY"]


def test_no_coverage_no_work():
    assert pipeline.run_once(FakeStore([]), now=NOW) == {"stocks": 0}


def test_query_values_are_url_encoded():
    # A raw "+00:00" reached PostgREST as " 00:00" and every run failed with 22007.
    from app.newsflow.store import _in
    assert _in(["M&M.NS", "TCS.NS"]) == "%28%22M%26M.NS%22%2C%22TCS.NS%22%29"


def test_publisher_site_comes_from_google_source_or_known_feed():
    from app.newsflow.feeds import parse_feed, site_of
    body = (b'<rss><channel><item><title>TCS wins deal - Mint</title><link>https://news.google.com/a</link>'
            b'<source url="https://www.livemint.com">Mint</source></item></channel></rss>')
    assert parse_feed(body, "google")[0]["publisher_site"] == "www.livemint.com"
    body = b'<rss><channel><item><title>TCS wins deal</title><link>https://m.com/a</link></item></channel></rss>'
    assert parse_feed(body, "publisher", publisher="Moneycontrol")[0]["publisher_site"] == "www.moneycontrol.com"
    assert site_of("javascript:alert(1)") is None and site_of(None) is None
    assert site_of("https://WWW.Example.co.in/x") == "www.example.co.in"


def test_icon_from_homepage_link_tags():
    from app.newsflow.icons import icon_in
    page = "https://www.example.com/"
    html = ('<link rel="stylesheet" href="/a.css"><link rel="apple-touch-icon" href="/touch.png">'
            "<link rel='shortcut icon' href='//cdn.example.com/fav.png'>")
    assert icon_in(html, page) == "https://cdn.example.com/fav.png"          # plain icon beats Apple's
    assert icon_in('<link href="/touch.png" rel="apple-touch-icon">', page) == "https://www.example.com/touch.png"
    assert icon_in('<link rel="icon" href="http://x.com/i.ico">', page) == "https://x.com/i.ico"
    assert icon_in('<link rel="icon" href="data:image/png;base64,AAA">', page) is None
    assert icon_in('<link rel="icon" href="javascript:alert(1)">', page) is None
    assert icon_in("<p>no icon</p>", page) is None


def test_icon_lookups_are_remembered_and_limited_per_run():
    from app.newsflow import icons
    icons._found.clear()
    calls = []
    def find(site):
        calls.append(site)
        return f"https://{site}/i.png"
    got = icons.icons_for(["a.com", "b.com", "a.com", None, "c.com"], find=find, budget=2)
    assert got == {"a.com": "https://a.com/i.png", "b.com": "https://b.com/i.png"} and calls == ["a.com", "b.com"]
    got = icons.icons_for(["a.com", "c.com"], find=find, budget=2)
    assert got["c.com"] == "https://c.com/i.png" and calls == ["a.com", "b.com", "c.com"]
    icons._found.clear()
