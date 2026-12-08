-- Devolución al inventario cuando una nota de crédito lo indica.
-- Los kilos vuelven como cajas fuera de cámara. Solo fruticultores_llano_bonito.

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

CREATE TABLE IF NOT EXISTS public.fruit_credit_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES public.fe_documents(id),
  sale_line_id uuid NOT NULL REFERENCES public.fruit_sale_lines(id),
  pick_line_id uuid NOT NULL REFERENCES public.fruit_pick_list_lines(id),
  kilos numeric(14,2) NOT NULL,
  created_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fruit_credit_returns_kilos_check CHECK (kilos > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_fruit_credit_returns_line
  ON public.fruit_credit_returns (client_id, document_id, pick_line_id);

CREATE INDEX IF NOT EXISTS fruit_credit_returns_pick_idx
  ON public.fruit_credit_returns (client_id, pick_line_id);

COMMENT ON TABLE public.fruit_credit_returns IS
  'Kilos que una nota de crédito devolvió al inventario. Evita devolver dos veces la misma fruta.';

ALTER TABLE public.fruit_credit_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fruit_credit_returns FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_credit_returns;
CREATE POLICY wardi_tenant_isolation ON public.fruit_credit_returns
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_credit_returns TO wardi_app;
