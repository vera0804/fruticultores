-- Un administrador puede sumar hasta 3 kg de ajuste a Roña Grande o Roña Pequeña.
-- Esos kilos quedan en el inventario. El recibido del recibo sigue siendo el de la recepción.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.fruit_selection_receipts
  ADD COLUMN IF NOT EXISTS adjustment_kg numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS adjustment_caliber_id uuid,
  ADD COLUMN IF NOT EXISTS adjustment_caliber_name text,
  ADD COLUMN IF NOT EXISTS adjustment_price_per_kg numeric(14,2);

ALTER TABLE public.fruit_selection_receipts
  DROP CONSTRAINT IF EXISTS fruit_selection_receipts_kilos_check;

ALTER TABLE public.fruit_selection_receipts
  ADD CONSTRAINT fruit_selection_receipts_kilos_check CHECK (
    received_kg > 0
    AND adjustment_kg >= 0
    AND adjustment_kg <= 3
    AND total_kilos = received_kg + adjustment_kg
    AND (
      (
        adjustment_kg = 0
        AND adjustment_caliber_id IS NULL
        AND adjustment_caliber_name IS NULL
        AND adjustment_price_per_kg IS NULL
      )
      OR (
        adjustment_kg > 0
        AND adjustment_caliber_id IS NOT NULL
        AND length(btrim(adjustment_caliber_name)) BETWEEN 1 AND 80
        AND adjustment_price_per_kg >= 0
      )
    )
  );

COMMENT ON COLUMN public.fruit_selection_receipts.adjustment_kg IS
  'Kilos de más, de 0 a 3, sumados a Roña Grande o Roña Pequeña al aprobar la selección.';
COMMENT ON COLUMN public.fruit_selection_receipts.received_kg IS
  'Kilos netos de la recepción, antes del ajuste. Sirve para devolver el lote si se anula la selección.';

CREATE OR REPLACE FUNCTION public.fruit_selection_receipts_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.fruit_lots l
    WHERE l.id = NEW.lot_id
      AND l.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El lote no pertenece a esta organización.';
  END IF;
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
  IF NEW.adjustment_caliber_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.calibers c
    WHERE c.id = NEW.adjustment_caliber_id
      AND c.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El calibre del ajuste no pertenece a esta organización.';
  END IF;
  RETURN NEW;
END;
$$;
