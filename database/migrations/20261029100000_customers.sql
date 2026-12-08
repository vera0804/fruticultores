-- Clientes que le compran fruta a la asociación. No son los asociados
-- ni la organización (clients). Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  id_type text NOT NULL,
  identification text NOT NULL,
  contact_same_as_customer boolean NOT NULL DEFAULT true,
  contact_name text,
  phone text,
  mobile text,
  whatsapp_same_as_mobile boolean NOT NULL DEFAULT true,
  whatsapp text,
  email text,
  other_email text,
  province_id integer REFERENCES public.provinces(id),
  canton_id integer REFERENCES public.cantons(id),
  district_id integer REFERENCES public.districts(id),
  country text NOT NULL DEFAULT 'Costa Rica',
  postal_code text,
  exact_address text,
  economic_activity_code text,
  economic_activity_name text,
  credit_days integer NOT NULL DEFAULT 0,
  max_credit_crc numeric(14,2) NOT NULL DEFAULT 0,
  max_credit_usd numeric(14,2) NOT NULL DEFAULT 0,
  credit_exchange_rate_applied numeric(14,6),
  block_if_overdue boolean NOT NULL DEFAULT false,
  observations text,
  is_mag_producer boolean NOT NULL DEFAULT false,
  mag_producer_status text,
  mag_producer_name text,
  mag_producer_checked_at timestamptz,
  use_customer_billing_data boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customers_code_check CHECK (length(btrim(code)) BETWEEN 1 AND 20),
  CONSTRAINT customers_name_check CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  CONSTRAINT customers_id_type_check CHECK (id_type IN ('fisica', 'juridica')),
  CONSTRAINT customers_identification_check CHECK (identification ~ '^[0-9]{1,20}$'),
  CONSTRAINT customers_credit_days_check CHECK (credit_days BETWEEN 0 AND 30),
  CONSTRAINT customers_credit_check CHECK (
    max_credit_crc >= 0
    AND max_credit_usd >= 0
    AND (credit_exchange_rate_applied IS NULL OR credit_exchange_rate_applied > 0)
  )
);

COMMENT ON TABLE public.customers IS
  'Compradores de fruta de la asociación. Se inactivan; no se borran.';
COMMENT ON COLUMN public.customers.credit_exchange_rate_applied IS
  'Tipo de cambio de venta del BCCR usado para calcular el crédito en la otra moneda.';
COMMENT ON COLUMN public.customers.is_mag_producer IS
  'Productor registrado en el MAG. Más adelante define si una venta agropecuaria lleva 1% o 13%.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_code
  ON public.customers (client_id, lower(btrim(code)));

CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_identification
  ON public.customers (client_id, identification);

CREATE INDEX IF NOT EXISTS customers_client_active_idx
  ON public.customers (client_id, is_active, code);

CREATE TABLE IF NOT EXISTS public.customer_billing_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  is_current boolean NOT NULL DEFAULT true,
  name text NOT NULL,
  id_type text NOT NULL,
  identification text NOT NULL,
  email text,
  phone text,
  province_id integer REFERENCES public.provinces(id),
  canton_id integer REFERENCES public.cantons(id),
  district_id integer REFERENCES public.districts(id),
  postal_code text,
  exact_address text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_billing_profiles_name_check CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  CONSTRAINT customer_billing_profiles_id_type_check CHECK (id_type IN ('fisica', 'juridica')),
  CONSTRAINT customer_billing_profiles_identification_check CHECK (identification ~ '^[0-9]{1,20}$')
);

COMMENT ON TABLE public.customer_billing_profiles IS
  'Datos de facturación cuando no son los del cliente. El perfil anterior queda con is_current = false.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_billing_current
  ON public.customer_billing_profiles (customer_id)
  WHERE is_current;

CREATE INDEX IF NOT EXISTS customer_billing_profiles_client_idx
  ON public.customer_billing_profiles (client_id, customer_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.customer_billing_profiles_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.customers c
    WHERE c.id = NEW.customer_id
      AND c.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'La facturación no pertenece a un cliente de esta organización.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS customer_billing_profiles_guard ON public.customer_billing_profiles;
CREATE TRIGGER customer_billing_profiles_guard
  BEFORE INSERT OR UPDATE ON public.customer_billing_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.customer_billing_profiles_guard();

ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_billing_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.customers;
CREATE POLICY wardi_tenant_isolation ON public.customers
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.customer_billing_profiles;
CREATE POLICY wardi_tenant_isolation ON public.customer_billing_profiles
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.customers TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_billing_profiles TO wardi_app;
GRANT EXECUTE ON FUNCTION public.customer_billing_profiles_guard() TO wardi_app;
