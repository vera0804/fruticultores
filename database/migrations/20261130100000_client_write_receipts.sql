-- Recuerda un alta hecha desde el navegador para no crearla dos veces
-- si la respuesta se pierde y la cola vuelve a enviarla.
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

CREATE TABLE IF NOT EXISTS public.client_write_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  resource text NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT client_write_receipts_resource_check CHECK (
    resource IN ('lot', 'worker', 'labor', 'labor_bulk', 'caliber')
  ),
  CONSTRAINT client_write_receipts_request_unique UNIQUE (client_id, request_id)
);

COMMENT ON TABLE public.client_write_receipts IS
  'Alta ya aplicada con el identificador que envió el navegador. Un reintento devuelve esta respuesta.';

CREATE INDEX IF NOT EXISTS client_write_receipts_client_idx
  ON public.client_write_receipts (client_id, created_at DESC);

ALTER TABLE public.client_write_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_write_receipts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.client_write_receipts;
CREATE POLICY wardi_tenant_isolation ON public.client_write_receipts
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.client_write_receipts TO wardi_app;
