-- Área total de la empresa (farms) también en manzanas: 1 manzana = 0,70 ha.

ALTER TABLE public.farms
  ADD COLUMN IF NOT EXISTS area_mz numeric;

COMMENT ON COLUMN public.farms.area_mz IS
  'Área total de la empresa en manzanas costarricenses. 1 manzana = 0,70 hectáreas.';

UPDATE public.farms
SET area_mz = ROUND((area_ha / 0.70)::numeric, 4)
WHERE area_ha IS NOT NULL
  AND area_mz IS NULL;
