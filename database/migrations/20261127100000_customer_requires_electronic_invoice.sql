-- El cliente indica si requiere factura electrónica.
-- Si no la requiere, la venta no cobra el IVA del 1 % y no se envía a Hacienda.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS requires_electronic_invoice boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.customers.requires_electronic_invoice IS
  'Si es falso, el cliente es informal: la venta no lleva IVA del 1 % y no se emite factura electrónica. Solo queda el tiquete.';

ALTER TABLE public.fruit_sales
  ADD COLUMN IF NOT EXISTS charges_iva boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.fruit_sales.charges_iva IS
  'Copia, al emitir el tiquete, de si el cliente requería factura electrónica. Falso deja el IVA en cero.';
