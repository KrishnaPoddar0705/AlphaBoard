-- Learn: one cached industry-anatomy / cost-teardown map per listed symbol.
-- Written by the backend (app/learn/api.py) with the caller's own token, so RLS
-- below is what lets it in. Maps are public research, shared by every signed-in user.
CREATE TABLE IF NOT EXISTS public.learn_maps (
  symbol      text PRIMARY KEY,
  query       text,
  map         jsonb NOT NULL,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.learn_maps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS learn_maps_read ON public.learn_maps;
CREATE POLICY learn_maps_read ON public.learn_maps FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS learn_maps_insert ON public.learn_maps;
CREATE POLICY learn_maps_insert ON public.learn_maps FOR INSERT TO authenticated WITH CHECK (true);

DROP POLICY IF EXISTS learn_maps_update ON public.learn_maps;
CREATE POLICY learn_maps_update ON public.learn_maps FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
