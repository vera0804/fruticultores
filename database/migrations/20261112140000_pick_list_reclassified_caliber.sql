-- Una salida del alistado entrega un calibre, aunque los kilos
-- salgan de otros calibres del inventario. El mismo lote puede
-- aportar a varias salidas. Los alistados anteriores siguen
-- cuadrando por el calibre de origen.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wardi_app') THEN
    RAISE EXCEPTION 'Rol wardi_app no existe.';
  END IF;
END $$;

ALTER TABLE public.fruit_pick_list_lines
  ADD COLUMN IF NOT EXISTS pack_id uuid REFERENCES public.fruit_pick_list_packs(id) ON DELETE CASCADE;

COMMENT ON COLUMN public.fruit_pick_list_lines.pack_id IS
  'Salida a la que pertenece la toma. El calibre de la línea es el del inventario.';

COMMENT ON COLUMN public.fruit_pick_list_packs.caliber_id IS
  'Calibre que se entrega en la salida. Puede ser distinto de los calibres tomados del inventario.';

COMMENT ON TABLE public.fruit_pick_list_packs IS
  'Salida del alistado: calibre que se entrega, cajas y peso. Puede mezclar varios lotes y calibres de inventario.';

COMMENT ON TABLE public.fruit_pick_list_lines IS
  'Kilos apartados de un lote y del calibre que está en inventario. La merma de la salida se reparte entre esas tomas.';

ALTER TABLE public.fruit_pick_list_lines
  DROP CONSTRAINT IF EXISTS fruit_pick_list_lines_unique;

DROP INDEX IF EXISTS public.uq_fruit_pick_list_lines_legacy;
CREATE UNIQUE INDEX uq_fruit_pick_list_lines_legacy
  ON public.fruit_pick_list_lines (pick_list_id, lot_id, caliber_id)
  WHERE pack_id IS NULL;

DROP INDEX IF EXISTS public.uq_fruit_pick_list_lines_take;
CREATE UNIQUE INDEX uq_fruit_pick_list_lines_take
  ON public.fruit_pick_list_lines (pack_id, lot_id, caliber_id)
  WHERE pack_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS fruit_pick_list_lines_pack_idx
  ON public.fruit_pick_list_lines (client_id, pack_id)
  WHERE pack_id IS NOT NULL;

ALTER TABLE public.fruit_pick_list_packs
  DROP CONSTRAINT IF EXISTS fruit_pick_list_packs_unique;

ALTER TABLE public.fruit_pick_list_packs
  DROP CONSTRAINT IF EXISTS fruit_pick_list_packs_check;

ALTER TABLE public.fruit_pick_list_packs
  ADD CONSTRAINT fruit_pick_list_packs_check CHECK (
    (
      box_count >= 1
      AND gross_kg > 0
      AND tare_kg = round(box_count * 1.5, 2)
      AND net_kg = gross_kg - tare_kg
      AND net_kg > 0
      AND book_kg > 0
      AND shrink_kg = book_kg - net_kg
    )
    OR (
      box_count = 0
      AND gross_kg = 0
      AND tare_kg = 0
      AND net_kg = book_kg
      AND book_kg > 0
      AND shrink_kg = 0
    )
  );

CREATE OR REPLACE FUNCTION public.fruit_pick_list_lines_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.fruit_pick_lists p
    WHERE p.id = NEW.pick_list_id AND p.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'La línea no pertenece a un alistado de esta organización.';
  END IF;
  IF NEW.pack_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.fruit_pick_list_packs p
    WHERE p.id = NEW.pack_id
      AND p.client_id = NEW.client_id
      AND p.pick_list_id = NEW.pick_list_id
  ) THEN
    RAISE EXCEPTION 'La toma no pertenece a una salida de este alistado.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.fruit_lots l
    WHERE l.id = NEW.lot_id AND l.client_id = NEW.client_id AND l.associate_id = NEW.associate_id
  ) THEN
    RAISE EXCEPTION 'El lote no pertenece al asociado de esta organización.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.calibers c
    WHERE c.id = NEW.caliber_id AND c.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El calibre no pertenece a esta organización.';
  END IF;
  RETURN NEW;
END;
$$;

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
        OR p.net_kg IS DISTINCT FROM (
          SELECT COALESCE(SUM(l.net_kg), 0)
          FROM public.fruit_pick_list_lines l
          WHERE l.pack_id = p.id AND l.client_id = p.client_id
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
        OR p.net_kg IS DISTINCT FROM (
          SELECT COALESCE(SUM(l.net_kg), 0)
          FROM public.fruit_pick_list_lines l
          WHERE l.pick_list_id = p.pick_list_id
            AND l.client_id = p.client_id
            AND l.caliber_id = p.caliber_id
            AND l.box_count = 0
            AND l.pack_id IS NULL
        )
      )
  ) INTO unbalanced;

  IF unbalanced THEN
    RAISE EXCEPTION 'Las cajas de la salida no cuadran con los kilos apartados de los lotes.';
  END IF;
  RETURN NULL;
END;
$$;

GRANT EXECUTE ON FUNCTION public.fruit_pick_list_lines_guard() TO wardi_app;
GRANT EXECUTE ON FUNCTION public.fruit_pick_list_pack_balance() TO wardi_app;
