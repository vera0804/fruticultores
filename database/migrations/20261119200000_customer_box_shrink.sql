-- Merma por caja con la que compra el cliente.
-- Nulo: todavía no está definida. Cero: el cliente no tiene merma por caja.
-- Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS box_shrink_kg numeric(14,2);

ALTER TABLE public.customers
  DROP CONSTRAINT IF EXISTS customers_box_shrink_kg_check;

ALTER TABLE public.customers
  ADD CONSTRAINT customers_box_shrink_kg_check
  CHECK (box_shrink_kg IS NULL OR box_shrink_kg >= 0);

COMMENT ON COLUMN public.customers.box_shrink_kg IS
  'Kilos de merma por caja que compra el cliente. Nulo si falta definirla. Cero si no aplica.';

ALTER TABLE public.fruit_pick_lists
  ADD COLUMN IF NOT EXISTS box_shrink_kg numeric(14,2);

ALTER TABLE public.fruit_pick_lists
  DROP CONSTRAINT IF EXISTS fruit_pick_lists_box_shrink_kg_check;

ALTER TABLE public.fruit_pick_lists
  ADD CONSTRAINT fruit_pick_lists_box_shrink_kg_check
  CHECK (box_shrink_kg IS NULL OR box_shrink_kg >= 0);

COMMENT ON COLUMN public.fruit_pick_lists.box_shrink_kg IS
  'Merma por caja usada en este alistado. La merma del cliente es este valor por cada caja y no se guarda como total.';
