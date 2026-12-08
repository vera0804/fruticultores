-- Unidades de transporte y guías para las entregas.
-- La guía no mueve inventario: copia el alistado ya finalizado.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.transport_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  plate text NOT NULL,
  model text NOT NULL,
  model_year integer NOT NULL,
  alias text,
  is_active boolean NOT NULL DEFAULT true,
  created_by_user_id uuid,
  updated_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT transport_units_plate_check CHECK (length(btrim(plate)) BETWEEN 1 AND 20),
  CONSTRAINT transport_units_model_check CHECK (length(btrim(model)) BETWEEN 1 AND 60),
  CONSTRAINT transport_units_year_check CHECK (model_year BETWEEN 1970 AND 2100),
  CONSTRAINT transport_units_alias_check CHECK (
    alias IS NULL OR length(btrim(alias)) BETWEEN 1 AND 40
  )
);

COMMENT ON TABLE public.transport_units IS
  'Camiones de la asociación: placa, modelo, año y alias.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_transport_units_plate
  ON public.transport_units (client_id, lower(btrim(plate)));

CREATE INDEX IF NOT EXISTS transport_units_client_idx
  ON public.transport_units (client_id, is_active, plate);

CREATE TABLE IF NOT EXISTS public.transport_guides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  guide_number text NOT NULL,
  departure_on date NOT NULL,
  driver_id uuid NOT NULL REFERENCES public.workers(id),
  driver_name text NOT NULL,
  unit_id uuid NOT NULL REFERENCES public.transport_units(id),
  unit_plate text NOT NULL,
  unit_alias text,
  voided_at timestamptz,
  created_by_user_id uuid,
  updated_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT transport_guides_number_check CHECK (length(btrim(guide_number)) BETWEEN 1 AND 40),
  CONSTRAINT transport_guides_driver_check CHECK (length(btrim(driver_name)) BETWEEN 1 AND 160),
  CONSTRAINT transport_guides_plate_check CHECK (length(btrim(unit_plate)) BETWEEN 1 AND 20)
);

COMMENT ON TABLE public.transport_guides IS
  'Guía de transporte. El consecutivo se asigna al crearla y no cambia.';
COMMENT ON COLUMN public.transport_guides.voided_at IS
  'Si tiene valor, la guía está anulada y sus alistados pueden usarse en otra guía.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_transport_guides_number
  ON public.transport_guides (client_id, lower(btrim(guide_number)));

CREATE INDEX IF NOT EXISTS transport_guides_client_idx
  ON public.transport_guides (client_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.transport_guide_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  guide_id uuid NOT NULL REFERENCES public.transport_guides(id) ON DELETE CASCADE,
  pick_list_id uuid NOT NULL REFERENCES public.fruit_pick_lists(id),
  pick_number text NOT NULL,
  customer_id uuid NOT NULL REFERENCES public.customers(id),
  customer_name text NOT NULL,
  purchase_order_on date,
  purchase_order_number text,
  box_count integer NOT NULL,
  gross_kg numeric(14,2) NOT NULL,
  received_on date,
  received_by_name text,
  received_form text,
  return_justification text,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT transport_guide_lines_pick_check CHECK (length(btrim(pick_number)) BETWEEN 1 AND 40),
  CONSTRAINT transport_guide_lines_customer_check CHECK (length(btrim(customer_name)) BETWEEN 1 AND 200),
  CONSTRAINT transport_guide_lines_boxes_check CHECK (box_count >= 1 AND gross_kg > 0),
  CONSTRAINT transport_guide_lines_order_check CHECK (sort_order >= 0),
  CONSTRAINT transport_guide_lines_delivery_check CHECK (
    (
      received_on IS NULL
      AND received_by_name IS NULL
      AND received_form IS NULL
      AND return_justification IS NULL
    )
    OR (
      received_on IS NOT NULL
      AND length(btrim(received_by_name)) BETWEEN 1 AND 120
      AND (received_form IS NULL OR length(btrim(received_form)) BETWEEN 1 AND 200)
      AND return_justification IS NULL
    )
    OR (
      received_on IS NULL
      AND received_by_name IS NULL
      AND received_form IS NULL
      AND length(btrim(return_justification)) BETWEEN 1 AND 400
    )
  ),
  CONSTRAINT transport_guide_lines_pick_unique UNIQUE (guide_id, pick_list_id)
);

COMMENT ON TABLE public.transport_guide_lines IS
  'Pedido de una guía. Conserva cliente, orden, cajas y peso bruto del alistado.';
COMMENT ON COLUMN public.transport_guide_lines.received_form IS
  'Forma de quien recibe. Opcional, y solo cuando hay fecha y nombre.';
COMMENT ON COLUMN public.transport_guide_lines.return_justification IS
  'Por qué se devolvió el pedido. No devuelve los kilos al inventario.';

CREATE INDEX IF NOT EXISTS transport_guide_lines_guide_idx
  ON public.transport_guide_lines (guide_id, sort_order);

CREATE INDEX IF NOT EXISTS transport_guide_lines_pick_idx
  ON public.transport_guide_lines (client_id, pick_list_id);

CREATE OR REPLACE FUNCTION public.transport_guides_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.workers w
    WHERE w.id = NEW.driver_id
      AND w.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El chofer no pertenece a esta organización.';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.transport_units u
    WHERE u.id = NEW.unit_id
      AND u.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'La unidad no pertenece a esta organización.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS transport_guides_guard ON public.transport_guides;
CREATE TRIGGER transport_guides_guard
  BEFORE INSERT OR UPDATE ON public.transport_guides
  FOR EACH ROW
  EXECUTE FUNCTION public.transport_guides_guard();

CREATE OR REPLACE FUNCTION public.transport_guide_lines_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.transport_guides g
    WHERE g.id = NEW.guide_id
      AND g.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'La guía no pertenece a esta organización.';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.fruit_pick_lists p
    WHERE p.id = NEW.pick_list_id
      AND p.client_id = NEW.client_id
      AND p.status = 'ready'
  ) THEN
    RAISE EXCEPTION 'El alistado no pertenece a esta organización o no está finalizado.';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.customers c
    WHERE c.id = NEW.customer_id
      AND c.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El cliente no pertenece a esta organización.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS transport_guide_lines_guard ON public.transport_guide_lines;
CREATE TRIGGER transport_guide_lines_guard
  BEFORE INSERT OR UPDATE ON public.transport_guide_lines
  FOR EACH ROW
  EXECUTE FUNCTION public.transport_guide_lines_guard();

ALTER TABLE public.transport_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transport_guides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transport_guide_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.transport_units;
CREATE POLICY wardi_tenant_isolation ON public.transport_units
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.transport_guides;
CREATE POLICY wardi_tenant_isolation ON public.transport_guides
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.transport_guide_lines;
CREATE POLICY wardi_tenant_isolation ON public.transport_guide_lines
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.transport_units TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.transport_guides TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.transport_guide_lines TO wardi_app;
GRANT EXECUTE ON FUNCTION public.transport_guides_guard() TO wardi_app;
GRANT EXECUTE ON FUNCTION public.transport_guide_lines_guard() TO wardi_app;
