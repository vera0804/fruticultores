-- Inventario físico: el administrador pesa la fruta y se contrasta con lo registrado.
-- Solo fruticultores_llano_bonito.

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

CREATE TABLE IF NOT EXISTS public.fruit_inventory_counts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  fruit_type_id uuid NOT NULL REFERENCES public.fruit_types(id),
  status text NOT NULL DEFAULT 'draft',
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  created_by_user_id uuid,
  closed_by_user_id uuid,
  CONSTRAINT fruit_inventory_counts_status_check CHECK (status IN ('draft', 'closed')),
  CONSTRAINT fruit_inventory_counts_closed_check CHECK (
    status = 'draft' OR closed_at IS NOT NULL
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_fruit_inventory_counts_open
  ON public.fruit_inventory_counts (client_id, fruit_type_id)
  WHERE status = 'draft';

CREATE INDEX IF NOT EXISTS fruit_inventory_counts_client_idx
  ON public.fruit_inventory_counts (client_id, fruit_type_id, opened_at DESC);

CREATE TABLE IF NOT EXISTS public.fruit_inventory_count_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  count_id uuid NOT NULL REFERENCES public.fruit_inventory_counts(id) ON DELETE CASCADE,
  line_key text NOT NULL,
  item_kind text NOT NULL,
  item_name text NOT NULL,
  lot_id uuid,
  location_kind text NOT NULL,
  cold_room_id uuid,
  place_name text NOT NULL,
  book_kg numeric(14,2) NOT NULL,
  reserved_kg numeric(14,2) NOT NULL DEFAULT 0,
  found_kg numeric(14,2),
  shortage_cause text,
  shortage_detail text,
  selection_pending boolean NOT NULL DEFAULT false,
  move_kg numeric(14,2) NOT NULL DEFAULT 0,
  shrink_kg numeric(14,2) NOT NULL DEFAULT 0,
  gain_kg numeric(14,2) NOT NULL DEFAULT 0,
  CONSTRAINT fruit_inventory_count_lines_key_unique UNIQUE (count_id, line_key),
  CONSTRAINT fruit_inventory_count_lines_item_check CHECK (
    (item_kind = 'lot' AND lot_id IS NOT NULL)
    OR (item_kind = 'caliber' AND lot_id IS NULL)
  ),
  CONSTRAINT fruit_inventory_count_lines_place_check CHECK (
    location_kind = 'boxes'
    OR (location_kind = 'chamber' AND cold_room_id IS NOT NULL)
  ),
  CONSTRAINT fruit_inventory_count_lines_book_check CHECK (book_kg >= 0),
  CONSTRAINT fruit_inventory_count_lines_reserved_check CHECK (reserved_kg >= 0 AND reserved_kg <= book_kg),
  CONSTRAINT fruit_inventory_count_lines_found_check CHECK (found_kg IS NULL OR found_kg >= 0),
  CONSTRAINT fruit_inventory_count_lines_cause_check CHECK (
    shortage_cause IS NULL
    OR shortage_cause = 'shrink'
    OR (
      shortage_cause = 'other'
      AND length(btrim(COALESCE(shortage_detail, ''))) >= 3
    )
  ),
  CONSTRAINT fruit_inventory_count_lines_applied_check CHECK (
    move_kg >= 0 AND shrink_kg >= 0 AND gain_kg >= 0
  )
);

CREATE INDEX IF NOT EXISTS fruit_inventory_count_lines_client_idx
  ON public.fruit_inventory_count_lines (client_id, count_id);

CREATE TABLE IF NOT EXISTS public.fruit_inventory_count_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  count_id uuid NOT NULL REFERENCES public.fruit_inventory_counts(id) ON DELETE CASCADE,
  lot_id uuid NOT NULL REFERENCES public.fruit_lots(id),
  caliber_id uuid,
  effect text NOT NULL,
  kilos numeric(14,2) NOT NULL,
  location_kind text NOT NULL,
  cold_room_id uuid,
  dest_location_kind text,
  dest_cold_room_id uuid,
  shortage_cause text,
  shortage_detail text,
  CONSTRAINT fruit_inventory_count_adjustments_effect_check CHECK (
    effect IN ('move', 'shrink', 'gain')
  ),
  CONSTRAINT fruit_inventory_count_adjustments_kilos_check CHECK (kilos > 0),
  CONSTRAINT fruit_inventory_count_adjustments_cause_check CHECK (
    effect <> 'shrink'
    OR shortage_cause = 'shrink'
    OR (
      shortage_cause = 'other'
      AND length(btrim(COALESCE(shortage_detail, ''))) >= 3
    )
  )
);

CREATE INDEX IF NOT EXISTS fruit_inventory_count_adjustments_client_idx
  ON public.fruit_inventory_count_adjustments (client_id, count_id);

COMMENT ON TABLE public.fruit_inventory_counts IS
  'Revisión física del inventario. Solo la cierra un administrador. La menor cantidad queda justificada como merma u otra causa.';

ALTER TABLE public.fruit_inventory_counts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fruit_inventory_counts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.fruit_inventory_count_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fruit_inventory_count_lines FORCE ROW LEVEL SECURITY;
ALTER TABLE public.fruit_inventory_count_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fruit_inventory_count_adjustments FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_inventory_counts;
CREATE POLICY wardi_tenant_isolation ON public.fruit_inventory_counts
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_inventory_count_lines;
CREATE POLICY wardi_tenant_isolation ON public.fruit_inventory_count_lines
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_inventory_count_adjustments;
CREATE POLICY wardi_tenant_isolation ON public.fruit_inventory_count_adjustments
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_inventory_counts TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_inventory_count_lines TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_inventory_count_adjustments TO wardi_app;
