-- Quién y cuándo creó o modificó cada registro de la asociación.
-- Los catálogos nacionales no se tocan. Solo puede aplicarse en fruticultores_llano_bonito.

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

CREATE OR REPLACE FUNCTION public.stamp_record_audit()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  actor uuid;
  raw text;
  patch jsonb := '{}'::jsonb;
  current_row jsonb;
BEGIN
  raw := NULLIF(current_setting('app.user_id', true), '');
  IF raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
    actor := raw::uuid;
  END IF;

  current_row := to_jsonb(NEW);

  IF TG_OP = 'INSERT' THEN
    IF current_row ? 'created_at' AND current_row->>'created_at' IS NULL THEN
      patch := patch || jsonb_build_object('created_at', now());
    END IF;
    IF current_row ? 'updated_at' AND current_row->>'updated_at' IS NULL THEN
      patch := patch || jsonb_build_object('updated_at', now());
    END IF;
    IF actor IS NOT NULL AND current_row ? 'created_by_user_id' AND current_row->>'created_by_user_id' IS NULL THEN
      patch := patch || jsonb_build_object('created_by_user_id', actor);
    END IF;
    IF actor IS NOT NULL AND current_row ? 'updated_by_user_id' AND current_row->>'updated_by_user_id' IS NULL THEN
      patch := patch || jsonb_build_object('updated_by_user_id', actor);
    END IF;
    IF actor IS NOT NULL AND current_row ? 'created_by' AND NOT (current_row ? 'created_by_user_id') AND current_row->>'created_by' IS NULL THEN
      patch := patch || jsonb_build_object('created_by', actor);
    END IF;
    IF actor IS NOT NULL AND current_row ? 'updated_by' AND NOT (current_row ? 'updated_by_user_id') AND current_row->>'updated_by' IS NULL THEN
      patch := patch || jsonb_build_object('updated_by', actor);
    END IF;
  ELSE
    IF current_row ? 'updated_at' THEN
      patch := patch || jsonb_build_object('updated_at', now());
    END IF;
    IF actor IS NOT NULL AND current_row ? 'updated_by_user_id' THEN
      patch := patch || jsonb_build_object('updated_by_user_id', actor);
    END IF;
    IF actor IS NOT NULL AND current_row ? 'updated_by' AND NOT (current_row ? 'updated_by_user_id') THEN
      patch := patch || jsonb_build_object('updated_by', actor);
    END IF;
  END IF;

  IF patch = '{}'::jsonb THEN
    RETURN NEW;
  END IF;
  RETURN jsonb_populate_record(NEW, patch);
END;
$$;

COMMENT ON FUNCTION public.stamp_record_audit() IS
  'Anota la fecha y el usuario de la sesión en el alta y en cada modificación. El usuario sale de app.user_id.';

GRANT EXECUTE ON FUNCTION public.stamp_record_audit() TO wardi_app;

DO $$
DECLARE
  tbl text;
  tables text[] := ARRAY[
    'affiliation_fee_periods',
    'aguinaldo_statements',
    'app_contracts',
    'asset_categories',
    'asset_depreciation',
    'assets',
    'associate_affiliation_accounts',
    'associate_affiliation_movements',
    'associate_farm_avocado_varieties',
    'associate_farms',
    'associates',
    'association_expenses',
    'avocado_varieties',
    'calendar_activities',
    'caliber_periods',
    'calibers',
    'cold_rooms',
    'customer_billing_profiles',
    'customer_calibers',
    'customers',
    'expense_categories',
    'expenses',
    'farm_harvest_estimates',
    'farms',
    'fe_documents',
    'fe_settings',
    'fixed_payroll',
    'fixed_payroll_allocations',
    'fruit_caliber_reclass_lines',
    'fruit_caliber_reclasses',
    'fruit_credit_returns',
    'fruit_inventory_count_adjustments',
    'fruit_inventory_count_lines',
    'fruit_inventory_counts',
    'fruit_lot_boxes',
    'fruit_lots',
    'fruit_pick_list_lines',
    'fruit_pick_list_packs',
    'fruit_pick_lists',
    'fruit_sale_lines',
    'fruit_sale_returns',
    'fruit_sales',
    'fruit_selection_draft_lines',
    'fruit_selection_receipt_lines',
    'fruit_selection_receipts',
    'fruit_stock_lines',
    'fruit_types',
    'general_expense_allocations',
    'general_expenses',
    'harvest_estimate_periods',
    'harvest_estimates',
    'harvests',
    'job_positions',
    'labor_entries',
    'labor_entry_allocations',
    'labor_rates',
    'labor_types',
    'lot_avocado_varieties',
    'lot_harvests',
    'lots',
    'payroll_employee_rates',
    'payroll_nomina_contribution_rules',
    'payroll_nomina_extra_lines',
    'payroll_periods',
    'payroll_settings',
    'payroll_slip_deduction_lines',
    'payroll_slip_hour_lines',
    'payroll_slip_lot_allocations',
    'payroll_slip_segments',
    'payroll_slips',
    'products',
    'salary_amounts',
    'tax_brackets',
    'tax_configurations',
    'transport_guide_lines',
    'transport_guides',
    'transport_units',
    'vacation_taken',
    'worker_job_positions',
    'workers'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    IF to_regclass('public.' || tbl) IS NULL THEN
      CONTINUE;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'created_at'
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN created_at timestamptz', tbl);
    END IF;
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN created_at SET DEFAULT now()', tbl);

    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'updated_at'
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN updated_at timestamptz', tbl);
    END IF;
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN updated_at SET DEFAULT now()', tbl);

    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'created_by_user_id'
    ) AND NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'created_by'
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN created_by_user_id uuid', tbl);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'updated_by_user_id'
    ) AND NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'updated_by'
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN updated_by_user_id uuid', tbl);
    END IF;

    EXECUTE format('DROP TRIGGER IF EXISTS stamp_record_audit ON public.%I', tbl);
    EXECUTE format(
      'CREATE TRIGGER stamp_record_audit BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.stamp_record_audit()',
      tbl
    );
  END LOOP;
END $$;
