-- Recibo de selección de fruta. Se emite al clasificar un lote por completo.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.fruit_lot_boxes
  ADD COLUMN IF NOT EXISTS classified_at timestamptz;

COMMENT ON COLUMN public.fruit_lot_boxes.classified_at IS
  'Momento en que la caja entró a la selección. Nulo mientras sigue sin clasificar.';

CREATE TABLE IF NOT EXISTS public.fruit_selection_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  lot_id uuid NOT NULL REFERENCES public.fruit_lots(id),
  receipt_number text NOT NULL,
  associate_id uuid NOT NULL REFERENCES public.associates(id),
  fruit_type_id uuid NOT NULL REFERENCES public.fruit_types(id),
  organization_name text NOT NULL,
  associate_name text NOT NULL,
  associate_id_number text,
  fruit_name text NOT NULL,
  lot_number text NOT NULL,
  received_on date NOT NULL,
  received_kg numeric(14,2) NOT NULL,
  total_kilos numeric(14,2) NOT NULL,
  subtotal numeric(14,2) NOT NULL,
  iva numeric(14,2) NOT NULL,
  total numeric(14,2) NOT NULL,
  iva_rate numeric(6,4) NOT NULL DEFAULT 0.0100,
  box_numbers integer[] NOT NULL,
  created_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fruit_selection_receipts_number_check CHECK (
    length(btrim(receipt_number)) BETWEEN 1 AND 40
  ),
  CONSTRAINT fruit_selection_receipts_kilos_check CHECK (
    received_kg > 0
    AND total_kilos = received_kg
  ),
  CONSTRAINT fruit_selection_receipts_money_check CHECK (
    subtotal >= 0
    AND iva >= 0
    AND total = subtotal + iva
    AND iva_rate = 0.0100
  ),
  CONSTRAINT fruit_selection_receipts_boxes_check CHECK (
    cardinality(box_numbers) >= 1
  ),
  CONSTRAINT fruit_selection_receipts_lot_unique UNIQUE (lot_id)
);

COMMENT ON TABLE public.fruit_selection_receipts IS
  'Recibo emitido al asociado cuando un lote de recepción queda clasificado por completo. Los montos quedan guardados.';
COMMENT ON COLUMN public.fruit_selection_receipts.iva_rate IS
  'Tasa de IVA aplicada en cada línea. Hoy es 1%.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_fruit_selection_receipts_number
  ON public.fruit_selection_receipts (client_id, lower(btrim(receipt_number)));

CREATE INDEX IF NOT EXISTS fruit_selection_receipts_client_idx
  ON public.fruit_selection_receipts (client_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.fruit_selection_receipt_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  receipt_id uuid NOT NULL REFERENCES public.fruit_selection_receipts(id) ON DELETE CASCADE,
  caliber_id uuid NOT NULL REFERENCES public.calibers(id),
  caliber_name text NOT NULL,
  kilos numeric(14,2) NOT NULL,
  price_per_kg numeric(14,2) NOT NULL,
  subtotal numeric(14,2) NOT NULL,
  iva numeric(14,2) NOT NULL,
  line_total numeric(14,2) NOT NULL,
  sort_order integer NOT NULL,
  CONSTRAINT fruit_selection_receipt_lines_kilos_check CHECK (kilos > 0),
  CONSTRAINT fruit_selection_receipt_lines_price_check CHECK (price_per_kg >= 0),
  CONSTRAINT fruit_selection_receipt_lines_money_check CHECK (
    subtotal >= 0
    AND iva >= 0
    AND line_total = subtotal + iva
  ),
  CONSTRAINT fruit_selection_receipt_lines_order_check CHECK (sort_order >= 0),
  CONSTRAINT fruit_selection_receipt_lines_caliber_unique UNIQUE (receipt_id, caliber_id)
);

COMMENT ON TABLE public.fruit_selection_receipt_lines IS
  'Línea del recibo de selección: calibre, kilos, precio, subtotal, IVA y total.';

CREATE INDEX IF NOT EXISTS fruit_selection_receipt_lines_receipt_idx
  ON public.fruit_selection_receipt_lines (receipt_id, sort_order);

CREATE OR REPLACE FUNCTION public.fruit_selection_receipts_guard()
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
    RAISE EXCEPTION 'El lote no pertenece a esta organización.';
  END IF;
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
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fruit_selection_receipts_guard ON public.fruit_selection_receipts;
CREATE TRIGGER fruit_selection_receipts_guard
  BEFORE INSERT OR UPDATE ON public.fruit_selection_receipts
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_selection_receipts_guard();

CREATE OR REPLACE FUNCTION public.fruit_selection_receipt_lines_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.fruit_selection_receipts r
    WHERE r.id = NEW.receipt_id
      AND r.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'La línea no pertenece a un recibo de esta organización.';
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

DROP TRIGGER IF EXISTS fruit_selection_receipt_lines_guard ON public.fruit_selection_receipt_lines;
CREATE TRIGGER fruit_selection_receipt_lines_guard
  BEFORE INSERT OR UPDATE ON public.fruit_selection_receipt_lines
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_selection_receipt_lines_guard();

ALTER TABLE public.fruit_selection_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fruit_selection_receipt_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_selection_receipts;
CREATE POLICY wardi_tenant_isolation ON public.fruit_selection_receipts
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_selection_receipt_lines;
CREATE POLICY wardi_tenant_isolation ON public.fruit_selection_receipt_lines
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_selection_receipts TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_selection_receipt_lines TO wardi_app;
GRANT EXECUTE ON FUNCTION public.fruit_selection_receipts_guard() TO wardi_app;
GRANT EXECUTE ON FUNCTION public.fruit_selection_receipt_lines_guard() TO wardi_app;
