-- Una devolución recalcula el monto de la venta. El total puede quedar en cero
-- si el cliente devuelve toda la fruta. Solo fruticultores_llano_bonito.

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

ALTER TABLE public.fruit_sale_lines
  DROP CONSTRAINT IF EXISTS fruit_sale_lines_amount_check;

ALTER TABLE public.fruit_sale_lines
  ADD CONSTRAINT fruit_sale_lines_amount_check CHECK (
    kilos > 0
    AND price_per_kg > 0
    AND amount_cents >= 0
    AND sort_order >= 0
  );

ALTER TABLE public.fruit_sales
  DROP CONSTRAINT IF EXISTS fruit_sales_money_check;

ALTER TABLE public.fruit_sales
  ADD CONSTRAINT fruit_sales_money_check CHECK (
    subtotal_cents >= 0
    AND iva_cents >= 0
    AND total_cents = subtotal_cents + iva_cents
  );

CREATE OR REPLACE FUNCTION public.fruit_sale_line_billable_kg(p_client_id uuid, p_line_id uuid)
RETURNS numeric
LANGUAGE sql
STABLE
AS $$
  SELECT GREATEST(
    l.kilos
    - COALESCE((
        SELECT SUM(r.kilos)
        FROM public.fruit_sale_returns r
        WHERE r.sale_line_id = l.id
          AND r.client_id = l.client_id
      ), 0)
    - COALESCE((
        SELECT SUM(r.kilos)
        FROM public.fruit_credit_returns r
        WHERE r.sale_line_id = l.id
          AND r.client_id = l.client_id
      ), 0),
    0
  )
  FROM public.fruit_sale_lines l
  WHERE l.id = p_line_id
    AND l.client_id = p_client_id;
$$;

COMMENT ON FUNCTION public.fruit_sale_line_billable_kg(uuid, uuid) IS
  'Kilos de la línea que siguen cobrados, después de las devoluciones del cliente.';

GRANT EXECUTE ON FUNCTION public.fruit_sale_line_billable_kg(uuid, uuid) TO wardi_app;
