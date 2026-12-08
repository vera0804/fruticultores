-- La merma real del alistado se guarda cuando la línea entrega
-- todo el lote y calibre. En un alistado parcial la merma queda en cero
-- y la diferencia sigue con la fruta que no se pesó.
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
    AND (
      (
        waste_kg = round(box_count * 0.5, 2)
        AND net_kg = gross_kg - tare_kg - waste_kg
        AND shrink_kg = book_kg - net_kg
        AND shrink_kg >= 0
      )
      OR (
        waste_kg = 0
        AND net_kg = gross_kg - tare_kg
        AND shrink_kg = 0
      )
      OR (
        waste_kg = 0
        AND net_kg = gross_kg - tare_kg
        AND shrink_kg = book_kg - net_kg
      )
    )
  );
