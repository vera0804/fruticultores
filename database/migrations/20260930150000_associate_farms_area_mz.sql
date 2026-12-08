-- Área de la finca del asociado también en manzanas.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.associate_farms
  ADD COLUMN IF NOT EXISTS area_mz numeric(12,4);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'associate_farms_area_mz_check'
  ) THEN
    ALTER TABLE public.associate_farms
      ADD CONSTRAINT associate_farms_area_mz_check
      CHECK (area_mz IS NULL OR area_mz >= 0);
  END IF;
END $$;

COMMENT ON COLUMN public.associate_farms.area_mz IS
  'Área total en manzanas. 1 manzana = 0,70 ha. Se guarda junto con area_ha.';

UPDATE public.associate_farms
SET area_mz = ROUND((area_ha / 0.70)::numeric, 4)
WHERE area_ha IS NOT NULL
  AND area_mz IS NULL;
