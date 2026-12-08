-- Facturación electrónica v4.4, aparte del tiquete interno de ventas.
-- Solo fruticultores_llano_bonito. El ambiente de envío queda fijo en STAG en la API.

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

CREATE TABLE IF NOT EXISTS public.fe_settings (
  client_id uuid PRIMARY KEY REFERENCES public.clients(id) ON DELETE CASCADE,
  issuer_id_type text,
  issuer_identification text,
  issuer_name text,
  issuer_email text,
  issuer_phone text,
  province_id integer REFERENCES public.provinces(id),
  canton_id integer REFERENCES public.cantons(id),
  district_id integer REFERENCES public.districts(id),
  address text,
  activity_code text,
  proveedor_sistemas text,
  establishment_code text NOT NULL DEFAULT '001',
  terminal_code text NOT NULL DEFAULT '00001',
  atv_username text,
  atv_password_enc text,
  p12_enc text,
  pin_enc text,
  cert_not_after timestamptz,
  contingency boolean NOT NULL DEFAULT false,
  email_on_accept boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fe_settings_establishment_check CHECK (establishment_code ~ '^[0-9]{3}$'),
  CONSTRAINT fe_settings_terminal_check CHECK (terminal_code ~ '^[0-9]{5}$'),
  CONSTRAINT fe_settings_id_type_check CHECK (
    issuer_id_type IS NULL OR issuer_id_type IN ('01', '02', '03', '04', '05', '06')
  )
);

COMMENT ON TABLE public.fe_settings IS
  'Datos del emisor para Hacienda. La clave ATV, el PIN y el .p12 van cifrados. El envío real solo sale a STAG.';

CREATE TABLE IF NOT EXISTS public.fe_counters (
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  establishment_code text NOT NULL,
  terminal_code text NOT NULL,
  document_type text NOT NULL,
  last_number integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, establishment_code, terminal_code, document_type),
  CONSTRAINT fe_counters_type_check CHECK (
    document_type IN ('01', '02', '03', '04', '05', '06', '07', '08')
  ),
  CONSTRAINT fe_counters_number_check CHECK (last_number >= 0)
);

CREATE TABLE IF NOT EXISTS public.fe_documents (
  id uuid PRIMARY KEY,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  source_kind text NOT NULL,
  source_id uuid NOT NULL,
  parent_document_id uuid REFERENCES public.fe_documents(id),
  client_request_id uuid NOT NULL,
  document_type text NOT NULL,
  clave text NOT NULL,
  consecutive text NOT NULL,
  consult_clave text NOT NULL,
  situation text NOT NULL,
  fiscal_status text NOT NULL,
  rejection_origin text,
  mh_ind_estado text,
  mh_message text,
  issued_at timestamptz NOT NULL,
  sent_at timestamptz,
  accepted_at timestamptz,
  receiver_name text,
  receiver_email text,
  total_amount numeric(18, 5) NOT NULL,
  xml_unsigned text,
  xml_signed text,
  xml_sha256 text,
  pdf bytea,
  payload jsonb NOT NULL,
  attempt_count integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz,
  last_error text,
  gave_up boolean NOT NULL DEFAULT false,
  created_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fe_documents_kind_check CHECK (source_kind IN ('fruit_sale', 'purchase')),
  CONSTRAINT fe_documents_type_check CHECK (
    document_type IN ('01', '02', '03', '04', '05', '06', '07', '08')
  ),
  CONSTRAINT fe_documents_situation_check CHECK (situation IN ('1', '2', '3')),
  CONSTRAINT fe_documents_status_check CHECK (
    fiscal_status IN ('queued', 'sent', 'accepted', 'rejected', 'error')
  ),
  CONSTRAINT fe_documents_origin_check CHECK (
    rejection_origin IS NULL OR rejection_origin IN ('xsd', 'mh')
  ),
  CONSTRAINT fe_documents_clave_check CHECK (clave ~ '^[0-9A-Za-z]{50}$'),
  CONSTRAINT fe_documents_consecutive_check CHECK (consecutive ~ '^[0-9]{20}$'),
  CONSTRAINT fe_documents_attempt_check CHECK (attempt_count >= 0)
);

COMMENT ON TABLE public.fe_documents IS
  'Comprobante de Hacienda. No reemplaza el tiquete interno de la venta.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_fe_documents_request
  ON public.fe_documents (client_id, client_request_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_fe_documents_clave
  ON public.fe_documents (client_id, clave, consecutive);

CREATE UNIQUE INDEX IF NOT EXISTS uq_fe_documents_open_sale
  ON public.fe_documents (client_id, source_id)
  WHERE source_kind = 'fruit_sale'
    AND document_type IN ('01', '04')
    AND fiscal_status IN ('queued', 'sent', 'accepted', 'error');

CREATE INDEX IF NOT EXISTS fe_documents_client_idx
  ON public.fe_documents (client_id, created_at DESC);

CREATE INDEX IF NOT EXISTS fe_documents_retry_idx
  ON public.fe_documents (next_attempt_at)
  WHERE fiscal_status IN ('queued', 'sent', 'error') AND gave_up = false;

ALTER TABLE public.fe_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fe_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE public.fe_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fe_counters FORCE ROW LEVEL SECURITY;
ALTER TABLE public.fe_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fe_documents FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fe_settings;
CREATE POLICY wardi_tenant_isolation ON public.fe_settings
  USING (
    public.app_platform_access()
    OR (
      client_id IS NOT NULL
      AND public.app_current_tenant_id() IS NOT NULL
      AND client_id = public.app_current_tenant_id()
    )
  )
  WITH CHECK (
    public.app_platform_access()
    OR (
      client_id IS NOT NULL
      AND public.app_current_tenant_id() IS NOT NULL
      AND client_id = public.app_current_tenant_id()
    )
  );

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fe_counters;
CREATE POLICY wardi_tenant_isolation ON public.fe_counters
  USING (
    public.app_platform_access()
    OR (
      client_id IS NOT NULL
      AND public.app_current_tenant_id() IS NOT NULL
      AND client_id = public.app_current_tenant_id()
    )
  )
  WITH CHECK (
    public.app_platform_access()
    OR (
      client_id IS NOT NULL
      AND public.app_current_tenant_id() IS NOT NULL
      AND client_id = public.app_current_tenant_id()
    )
  );

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fe_documents;
CREATE POLICY wardi_tenant_isolation ON public.fe_documents
  USING (
    public.app_platform_access()
    OR (
      client_id IS NOT NULL
      AND public.app_current_tenant_id() IS NOT NULL
      AND client_id = public.app_current_tenant_id()
    )
  )
  WITH CHECK (
    public.app_platform_access()
    OR (
      client_id IS NOT NULL
      AND public.app_current_tenant_id() IS NOT NULL
      AND client_id = public.app_current_tenant_id()
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.fe_settings TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fe_counters TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fe_documents TO wardi_app;
