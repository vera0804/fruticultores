-- El acceso de cada organización queda solo para administrador.
-- El rol de plataforma superadmin no se toca.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.users u
    INNER JOIN public.roles r ON r.id = u.role_id
    WHERE lower(trim(r.name)) = 'operario'
  ) THEN
    RAISE EXCEPTION
      'Hay usuarios con rol operario. No se elimina el rol mientras sigan asignados.';
  END IF;
END $$;

DELETE FROM public.roles
WHERE lower(trim(name)) = 'operario';
