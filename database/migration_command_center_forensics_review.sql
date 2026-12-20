-- ============================================================================
-- Command Center: Forensics review -- flag flashcards and the run history
-- ============================================================================
--
-- Needs migration_command_center_forensics.sql first.
--
-- 1. cc_forensic_runs: every finished report, kept. cc_forensic_reports holds one row
--    per covered stock and a re-run overwrites it; a trigger copies each finished
--    report here, so the stock's Coverage page can list every run by its date.
--    Written only by the trigger (SECURITY DEFINER); clients can only read.
--
-- 2. cc_forensic_flag_reviews: an analyst's acknowledgement of one flag from one run,
--    with their comment and the cc_events row (the stock's log) it was written to.
--    One per (stock, run, check).
--
-- Both tables are scoped like the reports: an EXISTS on cc_coverage, itself filtered
-- by cc_coverage's RLS, so you see exactly the coverage you can see.
--
-- Safe to run more than once.
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. cc_forensic_runs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cc_forensic_runs (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    coverage_id      UUID        NOT NULL REFERENCES public.cc_coverage(id) ON DELETE CASCADE,
    organization_id  UUID        REFERENCES public.organizations(id) ON DELETE CASCADE,
    ticker           TEXT        NOT NULL,
    risk_score       INTEGER,
    risk_band        TEXT,
    counts           JSONB       NOT NULL DEFAULT '{}'::jsonb,
    report           JSONB       NOT NULL,
    engine_version   TEXT,
    run_by           UUID        REFERENCES public.profiles(id) ON DELETE SET NULL,
    started_at       TIMESTAMPTZ,
    finished_at      TIMESTAMPTZ NOT NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (coverage_id, finished_at)
);

CREATE INDEX IF NOT EXISTS cc_forensic_runs_coverage ON public.cc_forensic_runs (coverage_id, finished_at DESC);

ALTER TABLE public.cc_forensic_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cc_forensic_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.cc_forensic_runs TO authenticated;
GRANT ALL ON public.cc_forensic_runs TO service_role;

DROP POLICY IF EXISTS cc_forensic_runs_select ON public.cc_forensic_runs;
CREATE POLICY cc_forensic_runs_select ON public.cc_forensic_runs
    FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.cc_coverage c WHERE c.id = coverage_id));

-- Copies a report the moment it turns ready. finished_at is the run's identity: the same
-- report saved twice is one run, a re-run is a new one.
CREATE OR REPLACE FUNCTION public.cc_forensic_archive_run()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.status = 'ready' AND NEW.finished_at IS NOT NULL AND NEW.report IS NOT NULL
       AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'ready'
            OR OLD.finished_at IS DISTINCT FROM NEW.finished_at) THEN
        INSERT INTO public.cc_forensic_runs
            (coverage_id, organization_id, ticker, risk_score, risk_band, counts, report,
             engine_version, run_by, started_at, finished_at)
        VALUES
            (NEW.coverage_id, NEW.organization_id, NEW.ticker, NEW.risk_score, NEW.risk_band,
             NEW.counts, NEW.report, NEW.engine_version, NEW.run_by, NEW.started_at, NEW.finished_at)
        ON CONFLICT (coverage_id, finished_at) DO NOTHING;
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.cc_forensic_archive_run() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS cc_forensic_reports_archive ON public.cc_forensic_reports;
CREATE TRIGGER cc_forensic_reports_archive
    AFTER INSERT OR UPDATE ON public.cc_forensic_reports
    FOR EACH ROW EXECUTE FUNCTION public.cc_forensic_archive_run();

-- Reports finished before this migration become each stock's first run.
INSERT INTO public.cc_forensic_runs
    (coverage_id, organization_id, ticker, risk_score, risk_band, counts, report,
     engine_version, run_by, started_at, finished_at)
SELECT coverage_id, organization_id, ticker, risk_score, risk_band, counts, report,
       engine_version, run_by, started_at, finished_at
FROM public.cc_forensic_reports
WHERE status = 'ready' AND finished_at IS NOT NULL AND report IS NOT NULL
ON CONFLICT (coverage_id, finished_at) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. cc_forensic_flag_reviews
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cc_forensic_flag_reviews (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    coverage_id      UUID        NOT NULL REFERENCES public.cc_coverage(id) ON DELETE CASCADE,
    -- The run the flag came from (cc_forensic_runs.finished_at for this stock).
    run_finished_at  TIMESTAMPTZ NOT NULL,
    check_id         TEXT        NOT NULL CHECK (btrim(check_id) <> ''),
    check_name       TEXT        NOT NULL,
    check_status     TEXT        NOT NULL CHECK (check_status IN ('CRITICAL', 'RED', 'AMBER')),
    comment          TEXT,
    -- The log entry the acknowledgement wrote. Kept if the entry is deleted.
    event_id         UUID        REFERENCES public.cc_events(id) ON DELETE SET NULL,
    reviewed_by      UUID        NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
    reviewed_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (coverage_id, run_finished_at, check_id)
);

CREATE INDEX IF NOT EXISTS cc_forensic_flag_reviews_run
    ON public.cc_forensic_flag_reviews (coverage_id, run_finished_at);

ALTER TABLE public.cc_forensic_flag_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cc_forensic_flag_reviews FROM PUBLIC, anon;
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.cc_forensic_flag_reviews FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON public.cc_forensic_flag_reviews TO authenticated;
GRANT ALL ON public.cc_forensic_flag_reviews TO service_role;

DROP POLICY IF EXISTS cc_forensic_flag_reviews_select ON public.cc_forensic_flag_reviews;
CREATE POLICY cc_forensic_flag_reviews_select ON public.cc_forensic_flag_reviews
    FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.cc_coverage c WHERE c.id = coverage_id));

DROP POLICY IF EXISTS cc_forensic_flag_reviews_insert ON public.cc_forensic_flag_reviews;
CREATE POLICY cc_forensic_flag_reviews_insert ON public.cc_forensic_flag_reviews
    FOR INSERT TO authenticated
    WITH CHECK (reviewed_by = auth.uid()
                AND EXISTS (SELECT 1 FROM public.cc_coverage c WHERE c.id = coverage_id));

-- Only the reviewer edits their own acknowledgement (e.g. to attach the log entry id).
DROP POLICY IF EXISTS cc_forensic_flag_reviews_update ON public.cc_forensic_flag_reviews;
CREATE POLICY cc_forensic_flag_reviews_update ON public.cc_forensic_flag_reviews
    FOR UPDATE TO authenticated
    USING (reviewed_by = auth.uid())
    WITH CHECK (reviewed_by = auth.uid()
                AND EXISTS (SELECT 1 FROM public.cc_coverage c WHERE c.id = coverage_id));

COMMENT ON TABLE public.cc_forensic_runs IS
    'Every finished forensic report, by run date. Filled by trigger from cc_forensic_reports.';
COMMENT ON TABLE public.cc_forensic_flag_reviews IS
    'An analyst''s acknowledgement and comment on one forensic flag from one run; event_id is the log entry it wrote.';

COMMIT;

-- ============================================================================
-- Verify
-- ============================================================================
-- SELECT ticker, finished_at, risk_score FROM public.cc_forensic_runs ORDER BY finished_at DESC LIMIT 10;
-- SELECT check_id, check_status, comment, reviewed_at FROM public.cc_forensic_flag_reviews ORDER BY reviewed_at DESC LIMIT 10;
-- ============================================================================
