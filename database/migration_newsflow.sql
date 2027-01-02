-- ============================================================================
-- Newsflow: the latest news for every covered stock (Command Center > Newsflow)
-- ============================================================================
--
-- The backend job (backend/app/newsflow) gathers news from free sources every couple
-- of minutes, matches it to covered stocks, groups near-identical headlines into one
-- story and labels it (attention / interesting / general). It writes with a
-- service-role key; nobody else writes.
--
--   news_symbols   one row per covered ticker: names, NSE symbol, BSE code, match terms
--   news_stories   one row per story, with the tickers it is about and its label
--   news_items     every article seen, linked to its story (also the "seen before" list)
--
-- News is public information, so signed-in users may read every row. What a user SEES
-- is scoped by news_feed(): SECURITY INVOKER, it joins stories to cc_coverage, whose
-- RLS limits that to the caller's own desk (or, with no organization, their own rows).
--
-- news_stories is added to the supabase_realtime publication so an open Newsflow page
-- refreshes the moment a story arrives.
--
-- Safe to run more than once.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.news_symbols (
    ticker            TEXT PRIMARY KEY,
    name              TEXT,
    short_name        TEXT,
    nse_symbol        TEXT,
    bse_code          TEXT,
    aliases           TEXT[]      NOT NULL DEFAULT '{}',   -- names, matched in any case
    codes             TEXT[]      NOT NULL DEFAULT '{}',   -- acronyms / symbols, exact case
    source            TEXT,                                -- 'screener' | 'coverage'
    refreshed_at      TIMESTAMPTZ,
    last_searched_at  TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.news_stories (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title            TEXT        NOT NULL,
    summary          TEXT,
    url              TEXT        NOT NULL,      -- the first article seen
    publisher        TEXT,
    published_at     TIMESTAMPTZ NOT NULL,
    first_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    tickers          TEXT[]      NOT NULL DEFAULT '{}',   -- every covered ticker it is about
    primary_tickers  TEXT[]      NOT NULL DEFAULT '{}',   -- named in a headline
    tier             TEXT        NOT NULL DEFAULT 'general'
                                 CHECK (tier IN ('attention', 'interesting', 'general')),
    tier_reason      TEXT,
    tier_source      TEXT        NOT NULL DEFAULT 'rules',  -- 'rules' now; 'model' in Phase 3
    source_count     INTEGER     NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS news_stories_published ON public.news_stories (published_at DESC);
CREATE INDEX IF NOT EXISTS news_stories_tickers ON public.news_stories USING GIN (tickers);

CREATE TABLE IF NOT EXISTS public.news_items (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    url_hash      TEXT        NOT NULL UNIQUE,     -- sha1 of the URL
    url           TEXT        NOT NULL,
    title         TEXT        NOT NULL,
    summary       TEXT,
    publisher     TEXT,
    kind          TEXT        NOT NULL,            -- 'google' | 'publisher' (Phase 2: 'nse', 'bse')
    published_at  TIMESTAMPTZ,
    fetched_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    story_id      UUID        REFERENCES public.news_stories(id) ON DELETE CASCADE,
    tickers       TEXT[]      NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS news_items_story ON public.news_items (story_id);

-- The publisher's website host ("www.livemint.com") and the icon its homepage declares:
-- the card shows that icon, else the site's /favicon.ico, else the publisher's initials.
ALTER TABLE public.news_items ADD COLUMN IF NOT EXISTS publisher_site TEXT;
ALTER TABLE public.news_items ADD COLUMN IF NOT EXISTS publisher_icon TEXT;
-- Lets an article saved without a site borrow one from the same publisher's other articles.
CREATE INDEX IF NOT EXISTS news_items_publisher_site ON public.news_items (publisher)
    WHERE publisher_site IS NOT NULL;

-- ----------------------------------------------------------------------------
-- Access: read-only for signed-in users, written only by the service role.
-- ----------------------------------------------------------------------------
ALTER TABLE public.news_symbols ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.news_stories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.news_items   ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.news_symbols, public.news_stories, public.news_items FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.news_symbols, public.news_stories, public.news_items TO authenticated;
GRANT ALL ON public.news_symbols, public.news_stories, public.news_items TO service_role;

DROP POLICY IF EXISTS news_symbols_read ON public.news_symbols;
CREATE POLICY news_symbols_read ON public.news_symbols FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS news_stories_read ON public.news_stories;
CREATE POLICY news_stories_read ON public.news_stories FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS news_items_read ON public.news_items;
CREATE POLICY news_items_read ON public.news_items FOR SELECT TO authenticated USING (true);

-- ----------------------------------------------------------------------------
-- The feed: stories about the caller's active coverage, newest first, each with its
-- sources. Only the caller's own tickers are returned on each story.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.news_feed(
    p_limit  INTEGER     DEFAULT 200,
    p_since  TIMESTAMPTZ DEFAULT now() - interval '7 days'
)
RETURNS TABLE (
    id               UUID,
    title            TEXT,
    summary          TEXT,
    url              TEXT,
    publisher        TEXT,
    published_at     TIMESTAMPTZ,
    first_seen_at    TIMESTAMPTZ,
    tier             TEXT,
    tier_reason      TEXT,
    source_count     INTEGER,
    tickers          TEXT[],
    primary_tickers  TEXT[],
    sources          JSONB
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $fn$
    WITH mine AS (
        SELECT array_agg(DISTINCT c.ticker) AS tickers
        FROM public.cc_coverage c            -- RLS: only the caller's desk / own rows
        WHERE c.is_active
    )
    SELECT s.id, s.title, s.summary, s.url, s.publisher, s.published_at, s.first_seen_at,
           s.tier, s.tier_reason, s.source_count,
           ARRAY(SELECT t FROM unnest(s.tickers) t WHERE t = ANY (mine.tickers) ORDER BY t),
           ARRAY(SELECT t FROM unnest(s.primary_tickers) t WHERE t = ANY (mine.tickers) ORDER BY t),
           -- An article saved without a site or icon borrows them from the same
           -- publisher's other articles.
           COALESCE((SELECT jsonb_agg(jsonb_build_object(
                                 'publisher', i.publisher,
                                 'site', COALESCE(i.publisher_site, o.publisher_site),
                                 'icon', COALESCE(i.publisher_icon, o.publisher_icon),
                                 'url', i.url, 'title', i.title, 'published_at', i.published_at)
                             ORDER BY i.published_at NULLS LAST)
                     FROM public.news_items i
                     LEFT JOIN LATERAL (
                         SELECT x.publisher_site, x.publisher_icon FROM public.news_items x
                         WHERE x.publisher = i.publisher AND x.publisher_site IS NOT NULL
                         ORDER BY x.publisher_icon IS NULL, x.fetched_at DESC LIMIT 1
                     ) o ON i.publisher_site IS NULL OR i.publisher_icon IS NULL
                     WHERE i.story_id = s.id), '[]'::jsonb)
    FROM public.news_stories s, mine
    WHERE s.tickers && mine.tickers
      AND s.published_at >= p_since
    ORDER BY s.published_at DESC
    LIMIT LEAST(GREATEST(p_limit, 1), 500);
$fn$;

REVOKE ALL ON FUNCTION public.news_feed(INTEGER, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.news_feed(INTEGER, TIMESTAMPTZ) TO authenticated;

-- Live updates for the open Newsflow page.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
       AND NOT EXISTS (SELECT 1 FROM pg_publication_tables
                       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'news_stories') THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.news_stories;
    END IF;
END $$;

COMMENT ON TABLE public.news_stories IS
    'Newsflow stories about covered stocks, written by the backend job (app/newsflow). Read through news_feed().';

COMMIT;

-- ============================================================================
-- Verify
-- ============================================================================
-- SELECT ticker, name, nse_symbol, bse_code, aliases, codes, last_searched_at FROM public.news_symbols ORDER BY ticker;
-- SELECT tier, tier_reason, tickers, title, published_at FROM public.news_stories ORDER BY published_at DESC LIMIT 20;
-- SELECT * FROM public.news_feed(20);   -- as a signed-in user
-- ============================================================================
