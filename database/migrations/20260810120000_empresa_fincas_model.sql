-- Modelo Empresa + Fincas operativas.
-- farms  → empresa (una activa por cliente); dueño, área manual/autosuma, geo oficina opcional.
-- lots   → fincas operativas con ubicación CR (provincia/cantón/distrito en app).
-- Sin cambios: geom/location_geom, CHECK cost_scope legacy (lot/farm), farm_harvest_estimates.

-- ---------------------------------------------------------------------------
-- farms (empresa)
-- ---------------------------------------------------------------------------

ALTER TABLE public.farms
  ADD COLUMN IF NOT EXISTS owner_name text,
  ADD COLUMN IF NOT EXISTS owner_id_number text,
  ADD COLUMN IF NOT EXISTS legal_name text,
  ADD COLUMN IF NOT EXISTS legal_id_number text,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS area_ha_manual boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.farms.owner_name IS
  'Nombre del dueño o representante de la empresa.';
COMMENT ON COLUMN public.farms.owner_id_number IS
  'Cédula u otro documento del dueño (persona física).';
COMMENT ON COLUMN public.farms.legal_name IS
  'Razón social (persona jurídica); opcional.';
COMMENT ON COLUMN public.farms.legal_id_number IS
  'Cédula jurídica; opcional.';
COMMENT ON COLUMN public.farms.phone IS
  'Teléfono de contacto de la empresa.';
COMMENT ON COLUMN public.farms.address IS
  'Dirección de oficina o contacto (texto libre); opcional.';
COMMENT ON COLUMN public.farms.area_ha_manual IS
  'true = area_ha fijada manualmente; false = puede calcularse como suma de lots activos con área.';

COMMENT ON COLUMN public.farms.province_id IS
  'Ubicación de oficina (opcional). La ubicación operativa de fincas está en lots.';
COMMENT ON COLUMN public.farms.canton_id IS
  'Cantón de oficina (opcional).';
COMMENT ON COLUMN public.farms.district_id IS
  'Distrito de oficina (opcional).';
COMMENT ON COLUMN public.farms.community IS
  'Comunidad/poblado de oficina (opcional).';

COMMENT ON TABLE public.farms IS
  'Empresa del cliente (ficha única por organización). Los lotes operativos viven en lots.';

-- ---------------------------------------------------------------------------
-- lots (fincas operativas)
-- ---------------------------------------------------------------------------

ALTER TABLE public.lots
  ADD COLUMN IF NOT EXISTS province_id integer,
  ADD COLUMN IF NOT EXISTS canton_id integer,
  ADD COLUMN IF NOT EXISTS district_id integer,
  ADD COLUMN IF NOT EXISTS community text;

COMMENT ON COLUMN public.lots.province_id IS
  'Provincia de la finca operativa (Costa Rica). Obligatoria en la aplicación al crear/editar.';
COMMENT ON COLUMN public.lots.canton_id IS
  'Cantón de la finca operativa. Obligatorio en la aplicación al crear/editar.';
COMMENT ON COLUMN public.lots.district_id IS
  'Distrito de la finca operativa. Obligatorio en la aplicación al crear/editar.';
COMMENT ON COLUMN public.lots.community IS
  'Poblado o comunidad; texto libre opcional.';
COMMENT ON COLUMN public.lots.farm_id IS
  'Empresa (farms) a la que pertenece la finca; asignada por el API (canónica del cliente).';
COMMENT ON COLUMN public.lots.geom IS
  'Polígono PostGIS para mapas; uso futuro.';

COMMENT ON TABLE public.lots IS
  'Fincas operativas del cliente (ubicación, área, plantas). Una empresa (farms) agrupa N fincas.';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'lots_province_id_fkey'
  ) THEN
    ALTER TABLE public.lots
      ADD CONSTRAINT lots_province_id_fkey
      FOREIGN KEY (province_id) REFERENCES public.provinces(id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'lots_canton_id_fkey'
  ) THEN
    ALTER TABLE public.lots
      ADD CONSTRAINT lots_canton_id_fkey
      FOREIGN KEY (canton_id) REFERENCES public.cantons(id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'lots_district_id_fkey'
  ) THEN
    ALTER TABLE public.lots
      ADD CONSTRAINT lots_district_id_fkey
      FOREIGN KEY (district_id) REFERENCES public.districts(id);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_lots_active_name_per_client
  ON public.lots (client_id, lower(trim(name)))
  WHERE is_active = true;

-- ---------------------------------------------------------------------------
-- plans (semántica de límites)
-- ---------------------------------------------------------------------------

COMMENT ON COLUMN public.plans.max_farms IS
  'Máximo de empresas (registros farms activos) por cliente; debe ser 1.';
COMMENT ON COLUMN public.plans.max_lots_per_farm IS
  'Máximo de fincas operativas (lots activos) por cliente.';

UPDATE public.plans
SET max_farms = 1
WHERE max_farms IS NULL OR max_farms > 1;
