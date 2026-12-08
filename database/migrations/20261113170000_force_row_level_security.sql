-- Obliga al dueño de la tabla a respetar las políticas de fila.
-- Un superusuario sigue pudiendo saltarlas; por eso la API entra como wardi_app.
-- Solo se fuerza una tabla que ya tiene RLS y al menos una política.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
DECLARE
  rec record;
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;

  FOR rec IN
    SELECT n.nspname AS schema_name, c.relname AS table_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND c.relrowsecurity
      AND NOT c.relforcerowsecurity
      AND EXISTS (
        SELECT 1
        FROM pg_policy p
        WHERE p.polrelid = c.oid
      )
    ORDER BY c.relname
  LOOP
    EXECUTE format(
      'ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY',
      rec.schema_name,
      rec.table_name
    );
  END LOOP;
END $$;
