-- Área de fincas (lots) también en manzanas: 1 manzana = 0,70 ha.

ALTER TABLE public.lots
  ADD COLUMN IF NOT EXISTS area_mz numeric;

COMMENT ON COLUMN public.lots.area_mz IS
  'Área de la finca en manzanas costarricenses. 1 manzana = 0,70 hectáreas.';

UPDATE public.lots
SET area_mz = ROUND((area_ha / 0.70)::numeric, 4)
WHERE area_ha IS NOT NULL
  AND area_mz IS NULL;
