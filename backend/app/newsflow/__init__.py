"""
Newsflow: the latest news for every stock in coverage, gathered on a schedule from free
sources, matched to stocks, grouped into stories and given a first-pass label.

    feeds.py     fetch and parse the sources (Google News per company, publisher RSS)
    symbols.py   each covered stock's names, NSE symbol and BSE code, and matching text to them
    stories.py   grouping near-identical headlines into one story, and the rule-based label
    store.py     Supabase reads and writes (service-role key, like app/briefs.py)
    pipeline.py  one run of the whole thing, and when runs happen

Schema: database/migration_newsflow.sql. The browser reads stories through the
news_feed() RPC, which is scoped to the caller's coverage by cc_coverage's RLS.
"""
