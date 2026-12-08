-- El desecho pagado no es inventario: no se alista ni se vende, y no suma al total.
-- Los kilos que quedaron en cámara o en cajas pasan al registro aparte del lote.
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
  org uuid;
  available record;
  kept_id uuid;
BEGIN
  PERFORM set_config('app.platform', 'on', true);

  FOR org IN SELECT id FROM public.clients LOOP
    PERFORM set_config('app.tenant_id', org::text, true);

    FOR available IN
      SELECT s.client_id, s.lot_id, s.caliber_id, SUM(s.kilos) AS kilos
      FROM public.fruit_stock_lines s
      JOIN public.calibers c ON c.id = s.caliber_id AND c.client_id = s.client_id
      WHERE s.client_id = org
        AND s.location_kind IN ('boxes', 'chamber')
        AND lower(public.unaccent(btrim(c.name))) = 'desecho'
      GROUP BY s.client_id, s.lot_id, s.caliber_id
    LOOP
      UPDATE public.fruit_stock_lines d
      SET kilos = d.kilos + available.kilos,
          updated_at = now()
      WHERE d.client_id = available.client_id
        AND d.lot_id = available.lot_id
        AND d.caliber_id = available.caliber_id
        AND d.location_kind = 'discard';

      IF FOUND THEN
        DELETE FROM public.fruit_stock_lines s
        USING public.calibers c
        WHERE c.id = s.caliber_id
          AND c.client_id = s.client_id
          AND s.client_id = available.client_id
          AND s.lot_id = available.lot_id
          AND s.caliber_id = available.caliber_id
          AND s.location_kind IN ('boxes', 'chamber')
          AND lower(public.unaccent(btrim(c.name))) = 'desecho';
      ELSE
        SELECT s.id
        INTO kept_id
        FROM public.fruit_stock_lines s
        JOIN public.calibers c ON c.id = s.caliber_id AND c.client_id = s.client_id
        WHERE s.client_id = available.client_id
          AND s.lot_id = available.lot_id
          AND s.caliber_id = available.caliber_id
          AND s.location_kind IN ('boxes', 'chamber')
          AND lower(public.unaccent(btrim(c.name))) = 'desecho'
        ORDER BY s.id
        LIMIT 1;

        UPDATE public.fruit_stock_lines
        SET location_kind = 'discard',
            cold_room_id = NULL,
            kilos = available.kilos,
            updated_at = now()
        WHERE id = kept_id
          AND client_id = available.client_id;

        DELETE FROM public.fruit_stock_lines s
        WHERE s.client_id = available.client_id
          AND s.lot_id = available.lot_id
          AND s.caliber_id = available.caliber_id
          AND s.location_kind IN ('boxes', 'chamber')
          AND s.id <> kept_id;
      END IF;
    END LOOP;
  END LOOP;
END $$;
