-- Calendario de feriados de Costa Rica para el registro de labores.
-- Las fechas fijas se repiten cada año. Jueves Santo y Viernes Santo son del 2027.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wardi_app') THEN
    RAISE EXCEPTION 'Rol wardi_app no existe.';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  name text NOT NULL,
  month smallint NOT NULL,
  day smallint NOT NULL,
  year smallint,
  pay_kind text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT holidays_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  CONSTRAINT holidays_month_check CHECK (month BETWEEN 1 AND 12),
  CONSTRAINT holidays_day_check CHECK (
    day BETWEEN 1 AND 31
    AND day <= CASE month
      WHEN 2 THEN 29
      WHEN 4 THEN 30
      WHEN 6 THEN 30
      WHEN 9 THEN 30
      WHEN 11 THEN 30
      ELSE 31
    END
  ),
  CONSTRAINT holidays_year_check CHECK (year IS NULL OR year BETWEEN 2000 AND 2100),
  CONSTRAINT holidays_pay_kind_check CHECK (pay_kind IN ('obligatorio', 'no_obligatorio'))
);

COMMENT ON TABLE public.holidays IS
  'Feriados de Costa Rica. Sin año se repiten cada año. Con año, solo esa fecha.';
COMMENT ON COLUMN public.holidays.pay_kind IS
  'obligatorio o no_obligatorio, según el calendario de feriados de Costa Rica.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_holidays_recurring
  ON public.holidays (client_id, month, day)
  WHERE year IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_holidays_dated
  ON public.holidays (client_id, year, month, day)
  WHERE year IS NOT NULL;

ALTER TABLE public.holidays ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.holidays FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.holidays;
CREATE POLICY wardi_tenant_isolation ON public.holidays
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.holidays TO wardi_app;

INSERT INTO public.holidays (client_id, name, month, day, year, pay_kind)
SELECT c.id, v.name, v.month, v.day, v.year, v.pay_kind
FROM public.clients c
CROSS JOIN (
  VALUES
    ('Año Nuevo', 1::smallint, 1::smallint, NULL::smallint, 'obligatorio'),
    ('Jueves Santo', 3::smallint, 25::smallint, 2027::smallint, 'obligatorio'),
    ('Viernes Santo', 3::smallint, 26::smallint, 2027::smallint, 'obligatorio'),
    ('Día de Juan Santamaría', 4::smallint, 11::smallint, NULL::smallint, 'obligatorio'),
    ('Día del Trabajador', 5::smallint, 1::smallint, NULL::smallint, 'obligatorio'),
    ('Anexión del Partido de Nicoya', 7::smallint, 25::smallint, NULL::smallint, 'obligatorio'),
    ('Virgen de los Ángeles', 8::smallint, 2::smallint, NULL::smallint, 'no_obligatorio'),
    ('Día de la Madre', 8::smallint, 15::smallint, NULL::smallint, 'obligatorio'),
    ('Día de la Persona Negra y la Cultura Afrocostarricense', 8::smallint, 31::smallint, NULL::smallint, 'no_obligatorio'),
    ('Día de la Independencia', 9::smallint, 15::smallint, NULL::smallint, 'obligatorio'),
    ('Abolición del Ejército', 12::smallint, 1::smallint, NULL::smallint, 'no_obligatorio'),
    ('Navidad', 12::smallint, 25::smallint, NULL::smallint, 'obligatorio')
) AS v(name, month, day, year, pay_kind)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.holidays h
  WHERE h.client_id = c.id
    AND h.month = v.month
    AND h.day = v.day
    AND h.year IS NOT DISTINCT FROM v.year
);
