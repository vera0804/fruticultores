-- Rol de la organización: miembro de junta. Ve todos los datos y no modifica nada.
-- El administrador sigue igual. El superadmin no se toca.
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
SELECT 'c3a1e8b2-7d44-4f1a-9c6e-2b8f0a1d4e77', 'junta'
WHERE NOT EXISTS (
  SELECT 1 FROM public.roles WHERE lower(btrim(name)) = 'junta'
);
