-- Precio opcional del calibre, en colones por kilogramo.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.calibers
  ADD COLUMN IF NOT EXISTS price_per_kg numeric(12,2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'calibers_price_per_kg_check'
  ) THEN
    ALTER TABLE public.calibers
      ADD CONSTRAINT calibers_price_per_kg_check
      CHECK (price_per_kg IS NULL OR price_per_kg >= 0);
  END IF;
END $$;

COMMENT ON COLUMN public.calibers.price_per_kg IS
  'Precio de referencia en colones por kilogramo. Opcional.';
