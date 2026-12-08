-- Períodos de calibres o calidades. Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.caliber_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  starts_on date NOT NULL,
  ends_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT caliber_periods_dates_check CHECK (ends_on IS NULL OR ends_on >= starts_on)
);

COMMENT ON TABLE public.caliber_periods IS
  'Vigencia de un catálogo de calibres o calidades. Las fechas no se superponen. Solo el período más reciente puede quedar sin vencimiento.';
COMMENT ON COLUMN public.caliber_periods.starts_on IS 'Primer día incluido del período.';
COMMENT ON COLUMN public.caliber_periods.ends_on IS 'Último día incluido. Nulo solo en el período actual.';

CREATE INDEX IF NOT EXISTS caliber_periods_client_id_idx
  ON public.caliber_periods (client_id, starts_on);

CREATE UNIQUE INDEX IF NOT EXISTS caliber_periods_one_open_per_client
  ON public.caliber_periods (client_id)
  WHERE ends_on IS NULL;

CREATE OR REPLACE FUNCTION public.caliber_periods_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  overlap_count integer;
BEGIN
  IF NEW.ends_on IS NOT NULL AND NEW.ends_on < NEW.starts_on THEN
    RAISE EXCEPTION 'La fecha de vencimiento no puede ser anterior a la fecha de inicio.';
  END IF;

  IF NEW.ends_on IS NULL AND EXISTS (
    SELECT 1
    FROM public.caliber_periods
    WHERE client_id = NEW.client_id
      AND ends_on IS NULL
      AND id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'Ya existe un período sin fecha de vencimiento.';
  END IF;

  SELECT COUNT(*) INTO overlap_count
  FROM public.caliber_periods
  WHERE client_id = NEW.client_id
    AND id <> NEW.id
    AND daterange(starts_on, COALESCE(ends_on, 'infinity'::date), '[]')
        && daterange(NEW.starts_on, COALESCE(NEW.ends_on, 'infinity'::date), '[]');

  IF overlap_count > 0 THEN
    RAISE EXCEPTION 'Las fechas se superponen con otro período.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS caliber_periods_guard ON public.caliber_periods;
CREATE TRIGGER caliber_periods_guard
  BEFORE INSERT OR UPDATE ON public.caliber_periods
  FOR EACH ROW
  EXECUTE FUNCTION public.caliber_periods_guard();

INSERT INTO public.caliber_periods (client_id, starts_on, ends_on)
SELECT DISTINCT c.client_id, DATE '2000-01-01', NULL::date
FROM public.calibers c
WHERE NOT EXISTS (
  SELECT 1 FROM public.caliber_periods p WHERE p.client_id = c.client_id
);

ALTER TABLE public.calibers
  ADD COLUMN IF NOT EXISTS period_id uuid REFERENCES public.caliber_periods(id);

UPDATE public.calibers c
SET period_id = p.id
FROM public.caliber_periods p
WHERE c.period_id IS NULL
  AND p.client_id = c.client_id
  AND p.ends_on IS NULL;

ALTER TABLE public.calibers
  ALTER COLUMN period_id SET NOT NULL;

DROP INDEX IF EXISTS public.uq_calibers_client_name;

CREATE UNIQUE INDEX IF NOT EXISTS uq_calibers_period_name
  ON public.calibers (period_id, lower(TRIM(BOTH FROM name)));

CREATE INDEX IF NOT EXISTS calibers_period_id_idx
  ON public.calibers (period_id);

COMMENT ON COLUMN public.calibers.period_id IS
  'Período de vigencia al que pertenece este calibre o calidad.';

CREATE OR REPLACE FUNCTION public.calibers_period_same_client()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.caliber_periods p
    WHERE p.id = NEW.period_id
      AND p.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El calibre no pertenece a un período de esta organización.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS calibers_period_same_client ON public.calibers;
CREATE TRIGGER calibers_period_same_client
  BEFORE INSERT OR UPDATE OF period_id, client_id ON public.calibers
  FOR EACH ROW
  EXECUTE FUNCTION public.calibers_period_same_client();

ALTER TABLE public.caliber_periods ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.caliber_periods;
CREATE POLICY wardi_tenant_isolation ON public.caliber_periods
  USING (
    client_id IS NOT NULL
    AND public.app_current_tenant_id() IS NOT NULL
    AND client_id = public.app_current_tenant_id()
  )
  WITH CHECK (
    client_id IS NOT NULL
    AND public.app_current_tenant_id() IS NOT NULL
    AND client_id = public.app_current_tenant_id()
  );

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wardi_app') THEN
    RAISE EXCEPTION 'Rol wardi_app no existe.';
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.caliber_periods TO wardi_app;
GRANT EXECUTE ON FUNCTION public.caliber_periods_guard() TO wardi_app;
GRANT EXECUTE ON FUNCTION public.calibers_period_same_client() TO wardi_app;
