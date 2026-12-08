-- Marca "No asociado", distinta de activo/inactivo.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.associates
  ADD COLUMN IF NOT EXISTS not_associate boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.associates.not_associate IS
  'True cuando la persona está registrada pero no forma parte de la asociación. Independiente de is_active.';
