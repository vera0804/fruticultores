-- Quita el inventario de insumos (existencias, movimientos, catálogo y marcas).
-- Conserva la fruta, los gastos, las labores y el resto de módulos.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

DROP TABLE IF EXISTS public.inventory_consumption_layers;
DROP TABLE IF EXISTS public.inventory_movement_layers;

ALTER TABLE public.inventory_movements
  DROP CONSTRAINT IF EXISTS fk_inv_mov_adjust_layer;
ALTER TABLE public.inventory_movements
  DROP CONSTRAINT IF EXISTS fk_inv_mov_out_source_layer;

DROP TABLE IF EXISTS public.inventory_layers;
DROP TABLE IF EXISTS public.inventory_consumptions;
DROP TABLE IF EXISTS public.inventory_movements;
DROP TABLE IF EXISTS public.inventory_item_ingredients;
DROP TABLE IF EXISTS public.inventory_items;
DROP TABLE IF EXISTS public.inventory_brands;
DROP TABLE IF EXISTS public.inventory_categories;

DROP TYPE IF EXISTS public.movement_type;
