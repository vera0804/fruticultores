-- Rol de la organización: planta. Registra recepción, preselección y alistado.
-- No aprueba ni ve precios. El administrador sigue igual.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

INSERT INTO public.roles (id, name)
SELECT 'a8e4c1d0-6b52-4e7a-9f13-5d2c8b0e4a61', 'planta'
WHERE NOT EXISTS (
  SELECT 1 FROM public.roles WHERE lower(btrim(name)) = 'planta'
);
