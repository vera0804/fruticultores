-- Marcas del reloj, jornadas y pago de horas del ocasional.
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

ALTER TABLE public.workers
  ADD COLUMN IF NOT EXISTS clock_user_id text;

ALTER TABLE public.workers
  DROP CONSTRAINT IF EXISTS workers_clock_user_id_check;

ALTER TABLE public.workers
  ADD CONSTRAINT workers_clock_user_id_check
  CHECK (
    clock_user_id IS NULL
    OR (
      char_length(btrim(clock_user_id)) BETWEEN 1 AND 40
      AND clock_user_id = btrim(clock_user_id)
    )
  );

CREATE UNIQUE INDEX IF NOT EXISTS uq_workers_clock_user
  ON public.workers (client_id, clock_user_id)
  WHERE clock_user_id IS NOT NULL;

COMMENT ON COLUMN public.workers.clock_user_id IS
  'ID de la persona en el reloj de marcas. Opcional hasta que el trabajador quede registrado en el dispositivo.';

ALTER TABLE public.labor_entries
  ADD COLUMN IF NOT EXISTS pay_kind text NOT NULL DEFAULT 'ordinaria';

ALTER TABLE public.labor_entries
  DROP CONSTRAINT IF EXISTS labor_entries_pay_kind_check;

ALTER TABLE public.labor_entries
  ADD CONSTRAINT labor_entries_pay_kind_check
  CHECK (pay_kind IN ('ordinaria', 'extra', 'feriado', 'extra_feriado'));

COMMENT ON COLUMN public.labor_entries.pay_kind IS
  'ordinaria, extra a 1,5, feriado a 2 o extra en feriado a 3. El monto sigue siendo horas por la tarifa aplicada.';

CREATE TABLE IF NOT EXISTS public.attendance_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  file_name text NOT NULL,
  file_sha256 text NOT NULL,
  period_from date,
  period_to date,
  observed_from date,
  observed_to date,
  status text NOT NULL DEFAULT 'abierto',
  punch_count integer NOT NULL DEFAULT 0,
  manual_punch_count integer NOT NULL DEFAULT 0,
  close_summary text,
  closed_at timestamptz,
  closed_by_user_id uuid,
  created_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_imports_file_name_check CHECK (char_length(btrim(file_name)) BETWEEN 1 AND 180),
  CONSTRAINT attendance_imports_sha_check CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT attendance_imports_status_check CHECK (status IN ('abierto', 'cerrado')),
  CONSTRAINT attendance_imports_punch_count_check CHECK (punch_count >= 0),
  CONSTRAINT attendance_imports_manual_count_check CHECK (manual_punch_count >= 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_imports_file
  ON public.attendance_imports (client_id, file_sha256);

CREATE TABLE IF NOT EXISTS public.attendance_punches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  device_user_id text NOT NULL,
  device_name text NOT NULL,
  punched_at timestamptz NOT NULL,
  punch_status text NOT NULL,
  method text,
  source text NOT NULL,
  ignored boolean NOT NULL DEFAULT false,
  ignore_reason text,
  created_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_punches_device_id_check CHECK (char_length(btrim(device_user_id)) BETWEEN 1 AND 40),
  CONSTRAINT attendance_punches_device_name_check CHECK (char_length(btrim(device_name)) BETWEEN 1 AND 80),
  CONSTRAINT attendance_punches_status_check CHECK (punch_status IN ('entrada', 'salida')),
  CONSTRAINT attendance_punches_source_check CHECK (source IN ('xml', 'manual'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_punches_mark
  ON public.attendance_punches (client_id, device_user_id, punched_at, punch_status);

CREATE INDEX IF NOT EXISTS idx_attendance_punches_client_time
  ON public.attendance_punches (client_id, punched_at);

CREATE TABLE IF NOT EXISTS public.attendance_import_punches (
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  import_id uuid NOT NULL REFERENCES public.attendance_imports(id) ON DELETE CASCADE,
  punch_id uuid NOT NULL REFERENCES public.attendance_punches(id) ON DELETE CASCADE,
  PRIMARY KEY (import_id, punch_id)
);

CREATE INDEX IF NOT EXISTS idx_attendance_import_punches_client
  ON public.attendance_import_punches (client_id, import_id);

CREATE TABLE IF NOT EXISTS public.attendance_import_people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  import_id uuid NOT NULL REFERENCES public.attendance_imports(id) ON DELETE CASCADE,
  device_user_id text NOT NULL,
  device_name text NOT NULL,
  worker_id uuid REFERENCES public.workers(id),
  hourly_rate numeric(14,2),
  CONSTRAINT attendance_import_people_device_check CHECK (char_length(btrim(device_user_id)) BETWEEN 1 AND 40),
  CONSTRAINT attendance_import_people_rate_check CHECK (hourly_rate IS NULL OR hourly_rate >= 0),
  UNIQUE (import_id, device_user_id)
);

CREATE TABLE IF NOT EXISTS public.attendance_days (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  import_id uuid NOT NULL REFERENCES public.attendance_imports(id) ON DELETE CASCADE,
  device_user_id text NOT NULL,
  worker_id uuid REFERENCES public.workers(id),
  work_date date NOT NULL,
  status text NOT NULL,
  review_reason text,
  resolution text,
  worked_minutes integer NOT NULL DEFAULT 0,
  ordinary_hours numeric(8,2) NOT NULL DEFAULT 0,
  extra_hours numeric(8,2) NOT NULL DEFAULT 0,
  holiday_hours numeric(8,2) NOT NULL DEFAULT 0,
  holiday_extra_hours numeric(8,2) NOT NULL DEFAULT 0,
  payroll_day_kind text,
  payroll_extra_hours numeric(8,2),
  amount numeric(14,2) NOT NULL DEFAULT 0,
  pairs jsonb NOT NULL DEFAULT '[]'::jsonb,
  CONSTRAINT attendance_days_status_check CHECK (
    status IN ('completa', 'revision', 'permiso', 'ausencia', 'sin_marca')
  ),
  CONSTRAINT attendance_days_resolution_check CHECK (
    resolution IS NULL OR resolution IN ('horas', 'permiso', 'ausencia')
  ),
  CONSTRAINT attendance_days_minutes_check CHECK (worked_minutes >= 0),
  UNIQUE (import_id, device_user_id, work_date)
);

CREATE INDEX IF NOT EXISTS idx_attendance_days_client_date
  ON public.attendance_days (client_id, work_date);

ALTER TABLE public.attendance_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_imports FORCE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_punches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_punches FORCE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_import_punches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_import_punches FORCE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_import_people ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_import_people FORCE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_days FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.attendance_imports;
CREATE POLICY wardi_tenant_isolation ON public.attendance_imports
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.attendance_punches;
CREATE POLICY wardi_tenant_isolation ON public.attendance_punches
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.attendance_import_punches;
CREATE POLICY wardi_tenant_isolation ON public.attendance_import_punches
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.attendance_import_people;
CREATE POLICY wardi_tenant_isolation ON public.attendance_import_people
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.attendance_days;
CREATE POLICY wardi_tenant_isolation ON public.attendance_days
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.attendance_imports TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.attendance_punches TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.attendance_import_punches TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.attendance_import_people TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.attendance_days TO wardi_app;
