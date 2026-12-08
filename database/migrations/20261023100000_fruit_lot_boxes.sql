-- Cajas rotuladas de una recepción y el lugar donde están.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.fruit_lot_boxes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  lot_id uuid NOT NULL REFERENCES public.fruit_lots(id) ON DELETE CASCADE,
  box_number integer NOT NULL,
  location_kind text NOT NULL,
  cold_room_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fruit_lot_boxes_number_check CHECK (box_number >= 1),
  CONSTRAINT fruit_lot_boxes_location_check CHECK (
    (
      location_kind = 'chamber'
      AND cold_room_id IS NOT NULL
    )
    OR (
      location_kind = 'boxes'
      AND cold_room_id IS NULL
    )
  ),
  CONSTRAINT fruit_lot_boxes_unique UNIQUE (lot_id, box_number)
);

COMMENT ON TABLE public.fruit_lot_boxes IS
  'Caja rotulada de una recepción. El número es el de la etiqueta. Se actualiza el lugar cuando esa caja se mueve sin clasificar.';

CREATE INDEX IF NOT EXISTS fruit_lot_boxes_client_lot_idx
  ON public.fruit_lot_boxes (client_id, lot_id);

CREATE OR REPLACE FUNCTION public.fruit_lot_boxes_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.fruit_lots l
    WHERE l.id = NEW.lot_id
      AND l.client_id = NEW.client_id
      AND l.box_count IS NOT NULL
      AND NEW.box_number <= l.box_count
  ) THEN
    RAISE EXCEPTION 'La caja no pertenece a la recepción.';
  END IF;
  IF NEW.location_kind = 'chamber' AND NOT EXISTS (
    SELECT 1
    FROM public.cold_rooms r
    WHERE r.id = NEW.cold_room_id
      AND r.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'La cámara no pertenece a la asociación.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fruit_lot_boxes_guard ON public.fruit_lot_boxes;
CREATE TRIGGER fruit_lot_boxes_guard
  BEFORE INSERT OR UPDATE ON public.fruit_lot_boxes
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_lot_boxes_guard();

ALTER TABLE public.fruit_lot_boxes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_lot_boxes;
CREATE POLICY wardi_tenant_isolation ON public.fruit_lot_boxes
  USING (
    client_id IS NOT NULL
    AND public.app_current_tenant_id() IS NOT NULL
    AND client_id = public.app_current_tenant_id()
  )
  WITH CHECK (
    client_id IS NOT NULL
    AND public.app_current_tenant_id() IS NOT NULL
    AND client_id = public.app_current_tenant_id()
  );

INSERT INTO public.fruit_lot_boxes (client_id, lot_id, box_number, location_kind, cold_room_id)
SELECT l.client_id, l.id, n.box_number, 'boxes', NULL
FROM public.fruit_lots l
CROSS JOIN LATERAL generate_series(1, l.box_count) AS n(box_number)
WHERE l.received_at IS NOT NULL
  AND l.box_count >= 1
  AND NOT EXISTS (
    SELECT 1
    FROM public.fruit_stock_lines s
    WHERE s.lot_id = l.id
      AND s.client_id = l.client_id
      AND (s.caliber_id IS NOT NULL OR s.location_kind <> 'boxes')
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.fruit_lot_boxes b
    WHERE b.lot_id = l.id
      AND b.box_number = n.box_number
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_lot_boxes TO wardi_app;
GRANT EXECUTE ON FUNCTION public.fruit_lot_boxes_guard() TO wardi_app;
