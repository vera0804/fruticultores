-- Al seleccionar, la fruta vuelve a cajas. Cada calibre guarda cajas, peso total,
-- peso de cajas (1,5 kg por caja), merma (0,5 kg por caja) y kilos netos.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.fruit_selection_receipt_lines
  ADD COLUMN IF NOT EXISTS box_count integer,
  ADD COLUMN IF NOT EXISTS gross_kg numeric(14,2),
  ADD COLUMN IF NOT EXISTS tare_kg numeric(14,2),
  ADD COLUMN IF NOT EXISTS waste_kg numeric(14,2);

ALTER TABLE public.fruit_selection_receipt_lines
  DROP CONSTRAINT IF EXISTS fruit_selection_receipt_lines_pack_check;

ALTER TABLE public.fruit_selection_receipt_lines
  ADD CONSTRAINT fruit_selection_receipt_lines_pack_check CHECK (
    box_count IS NULL
    OR (
      box_count >= 1
      AND gross_kg > 0
      AND tare_kg = round(box_count * 1.5, 2)
      AND waste_kg = round(box_count * 0.5, 2)
      AND kilos = gross_kg - tare_kg - waste_kg
    )
  );

COMMENT ON COLUMN public.fruit_selection_receipt_lines.gross_kg IS
  'Peso total de las cajas de ese calibre, antes de rebajar peso de caja y merma.';
COMMENT ON COLUMN public.fruit_selection_receipt_lines.kilos IS
  'Kilos netos del calibre: peso total menos 1,5 kg y 0,5 kg por cada caja.';

CREATE TABLE IF NOT EXISTS public.fruit_selection_draft_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  lot_id uuid NOT NULL REFERENCES public.fruit_lots(id) ON DELETE CASCADE,
  caliber_id uuid NOT NULL REFERENCES public.calibers(id),
  box_count integer NOT NULL,
  gross_kg numeric(14,2) NOT NULL,
  tare_kg numeric(14,2) NOT NULL,
  waste_kg numeric(14,2) NOT NULL,
  net_kg numeric(14,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fruit_selection_draft_lines_pack_check CHECK (
    box_count >= 1
    AND gross_kg > 0
    AND tare_kg = round(box_count * 1.5, 2)
    AND waste_kg = round(box_count * 0.5, 2)
    AND net_kg = gross_kg - tare_kg - waste_kg
    AND net_kg > 0
  ),
  CONSTRAINT fruit_selection_draft_lines_caliber_unique UNIQUE (lot_id, caliber_id)
);

COMMENT ON TABLE public.fruit_selection_draft_lines IS
  'Detalle de cajas y rebajos de una selección que todavía no tiene recibo.';

CREATE INDEX IF NOT EXISTS fruit_selection_draft_lines_client_idx
  ON public.fruit_selection_draft_lines (client_id, lot_id);

CREATE OR REPLACE FUNCTION public.fruit_selection_draft_lines_guard()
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
    RAISE EXCEPTION 'La selección no pertenece a un lote de esta organización.';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.calibers c
    WHERE c.id = NEW.caliber_id
      AND c.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El calibre no pertenece a esta organización.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fruit_selection_draft_lines_guard ON public.fruit_selection_draft_lines;
CREATE TRIGGER fruit_selection_draft_lines_guard
  BEFORE INSERT OR UPDATE ON public.fruit_selection_draft_lines
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_selection_draft_lines_guard();

ALTER TABLE public.fruit_selection_draft_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_selection_draft_lines;
CREATE POLICY wardi_tenant_isolation ON public.fruit_selection_draft_lines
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_selection_draft_lines TO wardi_app;
GRANT EXECUTE ON FUNCTION public.fruit_selection_draft_lines_guard() TO wardi_app;
