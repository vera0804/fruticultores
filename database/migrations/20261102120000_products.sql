-- Catálogo de productos. El calibre de cada período apunta aquí.
-- Solo fruticultores_llano_bonito. No reescribe el esquema base.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;

  IF to_regclass('public.cabys') IS NULL
     OR to_regclass('public.taxes') IS NULL
     OR to_regclass('public.tax_types') IS NULL
     OR to_regclass('public.mag_decree_categories') IS NULL
     OR to_regclass('public.mag_decree_annex_items') IS NULL THEN
    RAISE EXCEPTION
      'Faltan los catálogos de Hacienda o del MAG. Termine de cargar Tablas.sql antes de esta migración.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wardi_app') THEN
    RAISE EXCEPTION 'Rol wardi_app no existe.';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  description text,
  unit_of_measure text NOT NULL DEFAULT 'kg',
  is_active boolean NOT NULL DEFAULT true,
  tax_scope text NOT NULL DEFAULT 'none',
  cabys_id uuid REFERENCES public.cabys(id),
  tax_id uuid REFERENCES public.taxes(id),
  list_tax_id uuid REFERENCES public.taxes(id),
  mag_decree_category_id integer REFERENCES public.mag_decree_categories(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT products_code_digits_check CHECK (code ~ '^[1-9][0-9]*$'),
  CONSTRAINT products_name_check CHECK (length(trim(name)) > 0),
  CONSTRAINT products_unit_check CHECK (
    length(trim(unit_of_measure)) BETWEEN 1 AND 32
  ),
  CONSTRAINT products_tax_scope_check CHECK (
    tax_scope IN ('none', 'sales', 'purchases', 'both')
  ),
  CONSTRAINT products_tax_when_scoped_check CHECK (
    (tax_scope = 'none' AND tax_id IS NULL)
    OR (tax_scope <> 'none' AND cabys_id IS NOT NULL AND tax_id IS NOT NULL)
  )
);

COMMENT ON TABLE public.products IS
  'Producto de la organización. El nombre es único; el precio por kilo sigue en el calibre de cada período.';
COMMENT ON COLUMN public.products.tax_scope IS
  'none, sales, purchases o both. Si no es none, el impuesto sale del CABYS.';
COMMENT ON COLUMN public.products.tax_id IS
  'Impuesto derivado del CABYS. No se elige a mano.';
COMMENT ON COLUMN public.products.list_tax_id IS
  'Impuesto de lista. Puede diferir del impuesto del CABYS.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_products_client_code
  ON public.products (client_id, code);

CREATE UNIQUE INDEX IF NOT EXISTS uq_products_client_name
  ON public.products (client_id, lower(trim(BOTH FROM name)));

CREATE INDEX IF NOT EXISTS products_client_id_idx
  ON public.products (client_id, is_active, name);

INSERT INTO public.products (client_id, code, name, unit_of_measure, is_active, tax_scope)
SELECT c.id, n.code, n.name, 'kg', true, 'none'
FROM public.clients c
CROSS JOIN (
  VALUES
    ('1', 'Supremo'),
    ('2', 'Super Extra'),
    ('3', 'Extra'),
    ('4', 'Extra 1'),
    ('5', 'Extra 2'),
    ('6', 'Primera'),
    ('7', 'Segunda'),
    ('8', 'Tercera'),
    ('9', 'Cuarta'),
    ('10', 'Canica'),
    ('11', 'Roña Grande'),
    ('12', 'Roña Pequeña'),
    ('13', 'Primera Criollo'),
    ('14', 'Segunda Criollo'),
    ('15', 'Tercera Criollo'),
    ('16', 'Morado'),
    ('17', 'Maduro'),
    ('18', 'Desecho')
) AS n(code, name)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.products p
  WHERE p.client_id = c.id
    AND lower(trim(BOTH FROM p.name)) = lower(trim(BOTH FROM n.name))
);

DO $$
DECLARE
  rec record;
  next_code bigint;
BEGIN
  FOR rec IN
    SELECT DISTINCT ON (c.client_id, lower(trim(BOTH FROM c.name)))
           c.client_id,
           trim(BOTH FROM c.name) AS name
    FROM public.calibers c
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.products p
      WHERE p.client_id = c.client_id
        AND lower(trim(BOTH FROM p.name)) = lower(trim(BOTH FROM c.name))
    )
    ORDER BY c.client_id, lower(trim(BOTH FROM c.name)), trim(BOTH FROM c.name)
  LOOP
    SELECT COALESCE(MAX(code::bigint), 0) + 1
      INTO next_code
    FROM public.products
    WHERE client_id = rec.client_id;

    INSERT INTO public.products (client_id, code, name, unit_of_measure, is_active, tax_scope)
    VALUES (rec.client_id, next_code::text, rec.name, 'kg', true, 'none');
  END LOOP;
END $$;

ALTER TABLE public.calibers
  ADD COLUMN IF NOT EXISTS product_id uuid REFERENCES public.products(id);

UPDATE public.calibers c
SET product_id = p.id
FROM public.products p
WHERE c.product_id IS NULL
  AND p.client_id = c.client_id
  AND lower(trim(BOTH FROM p.name)) = lower(trim(BOTH FROM c.name));

ALTER TABLE public.calibers
  ALTER COLUMN product_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS calibers_product_id_idx
  ON public.calibers (product_id);

COMMENT ON COLUMN public.calibers.product_id IS
  'Producto que corresponde al nombre de este calibre. El precio permanece en el período.';

CREATE OR REPLACE FUNCTION public.calibers_link_product()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  product_name text;
  found_id uuid;
  next_code bigint;
BEGIN
  product_name := trim(BOTH FROM NEW.name);
  IF product_name = '' THEN
    RAISE EXCEPTION 'El nombre del calibre es obligatorio.';
  END IF;

  SELECT id INTO found_id
  FROM public.products
  WHERE client_id = NEW.client_id
    AND lower(trim(BOTH FROM name)) = lower(product_name)
  LIMIT 1;

  IF found_id IS NULL THEN
    SELECT COALESCE(MAX(code::bigint), 0) + 1
      INTO next_code
    FROM public.products
    WHERE client_id = NEW.client_id;

    INSERT INTO public.products (
      client_id, code, name, unit_of_measure, is_active, tax_scope
    ) VALUES (
      NEW.client_id, next_code::text, product_name, 'kg', true, 'none'
    )
    RETURNING id INTO found_id;
  END IF;

  NEW.product_id := found_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS calibers_link_product ON public.calibers;
CREATE TRIGGER calibers_link_product
  BEFORE INSERT OR UPDATE OF name ON public.calibers
  FOR EACH ROW
  EXECUTE FUNCTION public.calibers_link_product();

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.products;
CREATE POLICY wardi_tenant_isolation ON public.products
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

GRANT SELECT, INSERT, UPDATE ON public.products TO wardi_app;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'cabys' AND c.relrowsecurity
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'cabys' AND cmd = 'SELECT'
  ) THEN
    CREATE POLICY cabys_read ON public.cabys FOR SELECT USING (true);
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'taxes' AND c.relrowsecurity
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'taxes' AND cmd = 'SELECT'
  ) THEN
    CREATE POLICY taxes_select ON public.taxes FOR SELECT USING (true);
  END IF;
END $$;

GRANT SELECT ON public.cabys TO wardi_app;
GRANT SELECT ON public.taxes TO wardi_app;
GRANT SELECT ON public.tax_types TO wardi_app;
GRANT SELECT ON public.mag_decree_categories TO wardi_app;
GRANT SELECT ON public.mag_decree_annex_items TO wardi_app;
GRANT EXECUTE ON FUNCTION public.calibers_link_product() TO wardi_app;
