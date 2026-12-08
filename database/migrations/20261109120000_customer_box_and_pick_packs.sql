-- El cliente guarda si sus cajas de alistado son de 10 o de 15 kg netos.
-- Las cajas del alistado se arman por calibre y pueden mezclar varios lotes.
-- La línea del lote solo aparta kilos. La merma del calibre se reparte entre esos lotes.
-- Los alistados anteriores conservan sus cajas por lote.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wardi_app') THEN
    RAISE EXCEPTION 'Rol wardi_app no existe.';
  END IF;
END $$;

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS box_net_kg numeric(14,2);

ALTER TABLE public.customers
  DROP CONSTRAINT IF EXISTS customers_box_net_kg_check;

ALTER TABLE public.customers
  ADD CONSTRAINT customers_box_net_kg_check
  CHECK (box_net_kg IS NULL OR box_net_kg = 10 OR box_net_kg = 15);

COMMENT ON COLUMN public.customers.box_net_kg IS
  'Kilos netos de cada caja de alistado: 10 o 15. El bruto de llenado es ese valor más 1,5 kg.';

ALTER TABLE public.fruit_pick_lists
  ADD COLUMN IF NOT EXISTS box_net_kg numeric(14,2);

ALTER TABLE public.fruit_pick_lists
  DROP CONSTRAINT IF EXISTS fruit_pick_lists_box_net_kg_check;

ALTER TABLE public.fruit_pick_lists
  ADD CONSTRAINT fruit_pick_lists_box_net_kg_check
  CHECK (box_net_kg IS NULL OR box_net_kg = 10 OR box_net_kg = 15);

COMMENT ON COLUMN public.fruit_pick_lists.box_net_kg IS
  'Kilos netos por caja del cliente al guardar el alistado.';

ALTER TABLE public.fruit_pick_list_lines
  DROP CONSTRAINT IF EXISTS fruit_pick_list_lines_pack_check;

ALTER TABLE public.fruit_pick_list_lines
  ADD CONSTRAINT fruit_pick_list_lines_pack_check CHECK (
    (
      box_count >= 1
      AND gross_kg > 0
      AND tare_kg = round(box_count * 1.5, 2)
      AND net_kg > 0
      AND book_kg > 0
      AND (
        (
          waste_kg = round(box_count * 0.5, 2)
          AND net_kg = gross_kg - tare_kg - waste_kg
          AND shrink_kg = book_kg - net_kg
          AND shrink_kg >= 0
        )
        OR (
          waste_kg = 0
          AND net_kg = gross_kg - tare_kg
          AND shrink_kg = 0
        )
        OR (
          waste_kg = 0
          AND net_kg = gross_kg - tare_kg
          AND shrink_kg = book_kg - net_kg
        )
      )
    )
    OR (
      box_count = 0
      AND gross_kg = 0
      AND tare_kg = 0
      AND waste_kg = 0
      AND book_kg > 0
      AND net_kg > 0
      AND shrink_kg = book_kg - net_kg
    )
  );

COMMENT ON TABLE public.fruit_pick_list_lines IS
  'Kilos apartados de un lote y calibre. En los alistados nuevos la caja y la báscula viven por calibre, y la merma de esa caja se reparte entre los lotes.';

CREATE TABLE IF NOT EXISTS public.fruit_pick_list_packs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  pick_list_id uuid NOT NULL REFERENCES public.fruit_pick_lists(id) ON DELETE CASCADE,
  caliber_id uuid NOT NULL REFERENCES public.calibers(id),
  caliber_name text NOT NULL,
  box_count integer NOT NULL,
  gross_kg numeric(14,2) NOT NULL,
  tare_kg numeric(14,2) NOT NULL,
  net_kg numeric(14,2) NOT NULL,
  book_kg numeric(14,2) NOT NULL,
  shrink_kg numeric(14,2) NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fruit_pick_list_packs_check CHECK (
    box_count >= 1
    AND gross_kg > 0
    AND tare_kg = round(box_count * 1.5, 2)
    AND net_kg = gross_kg - tare_kg
    AND net_kg > 0
    AND book_kg > 0
    AND shrink_kg = book_kg - net_kg
  ),
  CONSTRAINT fruit_pick_list_packs_unique UNIQUE (pick_list_id, caliber_id)
);

COMMENT ON TABLE public.fruit_pick_list_packs IS
  'Cajas de un calibre en el alistado. Pueden mezclar varios lotes. La merma es los kilos apartados menos el neto.';

CREATE INDEX IF NOT EXISTS fruit_pick_list_packs_client_idx
  ON public.fruit_pick_list_packs (client_id, pick_list_id);

CREATE OR REPLACE FUNCTION public.fruit_pick_list_packs_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.fruit_pick_lists p
    WHERE p.id = NEW.pick_list_id AND p.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'Las cajas no pertenecen a un alistado de esta organización.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.calibers c
    WHERE c.id = NEW.caliber_id AND c.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El calibre no pertenece a esta organización.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fruit_pick_list_packs_guard ON public.fruit_pick_list_packs;
CREATE TRIGGER fruit_pick_list_packs_guard
  BEFORE INSERT OR UPDATE ON public.fruit_pick_list_packs
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_pick_list_packs_guard();

CREATE OR REPLACE FUNCTION public.fruit_pick_list_pack_balance()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_pick uuid;
  target_client uuid;
  unbalanced boolean;
BEGIN
  target_pick := COALESCE(NEW.pick_list_id, OLD.pick_list_id);
  target_client := COALESCE(NEW.client_id, OLD.client_id);

  IF NOT EXISTS (
    SELECT 1
    FROM public.fruit_pick_list_packs p
    WHERE p.pick_list_id = target_pick AND p.client_id = target_client
  ) AND NOT EXISTS (
    SELECT 1
    FROM public.fruit_pick_list_lines l
    WHERE l.pick_list_id = target_pick
      AND l.client_id = target_client
      AND l.box_count = 0
  ) THEN
    RETURN NULL;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.fruit_pick_list_lines l
    WHERE l.pick_list_id = target_pick
      AND l.client_id = target_client
      AND l.box_count = 0
      AND NOT EXISTS (
        SELECT 1
        FROM public.fruit_pick_list_packs p
        WHERE p.pick_list_id = l.pick_list_id
          AND p.client_id = l.client_id
          AND p.caliber_id = l.caliber_id
      )
  ) OR EXISTS (
    SELECT 1
    FROM public.fruit_pick_list_packs p
    WHERE p.pick_list_id = target_pick
      AND p.client_id = target_client
      AND (
        p.book_kg IS DISTINCT FROM (
          SELECT COALESCE(SUM(l.book_kg), 0)
          FROM public.fruit_pick_list_lines l
          WHERE l.pick_list_id = p.pick_list_id
            AND l.client_id = p.client_id
            AND l.caliber_id = p.caliber_id
            AND l.box_count = 0
        )
        OR p.net_kg IS DISTINCT FROM (
          SELECT COALESCE(SUM(l.net_kg), 0)
          FROM public.fruit_pick_list_lines l
          WHERE l.pick_list_id = p.pick_list_id
            AND l.client_id = p.client_id
            AND l.caliber_id = p.caliber_id
            AND l.box_count = 0
        )
      )
  ) INTO unbalanced;

  IF unbalanced THEN
    RAISE EXCEPTION 'Las cajas del calibre no cuadran con los kilos apartados de los lotes.';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS fruit_pick_list_pack_balance_lines ON public.fruit_pick_list_lines;
CREATE CONSTRAINT TRIGGER fruit_pick_list_pack_balance_lines
  AFTER INSERT OR UPDATE OR DELETE ON public.fruit_pick_list_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_pick_list_pack_balance();

DROP TRIGGER IF EXISTS fruit_pick_list_pack_balance_packs ON public.fruit_pick_list_packs;
CREATE CONSTRAINT TRIGGER fruit_pick_list_pack_balance_packs
  AFTER INSERT OR UPDATE OR DELETE ON public.fruit_pick_list_packs
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_pick_list_pack_balance();

ALTER TABLE public.fruit_pick_list_packs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_pick_list_packs;
CREATE POLICY wardi_tenant_isolation ON public.fruit_pick_list_packs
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_pick_list_packs TO wardi_app;
GRANT EXECUTE ON FUNCTION public.fruit_pick_list_packs_guard() TO wardi_app;
GRANT EXECUTE ON FUNCTION public.fruit_pick_list_pack_balance() TO wardi_app;
