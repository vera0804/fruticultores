-- Empresa: cantidad de socios. Fincas del menú pasan a asociados (físicos o jurídicos)
-- con fincas propias (área, árboles, altura y variedad, todos opcionales).
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.farms
  ADD COLUMN IF NOT EXISTS member_count integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'farms_member_count_check'
  ) THEN
    ALTER TABLE public.farms
      ADD CONSTRAINT farms_member_count_check
      CHECK (member_count IS NULL OR member_count >= 0);
  END IF;
END $$;

COMMENT ON COLUMN public.farms.member_count IS
  'Cantidad de socios declarada en la ficha de la empresa. Opcional.';

CREATE TABLE IF NOT EXISTS public.associates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id),
  farm_id uuid NOT NULL REFERENCES public.farms(id),
  person_type text NOT NULL,
  full_name text,
  national_id text,
  legal_name text,
  legal_id text,
  legal_representative text,
  contact_person text,
  phone text,
  email text,
  is_active boolean NOT NULL DEFAULT true,
  deactivated_at timestamptz,
  created_by_user_id uuid,
  updated_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT associates_person_type_check CHECK (person_type IN ('fisico', 'juridico')),
  CONSTRAINT associates_fisico_identity_check CHECK (
    person_type <> 'fisico'
    OR (btrim(COALESCE(full_name, '')) <> '' AND btrim(COALESCE(national_id, '')) <> '')
  ),
  CONSTRAINT associates_juridico_identity_check CHECK (
    person_type <> 'juridico'
    OR (
      btrim(COALESCE(legal_name, '')) <> ''
      AND btrim(COALESCE(legal_id, '')) <> ''
      AND btrim(COALESCE(legal_representative, '')) <> ''
      AND btrim(COALESCE(contact_person, '')) <> ''
    )
  )
);

COMMENT ON TABLE public.associates IS
  'Socios de la organización. Persona física o jurídica. Sustituye el alta de fincas como entidad principal.';
COMMENT ON COLUMN public.associates.person_type IS 'fisico | juridico';
COMMENT ON COLUMN public.associates.full_name IS 'Nombre del socio físico.';
COMMENT ON COLUMN public.associates.national_id IS 'Cédula del socio físico.';
COMMENT ON COLUMN public.associates.legal_name IS 'Razón social del socio jurídico.';
COMMENT ON COLUMN public.associates.legal_id IS 'Cédula jurídica.';
COMMENT ON COLUMN public.associates.legal_representative IS 'Representante legal.';
COMMENT ON COLUMN public.associates.contact_person IS 'Persona de contacto del socio jurídico.';
COMMENT ON COLUMN public.associates.phone IS 'Teléfono de contacto. Opcional.';
COMMENT ON COLUMN public.associates.email IS 'Correo de contacto. Opcional.';

CREATE INDEX IF NOT EXISTS associates_client_id_idx
  ON public.associates (client_id);

CREATE TABLE IF NOT EXISTS public.associate_farms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  associate_id uuid NOT NULL REFERENCES public.associates(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.clients(id),
  area_ha numeric(12,4),
  tree_count integer,
  height_m numeric(10,2),
  variety text,
  created_by_user_id uuid,
  updated_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT associate_farms_area_ha_check CHECK (area_ha IS NULL OR area_ha >= 0),
  CONSTRAINT associate_farms_tree_count_check CHECK (tree_count IS NULL OR tree_count >= 0),
  CONSTRAINT associate_farms_height_m_check CHECK (height_m IS NULL OR height_m >= 0)
);

COMMENT ON TABLE public.associate_farms IS
  'Fincas de un asociado. Área, árboles, altura y variedad pueden ser nulos. Un asociado puede tener varias.';
COMMENT ON COLUMN public.associate_farms.area_ha IS 'Área total en hectáreas. Opcional.';
COMMENT ON COLUMN public.associate_farms.tree_count IS 'Cantidad de árboles. Opcional.';
COMMENT ON COLUMN public.associate_farms.height_m IS 'Altura en metros. Opcional.';
COMMENT ON COLUMN public.associate_farms.variety IS 'Variedad. Opcional.';

CREATE INDEX IF NOT EXISTS associate_farms_associate_id_idx
  ON public.associate_farms (associate_id);

CREATE INDEX IF NOT EXISTS associate_farms_client_id_idx
  ON public.associate_farms (client_id);

ALTER TABLE public.associates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.associate_farms ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.associates;
CREATE POLICY wardi_tenant_isolation ON public.associates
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.associate_farms;
CREATE POLICY wardi_tenant_isolation ON public.associate_farms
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

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wardi_app') THEN
    RAISE EXCEPTION 'Rol wardi_app no existe.';
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.associates TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.associate_farms TO wardi_app;
