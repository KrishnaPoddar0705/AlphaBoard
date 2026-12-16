-- ============================================================================
-- Command Center: Forensics reports (one per covered stock)
-- ============================================================================
--
-- The Forensics view lists every active cc_coverage row. A stock with no row here
-- shows an empty report and a "Run Forensics" button; running it writes (or replaces)
-- this row. The backend (app/forensics/api.py) writes with the CALLER's access token,
-- so these policies are the only gate: you can read and run forensics on exactly the
-- coverage you can see.
--
-- The EXISTS sub-select on cc_coverage is itself filtered by cc_coverage's RLS for the
-- caller, which is what scopes reports to their desk / team / solo coverage.
--
-- report JSONB holds the whole engine output: every check's inputs, formula, value,
-- status, severity, confidence and source links, the patterns, score and narrative.
--
-- Safe to run more than once.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.cc_forensic_reports (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    coverage_id      UUID        NOT NULL UNIQUE REFERENCES public.cc_coverage(id) ON DELETE CASCADE,
    organization_id  UUID        REFERENCES public.organizations(id) ON DELETE CASCADE,
    ticker           TEXT        NOT NULL,
    status           TEXT        NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ready', 'failed')),
    risk_score       INTEGER,
    risk_band        TEXT,
    -- {CRITICAL, RED, AMBER, GREEN, NOT_TESTABLE, NOT_APPLICABLE}
    counts           JSONB       NOT NULL DEFAULT '{}'::jsonb,
    report           JSONB,
    error            TEXT,
    engine_version   TEXT,
    run_by           UUID        REFERENCES public.profiles(id) ON DELETE SET NULL,
    started_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at      TIMESTAMPTZ,
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cc_forensic_reports_org ON public.cc_forensic_reports (organization_id);

ALTER TABLE public.cc_forensic_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cc_forensic_reports FROM PUBLIC, anon;
-- Supabase's default privileges grant authenticated everything; keep only what the policies cover.
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.cc_forensic_reports FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON public.cc_forensic_reports TO authenticated;
GRANT ALL ON public.cc_forensic_reports TO service_role;

DROP POLICY IF EXISTS cc_forensic_reports_select ON public.cc_forensic_reports;
CREATE POLICY cc_forensic_reports_select ON public.cc_forensic_reports
    FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.cc_coverage c WHERE c.id = coverage_id));

DROP POLICY IF EXISTS cc_forensic_reports_insert ON public.cc_forensic_reports;
CREATE POLICY cc_forensic_reports_insert ON public.cc_forensic_reports
    FOR INSERT TO authenticated
    WITH CHECK (EXISTS (SELECT 1 FROM public.cc_coverage c
                        WHERE c.id = coverage_id
                          AND c.organization_id IS NOT DISTINCT FROM cc_forensic_reports.organization_id));

DROP POLICY IF EXISTS cc_forensic_reports_update ON public.cc_forensic_reports;
CREATE POLICY cc_forensic_reports_update ON public.cc_forensic_reports
    FOR UPDATE TO authenticated
    USING (EXISTS (SELECT 1 FROM public.cc_coverage c WHERE c.id = coverage_id))
    WITH CHECK (EXISTS (SELECT 1 FROM public.cc_coverage c
                        WHERE c.id = coverage_id
                          AND c.organization_id IS NOT DISTINCT FROM cc_forensic_reports.organization_id));

COMMENT ON TABLE public.cc_forensic_reports IS
    'Forensic financial screening report per covered stock (Command Center > Forensics). Written by the backend with the caller''s token.';

COMMIT;

-- ============================================================================
-- Verify
-- ============================================================================
-- SELECT ticker, status, risk_score, counts, finished_at FROM public.cc_forensic_reports ORDER BY updated_at DESC LIMIT 10;
-- ============================================================================
