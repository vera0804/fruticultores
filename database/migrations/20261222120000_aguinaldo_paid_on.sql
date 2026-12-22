-- Fecha en que el aguinaldo se pagó. La previsión no es gasto; el pago sí.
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

ALTER TABLE public.aguinaldo_statements
  ADD COLUMN IF NOT EXISTS paid_on date;

COMMENT ON COLUMN public.aguinaldo_statements.paid_on IS
  'Día en que se pagó el aguinaldo. Vacío mientras sea solo una previsión.';

UPDATE public.aguinaldo_statements
SET paid_on = (updated_at AT TIME ZONE 'America/Costa_Rica')::date
WHERE status = 'pagado'
  AND paid_on IS NULL;
