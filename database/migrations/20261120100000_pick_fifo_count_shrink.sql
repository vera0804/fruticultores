-- La merma por menos existencia sale del lote más antiguo y no vuelve a alistarse.
-- El avance puede guardar esa merma antes del pesaje.
-- Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.fruit_pick_list_lines
  ADD COLUMN IF NOT EXISTS count_shrink_kg numeric(14,2) NOT NULL DEFAULT 0;

ALTER TABLE public.fruit_pick_list_lines
  DROP CONSTRAINT IF EXISTS fruit_pick_list_lines_count_shrink_check;

ALTER TABLE public.fruit_pick_list_lines
  ADD CONSTRAINT fruit_pick_list_lines_count_shrink_check
  CHECK (count_shrink_kg >= 0 AND count_shrink_kg <= book_kg);

ALTER TABLE public.fruit_pick_list_lines
  DROP CONSTRAINT IF EXISTS fruit_pick_list_lines_pack_check;

ALTER TABLE public.fruit_pick_list_lines
  ADD CONSTRAINT fruit_pick_list_lines_pack_check CHECK (
    (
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
    )
    OR (
      box_count = 0
      AND gross_kg = 0
      AND tare_kg = 0
      AND waste_kg = 0
      AND book_kg > 0
      AND net_kg > 0
      AND shrink_kg = book_kg - net_kg
    )
    OR (
      box_count = 0
      AND gross_kg = 0
      AND tare_kg = 0
      AND waste_kg = 0
      AND book_kg > 0
      AND net_kg = 0
      AND shrink_kg = book_kg
      AND count_shrink_kg = book_kg
    )
  );

ALTER TABLE public.fruit_pick_list_packs
  DROP CONSTRAINT IF EXISTS fruit_pick_list_packs_check;

ALTER TABLE public.fruit_pick_list_packs
  ADD CONSTRAINT fruit_pick_list_packs_check CHECK (
    customer_shrink_kg >= 0
    AND (ordered_net_kg IS NULL OR ordered_net_kg > 0)
    AND (
      (
        box_count >= 1
        AND gross_kg > 0
        AND tare_kg = round(box_count * 1.5, 2)
        AND net_kg = gross_kg - tare_kg - customer_shrink_kg
        AND net_kg > 0
        AND book_kg > 0
        AND shrink_kg = book_kg - gross_kg + tare_kg
      )
      OR (
        box_count = 0
        AND gross_kg = 0
        AND tare_kg = 0
        AND customer_shrink_kg = 0
        AND book_kg > 0
        AND shrink_kg >= 0
        AND shrink_kg <= book_kg
        AND net_kg = book_kg - shrink_kg
      )
    )
  );

COMMENT ON COLUMN public.fruit_pick_list_lines.count_shrink_kg IS
  'Kilos que no estaban en cámara. Salen del lote más antiguo como merma y no se entregan.';
