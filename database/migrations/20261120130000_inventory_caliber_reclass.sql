-- La recalificación mueve kilos de un calibre a otro sin cambiar el total del lote.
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

CREATE TABLE IF NOT EXISTS public.fruit_caliber_reclasses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  fruit_type_id uuid NOT NULL REFERENCES public.fruit_types(id),
  from_caliber_id uuid NOT NULL REFERENCES public.calibers(id),
  to_caliber_id uuid NOT NULL REFERENCES public.calibers(id),
  kilos numeric(14,2) NOT NULL,
  created_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fruit_caliber_reclasses_kilos_check CHECK (kilos > 0),
  CONSTRAINT fruit_caliber_reclasses_distinct_check CHECK (from_caliber_id <> to_caliber_id)
);

CREATE INDEX IF NOT EXISTS fruit_caliber_reclasses_client_idx
  ON public.fruit_caliber_reclasses (client_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.fruit_caliber_reclass_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  reclass_id uuid NOT NULL REFERENCES public.fruit_caliber_reclasses(id) ON DELETE CASCADE,
  lot_id uuid NOT NULL REFERENCES public.fruit_lots(id),
  location_kind text NOT NULL,
  cold_room_id uuid,
  kilos numeric(14,2) NOT NULL,
  CONSTRAINT fruit_caliber_reclass_lines_kilos_check CHECK (kilos > 0),
  CONSTRAINT fruit_caliber_reclass_lines_place_check CHECK (
    location_kind = 'boxes' OR (location_kind = 'chamber' AND cold_room_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS fruit_caliber_reclass_lines_client_idx
  ON public.fruit_caliber_reclass_lines (client_id, reclass_id);

COMMENT ON TABLE public.fruit_caliber_reclasses IS
  'Cambio de calibre en planta. Los kilos siguen en el mismo lote; sale primero el lote más antiguo.';

ALTER TABLE public.fruit_caliber_reclasses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fruit_caliber_reclasses FORCE ROW LEVEL SECURITY;
ALTER TABLE public.fruit_caliber_reclass_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fruit_caliber_reclass_lines FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_caliber_reclasses;
CREATE POLICY wardi_tenant_isolation ON public.fruit_caliber_reclasses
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_caliber_reclass_lines;
CREATE POLICY wardi_tenant_isolation ON public.fruit_caliber_reclass_lines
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_caliber_reclasses TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_caliber_reclass_lines TO wardi_app;
