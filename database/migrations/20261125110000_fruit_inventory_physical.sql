-- El inventario guarda el peso de la fruta (bruto menos el peso de las cajas).
-- received_kg sigue siendo el neto del pago, ya descontada la merma prevista.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

COMMENT ON COLUMN public.fruit_lots.received_kg IS
  'Neto del pago al asociado. La suma de las existencias debe ser este valor más la merma prevista y, si hay recibo, los kilos de más aprobados.';

CREATE OR REPLACE FUNCTION public.fruit_stock_balance_check()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target uuid;
BEGIN
  IF TG_TABLE_NAME = 'fruit_lots' THEN
    target := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    target := OLD.lot_id;
  ELSE
    target := NEW.lot_id;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.fruit_lots WHERE id = target) THEN
    RETURN NULL;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.fruit_lots
    WHERE id = target
      AND voided_at IS NOT NULL
  ) THEN
    RETURN NULL;
  END IF;

  PERFORM 1
  FROM public.fruit_lots l
  WHERE l.id = target
    AND (
      l.received_kg
      + COALESCE(l.waste_kg, 0)
      + COALESCE((
          SELECT r.adjustment_kg
          FROM public.fruit_selection_receipts r
          WHERE r.lot_id = l.id
            AND r.client_id = l.client_id
            AND r.voided_at IS NULL
        ), 0)
    ) IS DISTINCT FROM COALESCE((
      SELECT SUM(s.kilos)
      FROM public.fruit_stock_lines s
      WHERE s.lot_id = l.id
        AND s.client_id = l.client_id
    ), 0);

  IF FOUND THEN
    RAISE EXCEPTION 'Los kilos del inventario deben sumar el peso de la fruta, sin la merma prevista del pago.';
  END IF;

  RETURN NULL;
END;
$$;

-- Lotes cuyo received_kg ya incluía la merma prevista (ajuste de selección)
-- vuelven al neto del pago. Una ganancia posterior de alistado se conserva.
UPDATE public.fruit_lots l
SET received_kg = r.received_kg
  + (l.received_kg - (r.received_kg + COALESCE(l.waste_kg, 0) + COALESCE(r.adjustment_kg, 0)))
FROM public.fruit_selection_receipts r
WHERE r.lot_id = l.id
  AND r.client_id = l.client_id
  AND r.voided_at IS NULL
  AND l.voided_at IS NULL
  AND l.client_id IS NOT NULL
  AND COALESCE(l.waste_kg, 0) > 0
  AND l.received_kg >= r.received_kg + COALESCE(l.waste_kg, 0) + COALESCE(r.adjustment_kg, 0);

-- La diferencia vuelve al inventario disponible si el lote no se ha alistado.
-- Si ya salió en un alistado, se suma a lo entregado o a la merma para no ofrecer fruta de más.
DO $$
DECLARE
  lot record;
  expected numeric;
  current_sum numeric;
  missing numeric;
  line_id uuid;
  already_picked boolean;
BEGIN
  FOR lot IN
    SELECT l.id, l.client_id
    FROM public.fruit_lots l
    WHERE l.voided_at IS NULL
      AND l.client_id IS NOT NULL
      AND COALESCE(l.waste_kg, 0) > 0
  LOOP
    SELECT
      l.received_kg
      + COALESCE(l.waste_kg, 0)
      + COALESCE((
          SELECT r.adjustment_kg
          FROM public.fruit_selection_receipts r
          WHERE r.lot_id = l.id
            AND r.client_id = l.client_id
            AND r.voided_at IS NULL
        ), 0),
      COALESCE((
        SELECT SUM(s.kilos)
        FROM public.fruit_stock_lines s
        WHERE s.lot_id = l.id
          AND s.client_id = l.client_id
      ), 0)
    INTO expected, current_sum
    FROM public.fruit_lots l
    WHERE l.id = lot.id
      AND l.client_id = lot.client_id;

    missing := round(expected - current_sum, 2);
    IF missing = 0 THEN
      CONTINUE;
    END IF;
    IF missing < 0 THEN
      RAISE EXCEPTION
        'El lote % ya tiene más kilos en inventario que el peso de la fruta.',
        lot.id;
    END IF;

    SELECT
      EXISTS (
        SELECT 1
        FROM public.fruit_pick_list_lines pl
        JOIN public.fruit_pick_lists p
          ON p.id = pl.pick_list_id
         AND p.client_id = pl.client_id
        WHERE pl.lot_id = lot.id
          AND pl.client_id = lot.client_id
          AND p.status <> 'voided'
      )
      OR EXISTS (
        SELECT 1
        FROM public.fruit_stock_lines s
        WHERE s.lot_id = lot.id
          AND s.client_id = lot.client_id
          AND s.location_kind IN ('delivered', 'shrink')
      )
    INTO already_picked;

    line_id := NULL;
    IF NOT already_picked THEN
      SELECT s.id
      INTO line_id
      FROM public.fruit_stock_lines s
      WHERE s.lot_id = lot.id
        AND s.client_id = lot.client_id
        AND s.location_kind IN ('boxes', 'chamber')
      ORDER BY s.kilos DESC
      LIMIT 1;

      IF line_id IS NOT NULL THEN
        UPDATE public.fruit_stock_lines
        SET kilos = kilos + missing,
            updated_at = now()
        WHERE id = line_id
          AND client_id = lot.client_id;
      ELSE
        INSERT INTO public.fruit_stock_lines (
          client_id, lot_id, location_kind, cold_room_id, caliber_id, kilos
        )
        VALUES (lot.client_id, lot.id, 'boxes', NULL, NULL, missing);
      END IF;
    ELSE
      SELECT s.id
      INTO line_id
      FROM public.fruit_stock_lines s
      WHERE s.lot_id = lot.id
        AND s.client_id = lot.client_id
        AND s.location_kind IN ('delivered', 'shrink')
      ORDER BY s.kilos DESC
      LIMIT 1;

      IF line_id IS NOT NULL THEN
        UPDATE public.fruit_stock_lines
        SET kilos = kilos + missing,
            updated_at = now()
        WHERE id = line_id
          AND client_id = lot.client_id;
      ELSE
        INSERT INTO public.fruit_stock_lines (
          client_id, lot_id, location_kind, cold_room_id, caliber_id, kilos
        )
        VALUES (lot.client_id, lot.id, 'shrink', NULL, NULL, missing);
      END IF;
    END IF;
  END LOOP;
END $$;
