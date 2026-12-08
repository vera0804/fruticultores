-- Reemplaza el catálogo de categorías de gasto.
-- Agua, luz y teléfono quedan separadas.
-- Un gasto que usaba una categoría que se elimina pasa a Otros gastos.
-- Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

CREATE TEMP TABLE expense_category_catalog (
  name text PRIMARY KEY
) ON COMMIT DROP;

INSERT INTO expense_category_catalog (name) VALUES
  ('Salarios y remuneraciones'),
  ('Cargas sociales'),
  ('Servicios profesionales y honorarios'),
  ('Alquileres'),
  ('Agua'),
  ('Luz'),
  ('Teléfono'),
  ('Combustibles y lubricantes'),
  ('Mantenimiento y reparaciones'),
  ('Suministros de oficina'),
  ('Materiales e insumos'),
  ('Compra de herramientas y utensilios'),
  ('Transporte y fletes'),
  ('Viáticos y alimentación'),
  ('Publicidad y mercadeo'),
  ('Seguros'),
  ('Impuestos y tasas'),
  ('Gastos bancarios y financieros'),
  ('Servicios de internet y tecnología'),
  ('Licencias y suscripciones de software'),
  ('Limpieza y aseo'),
  ('Seguridad y vigilancia'),
  ('Capacitación y formación'),
  ('Gastos de representación'),
  ('Papelería e impresiones'),
  ('Gastos legales y notariales'),
  ('Depreciación de activos'),
  ('Gastos de ventas y distribución'),
  ('Gastos de producción'),
  ('Gastos administrativos'),
  ('Gastos operativos diversos'),
  ('Otros gastos');

INSERT INTO public.expense_categories (client_id, name, status)
SELECT c.id, catalog.name, 'activo'
FROM public.clients AS c
CROSS JOIN expense_category_catalog AS catalog
WHERE NOT EXISTS (
  SELECT 1
  FROM public.expense_categories AS existing
  WHERE existing.client_id = c.id
    AND existing.name_norm = lower(public.unaccent(btrim(catalog.name)))
);

UPDATE public.association_expenses AS expense
SET category_id = replacement.id
FROM public.expense_categories AS current_category
JOIN public.expense_categories AS replacement
  ON replacement.client_id = current_category.client_id
 AND replacement.name_norm = lower(public.unaccent('Otros gastos'))
WHERE expense.client_id = current_category.client_id
  AND expense.category_id = current_category.id
  AND current_category.name_norm NOT IN (
    SELECT lower(public.unaccent(btrim(name)))
    FROM expense_category_catalog
  );

DO $$
BEGIN
  IF to_regclass('public.expenses') IS NOT NULL THEN
    UPDATE public.expenses AS expense
    SET category_id = replacement.id
    FROM public.expense_categories AS current_category
    JOIN public.expense_categories AS replacement
      ON replacement.client_id = current_category.client_id
     AND replacement.name_norm = lower(public.unaccent('Otros gastos'))
    WHERE expense.client_id = current_category.client_id
      AND expense.category_id = current_category.id
      AND current_category.name_norm NOT IN (
        SELECT lower(public.unaccent(btrim(name)))
        FROM expense_category_catalog
      );
  END IF;

  IF to_regclass('public.general_expenses') IS NOT NULL THEN
    UPDATE public.general_expenses AS expense
    SET category_id = replacement.id
    FROM public.expense_categories AS current_category
    JOIN public.expense_categories AS replacement
      ON replacement.client_id = current_category.client_id
     AND replacement.name_norm = lower(public.unaccent('Otros gastos'))
    WHERE expense.client_id = current_category.client_id
      AND expense.category_id = current_category.id
      AND current_category.name_norm NOT IN (
        SELECT lower(public.unaccent(btrim(name)))
        FROM expense_category_catalog
      );
  END IF;
END $$;

DELETE FROM public.expense_categories AS category
WHERE category.client_id IS NOT NULL
  AND category.name_norm NOT IN (
    SELECT lower(public.unaccent(btrim(name)))
    FROM expense_category_catalog
  );
