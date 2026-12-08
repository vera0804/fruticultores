-- Neto que pidió el cliente en cada salida del alistado.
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
  ADD COLUMN IF NOT EXISTS ordered_net_kg numeric(14,2);

COMMENT ON COLUMN public.fruit_pick_list_packs.ordered_net_kg IS
  'Kilos netos que pidió el cliente para este calibre. La merma del cliente es 0,5 kg por caja y no se guarda.';

ALTER TABLE public.fruit_pick_list_packs
  DROP CONSTRAINT IF EXISTS fruit_pick_list_packs_check;

ALTER TABLE public.fruit_pick_list_packs
  ADD CONSTRAINT fruit_pick_list_packs_check CHECK (
    (ordered_net_kg IS NULL OR ordered_net_kg > 0)
    AND (
      (
        box_count >= 1
        AND gross_kg > 0
        AND tare_kg = round(box_count * 1.5, 2)
        AND net_kg = gross_kg - tare_kg
        AND net_kg > 0
        AND book_kg > 0
        AND shrink_kg = book_kg - net_kg
      )
      OR (
        box_count = 0
        AND gross_kg = 0
        AND tare_kg = 0
        AND net_kg = book_kg
        AND book_kg > 0
        AND shrink_kg = 0
      )
    )
  );
