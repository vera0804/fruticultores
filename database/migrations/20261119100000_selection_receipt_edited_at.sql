-- La edición del recibo de selección guarda su propia fecha y hora.
-- La anulación sigue en voided_at. Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.fruit_selection_receipts
  ADD COLUMN IF NOT EXISTS updated_at timestamptz;

COMMENT ON COLUMN public.fruit_selection_receipts.updated_at IS
  'Momento de la última edición del recibo, en Costa Rica al mostrarlo. Nulo si no se ha editado.';
