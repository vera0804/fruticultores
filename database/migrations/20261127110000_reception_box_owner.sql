-- En la recepción se anota si las cajas son de la Asociación o del asociado.
-- No cambia el peso, la tara ni el inventario.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.fruit_lots
  ADD COLUMN IF NOT EXISTS box_owner text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fruit_lots_box_owner_check') THEN
    ALTER TABLE public.fruit_lots
      ADD CONSTRAINT fruit_lots_box_owner_check
      CHECK (box_owner IS NULL OR box_owner IN ('asociacion', 'asociado'));
  END IF;
END $$;

COMMENT ON COLUMN public.fruit_lots.box_owner IS
  'Dueño de las cajas de la recepción: asociacion o asociado. Nulo en lotes que no son recepción.';
