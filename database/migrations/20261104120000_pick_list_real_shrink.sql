-- Alistado: solo se rebajan 1,5 kg por caja. La merma real es
-- lo alistado menos el peso neto, y puede ser pérdida o ganancia.
-- Los alistados ya guardados conservan el 0,5 kg con el que se cerraron.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.fruit_pick_list_lines
  DROP CONSTRAINT IF EXISTS fruit_pick_list_lines_pack_check;

ALTER TABLE public.fruit_pick_list_lines
  ADD CONSTRAINT fruit_pick_list_lines_pack_check CHECK (
    box_count >= 1
    AND gross_kg > 0
    AND tare_kg = round(box_count * 1.5, 2)
    AND net_kg > 0
    AND book_kg > 0
    AND shrink_kg = book_kg - net_kg
    AND (
      (
        waste_kg = round(box_count * 0.5, 2)
        AND net_kg = gross_kg - tare_kg - waste_kg
        AND shrink_kg >= 0
      )
      OR (
        waste_kg = 0
        AND net_kg = gross_kg - tare_kg
      )
    )
  );

COMMENT ON TABLE public.fruit_pick_list_lines IS
  'Línea de alistado. Se aparta una parte del inventario; el resto sigue en su lugar. El peso neto resta 1,5 kg por caja y la merma real es lo apartado menos ese neto.';
