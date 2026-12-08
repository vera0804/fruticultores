-- El neto de la salida resta la merma del cliente. Los lotes guardan la fruta pesada.
-- Un avance puede guardarse aunque esos kilos todavía no coincidan.
-- Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fruit_pick_list_pack_balance()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_pick uuid;
  target_client uuid;
  unbalanced boolean;
BEGIN
  target_pick := COALESCE(NEW.pick_list_id, OLD.pick_list_id);
  target_client := COALESCE(NEW.client_id, OLD.client_id);

  IF NOT EXISTS (
    SELECT 1
    FROM public.fruit_pick_list_packs p
    WHERE p.pick_list_id = target_pick AND p.client_id = target_client
  ) AND NOT EXISTS (
    SELECT 1
    FROM public.fruit_pick_list_lines l
    WHERE l.pick_list_id = target_pick
      AND l.client_id = target_client
      AND l.box_count = 0
  ) THEN
    RETURN NULL;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.fruit_pick_list_lines l
    JOIN public.fruit_pick_lists h
      ON h.id = l.pick_list_id AND h.client_id = l.client_id
    WHERE l.pick_list_id = target_pick
      AND l.client_id = target_client
      AND l.box_count = 0
      AND l.pack_id IS NULL
      AND h.status <> 'draft'
      AND NOT EXISTS (
        SELECT 1
        FROM public.fruit_pick_list_packs p
        WHERE p.pick_list_id = l.pick_list_id
          AND p.client_id = l.client_id
          AND p.caliber_id = l.caliber_id
          AND NOT EXISTS (
            SELECT 1
            FROM public.fruit_pick_list_lines linked
            WHERE linked.pack_id = p.id AND linked.client_id = p.client_id
          )
      )
  ) OR EXISTS (
    SELECT 1
    FROM public.fruit_pick_list_packs p
    WHERE p.pick_list_id = target_pick
      AND p.client_id = target_client
      AND EXISTS (
        SELECT 1
        FROM public.fruit_pick_list_lines l
        WHERE l.pack_id = p.id AND l.client_id = p.client_id
      )
      AND (
        p.book_kg IS DISTINCT FROM (
          SELECT COALESCE(SUM(l.book_kg), 0)
          FROM public.fruit_pick_list_lines l
          WHERE l.pack_id = p.id AND l.client_id = p.client_id
        )
        OR (
          p.box_count >= 1
          AND (p.gross_kg - p.tare_kg) IS DISTINCT FROM (
            SELECT COALESCE(SUM(l.net_kg), 0)
            FROM public.fruit_pick_list_lines l
            WHERE l.pack_id = p.id AND l.client_id = p.client_id
          )
        )
        OR (
          p.box_count = 0
          AND p.net_kg IS DISTINCT FROM (
            SELECT COALESCE(SUM(l.net_kg), 0)
            FROM public.fruit_pick_list_lines l
            WHERE l.pack_id = p.id AND l.client_id = p.client_id
          )
        )
      )
  ) OR EXISTS (
    SELECT 1
    FROM public.fruit_pick_list_packs p
    WHERE p.pick_list_id = target_pick
      AND p.client_id = target_client
      AND NOT EXISTS (
        SELECT 1
        FROM public.fruit_pick_list_lines l
        WHERE l.pack_id = p.id AND l.client_id = p.client_id
      )
      AND (
        p.book_kg IS DISTINCT FROM (
          SELECT COALESCE(SUM(l.book_kg), 0)
          FROM public.fruit_pick_list_lines l
          WHERE l.pick_list_id = p.pick_list_id
            AND l.client_id = p.client_id
            AND l.caliber_id = p.caliber_id
            AND l.box_count = 0
            AND l.pack_id IS NULL
        )
        OR (
          p.box_count >= 1
          AND (p.gross_kg - p.tare_kg) IS DISTINCT FROM (
            SELECT COALESCE(SUM(l.net_kg), 0)
            FROM public.fruit_pick_list_lines l
            WHERE l.pick_list_id = p.pick_list_id
              AND l.client_id = p.client_id
              AND l.caliber_id = p.caliber_id
              AND l.box_count = 0
              AND l.pack_id IS NULL
          )
        )
        OR (
          p.box_count = 0
          AND p.net_kg IS DISTINCT FROM (
            SELECT COALESCE(SUM(l.net_kg), 0)
            FROM public.fruit_pick_list_lines l
            WHERE l.pick_list_id = p.pick_list_id
              AND l.client_id = p.client_id
              AND l.caliber_id = p.caliber_id
              AND l.box_count = 0
              AND l.pack_id IS NULL
          )
        )
      )
  ) INTO unbalanced;

  IF unbalanced THEN
    RAISE EXCEPTION 'Las cajas de la salida no cuadran con los kilos apartados de los lotes.';
  END IF;
  RETURN NULL;
END;
$$;

GRANT EXECUTE ON FUNCTION public.fruit_pick_list_pack_balance() TO wardi_app;
