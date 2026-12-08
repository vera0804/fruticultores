-- Las labores nuevas son de la asociación, por horas y sin tipo de labor.
-- Los registros anteriores conservan su finca y su tipo.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.labor_entries
  ALTER COLUMN labor_type_id DROP NOT NULL;

ALTER TABLE public.labor_entries
  DROP CONSTRAINT IF EXISTS labor_entries_scope_chk;

ALTER TABLE public.labor_entries
  ADD CONSTRAINT labor_entries_scope_chk CHECK (
    (
      cost_scope = 'lot'
      AND lot_id IS NOT NULL
      AND farm_id IS NULL
    )
    OR (
      cost_scope = 'farm'
      AND farm_id IS NOT NULL
      AND lot_id IS NULL
    )
    OR (
      cost_scope = 'association'
      AND lot_id IS NULL
      AND farm_id IS NULL
    )
  );

COMMENT ON COLUMN public.labor_entries.cost_scope IS
  'lot | farm | association. association es la labor de ocasionales, por horas, sin finca.';
COMMENT ON COLUMN public.labor_entries.labor_type_id IS
  'Opcional. Las labores nuevas de ocasionales no usan tipo de labor.';
