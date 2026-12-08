-- Un avance de selección no clasifica el inventario.
-- Hasta que exista el recibo, el lote sigue sin calibre.
-- Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.fruit_selection_draft_lines
  ADD COLUMN IF NOT EXISTS location_kind text,
  ADD COLUMN IF NOT EXISTS cold_room_id uuid;

ALTER TABLE public.fruit_selection_draft_lines
  DROP CONSTRAINT IF EXISTS fruit_selection_draft_lines_place_check;

ALTER TABLE public.fruit_selection_draft_lines
  ADD CONSTRAINT fruit_selection_draft_lines_place_check CHECK (
    location_kind IS NULL
    OR (
      location_kind IN ('boxes', 'chamber')
      AND (
        (location_kind = 'boxes' AND cold_room_id IS NULL)
        OR (location_kind = 'chamber' AND cold_room_id IS NOT NULL)
      )
    )
  );

COMMENT ON COLUMN public.fruit_selection_draft_lines.location_kind IS
  'Lugar previsto para ese calibre. No mueve el inventario mientras el recibo no se emita.';

UPDATE public.fruit_selection_draft_lines d
SET location_kind = picked.location_kind,
    cold_room_id = picked.cold_room_id
FROM (
  SELECT DISTINCT ON (s.client_id, s.lot_id, s.caliber_id)
         s.client_id,
         s.lot_id,
         s.caliber_id,
         s.location_kind,
         s.cold_room_id
  FROM public.fruit_stock_lines s
  WHERE s.client_id IS NOT NULL
    AND s.caliber_id IS NOT NULL
    AND s.location_kind IN ('boxes', 'chamber')
  ORDER BY s.client_id, s.lot_id, s.caliber_id, s.kilos DESC
) picked
WHERE d.client_id = picked.client_id
  AND d.lot_id = picked.lot_id
  AND d.caliber_id = picked.caliber_id
  AND d.client_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.fruit_selection_receipts r
    WHERE r.lot_id = d.lot_id
      AND r.client_id = d.client_id
      AND r.voided_at IS NULL
  );

UPDATE public.fruit_stock_lines u
SET kilos = u.kilos + extra.kilos,
    updated_at = now()
FROM (
  SELECT s.client_id,
         s.lot_id,
         s.location_kind,
         s.cold_room_id,
         SUM(s.kilos) AS kilos
  FROM public.fruit_stock_lines s
  WHERE s.client_id IS NOT NULL
    AND s.caliber_id IS NOT NULL
    AND s.location_kind IN ('boxes', 'chamber')
    AND EXISTS (
      SELECT 1
      FROM public.fruit_selection_draft_lines d
      WHERE d.lot_id = s.lot_id
        AND d.client_id = s.client_id
        AND d.client_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM public.fruit_selection_receipts r
          WHERE r.lot_id = d.lot_id
            AND r.client_id = d.client_id
            AND r.voided_at IS NULL
        )
    )
  GROUP BY s.client_id, s.lot_id, s.location_kind, s.cold_room_id
) extra
WHERE u.client_id = extra.client_id
  AND u.lot_id = extra.lot_id
  AND u.location_kind = extra.location_kind
  AND u.cold_room_id IS NOT DISTINCT FROM extra.cold_room_id
  AND u.caliber_id IS NULL
  AND u.client_id IS NOT NULL;

INSERT INTO public.fruit_stock_lines (
  client_id, lot_id, location_kind, cold_room_id, caliber_id, kilos
)
SELECT s.client_id,
       s.lot_id,
       s.location_kind,
       s.cold_room_id,
       NULL,
       SUM(s.kilos)
FROM public.fruit_stock_lines s
WHERE s.client_id IS NOT NULL
  AND s.caliber_id IS NOT NULL
  AND s.location_kind IN ('boxes', 'chamber')
  AND EXISTS (
    SELECT 1
    FROM public.fruit_selection_draft_lines d
    WHERE d.lot_id = s.lot_id
      AND d.client_id = s.client_id
      AND d.client_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.fruit_selection_receipts r
        WHERE r.lot_id = d.lot_id
          AND r.client_id = d.client_id
          AND r.voided_at IS NULL
      )
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.fruit_stock_lines u
    WHERE u.lot_id = s.lot_id
      AND u.client_id = s.client_id
      AND u.location_kind = s.location_kind
      AND u.cold_room_id IS NOT DISTINCT FROM s.cold_room_id
      AND u.caliber_id IS NULL
  )
GROUP BY s.client_id, s.lot_id, s.location_kind, s.cold_room_id
HAVING SUM(s.kilos) > 0;

DELETE FROM public.fruit_stock_lines s
WHERE s.client_id IS NOT NULL
  AND s.caliber_id IS NOT NULL
  AND s.location_kind IN ('boxes', 'chamber')
  AND EXISTS (
    SELECT 1
    FROM public.fruit_selection_draft_lines d
    WHERE d.lot_id = s.lot_id
      AND d.client_id = s.client_id
      AND d.client_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.fruit_selection_receipts r
        WHERE r.lot_id = d.lot_id
          AND r.client_id = d.client_id
          AND r.voided_at IS NULL
      )
  );
