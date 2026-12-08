-- Planilla fija quincenal, salarios con vigencia, renta y vacaciones.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.workers
  ADD COLUMN IF NOT EXISTS hired_on date;

COMMENT ON COLUMN public.workers.hired_on IS
  'Fecha de ingreso. Sirve para acumular las vacaciones del trabajador fijo.';

CREATE TABLE IF NOT EXISTS public.salary_amounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id),
  worker_id uuid NOT NULL REFERENCES public.workers(id),
  valid_from date NOT NULL,
  valid_to date,
  monthly_amount numeric(14,2) NOT NULL,
  daily_rate numeric(14,4) NOT NULL,
  ordinary_hour numeric(14,4) NOT NULL,
  extra_hour numeric(14,4) NOT NULL,
  holiday_hour numeric(14,4) NOT NULL,
  holiday_extra_hour numeric(14,4) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by_user_id uuid,
  updated_by_user_id uuid,
  CONSTRAINT salary_amounts_period_check CHECK (valid_to IS NULL OR valid_from <= valid_to),
  CONSTRAINT salary_amounts_monthly_check CHECK (monthly_amount >= 0)
);

COMMENT ON TABLE public.salary_amounts IS
  'Salario mensual bruto del fijo, con vigencia sin traslapes. Las tarifas se derivan al guardar.';

CREATE INDEX IF NOT EXISTS salary_amounts_worker_idx
  ON public.salary_amounts (client_id, worker_id, valid_from);

INSERT INTO public.salary_amounts (
  client_id, worker_id, valid_from, monthly_amount,
  daily_rate, ordinary_hour, extra_hour, holiday_hour, holiday_extra_hour
)
SELECT
  w.client_id,
  w.id,
  w.created_at::date,
  w.pay_rate,
  round(w.pay_rate / 30, 4),
  round((w.pay_rate / 30) / 8, 4),
  round(((w.pay_rate / 30) / 8) * 1.5, 4),
  round(((w.pay_rate / 30) / 8) * 2, 4),
  round(((w.pay_rate / 30) / 8) * 3, 4)
FROM public.workers w
WHERE w.worker_type = 'fijo'
  AND w.pay_rate IS NOT NULL
  AND w.client_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.salary_amounts sa
    WHERE sa.client_id = w.client_id
      AND sa.worker_id = w.id
  );

CREATE TABLE IF NOT EXISTS public.tax_configurations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id),
  tax_year integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tax_configurations_year_check CHECK (tax_year BETWEEN 2000 AND 2100),
  CONSTRAINT tax_configurations_client_year_unique UNIQUE (client_id, tax_year)
);

CREATE TABLE IF NOT EXISTS public.tax_brackets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id),
  configuration_id uuid NOT NULL REFERENCES public.tax_configurations(id) ON DELETE CASCADE,
  from_amount numeric(14,2) NOT NULL,
  to_amount numeric(14,2),
  rate numeric(8,4) NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT tax_brackets_range_check CHECK (to_amount IS NULL OR to_amount > from_amount),
  CONSTRAINT tax_brackets_rate_check CHECK (rate >= 0 AND rate <= 100)
);

COMMENT ON TABLE public.tax_configurations IS
  'Tramos del impuesto sobre la renta de salarios, por año. Si no hay fila, se usa la tabla 2026.';

ALTER TABLE public.payroll_nomina_contribution_rules
  ADD COLUMN IF NOT EXISTS employee_sem_pct numeric(8,4),
  ADD COLUMN IF NOT EXISTS employee_ivm_pct numeric(8,4),
  ADD COLUMN IF NOT EXISTS employee_popular_pct numeric(8,4);

COMMENT ON COLUMN public.payroll_nomina_contribution_rules.employee_sem_pct IS
  'Seguro de maternidad y enfermedad, porcentaje del bruto.';
COMMENT ON COLUMN public.payroll_nomina_contribution_rules.employee_ivm_pct IS
  'Invalidez, vejez y muerte, porcentaje del bruto.';
COMMENT ON COLUMN public.payroll_nomina_contribution_rules.employee_popular_pct IS
  'Banco Popular, porcentaje del bruto.';

CREATE TABLE IF NOT EXISTS public.payroll_nomina_extra_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id),
  rule_id uuid NOT NULL REFERENCES public.payroll_nomina_contribution_rules(id) ON DELETE CASCADE,
  side text NOT NULL,
  name text NOT NULL,
  pct numeric(8,4) NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT payroll_nomina_extra_lines_side_check CHECK (side IN ('employee', 'employer')),
  CONSTRAINT payroll_nomina_extra_lines_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  CONSTRAINT payroll_nomina_extra_lines_pct_check CHECK (pct >= 0 AND pct <= 100)
);

ALTER TABLE public.payroll_slips
  ADD COLUMN IF NOT EXISTS base_amount numeric(14,2),
  ADD COLUMN IF NOT EXISTS bonus_amount numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS hours_amount numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS income_tax_amount numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS income_tax_adjustment numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS net_pay numeric(14,2),
  ADD COLUMN IF NOT EXISTS vacation_days numeric(10,2),
  ADD COLUMN IF NOT EXISTS vacation_amount numeric(14,2);

CREATE TABLE IF NOT EXISTS public.payroll_slip_segments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id),
  payroll_slip_id uuid NOT NULL REFERENCES public.payroll_slips(id) ON DELETE CASCADE,
  segment_from date NOT NULL,
  segment_to date NOT NULL,
  days integer NOT NULL,
  quincena_days integer NOT NULL,
  monthly_amount numeric(14,2) NOT NULL,
  amount numeric(14,2) NOT NULL,
  CONSTRAINT payroll_slip_segments_days_check CHECK (days > 0 AND quincena_days > 0)
);

CREATE TABLE IF NOT EXISTS public.payroll_slip_hour_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id),
  payroll_slip_id uuid NOT NULL REFERENCES public.payroll_slips(id) ON DELETE CASCADE,
  work_date date NOT NULL,
  day_kind text NOT NULL,
  extra_hours numeric(8,2) NOT NULL DEFAULT 0,
  ordinary_rate numeric(14,4) NOT NULL,
  surcharge_amount numeric(14,2) NOT NULL DEFAULT 0,
  extra_amount numeric(14,2) NOT NULL DEFAULT 0,
  display_factor numeric(4,1) NOT NULL,
  extra_factor numeric(4,1) NOT NULL,
  amount numeric(14,2) NOT NULL,
  CONSTRAINT payroll_slip_hour_lines_kind_check CHECK (day_kind IN ('normal', 'holiday', 'rest')),
  CONSTRAINT payroll_slip_hour_lines_date_unique UNIQUE (payroll_slip_id, work_date)
);

CREATE TABLE IF NOT EXISTS public.payroll_slip_deduction_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id),
  payroll_slip_id uuid NOT NULL REFERENCES public.payroll_slips(id) ON DELETE CASCADE,
  side text NOT NULL,
  name text NOT NULL,
  pct numeric(8,4) NOT NULL,
  amount numeric(14,2) NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT payroll_slip_deduction_lines_side_check CHECK (side IN ('employee', 'employer'))
);

CREATE TABLE IF NOT EXISTS public.vacation_taken (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id),
  worker_id uuid NOT NULL REFERENCES public.workers(id),
  taken_on date NOT NULL,
  days numeric(6,2) NOT NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by_user_id uuid,
  CONSTRAINT vacation_taken_days_check CHECK (days > 0)
);

COMMENT ON TABLE public.vacation_taken IS
  'Días de vacaciones disfrutados por un trabajador fijo.';

ALTER TABLE public.salary_amounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tax_configurations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tax_brackets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_nomina_extra_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_slip_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_slip_hour_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_slip_deduction_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vacation_taken ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'salary_amounts',
    'tax_configurations',
    'tax_brackets',
    'payroll_nomina_extra_lines',
    'payroll_slip_segments',
    'payroll_slip_hour_lines',
    'payroll_slip_deduction_lines',
    'vacation_taken'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS wardi_tenant_isolation ON public.%I', table_name);
    EXECUTE format(
      'CREATE POLICY wardi_tenant_isolation ON public.%I
         USING (
           client_id IS NOT NULL
           AND public.app_current_tenant_id() IS NOT NULL
           AND client_id = public.app_current_tenant_id()
         )
         WITH CHECK (
           client_id IS NOT NULL
           AND public.app_current_tenant_id() IS NOT NULL
           AND client_id = public.app_current_tenant_id()
         )',
      table_name
    );
    EXECUTE format(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO wardi_app',
      table_name
    );
  END LOOP;
END $$;
