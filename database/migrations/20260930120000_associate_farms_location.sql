-- Nombre opcional y ubicación de las fincas del asociado.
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
  ADD COLUMN IF NOT EXISTS name text,
  ADD COLUMN IF NOT EXISTS province_id integer,
  ADD COLUMN IF NOT EXISTS canton_id integer,
  ADD COLUMN IF NOT EXISTS district_id integer,
  ADD COLUMN IF NOT EXISTS other_signs text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'associate_farms_province_id_fkey'
  ) THEN
    ALTER TABLE public.associate_farms
      ADD CONSTRAINT associate_farms_province_id_fkey
      FOREIGN KEY (province_id) REFERENCES public.provinces(id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'associate_farms_canton_id_fkey'
  ) THEN
    ALTER TABLE public.associate_farms
      ADD CONSTRAINT associate_farms_canton_id_fkey
      FOREIGN KEY (canton_id) REFERENCES public.cantons(id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'associate_farms_district_id_fkey'
  ) THEN
    ALTER TABLE public.associate_farms
      ADD CONSTRAINT associate_farms_district_id_fkey
      FOREIGN KEY (district_id) REFERENCES public.districts(id);
  END IF;
END $$;

COMMENT ON COLUMN public.associate_farms.name IS 'Nombre de la finca. Opcional.';
COMMENT ON COLUMN public.associate_farms.province_id IS 'Provincia de la finca. Opcional.';
COMMENT ON COLUMN public.associate_farms.canton_id IS 'Cantón de la finca. Opcional.';
COMMENT ON COLUMN public.associate_farms.district_id IS 'Distrito de la finca. Opcional.';
COMMENT ON COLUMN public.associate_farms.other_signs IS 'Otras señas de la finca. Opcional.';
