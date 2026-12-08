-- Unidad de precio de cada fruta. Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.fruit_types
  ADD COLUMN IF NOT EXISTS price_unit text;

UPDATE public.fruit_types
SET price_unit = 'kg'
WHERE price_unit IS NULL;

ALTER TABLE public.fruit_types
  ALTER COLUMN price_unit SET DEFAULT 'kg';

ALTER TABLE public.fruit_types
  ALTER COLUMN price_unit SET NOT NULL;

ALTER TABLE public.fruit_types
  DROP CONSTRAINT IF EXISTS fruit_types_price_unit_check;

ALTER TABLE public.fruit_types
  ADD CONSTRAINT fruit_types_price_unit_check
  CHECK (price_unit IN ('kg', 'unit', 'box'));

ALTER TABLE public.fruit_types
  DROP CONSTRAINT IF EXISTS fruit_types_system_price_check;

ALTER TABLE public.fruit_types
  ADD CONSTRAINT fruit_types_system_price_check
  CHECK (is_system = false OR price_unit = 'kg');

COMMENT ON COLUMN public.fruit_types.price_unit IS
  'Base del precio: kg (kilogramo), unit (unidad) o box (caja). Aguacate queda en kg.';
