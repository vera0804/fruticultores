-- El tiquete guarda si el cliente ya pagó, la fecha y el medio.
-- Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.fruit_sales
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'pendiente',
  ADD COLUMN IF NOT EXISTS paid_on date,
  ADD COLUMN IF NOT EXISTS payment_method text;

ALTER TABLE public.fruit_sales
  DROP CONSTRAINT IF EXISTS fruit_sales_payment_check;

ALTER TABLE public.fruit_sales
  ADD CONSTRAINT fruit_sales_payment_check CHECK (
    (
      payment_status = 'pendiente'
      AND paid_on IS NULL
      AND payment_method IS NULL
    )
    OR (
      payment_status = 'pagado'
      AND paid_on IS NOT NULL
      AND payment_method IN ('efectivo', 'transferencia', 'sinpe', 'cheque', 'tarjeta')
    )
  );

COMMENT ON COLUMN public.fruit_sales.payment_status IS
  'pendiente o pagado. La anulación sigue en voided_at.';
COMMENT ON COLUMN public.fruit_sales.paid_on IS
  'Día del cobro en Costa Rica. Nulo mientras el tiquete está pendiente.';
COMMENT ON COLUMN public.fruit_sales.payment_method IS
  'efectivo, transferencia, sinpe, cheque o tarjeta.';
