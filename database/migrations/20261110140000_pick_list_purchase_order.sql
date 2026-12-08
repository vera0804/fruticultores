-- La orden de compra del cliente es opcional en el alistado.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.fruit_pick_lists
  ADD COLUMN IF NOT EXISTS purchase_order_on date,
  ADD COLUMN IF NOT EXISTS purchase_order_number text;

ALTER TABLE public.fruit_pick_lists
  DROP CONSTRAINT IF EXISTS fruit_pick_lists_purchase_order_check;

ALTER TABLE public.fruit_pick_lists
  ADD CONSTRAINT fruit_pick_lists_purchase_order_check CHECK (
    purchase_order_number IS NULL
    OR length(btrim(purchase_order_number)) BETWEEN 1 AND 40
  );

COMMENT ON COLUMN public.fruit_pick_lists.purchase_order_on IS
  'Fecha de la orden de compra del cliente. Opcional.';
COMMENT ON COLUMN public.fruit_pick_lists.purchase_order_number IS
  'Consecutivo de la orden de compra del cliente. Opcional.';
