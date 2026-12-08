-- Guardar fruta por unidades o por cajas, además de kilos y calibres.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.fruit_types
  DROP CONSTRAINT IF EXISTS fruit_types_storage_mode_check;

ALTER TABLE public.fruit_types
  ADD CONSTRAINT fruit_types_storage_mode_check
  CHECK (storage_mode IN ('calibers', 'kilos', 'units', 'boxes'));

COMMENT ON COLUMN public.fruit_types.storage_mode IS
  'calibers | kilos | units | boxes. Solo calibers usa períodos de calibres.';

CREATE OR REPLACE FUNCTION public.fruit_lots_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.associates a
    WHERE a.id = NEW.associate_id
      AND a.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El asociado no pertenece a esta organización.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.fruit_types t
    WHERE t.id = NEW.fruit_type_id
      AND t.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'La fruta no pertenece a esta organización.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.fruit_stock_lines s
    JOIN public.fruit_types t ON t.id = NEW.fruit_type_id
    WHERE s.lot_id = NEW.id
      AND s.caliber_id IS NOT NULL
      AND t.storage_mode <> 'calibers'
  ) THEN
    RAISE EXCEPTION 'Un lote clasificado no puede pasar a una fruta que no se clasifica por calibres.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.fruit_stock_lines s
    JOIN public.calibers c ON c.id = s.caliber_id AND c.client_id = s.client_id
    JOIN public.caliber_periods p ON p.id = c.period_id AND p.client_id = c.client_id
    WHERE s.lot_id = NEW.id
      AND s.caliber_id IS NOT NULL
      AND p.fruit_type_id <> NEW.fruit_type_id
  ) THEN
    RAISE EXCEPTION 'Los calibres del lote no corresponden a esa fruta.';
  END IF;

  RETURN NEW;
END;
$$;
