-- Quita el registro de producción de aguacate.
-- Conserva cosechas, calibres, inventario de fruta, labores, gastos y planilla.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

DROP TABLE IF EXISTS public.lot_production_allocations;
DROP TABLE IF EXISTS public.lot_production_details;
DROP TABLE IF EXISTS public.lot_production;
