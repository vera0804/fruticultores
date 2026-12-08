-- La merma de la recepción es 0,5 kg por caja, igual que el peso de la caja es 1,5 kg por caja.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

COMMENT ON COLUMN public.fruit_lots.waste_kg IS
  'Merma guardada al recibir por peso: 0,5 kg por cada caja.';

-- Recepciones ya guardadas con 0,5 kg fijos, todavía sin clasificar y en una sola existencia.
-- El neto baja (cajas - 1) x 0,5 kg para quedar en 2 kg de rebajo por caja.
UPDATE public.fruit_lots l
SET waste_kg = round(l.box_count * 0.5, 2),
    received_kg = round(l.received_kg - ((l.box_count - 1) * 0.5), 2),
    updated_at = now()
WHERE l.received_at IS NOT NULL
  AND l.gross_kg IS NOT NULL
  AND l.box_count > 1
  AND l.waste_kg = 0.50
  AND l.received_kg = round(l.gross_kg - (l.box_count * 1.5) - 0.5, 2)
  AND round(l.received_kg - ((l.box_count - 1) * 0.5), 2) > 0
  AND NOT EXISTS (
    SELECT 1
    FROM public.fruit_selection_receipts r
    WHERE r.lot_id = l.id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.fruit_stock_lines s
    WHERE s.lot_id = l.id
      AND s.caliber_id IS NOT NULL
  )
  AND (
    SELECT count(*)
    FROM public.fruit_stock_lines s
    WHERE s.lot_id = l.id
  ) = 1;

UPDATE public.fruit_stock_lines s
SET kilos = l.received_kg,
    updated_at = now()
FROM public.fruit_lots l
WHERE s.lot_id = l.id
  AND s.client_id = l.client_id
  AND s.caliber_id IS NULL
  AND l.received_at IS NOT NULL
  AND l.gross_kg IS NOT NULL
  AND l.waste_kg = round(l.box_count * 0.5, 2)
  AND l.received_kg = round(l.gross_kg - (l.box_count * 2.0), 2)
  AND s.kilos IS DISTINCT FROM l.received_kg;
