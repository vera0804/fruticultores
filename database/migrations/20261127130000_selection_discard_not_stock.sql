-- El desecho de la selección se paga, pero no queda como inventario disponible.
-- Esos kilos se guardan aparte para que el lote siga cuadrando con el peso de la fruta.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.fruit_stock_lines
  DROP CONSTRAINT IF EXISTS fruit_stock_lines_location_check;

ALTER TABLE public.fruit_stock_lines
  ADD CONSTRAINT fruit_stock_lines_location_check CHECK (
    (
      location_kind = 'chamber'
      AND cold_room_id IS NOT NULL
    )
    OR (
      location_kind IN ('boxes', 'delivered', 'shrink', 'discard')
      AND cold_room_id IS NULL
    )
  );

COMMENT ON COLUMN public.fruit_stock_lines.location_kind IS
  'chamber | boxes | delivered | shrink | discard. delivered, shrink y discard no se muestran como inventario disponible. discard es el desecho pagado al asociado.';
