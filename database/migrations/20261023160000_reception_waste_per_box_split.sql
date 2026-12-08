-- Completa el rebajo de 0,5 kg por caja en recepciones sin clasificar repartidas en varios lugares.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

DO $$
DECLARE
  rec record;
  delta numeric(14,2);
  line_id uuid;
BEGIN
  FOR rec IN
    SELECT l.id, l.client_id, l.box_count
    FROM public.fruit_lots l
    WHERE l.received_at IS NOT NULL
      AND l.gross_kg IS NOT NULL
      AND l.box_count > 1
      AND l.waste_kg = 0.50
      AND l.received_kg = round(l.gross_kg - (l.box_count * 1.5) - 0.5, 2)
      AND round(l.received_kg - ((l.box_count - 1) * 0.5), 2) > 0
      AND NOT EXISTS (
        SELECT 1 FROM public.fruit_selection_receipts r WHERE r.lot_id = l.id
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.fruit_stock_lines s
        WHERE s.lot_id = l.id
          AND s.caliber_id IS NOT NULL
      )
  LOOP
    delta := round((rec.box_count - 1) * 0.5, 2);

    SELECT s.id
    INTO line_id
    FROM public.fruit_stock_lines s
    WHERE s.lot_id = rec.id
      AND s.client_id = rec.client_id
      AND s.caliber_id IS NULL
      AND s.kilos - delta > 0
    ORDER BY s.kilos DESC, s.id
    LIMIT 1;

    IF line_id IS NULL THEN
      RAISE EXCEPTION 'No se pudo rebajar la merma por caja sin dejar un lugar en cero.';
    END IF;

    UPDATE public.fruit_stock_lines
    SET kilos = kilos - delta,
        updated_at = now()
    WHERE id = line_id
      AND client_id = rec.client_id;

    UPDATE public.fruit_lots
    SET waste_kg = round(box_count * 0.5, 2),
        received_kg = round(received_kg - delta, 2),
        updated_at = now()
    WHERE id = rec.id
      AND client_id = rec.client_id;
  END LOOP;
END $$;
