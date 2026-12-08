-- Alistado de fruta ya seleccionada. La merma aprobada y lo enviado
-- siguen en el lote para cuadrar con lo recibido, fuera del inventario disponible.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.fruit_stock_lines
  DROP CONSTRAINT IF EXISTS fruit_stock_lines_location_check;

ALTER TABLE public.fruit_stock_lines
  ADD CONSTRAINT fruit_stock_lines_location_check CHECK (
    (
      location_kind = 'chamber'
      AND cold_room_id IS NOT NULL
    )
    OR (
      location_kind IN ('boxes', 'delivered', 'shrink')
      AND cold_room_id IS NULL
    )
  );

COMMENT ON COLUMN public.fruit_stock_lines.location_kind IS
  'chamber | boxes | delivered | shrink. delivered y shrink no se muestran como inventario disponible.';

CREATE TABLE IF NOT EXISTS public.fruit_pick_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  pick_number text NOT NULL,
  customer_id uuid NOT NULL REFERENCES public.customers(id),
  customer_name text NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  approved_by_user_id uuid,
  approved_at timestamptz,
  created_by_user_id uuid,
  updated_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fruit_pick_lists_number_check CHECK (length(btrim(pick_number)) BETWEEN 1 AND 40),
  CONSTRAINT fruit_pick_lists_status_check CHECK (status IN ('draft', 'pending_approval', 'ready'))
);

COMMENT ON TABLE public.fruit_pick_lists IS
  'Alistado de fruta clasificada para un cliente. Puede reunir varios asociados.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_fruit_pick_lists_number
  ON public.fruit_pick_lists (client_id, lower(btrim(pick_number)));

CREATE INDEX IF NOT EXISTS fruit_pick_lists_client_idx
  ON public.fruit_pick_lists (client_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.fruit_pick_list_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  pick_list_id uuid NOT NULL REFERENCES public.fruit_pick_lists(id) ON DELETE CASCADE,
  lot_id uuid NOT NULL REFERENCES public.fruit_lots(id),
  associate_id uuid NOT NULL REFERENCES public.associates(id),
  caliber_id uuid NOT NULL REFERENCES public.calibers(id),
  lot_number text NOT NULL,
  associate_name text NOT NULL,
  caliber_name text NOT NULL,
  box_count integer NOT NULL,
  gross_kg numeric(14,2) NOT NULL,
  tare_kg numeric(14,2) NOT NULL,
  waste_kg numeric(14,2) NOT NULL,
  net_kg numeric(14,2) NOT NULL,
  book_kg numeric(14,2) NOT NULL,
  shrink_kg numeric(14,2) NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fruit_pick_list_lines_pack_check CHECK (
    box_count >= 1
    AND gross_kg > 0
    AND tare_kg = round(box_count * 1.5, 2)
    AND waste_kg = round(box_count * 0.5, 2)
    AND net_kg = gross_kg - tare_kg - waste_kg
    AND net_kg > 0
    AND book_kg >= net_kg
    AND shrink_kg = book_kg - net_kg
  ),
  CONSTRAINT fruit_pick_list_lines_unique UNIQUE (pick_list_id, lot_id, caliber_id)
);

COMMENT ON TABLE public.fruit_pick_list_lines IS
  'Línea de alistado: cajas pesadas de nuevo, kilos tomados del inventario y merma aprobable.';

CREATE INDEX IF NOT EXISTS fruit_pick_list_lines_client_idx
  ON public.fruit_pick_list_lines (client_id, lot_id, caliber_id);

CREATE OR REPLACE FUNCTION public.fruit_pick_lists_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.customers c
    WHERE c.id = NEW.customer_id AND c.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El cliente no pertenece a esta organización.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fruit_pick_lists_guard ON public.fruit_pick_lists;
CREATE TRIGGER fruit_pick_lists_guard
  BEFORE INSERT OR UPDATE ON public.fruit_pick_lists
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_pick_lists_guard();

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

DROP TRIGGER IF EXISTS fruit_pick_list_lines_guard ON public.fruit_pick_list_lines;
CREATE TRIGGER fruit_pick_list_lines_guard
  BEFORE INSERT OR UPDATE ON public.fruit_pick_list_lines
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_pick_list_lines_guard();

ALTER TABLE public.fruit_pick_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fruit_pick_list_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_pick_lists;
CREATE POLICY wardi_tenant_isolation ON public.fruit_pick_lists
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_pick_list_lines;
CREATE POLICY wardi_tenant_isolation ON public.fruit_pick_list_lines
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_pick_lists TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_pick_list_lines TO wardi_app;
GRANT EXECUTE ON FUNCTION public.fruit_pick_lists_guard() TO wardi_app;
GRANT EXECUTE ON FUNCTION public.fruit_pick_list_lines_guard() TO wardi_app;
