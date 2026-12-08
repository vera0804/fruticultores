-- Periodos de estimación de cosecha y kilos opcionales por asociación, asociado y finca.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.harvest_estimate_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id),
  name text,
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  created_by_user_id uuid,
  updated_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT harvest_estimate_periods_dates_check CHECK (ends_on >= starts_on),
  CONSTRAINT harvest_estimate_periods_name_check CHECK (
    name IS NULL OR (length(btrim(name)) > 0 AND length(name) <= 120)
  )
);

COMMENT ON TABLE public.harvest_estimate_periods IS
  'Periodo de estimación de cosecha. Las fechas son inclusivas y no se superponen dentro de la organización.';
COMMENT ON COLUMN public.harvest_estimate_periods.name IS
  'Nombre opcional. Si está vacío, la pantalla muestra el rango de fechas.';
COMMENT ON COLUMN public.harvest_estimate_periods.starts_on IS 'Primer día incluido del periodo.';
COMMENT ON COLUMN public.harvest_estimate_periods.ends_on IS 'Último día incluido del periodo.';

CREATE INDEX IF NOT EXISTS harvest_estimate_periods_client_id_idx
  ON public.harvest_estimate_periods (client_id, starts_on);

CREATE TABLE IF NOT EXISTS public.harvest_estimates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id),
  period_id uuid NOT NULL REFERENCES public.harvest_estimate_periods(id) ON DELETE CASCADE,
  scope text NOT NULL,
  associate_id uuid REFERENCES public.associates(id) ON DELETE CASCADE,
  associate_farm_id uuid REFERENCES public.associate_farms(id) ON DELETE CASCADE,
  kilos numeric(14,2) NOT NULL,
  source text NOT NULL,
  created_by_user_id uuid,
  updated_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT harvest_estimates_scope_check CHECK (scope IN ('general', 'associate', 'farm')),
  CONSTRAINT harvest_estimates_source_check CHECK (source IN ('manual', 'calculated')),
  CONSTRAINT harvest_estimates_kilos_check CHECK (kilos >= 0),
  CONSTRAINT harvest_estimates_scope_refs_check CHECK (
    (
      scope = 'general'
      AND associate_id IS NULL
      AND associate_farm_id IS NULL
    )
    OR (
      scope = 'associate'
      AND associate_id IS NOT NULL
      AND associate_farm_id IS NULL
    )
    OR (
      scope = 'farm'
      AND associate_id IS NOT NULL
      AND associate_farm_id IS NOT NULL
    )
  ),
  CONSTRAINT harvest_estimates_farm_source_check CHECK (
    scope <> 'farm' OR source = 'manual'
  )
);

COMMENT ON TABLE public.harvest_estimates IS
  'Kilos estimados de un periodo. La ausencia de fila significa que ese nivel no se estimó. Cero es una estimación real.';
COMMENT ON COLUMN public.harvest_estimates.scope IS 'general | associate | farm';
COMMENT ON COLUMN public.harvest_estimates.source IS
  'manual cuando el usuario escribió el número. calculated cuando se sumó el nivel inferior.';
COMMENT ON COLUMN public.harvest_estimates.kilos IS 'Kilos estimados. Hasta 2 decimales.';

CREATE UNIQUE INDEX IF NOT EXISTS harvest_estimates_one_general_per_period
  ON public.harvest_estimates (period_id)
  WHERE scope = 'general';

CREATE UNIQUE INDEX IF NOT EXISTS harvest_estimates_one_associate_per_period
  ON public.harvest_estimates (period_id, associate_id)
  WHERE scope = 'associate';

CREATE UNIQUE INDEX IF NOT EXISTS harvest_estimates_one_farm_per_period
  ON public.harvest_estimates (period_id, associate_farm_id)
  WHERE scope = 'farm';

CREATE INDEX IF NOT EXISTS harvest_estimates_period_id_idx
  ON public.harvest_estimates (period_id);

CREATE INDEX IF NOT EXISTS harvest_estimates_associate_id_idx
  ON public.harvest_estimates (associate_id);

CREATE OR REPLACE FUNCTION public.harvest_estimate_periods_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  overlap_count integer;
BEGIN
  IF NEW.ends_on < NEW.starts_on THEN
    RAISE EXCEPTION 'La fecha final no puede ser anterior a la fecha inicial.';
  END IF;

  SELECT COUNT(*) INTO overlap_count
  FROM public.harvest_estimate_periods
  WHERE client_id = NEW.client_id
    AND id <> NEW.id
    AND daterange(starts_on, ends_on, '[]')
        && daterange(NEW.starts_on, NEW.ends_on, '[]');

  IF overlap_count > 0 THEN
    RAISE EXCEPTION 'Las fechas se superponen con otro período.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS harvest_estimate_periods_guard ON public.harvest_estimate_periods;
CREATE TRIGGER harvest_estimate_periods_guard
  BEFORE INSERT OR UPDATE OF starts_on, ends_on, client_id
  ON public.harvest_estimate_periods
  FOR EACH ROW
  EXECUTE FUNCTION public.harvest_estimate_periods_guard();

CREATE OR REPLACE FUNCTION public.harvest_estimates_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.harvest_estimate_periods p
    WHERE p.id = NEW.period_id
      AND p.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'La estimación no pertenece a un período de esta organización.';
  END IF;

  IF NEW.scope = 'associate' AND NOT EXISTS (
    SELECT 1
    FROM public.associates a
    WHERE a.id = NEW.associate_id
      AND a.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El asociado no pertenece a esta organización.';
  END IF;

  IF NEW.scope = 'farm' AND NOT EXISTS (
    SELECT 1
    FROM public.associate_farms f
    JOIN public.associates a ON a.id = f.associate_id
    WHERE f.id = NEW.associate_farm_id
      AND f.associate_id = NEW.associate_id
      AND f.client_id = NEW.client_id
      AND a.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'La finca no pertenece a ese asociado.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS harvest_estimates_guard ON public.harvest_estimates;
CREATE TRIGGER harvest_estimates_guard
  BEFORE INSERT OR UPDATE OF period_id, client_id, scope, associate_id, associate_farm_id
  ON public.harvest_estimates
  FOR EACH ROW
  EXECUTE FUNCTION public.harvest_estimates_guard();

ALTER TABLE public.harvest_estimate_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.harvest_estimates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.harvest_estimate_periods;
CREATE POLICY wardi_tenant_isolation ON public.harvest_estimate_periods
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.harvest_estimates;
CREATE POLICY wardi_tenant_isolation ON public.harvest_estimates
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.harvest_estimate_periods TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.harvest_estimates TO wardi_app;
GRANT EXECUTE ON FUNCTION public.harvest_estimate_periods_guard() TO wardi_app;
GRANT EXECUTE ON FUNCTION public.harvest_estimates_guard() TO wardi_app;
