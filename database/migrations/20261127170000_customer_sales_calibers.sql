-- Cada cliente tiene sus propios nombres de calibre de venta.
-- Son distintos de los calibres de los asociados y del inventario.
-- El alistado guarda ese nombre en la salida. El calibre de la cámara sigue en la línea.
-- Los alistados ya guardados conservan el calibre de configuración.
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

CREATE TABLE IF NOT EXISTS public.customer_calibers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  cabys_code text,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_calibers_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  CONSTRAINT customer_calibers_description_check CHECK (
    description IS NULL OR char_length(description) <= 300
  ),
  CONSTRAINT customer_calibers_cabys_check CHECK (
    cabys_code IS NULL OR cabys_code ~ '^[0-9]{13}$'
  ),
  CONSTRAINT customer_calibers_sort_check CHECK (sort_order >= 0)
);

COMMENT ON TABLE public.customer_calibers IS
  'Nombres de calibre con los que este cliente compra. No son los calibres del inventario.';

COMMENT ON COLUMN public.customer_calibers.cabys_code IS
  'CABYS de 13 dígitos para la factura electrónica. Puede quedar vacío.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_calibers_name
  ON public.customer_calibers (client_id, customer_id, lower(btrim(name)));

CREATE INDEX IF NOT EXISTS customer_calibers_customer_idx
  ON public.customer_calibers (client_id, customer_id, sort_order);

ALTER TABLE public.fruit_pick_list_packs
  ADD COLUMN IF NOT EXISTS customer_caliber_id uuid REFERENCES public.customer_calibers(id) ON DELETE SET NULL;

ALTER TABLE public.fruit_pick_list_packs
  ADD COLUMN IF NOT EXISTS cabys_code text;

ALTER TABLE public.fruit_pick_list_packs
  DROP CONSTRAINT IF EXISTS fruit_pick_list_packs_cabys_check;

ALTER TABLE public.fruit_pick_list_packs
  ADD CONSTRAINT fruit_pick_list_packs_cabys_check CHECK (
    cabys_code IS NULL OR cabys_code ~ '^[0-9]{13}$'
  );

ALTER TABLE public.fruit_pick_list_packs
  ALTER COLUMN caliber_id DROP NOT NULL;

COMMENT ON COLUMN public.fruit_pick_list_packs.caliber_id IS
  'Calibre de configuración en alistados anteriores. Los nuevos usan customer_caliber_id.';

COMMENT ON COLUMN public.fruit_pick_list_packs.customer_caliber_id IS
  'Calibre de venta del cliente. El nombre queda copiado en caliber_name.';

COMMENT ON COLUMN public.fruit_pick_list_packs.cabys_code IS
  'CABYS del calibre de venta al guardar la salida.';

CREATE OR REPLACE FUNCTION public.fruit_pick_list_packs_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.fruit_pick_lists p
    WHERE p.id = NEW.pick_list_id AND p.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'Las cajas no pertenecen a un alistado de esta organización.';
  END IF;
  IF NEW.caliber_id IS NULL AND NEW.customer_caliber_id IS NULL THEN
    RAISE EXCEPTION 'Indique el calibre que se entrega.';
  END IF;
  IF NEW.caliber_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.calibers c
    WHERE c.id = NEW.caliber_id AND c.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El calibre no pertenece a esta organización.';
  END IF;
  IF NEW.customer_caliber_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.customer_calibers cc
    JOIN public.fruit_pick_lists p
      ON p.id = NEW.pick_list_id
     AND p.client_id = NEW.client_id
     AND p.customer_id = cc.customer_id
    WHERE cc.id = NEW.customer_caliber_id
      AND cc.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El calibre de venta no pertenece a este cliente.';
  END IF;
  RETURN NEW;
END;
$$;

ALTER TABLE public.customer_calibers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_calibers FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.customer_calibers;
CREATE POLICY wardi_tenant_isolation ON public.customer_calibers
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_calibers TO wardi_app;
GRANT EXECUTE ON FUNCTION public.fruit_pick_list_packs_guard() TO wardi_app;
