-- Anulación de recepción, selección y alistado.
-- El número queda en el historial. La fruta vuelve a la etapa anterior.
-- Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

ALTER TABLE public.fruit_lots
  ADD COLUMN IF NOT EXISTS voided_at timestamptz;

COMMENT ON COLUMN public.fruit_lots.voided_at IS
  'Momento en que se anuló la recepción. El número se conserva y la fruta sale del inventario.';

CREATE OR REPLACE FUNCTION public.fruit_stock_balance_check()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target uuid;
BEGIN
  IF TG_TABLE_NAME = 'fruit_lots' THEN
    target := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    target := OLD.lot_id;
  ELSE
    target := NEW.lot_id;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.fruit_lots WHERE id = target) THEN
    RETURN NULL;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.fruit_lots
    WHERE id = target
      AND voided_at IS NOT NULL
  ) THEN
    RETURN NULL;
  END IF;

  PERFORM 1
  FROM public.fruit_lots l
  WHERE l.id = target
    AND l.received_kg IS DISTINCT FROM COALESCE((
      SELECT SUM(s.kilos)
      FROM public.fruit_stock_lines s
      WHERE s.lot_id = l.id
    ), 0);

  IF FOUND THEN
    RAISE EXCEPTION 'Los kilos guardados deben sumar los kilos recibidos del lote.';
  END IF;

  RETURN NULL;
END;
$$;

ALTER TABLE public.fruit_selection_receipts
  ADD COLUMN IF NOT EXISTS voided_at timestamptz;

COMMENT ON COLUMN public.fruit_selection_receipts.voided_at IS
  'Momento en que se anuló el recibo. Los montos no se reescriben y el rebajo de afiliación se reversa.';

ALTER TABLE public.fruit_selection_receipts
  DROP CONSTRAINT IF EXISTS fruit_selection_receipts_lot_unique;

CREATE UNIQUE INDEX IF NOT EXISTS uq_fruit_selection_receipts_active_lot
  ON public.fruit_selection_receipts (lot_id)
  WHERE voided_at IS NULL;

ALTER TABLE public.fruit_pick_lists
  ADD COLUMN IF NOT EXISTS invoiced_at timestamptz;

COMMENT ON COLUMN public.fruit_pick_lists.invoiced_at IS
  'Cuando exista una factura, el alistado queda cerrado. Mientras sea nulo se puede editar o anular.';

ALTER TABLE public.fruit_pick_lists
  DROP CONSTRAINT IF EXISTS fruit_pick_lists_status_check;

ALTER TABLE public.fruit_pick_lists
  ADD CONSTRAINT fruit_pick_lists_status_check
  CHECK (status IN ('draft', 'pending_approval', 'ready', 'voided'));

COMMENT ON COLUMN public.fruit_pick_lists.status IS
  'draft | pending_approval | ready | voided';
