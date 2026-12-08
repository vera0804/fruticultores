-- Variedades de las fincas del asociado, tomadas del catálogo avocado_varieties.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.associate_farm_avocado_varieties (
  associate_farm_id uuid NOT NULL REFERENCES public.associate_farms(id) ON DELETE CASCADE,
  avocado_variety_id uuid NOT NULL REFERENCES public.avocado_varieties(id) ON DELETE RESTRICT,
  client_id uuid NOT NULL REFERENCES public.clients(id),
  is_active boolean NOT NULL DEFAULT true,
  created_by_user_id uuid,
  updated_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (associate_farm_id, avocado_variety_id)
);

COMMENT ON TABLE public.associate_farm_avocado_varieties IS
  'Variedades marcadas en una finca del asociado. El catálogo es avocado_varieties. La cantidad de árboles no se reparte entre variedades.';

CREATE INDEX IF NOT EXISTS associate_farm_avocado_varieties_variety_idx
  ON public.associate_farm_avocado_varieties (avocado_variety_id);

ALTER TABLE public.associate_farm_avocado_varieties ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.associate_farm_avocado_varieties;
CREATE POLICY wardi_tenant_isolation ON public.associate_farm_avocado_varieties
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.associate_farm_avocado_varieties TO wardi_app;

INSERT INTO public.avocado_varieties (id, name, display_name, is_active)
SELECT v.id, v.name, v.display_name, true
FROM (
  VALUES
    ('f2e782b3-cd13-4d4e-a51a-f7e4ebfe75b9'::uuid, 'hass', 'Hass'),
    ('5045b582-50fa-49f8-93d3-968d6098451d'::uuid, 'fuerte', 'Fuerte'),
    ('88cbfbdd-b1ab-402b-9638-170e9eaa3297'::uuid, 'reed', 'Reed'),
    ('0805d248-88ba-4c48-8f9e-7001c0568ee1'::uuid, 'pinkerton', 'Pinkerton'),
    ('80b9c818-b785-436d-9225-876a0be5105b'::uuid, 'bacon', 'Bacon'),
    ('989e25ce-b7a6-4b1e-853b-ac4042538d8f'::uuid, 'zutano', 'Zutano'),
    ('f46ad415-9782-4a2a-87a0-7c20a418dbce'::uuid, 'gwen', 'Gwen'),
    ('ecb2ce02-c3b3-45a7-b90c-d0d25011a3b6'::uuid, 'lamb_hass', 'Lamb Hass'),
    ('d98d7a9f-4c66-4b75-928e-1cc741adb84e'::uuid, 'mexicola', 'Mexicola'),
    ('56660a91-adda-4f24-a111-0da5df540b97'::uuid, 'mexicola_grande', 'Mexicola Grande'),
    ('d1a28bee-2f06-48e0-8a29-fc08e9a16649'::uuid, 'criollo', 'Criollo'),
    ('b44f2f2b-9887-41bf-bb3b-3f005e4ef2f7'::uuid, 'choquette', 'Choquette'),
    ('6911e288-7182-4df0-a47d-5bbbd264f11a'::uuid, 'booth_7', 'Booth 7'),
    ('d03af1fc-b32f-4c85-9972-433a5f2d5b38'::uuid, 'lula', 'Lula'),
    ('8d1ee242-6d46-4343-82f6-14b64bc3f8a8'::uuid, 'monroe', 'Monroe'),
    ('a18772d9-f1ca-4d51-bcf7-1a8dc55ba42a'::uuid, 'hall', 'Hall'),
    ('eac21f1f-16f6-414a-bc64-f5549c5e31b9'::uuid, 'simpson', 'Simpson')
) AS v(id, name, display_name)
WHERE NOT EXISTS (
  SELECT 1 FROM public.avocado_varieties existing
  WHERE lower(existing.name) = lower(v.name)
);
