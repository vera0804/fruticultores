-- Actividad económica del asociado para la factura electrónica de compra.
-- Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.associates
  ADD COLUMN IF NOT EXISTS economic_activity_code text,
  ADD COLUMN IF NOT EXISTS economic_activity_name text;

COMMENT ON COLUMN public.associates.economic_activity_code IS
  'Código de actividad económica del asociado. En facturación electrónica tiene 6 caracteres, por ejemplo 0122.9.';
COMMENT ON COLUMN public.associates.economic_activity_name IS
  'Nombre de la actividad económica del asociado.';
