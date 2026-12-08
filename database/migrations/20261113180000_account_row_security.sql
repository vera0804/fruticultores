-- Aísla users, sessions y clients.
-- Sin app.tenant_id ni app.platform no se ve ninguna fila.
-- app.platform=on queda para login, sesiones, el cron de licencias y el superadministrador.
-- Una empresa solo ve sus usuarios y su propia fila de clients.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.app_platform_access() RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO pg_catalog, public
AS $$
  SELECT coalesce(current_setting('app.platform', true), '') = 'on'
$$;

GRANT EXECUTE ON FUNCTION public.app_platform_access() TO wardi_app;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.users;
CREATE POLICY wardi_tenant_isolation ON public.users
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.sessions;
CREATE POLICY wardi_tenant_isolation ON public.sessions
  USING (
    public.app_platform_access()
    OR (
      public.app_current_tenant_id() IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.id = sessions.user_id
          AND u.client_id = public.app_current_tenant_id()
      )
    )
  )
  WITH CHECK (
    public.app_platform_access()
    OR (
      public.app_current_tenant_id() IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.id = sessions.user_id
          AND u.client_id = public.app_current_tenant_id()
      )
    )
  );

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.clients;
CREATE POLICY wardi_tenant_isolation ON public.clients
  USING (
    public.app_platform_access()
    OR (
      public.app_current_tenant_id() IS NOT NULL
      AND id = public.app_current_tenant_id()
    )
  )
  WITH CHECK (public.app_platform_access());

ALTER TABLE public.users FORCE ROW LEVEL SECURITY;
ALTER TABLE public.sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.clients FORCE ROW LEVEL SECURITY;
