-- Recupera las cajas rotuladas de recepciones que se movieron antes de existir
-- fruit_lot_boxes. Esas cajas no se crearon y la selección no podía marcarlas.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

INSERT INTO public.fruit_lot_boxes (client_id, lot_id, box_number, location_kind, cold_room_id)
SELECT l.client_id, l.id, n.box_number, 'boxes', NULL
FROM public.fruit_lots l
CROSS JOIN LATERAL generate_series(1, l.box_count) AS n(box_number)
WHERE l.received_at IS NOT NULL
  AND l.box_count >= 1
  AND NOT EXISTS (
    SELECT 1
    FROM public.fruit_lot_boxes b
    WHERE b.lot_id = l.id
      AND b.client_id = l.client_id
      AND b.box_number = n.box_number
  );
