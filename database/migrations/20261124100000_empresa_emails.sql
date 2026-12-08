-- Correo de la empresa y correo del emisor en facturación electrónica.
-- Pueden ser el mismo. El de facturación se copia al emisor si ya hay configuración.
-- Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.farms
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS fe_email text;

COMMENT ON COLUMN public.farms.email IS
  'Correo electrónico de la empresa.';
COMMENT ON COLUMN public.farms.fe_email IS
  'Correo del emisor en facturación electrónica. Puede ser el mismo que el correo de la empresa.';

UPDATE public.farms AS f
SET fe_email = btrim(s.issuer_email)
FROM public.fe_settings AS s
WHERE s.client_id = f.client_id
  AND f.is_active = true
  AND f.fe_email IS NULL
  AND s.issuer_email IS NOT NULL
  AND btrim(s.issuer_email) <> '';
