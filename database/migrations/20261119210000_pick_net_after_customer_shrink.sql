-- El neto de la salida es el bruto menos la merma del cliente y el peso de las cajas.
-- La merma del inventario sigue siendo los kilos apartados menos la fruta pesada.
-- Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.fruit_pick_list_packs
  ADD COLUMN IF NOT EXISTS customer_shrink_kg numeric(14,2) NOT NULL DEFAULT 0;

ALTER TABLE public.fruit_pick_list_packs
  DROP CONSTRAINT IF EXISTS fruit_pick_list_packs_check;

ALTER TABLE public.fruit_pick_list_packs
  ADD CONSTRAINT fruit_pick_list_packs_check CHECK (
    customer_shrink_kg >= 0
    AND (ordered_net_kg IS NULL OR ordered_net_kg > 0)
    AND (
      (
        box_count >= 1
        AND gross_kg > 0
        AND tare_kg = round(box_count * 1.5, 2)
        AND net_kg = gross_kg - tare_kg - customer_shrink_kg
        AND net_kg > 0
        AND book_kg > 0
        AND shrink_kg = book_kg - gross_kg + tare_kg
      )
      OR (
        box_count = 0
        AND gross_kg = 0
        AND tare_kg = 0
        AND customer_shrink_kg = 0
        AND net_kg = book_kg
        AND book_kg > 0
        AND shrink_kg = 0
      )
    )
  );

COMMENT ON COLUMN public.fruit_pick_list_packs.customer_shrink_kg IS
  'Merma del cliente en esta salida: los kilos por caja de su ficha, o los indicados en el alistado, por la cantidad de cajas.';
COMMENT ON COLUMN public.fruit_pick_list_packs.net_kg IS
  'Peso neto de la salida: bruto menos la merma del cliente y menos 1,5 kg por caja.';
COMMENT ON COLUMN public.fruit_pick_list_packs.shrink_kg IS
  'Merma del inventario: kilos apartados menos la fruta pesada, sin la merma del cliente.';
