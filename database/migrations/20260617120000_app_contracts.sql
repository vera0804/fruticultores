-- Aceptación de términos y condiciones por organización (cliente).
-- Un registro activo por client_id; la versión vigente se compara con APP_CONTRACT_VERSION en la API.

CREATE TABLE IF NOT EXISTS public.app_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  version character varying(32) NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT NOW(),
  accepted_by uuid NOT NULL REFERENCES public.users(id),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_contracts_client_id
  ON public.app_contracts (client_id);

CREATE INDEX IF NOT EXISTS idx_app_contracts_client_active
  ON public.app_contracts (client_id)
  WHERE is_active = true;

CREATE UNIQUE INDEX IF NOT EXISTS uq_app_contracts_one_active_per_client
  ON public.app_contracts (client_id)
  WHERE is_active = true;

COMMENT ON TABLE public.app_contracts IS
  'Aceptación de términos por organización. Un solo registro activo por cliente; la versión debe coincidir con APP_CONTRACT_VERSION.';
COMMENT ON COLUMN public.app_contracts.version IS
  'Versión del contrato aceptada (p. ej. 1.0, 1.1).';
COMMENT ON COLUMN public.app_contracts.accepted_by IS
  'Usuario administrador que registró la aceptación en nombre de la organización.';
COMMENT ON COLUMN public.app_contracts.is_active IS
  'Solo un registro activo por client_id; al aceptar una nueva versión se desactivan los anteriores.';
