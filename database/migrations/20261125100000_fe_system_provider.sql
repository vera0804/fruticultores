-- Proveedor de sistemas fijo: cédula de Vera Valverde Navarro.
-- Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

UPDATE public.fe_settings
SET proveedor_sistemas = '114990034',
    updated_at = now()
WHERE client_id IS NOT NULL
  AND proveedor_sistemas IS DISTINCT FROM '114990034';
