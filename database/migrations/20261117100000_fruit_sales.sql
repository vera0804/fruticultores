-- Venta de un alistado listo. Cada salida lleva precio por kilogramo.
-- El subtotal más el IVA del 1 % es el total del tiquete.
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

CREATE TABLE IF NOT EXISTS public.fruit_sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  sale_number text NOT NULL,
  pick_list_id uuid NOT NULL REFERENCES public.fruit_pick_lists(id) ON DELETE CASCADE,
  pick_number text NOT NULL,
  customer_id uuid NOT NULL REFERENCES public.customers(id),
  customer_name text NOT NULL,
  customer_identification text NOT NULL,
  purchase_order_on date,
  purchase_order_number text,
  subtotal_cents bigint NOT NULL,
  iva_cents bigint NOT NULL,
  total_cents bigint NOT NULL,
  voided_at timestamptz,
  created_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fruit_sales_number_check CHECK (length(btrim(sale_number)) BETWEEN 1 AND 40),
  CONSTRAINT fruit_sales_customer_check CHECK (
    length(btrim(customer_name)) BETWEEN 1 AND 200
    AND customer_identification ~ '^[0-9]{1,20}$'
  ),
  CONSTRAINT fruit_sales_money_check CHECK (
    subtotal_cents > 0
    AND iva_cents >= 0
    AND total_cents = subtotal_cents + iva_cents
  )
);

COMMENT ON TABLE public.fruit_sales IS
  'Tiquete de venta de un alistado. El precio es por kilogramo neto de cada salida.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_fruit_sales_number
  ON public.fruit_sales (client_id, lower(btrim(sale_number)));

CREATE UNIQUE INDEX IF NOT EXISTS uq_fruit_sales_open_pick
  ON public.fruit_sales (client_id, pick_list_id)
  WHERE voided_at IS NULL;

CREATE INDEX IF NOT EXISTS fruit_sales_client_idx
  ON public.fruit_sales (client_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.fruit_sale_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  sale_id uuid NOT NULL REFERENCES public.fruit_sales(id) ON DELETE CASCADE,
  pack_id uuid REFERENCES public.fruit_pick_list_packs(id),
  pick_line_id uuid REFERENCES public.fruit_pick_list_lines(id),
  description text NOT NULL,
  kilos numeric(14,2) NOT NULL,
  price_per_kg numeric(14,2) NOT NULL,
  amount_cents bigint NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT fruit_sale_lines_source_check CHECK (
    (pack_id IS NOT NULL AND pick_line_id IS NULL)
    OR (pack_id IS NULL AND pick_line_id IS NOT NULL)
  ),
  CONSTRAINT fruit_sale_lines_description_check CHECK (length(btrim(description)) BETWEEN 1 AND 120),
  CONSTRAINT fruit_sale_lines_amount_check CHECK (
    kilos > 0
    AND price_per_kg > 0
    AND amount_cents > 0
    AND sort_order >= 0
  )
);

COMMENT ON TABLE public.fruit_sale_lines IS
  'Línea del tiquete: kilos netos de la salida por el precio de venta.';

CREATE INDEX IF NOT EXISTS fruit_sale_lines_sale_idx
  ON public.fruit_sale_lines (sale_id, sort_order);

CREATE OR REPLACE FUNCTION public.fruit_sale_lines_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  pick_id uuid;
BEGIN
  SELECT s.pick_list_id
    INTO pick_id
  FROM public.fruit_sales s
  WHERE s.id = NEW.sale_id
    AND s.client_id = NEW.client_id;
  IF pick_id IS NULL THEN
    RAISE EXCEPTION 'La línea no pertenece a esta venta.';
  END IF;
  IF NEW.pack_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.fruit_pick_list_packs pk
    WHERE pk.id = NEW.pack_id
      AND pk.client_id = NEW.client_id
      AND pk.pick_list_id = pick_id
  ) THEN
    RAISE EXCEPTION 'La salida no pertenece a este alistado.';
  END IF;
  IF NEW.pick_line_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.fruit_pick_list_lines l
    WHERE l.id = NEW.pick_line_id
      AND l.client_id = NEW.client_id
      AND l.pick_list_id = pick_id
  ) THEN
    RAISE EXCEPTION 'La línea no pertenece a este alistado.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fruit_sale_lines_guard ON public.fruit_sale_lines;
CREATE TRIGGER fruit_sale_lines_guard
  BEFORE INSERT OR UPDATE ON public.fruit_sale_lines
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_sale_lines_guard();

ALTER TABLE public.fruit_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fruit_sales FORCE ROW LEVEL SECURITY;
ALTER TABLE public.fruit_sale_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fruit_sale_lines FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_sales;
CREATE POLICY wardi_tenant_isolation ON public.fruit_sales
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_sale_lines;
CREATE POLICY wardi_tenant_isolation ON public.fruit_sale_lines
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_sales TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_sale_lines TO wardi_app;
GRANT EXECUTE ON FUNCTION public.fruit_sale_lines_guard() TO wardi_app;
