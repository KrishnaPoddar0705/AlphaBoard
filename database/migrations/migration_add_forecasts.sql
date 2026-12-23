-- Forecast: management promise audit, sealed next-quarter forecasts, automatic scoring.
-- Written and read only by the backend (app/forecast) with a service-role key. There are
-- no client policies on purpose: a signed-in user must not be able to insert a forecast,
-- and the public teaser is trimmed on the server. Safe to run twice.

-- What the model extracted from one source document. A cache; it can be rebuilt.
CREATE TABLE IF NOT EXISTS public.pf_documents (
  symbol      text NOT NULL,
  doc_id      text NOT NULL,
  reader      text NOT NULL,               -- reader version + model that produced it
  meta        jsonb NOT NULL,
  claims      jsonb NOT NULL,
  rejected    jsonb NOT NULL DEFAULT '[]'::jsonb,
  evidence    jsonb NOT NULL DEFAULT '{}'::jsonb,   -- promise id -> evidence, or null when nothing was found
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (symbol, doc_id)
);

CREATE TABLE IF NOT EXISTS public.pf_reports (
  symbol        text PRIMARY KEY,
  name          text NOT NULL,
  report        jsonb NOT NULL,
  next_date     date,
  date_status   text,
  next_quarter  text,
  generated_at  timestamptz NOT NULL DEFAULT now()
);

-- Sealed forecasts. Append-only: see the triggers below.
CREATE TABLE IF NOT EXISTS public.pf_forecasts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  symbol     text NOT NULL,
  name       text NOT NULL,
  quarter    text NOT NULL CHECK (quarter ~ '^(Mar|Jun|Sep|Dec) \d{4}$'),
  payload    jsonb NOT NULL,
  canonical  text NOT NULL,                -- the exact text that was hashed
  sha256     text NOT NULL UNIQUE,
  sealed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pf_forecasts_symbol_quarter ON public.pf_forecasts (symbol, quarter, sealed_at DESC);

CREATE TABLE IF NOT EXISTS public.pf_outcomes (
  forecast_id  uuid PRIMARY KEY REFERENCES public.pf_forecasts (id) ON DELETE RESTRICT,
  symbol       text NOT NULL,
  quarter      text NOT NULL,
  filed_at     timestamptz NOT NULL,
  result       jsonb NOT NULL,
  scored_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (symbol, quarter)                 -- one scored forecast per company per quarter
);

-- The database sets the seal time and checks the hash, so neither rests on the app.
CREATE OR REPLACE FUNCTION public.pf_seal() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.sealed_at := now();
  IF NEW.sha256 IS DISTINCT FROM encode(sha256(convert_to(NEW.canonical, 'UTF8')), 'hex') THEN
    RAISE EXCEPTION 'sha256 does not match the sealed text';
  END IF;
  IF NEW.canonical::jsonb IS DISTINCT FROM NEW.payload THEN
    RAISE EXCEPTION 'payload does not match the sealed text';
  END IF;
  IF EXISTS (SELECT 1 FROM public.pf_outcomes o WHERE o.symbol = NEW.symbol AND o.quarter = NEW.quarter) THEN
    RAISE EXCEPTION 'results for % % are already out', NEW.symbol, NEW.quarter;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.pf_score() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE f public.pf_forecasts%ROWTYPE;
BEGIN
  NEW.scored_at := now();
  SELECT * INTO f FROM public.pf_forecasts WHERE id = NEW.forecast_id;
  IF f.symbol IS DISTINCT FROM NEW.symbol OR f.quarter IS DISTINCT FROM NEW.quarter THEN
    RAISE EXCEPTION 'outcome does not match its forecast';
  END IF;
  IF f.sealed_at >= NEW.filed_at THEN
    RAISE EXCEPTION 'forecast was sealed after the results were filed';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.pf_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;

DROP TRIGGER IF EXISTS pf_seal ON public.pf_forecasts;
CREATE TRIGGER pf_seal BEFORE INSERT ON public.pf_forecasts FOR EACH ROW EXECUTE FUNCTION public.pf_seal();
DROP TRIGGER IF EXISTS pf_score ON public.pf_outcomes;
CREATE TRIGGER pf_score BEFORE INSERT ON public.pf_outcomes FOR EACH ROW EXECUTE FUNCTION public.pf_score();

-- Triggers fire for the service role too, which bypasses RLS.
DROP TRIGGER IF EXISTS pf_forecasts_immutable ON public.pf_forecasts;
CREATE TRIGGER pf_forecasts_immutable BEFORE UPDATE OR DELETE ON public.pf_forecasts
  FOR EACH ROW EXECUTE FUNCTION public.pf_immutable();
DROP TRIGGER IF EXISTS pf_outcomes_immutable ON public.pf_outcomes;
CREATE TRIGGER pf_outcomes_immutable BEFORE UPDATE OR DELETE ON public.pf_outcomes
  FOR EACH ROW EXECUTE FUNCTION public.pf_immutable();
DROP TRIGGER IF EXISTS pf_forecasts_no_truncate ON public.pf_forecasts;
CREATE TRIGGER pf_forecasts_no_truncate BEFORE TRUNCATE ON public.pf_forecasts
  FOR EACH STATEMENT EXECUTE FUNCTION public.pf_immutable();
DROP TRIGGER IF EXISTS pf_outcomes_no_truncate ON public.pf_outcomes;
CREATE TRIGGER pf_outcomes_no_truncate BEFORE TRUNCATE ON public.pf_outcomes
  FOR EACH STATEMENT EXECUTE FUNCTION public.pf_immutable();

ALTER TABLE public.pf_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pf_reports   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pf_forecasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pf_outcomes  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.pf_documents, public.pf_reports, public.pf_forecasts, public.pf_outcomes FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.pf_documents, public.pf_reports TO service_role;
GRANT SELECT, INSERT ON public.pf_forecasts, public.pf_outcomes TO service_role;
