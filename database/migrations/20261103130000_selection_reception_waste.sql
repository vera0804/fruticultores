-- En selección la tara sigue las cajas nuevas. La merma es la de la recepción,
-- repartida una sola vez. Los recibos ya guardados siguen cumpliendo la cuenta.
-- Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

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
      AND kilos = gross_kg - tare_kg - waste_kg
      AND kilos > 0
    )
  );

ALTER TABLE public.fruit_selection_draft_lines
  DROP CONSTRAINT IF EXISTS fruit_selection_draft_lines_pack_check;

ALTER TABLE public.fruit_selection_draft_lines
  ADD CONSTRAINT fruit_selection_draft_lines_pack_check CHECK (
    box_count >= 1
    AND gross_kg > 0
    AND tare_kg = round(box_count * 1.5, 2)
    AND waste_kg >= 0
    AND net_kg = gross_kg - tare_kg - waste_kg
    AND net_kg > 0
  );

COMMENT ON COLUMN public.fruit_selection_receipt_lines.tare_kg IS
  'Peso de las cajas nuevas de ese calibre: 1,5 kg por caja.';
COMMENT ON COLUMN public.fruit_selection_receipt_lines.waste_kg IS
  'Parte de la merma ya reconocida en la recepción. No se vuelve a calcular por las cajas nuevas.';
COMMENT ON COLUMN public.fruit_selection_receipt_lines.kilos IS
  'Kilos netos del calibre. La suma de los calibres es el neto del recibo de recepción.';
