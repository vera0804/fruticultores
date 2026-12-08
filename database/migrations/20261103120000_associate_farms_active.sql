-- Las fincas del asociado se inactivan. No se borran al editar el asociado.
-- Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.associate_farms
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS deactivated_at timestamptz;

COMMENT ON COLUMN public.associate_farms.is_active IS
  'Finca vigente. Inactiva conserva el registro y lo que ya se estimó.';
COMMENT ON COLUMN public.associate_farms.deactivated_at IS
  'Momento en que se inactivó. Nulo si está activa.';
