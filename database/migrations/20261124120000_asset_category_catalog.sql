-- Catálogo inicial de categorías de activos.
-- Se agrega a cada organización solo si ese nombre todavía no existe.
-- Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

INSERT INTO public.asset_categories (name, status, client_id)
SELECT catalog.name, 'activo', c.id
FROM public.clients AS c
CROSS JOIN (
  VALUES
    ('Terrenos'),
    ('Edificios e instalaciones'),
    ('Maquinaria y equipo industrial'),
    ('Equipo agrícola'),
    ('Vehículos de transporte'),
    ('Equipo de cómputo'),
    ('Mobiliario y equipo de oficina'),
    ('Herramientas y equipo de trabajo'),
    ('Equipo de comunicación'),
    ('Equipo electrónico'),
    ('Equipo de refrigeración'),
    ('Instalaciones eléctricas'),
    ('Instalaciones hidráulicas y sanitarias'),
    ('Equipo de seguridad y vigilancia'),
    ('Equipo de laboratorio'),
    ('Equipo de almacenamiento'),
    ('Construcciones y mejoras'),
    ('Software y licencias'),
    ('Activos biológicos'),
    ('Otros activos')
) AS catalog(name)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.asset_categories AS existing
  WHERE existing.client_id = c.id
    AND existing.name_norm = lower(public.unaccent(btrim(catalog.name)))
);
