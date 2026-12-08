-- Un no asociado puede llevar un precio por kilo distinto al del período.
-- El avance guarda ese precio. NULL significa usar el precio del calibre.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.fruit_selection_draft_lines
  ADD COLUMN IF NOT EXISTS price_per_kg numeric(14,2);

ALTER TABLE public.fruit_selection_draft_lines
  DROP CONSTRAINT IF EXISTS fruit_selection_draft_lines_price_check;

ALTER TABLE public.fruit_selection_draft_lines
  ADD CONSTRAINT fruit_selection_draft_lines_price_check CHECK (
    price_per_kg IS NULL OR price_per_kg >= 0
  );

COMMENT ON COLUMN public.fruit_selection_draft_lines.price_per_kg IS
  'Precio por kilo de este recibo cuando el lote es de un no asociado. NULL usa el precio del calibre.';
