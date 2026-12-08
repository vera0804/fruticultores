-- El ajuste de hasta 3 kg se paga como roña, pero el inventario conserva
-- el peso neto de cada calibre. El recibo no explica de cuál salieron.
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
  ADD COLUMN IF NOT EXISTS adjustment_source_caliber_id uuid,
  ADD COLUMN IF NOT EXISTS adjustment_source_caliber_name text;

ALTER TABLE public.fruit_selection_receipts
  DROP CONSTRAINT IF EXISTS fruit_selection_receipts_kilos_check;

ALTER TABLE public.fruit_selection_receipts
  ADD CONSTRAINT fruit_selection_receipts_kilos_check CHECK (
    received_kg > 0
    AND adjustment_kg >= 0
    AND adjustment_kg <= 3
    AND (
      (
        adjustment_kg = 0
        AND total_kilos = received_kg
        AND adjustment_caliber_id IS NULL
        AND adjustment_caliber_name IS NULL
        AND adjustment_price_per_kg IS NULL
        AND adjustment_source_caliber_id IS NULL
        AND adjustment_source_caliber_name IS NULL
      )
      OR (
        adjustment_kg > 0
        AND total_kilos >= received_kg + adjustment_kg
        AND adjustment_caliber_id IS NOT NULL
        AND length(btrim(adjustment_caliber_name)) BETWEEN 1 AND 80
        AND adjustment_price_per_kg >= 0
        AND (
          (
            adjustment_source_caliber_id IS NULL
            AND adjustment_source_caliber_name IS NULL
          )
          OR (
            adjustment_source_caliber_id IS NOT NULL
            AND length(btrim(adjustment_source_caliber_name)) BETWEEN 1 AND 80
          )
        )
      )
    )
  );

ALTER TABLE public.fruit_selection_receipt_lines
  DROP CONSTRAINT IF EXISTS fruit_selection_receipt_lines_pack_check;

ALTER TABLE public.fruit_selection_receipt_lines
  ADD CONSTRAINT fruit_selection_receipt_lines_pack_check CHECK (
    box_count IS NULL
    OR (
      box_count >= 1
      AND gross_kg > 0
      AND tare_kg = round(box_count * 1.5, 2)
      AND waste_kg >= 0
      AND kilos > 0
    )
  );

COMMENT ON COLUMN public.fruit_selection_receipts.adjustment_kg IS
  'Kilos de más, de 0 a 3, pagados como Roña Grande o Roña Pequeña. No se suman otra vez al inventario.';
COMMENT ON COLUMN public.fruit_selection_receipts.adjustment_source_caliber_id IS
  'Calibre del que se descontaron los kilos de más para pagarlos como roña.';
COMMENT ON COLUMN public.fruit_selection_receipts.adjustment_source_caliber_name IS
  'Nombre del calibre del que salió el pago de roña. El recibo del asociado no lo muestra.';
COMMENT ON COLUMN public.fruit_selection_receipt_lines.kilos IS
  'Kilos que se pagan de ese calibre. En un ajuste pueden diferir del peso neto guardado en inventario.';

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
  IF NEW.adjustment_source_caliber_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.calibers c
    WHERE c.id = NEW.adjustment_source_caliber_id
      AND c.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El calibre de origen del ajuste no pertenece a esta organización.';
  END IF;
  RETURN NEW;
END;
$$;
