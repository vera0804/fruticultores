-- Quita el módulo de aplicaciones (mezclas).
-- Conserva inventario, gastos y el resto de tablas ya en uso.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

DROP TABLE IF EXISTS public.mix_application_items;

ALTER TABLE public.inventory_consumptions
  DROP CONSTRAINT IF EXISTS fk_inv_cons_mix_app;

DROP INDEX IF EXISTS public.ix_inv_cons_mix_app;

ALTER TABLE public.inventory_consumptions
  DROP COLUMN IF EXISTS mix_application_id;

DROP TABLE IF EXISTS public.mix_applications;
