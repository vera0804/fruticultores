-- Número de asociado. Lo usa quien sí es socio. Si no lo escriben, el sistema asigna AF01, AF02…
-- Los números que ya tiene la asociación se conservan tal como los escriben.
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
  ADD COLUMN IF NOT EXISTS associate_number text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'associates_number_check') THEN
    ALTER TABLE public.associates
      ADD CONSTRAINT associates_number_check
      CHECK (
        associate_number IS NULL
        OR (
          char_length(btrim(associate_number)) BETWEEN 1 AND 20
          AND not_associate = false
        )
      );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS associates_number_uidx
  ON public.associates (client_id, lower(associate_number))
  WHERE associate_number IS NOT NULL;

COMMENT ON COLUMN public.associates.associate_number IS
  'Identificador del socio en la asociación. Único. Nulo si la persona no es socio. Si no se escribe, se asigna AF01, AF02 y así sucesivamente.';
