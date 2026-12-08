-- Cámaras de frío, lotes de fruta y existencias por lugar y calibre.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.cold_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id),
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_by_user_id uuid,
  updated_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cold_rooms_name_check CHECK (
    length(btrim(name)) > 0 AND length(name) <= 80
  )
);

COMMENT ON TABLE public.cold_rooms IS
  'Cámaras de frío de la asociación. Se agregan desde Configuración. Las cajas fuera de cámara no son una fila de este catálogo.';
COMMENT ON COLUMN public.cold_rooms.name IS 'Nombre visible, por ejemplo Cámara 1.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_cold_rooms_client_name
  ON public.cold_rooms (client_id, lower(btrim(name)));

CREATE INDEX IF NOT EXISTS cold_rooms_client_id_idx
  ON public.cold_rooms (client_id, is_active, name);

CREATE TABLE IF NOT EXISTS public.fruit_lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id),
  lot_number text NOT NULL,
  associate_id uuid NOT NULL REFERENCES public.associates(id),
  received_on date NOT NULL,
  received_kg numeric(14,2) NOT NULL,
  created_by_user_id uuid,
  updated_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fruit_lots_number_check CHECK (
    length(btrim(lot_number)) > 0 AND length(lot_number) <= 40
  ),
  CONSTRAINT fruit_lots_received_kg_check CHECK (received_kg > 0)
);

COMMENT ON TABLE public.fruit_lots IS
  'Lote de fruta recibido. El número, el asociado y la fecha identifican el ingreso. Los kilos recibidos se reparten en existencias.';
COMMENT ON COLUMN public.fruit_lots.received_kg IS
  'Kilos recibidos del lote. La suma de las existencias del lote debe ser igual a este valor.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_fruit_lots_client_number
  ON public.fruit_lots (client_id, lower(btrim(lot_number)));

CREATE INDEX IF NOT EXISTS fruit_lots_client_id_idx
  ON public.fruit_lots (client_id, received_on DESC);

CREATE INDEX IF NOT EXISTS fruit_lots_associate_id_idx
  ON public.fruit_lots (associate_id);

CREATE TABLE IF NOT EXISTS public.fruit_stock_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id),
  lot_id uuid NOT NULL REFERENCES public.fruit_lots(id) ON DELETE CASCADE,
  location_kind text NOT NULL,
  cold_room_id uuid REFERENCES public.cold_rooms(id),
  caliber_id uuid REFERENCES public.calibers(id),
  kilos numeric(14,2) NOT NULL,
  created_by_user_id uuid,
  updated_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fruit_stock_lines_location_check CHECK (
    (
      location_kind = 'chamber'
      AND cold_room_id IS NOT NULL
    )
    OR (
      location_kind = 'boxes'
      AND cold_room_id IS NULL
    )
  ),
  CONSTRAINT fruit_stock_lines_kilos_check CHECK (kilos > 0)
);

COMMENT ON TABLE public.fruit_stock_lines IS
  'Kilos de un lote en un lugar y una clasificación. caliber_id nulo significa sin clasificar. location_kind boxes significa cajas fuera de cámara.';
COMMENT ON COLUMN public.fruit_stock_lines.location_kind IS 'chamber | boxes';
COMMENT ON COLUMN public.fruit_stock_lines.caliber_id IS 'Nulo cuando esos kilos todavía no están clasificados.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_fruit_stock_lines_place
  ON public.fruit_stock_lines (
    lot_id,
    location_kind,
    COALESCE(cold_room_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(caliber_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );

CREATE INDEX IF NOT EXISTS fruit_stock_lines_lot_id_idx
  ON public.fruit_stock_lines (lot_id);

CREATE INDEX IF NOT EXISTS fruit_stock_lines_client_caliber_idx
  ON public.fruit_stock_lines (client_id, caliber_id);

CREATE INDEX IF NOT EXISTS fruit_stock_lines_cold_room_id_idx
  ON public.fruit_stock_lines (cold_room_id);

CREATE OR REPLACE FUNCTION public.fruit_lots_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.associates a
    WHERE a.id = NEW.associate_id
      AND a.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El asociado no pertenece a esta organización.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fruit_lots_guard ON public.fruit_lots;
CREATE TRIGGER fruit_lots_guard
  BEFORE INSERT OR UPDATE OF associate_id, client_id
  ON public.fruit_lots
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_lots_guard();

CREATE OR REPLACE FUNCTION public.fruit_stock_lines_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.fruit_lots l
    WHERE l.id = NEW.lot_id
      AND l.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'La existencia no pertenece a un lote de esta organización.';
  END IF;

  IF NEW.location_kind = 'chamber' AND NOT EXISTS (
    SELECT 1
    FROM public.cold_rooms r
    WHERE r.id = NEW.cold_room_id
      AND r.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'La cámara no pertenece a esta organización.';
  END IF;

  IF NEW.caliber_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.calibers c
    WHERE c.id = NEW.caliber_id
      AND c.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El calibre no pertenece a esta organización.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fruit_stock_lines_guard ON public.fruit_stock_lines;
CREATE TRIGGER fruit_stock_lines_guard
  BEFORE INSERT OR UPDATE OF lot_id, client_id, location_kind, cold_room_id, caliber_id
  ON public.fruit_stock_lines
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_stock_lines_guard();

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

  PERFORM 1
  FROM public.fruit_lots l
  WHERE l.id = target
    AND l.received_kg IS DISTINCT FROM COALESCE((
      SELECT SUM(s.kilos)
      FROM public.fruit_stock_lines s
      WHERE s.lot_id = l.id
    ), 0);

  IF FOUND THEN
    RAISE EXCEPTION 'Los kilos guardados deben sumar los kilos recibidos del lote.';
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS fruit_stock_lines_balance ON public.fruit_stock_lines;
CREATE CONSTRAINT TRIGGER fruit_stock_lines_balance
  AFTER INSERT OR UPDATE OR DELETE ON public.fruit_stock_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_stock_balance_check();

DROP TRIGGER IF EXISTS fruit_lots_balance ON public.fruit_lots;
CREATE CONSTRAINT TRIGGER fruit_lots_balance
  AFTER UPDATE OF received_kg ON public.fruit_lots
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_stock_balance_check();

ALTER TABLE public.cold_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fruit_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fruit_stock_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.cold_rooms;
CREATE POLICY wardi_tenant_isolation ON public.cold_rooms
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_lots;
CREATE POLICY wardi_tenant_isolation ON public.fruit_lots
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_stock_lines;
CREATE POLICY wardi_tenant_isolation ON public.fruit_stock_lines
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

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wardi_app') THEN
    RAISE EXCEPTION 'Rol wardi_app no existe.';
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.cold_rooms TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_lots TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_stock_lines TO wardi_app;
GRANT EXECUTE ON FUNCTION public.fruit_lots_guard() TO wardi_app;
GRANT EXECUTE ON FUNCTION public.fruit_stock_lines_guard() TO wardi_app;
GRANT EXECUTE ON FUNCTION public.fruit_stock_balance_check() TO wardi_app;
