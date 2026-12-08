-- Tipos de fruta. Los calibres quedan por fruta. Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.fruit_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  name text NOT NULL,
  storage_mode text NOT NULL,
  is_system boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_by_user_id uuid,
  updated_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fruit_types_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  CONSTRAINT fruit_types_storage_mode_check CHECK (storage_mode IN ('calibers', 'kilos'))
);

COMMENT ON TABLE public.fruit_types IS
  'Frutas que recibe la asociación. storage_mode calibers usa períodos de calibres; kilos se guarda solo por peso.';
COMMENT ON COLUMN public.fruit_types.storage_mode IS 'calibers | kilos';
COMMENT ON COLUMN public.fruit_types.is_system IS 'Aguacate, la fruta base. No se elimina ni cambia de modo.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_fruit_types_name
  ON public.fruit_types (client_id, lower(btrim(name)));

CREATE UNIQUE INDEX IF NOT EXISTS uq_fruit_types_system
  ON public.fruit_types (client_id)
  WHERE is_system = true;

CREATE INDEX IF NOT EXISTS fruit_types_client_id_idx
  ON public.fruit_types (client_id);

INSERT INTO public.fruit_types (client_id, name, storage_mode, is_system)
SELECT c.id, 'Aguacate', 'calibers', true
FROM public.clients c
WHERE NOT EXISTS (
  SELECT 1
  FROM public.fruit_types t
  WHERE t.client_id = c.id
    AND lower(btrim(t.name)) = 'aguacate'
);

CREATE OR REPLACE FUNCTION public.clients_seed_avocado_fruit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.fruit_types (client_id, name, storage_mode, is_system)
  SELECT NEW.id, 'Aguacate', 'calibers', true
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.fruit_types t
    WHERE t.client_id = NEW.id
      AND lower(btrim(t.name)) = 'aguacate'
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS clients_seed_avocado_fruit ON public.clients;
CREATE TRIGGER clients_seed_avocado_fruit
  AFTER INSERT ON public.clients
  FOR EACH ROW
  EXECUTE FUNCTION public.clients_seed_avocado_fruit();

ALTER TABLE public.caliber_periods
  ADD COLUMN IF NOT EXISTS fruit_type_id uuid REFERENCES public.fruit_types(id);

UPDATE public.caliber_periods p
SET fruit_type_id = t.id
FROM public.fruit_types t
WHERE p.fruit_type_id IS NULL
  AND t.client_id = p.client_id
  AND t.is_system = true;

ALTER TABLE public.caliber_periods
  ALTER COLUMN fruit_type_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS caliber_periods_fruit_type_id_idx
  ON public.caliber_periods (fruit_type_id, starts_on);

DROP INDEX IF EXISTS public.caliber_periods_one_open_per_client;

CREATE UNIQUE INDEX IF NOT EXISTS caliber_periods_one_open_per_fruit
  ON public.caliber_periods (fruit_type_id)
  WHERE ends_on IS NULL;

CREATE OR REPLACE FUNCTION public.caliber_periods_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  overlap_count integer;
BEGIN
  IF NEW.ends_on IS NOT NULL AND NEW.ends_on < NEW.starts_on THEN
    RAISE EXCEPTION 'La fecha de vencimiento no puede ser anterior a la fecha de inicio.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.fruit_types t
    WHERE t.id = NEW.fruit_type_id
      AND t.client_id = NEW.client_id
      AND t.storage_mode = 'calibers'
  ) THEN
    RAISE EXCEPTION 'El período debe pertenecer a una fruta que se clasifica por calibres.';
  END IF;

  IF NEW.ends_on IS NULL AND EXISTS (
    SELECT 1
    FROM public.caliber_periods
    WHERE fruit_type_id = NEW.fruit_type_id
      AND ends_on IS NULL
      AND id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'Ya existe un período sin fecha de vencimiento para esta fruta.';
  END IF;

  SELECT COUNT(*) INTO overlap_count
  FROM public.caliber_periods
  WHERE fruit_type_id = NEW.fruit_type_id
    AND id <> NEW.id
    AND daterange(starts_on, COALESCE(ends_on, 'infinity'::date), '[]')
        && daterange(NEW.starts_on, COALESCE(NEW.ends_on, 'infinity'::date), '[]');

  IF overlap_count > 0 THEN
    RAISE EXCEPTION 'Las fechas se superponen con otro período de esta fruta.';
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON COLUMN public.caliber_periods.fruit_type_id IS
  'Fruta cuyos calibres rigen en este período. La superposición y el período abierto son por fruta.';

ALTER TABLE public.fruit_lots
  ADD COLUMN IF NOT EXISTS fruit_type_id uuid REFERENCES public.fruit_types(id);

UPDATE public.fruit_lots l
SET fruit_type_id = t.id
FROM public.fruit_types t
WHERE l.fruit_type_id IS NULL
  AND t.client_id = l.client_id
  AND t.is_system = true;

ALTER TABLE public.fruit_lots
  ALTER COLUMN fruit_type_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS fruit_lots_fruit_type_id_idx
  ON public.fruit_lots (fruit_type_id);

COMMENT ON COLUMN public.fruit_lots.fruit_type_id IS
  'Fruta de este lote. La clasificación usa los calibres de esa fruta.';

CREATE OR REPLACE FUNCTION public.fruit_lots_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.associates a
    WHERE a.id = NEW.associate_id
      AND a.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El asociado no pertenece a esta organización.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.fruit_types t
    WHERE t.id = NEW.fruit_type_id
      AND t.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'La fruta no pertenece a esta organización.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.fruit_stock_lines s
    JOIN public.fruit_types t ON t.id = NEW.fruit_type_id
    WHERE s.lot_id = NEW.id
      AND s.caliber_id IS NOT NULL
      AND t.storage_mode <> 'calibers'
  ) THEN
    RAISE EXCEPTION 'Un lote clasificado no puede pasar a una fruta que se guarda por kilos.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.fruit_stock_lines s
    JOIN public.calibers c ON c.id = s.caliber_id AND c.client_id = s.client_id
    JOIN public.caliber_periods p ON p.id = c.period_id AND p.client_id = c.client_id
    WHERE s.lot_id = NEW.id
      AND s.caliber_id IS NOT NULL
      AND p.fruit_type_id <> NEW.fruit_type_id
  ) THEN
    RAISE EXCEPTION 'Los calibres del lote no corresponden a esa fruta.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fruit_lots_guard ON public.fruit_lots;
CREATE TRIGGER fruit_lots_guard
  BEFORE INSERT OR UPDATE OF associate_id, client_id, fruit_type_id
  ON public.fruit_lots
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_lots_guard();

CREATE OR REPLACE FUNCTION public.fruit_stock_lines_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.fruit_lots l
    WHERE l.id = NEW.lot_id
      AND l.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'La existencia no pertenece a un lote de esta organización.';
  END IF;

  IF NEW.location_kind = 'chamber' AND NOT EXISTS (
    SELECT 1
    FROM public.cold_rooms r
    WHERE r.id = NEW.cold_room_id
      AND r.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'La cámara no pertenece a esta organización.';
  END IF;

  IF NEW.caliber_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.calibers c
    JOIN public.caliber_periods p ON p.id = c.period_id AND p.client_id = c.client_id
    JOIN public.fruit_lots l ON l.id = NEW.lot_id AND l.client_id = NEW.client_id
    JOIN public.fruit_types t ON t.id = l.fruit_type_id AND t.client_id = l.client_id
    WHERE c.id = NEW.caliber_id
      AND c.client_id = NEW.client_id
      AND p.fruit_type_id = l.fruit_type_id
      AND t.storage_mode = 'calibers'
  ) THEN
    RAISE EXCEPTION 'El calibre no corresponde a esta fruta.';
  END IF;

  RETURN NEW;
END;
$$;

ALTER TABLE public.fruit_types ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_types;
CREATE POLICY wardi_tenant_isolation ON public.fruit_types
  USING (
    client_id IS NOT NULL
    AND public.app_current_tenant_id() IS NOT NULL
    AND client_id = public.app_current_tenant_id()
  )
  WITH CHECK (
    client_id IS NOT NULL
    AND public.app_current_tenant_id() IS NOT NULL
    AND client_id = public.app_current_tenant_id()
  );

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wardi_app') THEN
    RAISE EXCEPTION 'Rol wardi_app no existe.';
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_types TO wardi_app;
GRANT EXECUTE ON FUNCTION public.clients_seed_avocado_fruit() TO wardi_app;
GRANT EXECUTE ON FUNCTION public.caliber_periods_guard() TO wardi_app;
GRANT EXECUTE ON FUNCTION public.fruit_lots_guard() TO wardi_app;
GRANT EXECUTE ON FUNCTION public.fruit_stock_lines_guard() TO wardi_app;
