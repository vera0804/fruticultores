-- Gastos de operación de la asociación: luz, agua, combustible, limpieza y similares.
-- No se piden finca ni lote, y no se reparten por hectáreas.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.association_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES public.expense_categories(id),
  exp_date date NOT NULL,
  description text,
  supplier_name text,
  invoice_number text,
  currency text NOT NULL DEFAULT 'CRC',
  fx_rate numeric(14,6),
  amount_input numeric(14,2) NOT NULL,
  amount numeric(14,2) NOT NULL,
  amount_crc numeric(14,2) NOT NULL,
  amount_usd numeric(14,2),
  is_active boolean NOT NULL DEFAULT true,
  created_by_user_id uuid,
  updated_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT association_expenses_currency_check CHECK (currency = ANY (ARRAY['CRC'::text, 'USD'::text])),
  CONSTRAINT association_expenses_amount_check CHECK (
    amount >= 0
    AND amount_crc >= 0
    AND amount_input >= 0
    AND (amount_usd IS NULL OR amount_usd >= 0)
  ),
  CONSTRAINT association_expenses_fx_check CHECK (
    (currency = 'CRC' AND fx_rate IS NULL AND amount_usd IS NULL)
    OR (currency = 'USD' AND fx_rate > 0 AND amount_usd IS NOT NULL)
  ),
  CONSTRAINT association_expenses_description_check CHECK (
    description IS NULL OR length(btrim(description)) BETWEEN 1 AND 500
  ),
  CONSTRAINT association_expenses_supplier_check CHECK (
    supplier_name IS NULL OR length(btrim(supplier_name)) BETWEEN 1 AND 120
  ),
  CONSTRAINT association_expenses_invoice_check CHECK (
    invoice_number IS NULL OR length(btrim(invoice_number)) BETWEEN 1 AND 40
  )
);

COMMENT ON TABLE public.association_expenses IS
  'Gasto de operación de la asociación. No pertenece a una finca ni a un lote.';
COMMENT ON COLUMN public.association_expenses.supplier_name IS
  'A quién se le pagó. Opcional.';
COMMENT ON COLUMN public.association_expenses.invoice_number IS
  'Número de factura o comprobante. Opcional.';

CREATE INDEX IF NOT EXISTS association_expenses_client_date_idx
  ON public.association_expenses (client_id, exp_date DESC);

CREATE OR REPLACE FUNCTION public.association_expenses_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.expense_categories c
    WHERE c.id = NEW.category_id
      AND c.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'La categoría no pertenece a esta organización.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS association_expenses_guard ON public.association_expenses;
CREATE TRIGGER association_expenses_guard
  BEFORE INSERT OR UPDATE ON public.association_expenses
  FOR EACH ROW
  EXECUTE FUNCTION public.association_expenses_guard();

ALTER TABLE public.association_expenses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.association_expenses;
CREATE POLICY wardi_tenant_isolation ON public.association_expenses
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.association_expenses TO wardi_app;
GRANT EXECUTE ON FUNCTION public.association_expenses_guard() TO wardi_app;

INSERT INTO public.expense_categories (client_id, name, name_norm, status)
SELECT c.id, v.name, v.name_norm, 'activo'
FROM public.clients c
CROSS JOIN (
  VALUES
    ('Luz', 'luz'),
    ('Agua', 'agua'),
    ('Combustible', 'combustible'),
    ('Limpieza', 'limpieza'),
    ('Mantenimiento', 'mantenimiento'),
    ('Empaque', 'empaque'),
    ('Transporte', 'transporte'),
    ('Alquiler', 'alquiler'),
    ('Comunicaciones', 'comunicaciones'),
    ('Otros', 'otros')
) AS v(name, name_norm)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.expense_categories ec
  WHERE ec.client_id = c.id
    AND ec.name_norm = v.name_norm
);
