-- Datos de recepción sobre el lote de fruta. La devolución no entra a la existencia.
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
  ADD COLUMN IF NOT EXISTS received_at timestamptz,
  ADD COLUMN IF NOT EXISTS gross_kg numeric(14,2),
  ADD COLUMN IF NOT EXISTS box_count integer,
  ADD COLUMN IF NOT EXISTS tare_kg numeric(14,2),
  ADD COLUMN IF NOT EXISTS waste_kg numeric(14,2),
  ADD COLUMN IF NOT EXISTS responsible_worker_id uuid,
  ADD COLUMN IF NOT EXISTS return_qty numeric(14,2),
  ADD COLUMN IF NOT EXISTS return_reason text,
  ADD COLUMN IF NOT EXISTS return_note text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fruit_lots_responsible_worker_fkey') THEN
    ALTER TABLE public.fruit_lots
      ADD CONSTRAINT fruit_lots_responsible_worker_fkey
      FOREIGN KEY (responsible_worker_id) REFERENCES public.workers(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fruit_lots_reception_check') THEN
    ALTER TABLE public.fruit_lots
      ADD CONSTRAINT fruit_lots_reception_check
      CHECK (
        received_at IS NULL
        OR (box_count IS NOT NULL AND box_count >= 1 AND responsible_worker_id IS NOT NULL)
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fruit_lots_gross_check') THEN
    ALTER TABLE public.fruit_lots
      ADD CONSTRAINT fruit_lots_gross_check
      CHECK (gross_kg IS NULL OR gross_kg > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fruit_lots_tare_check') THEN
    ALTER TABLE public.fruit_lots
      ADD CONSTRAINT fruit_lots_tare_check
      CHECK (tare_kg IS NULL OR tare_kg >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fruit_lots_waste_check') THEN
    ALTER TABLE public.fruit_lots
      ADD CONSTRAINT fruit_lots_waste_check
      CHECK (waste_kg IS NULL OR waste_kg >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fruit_lots_return_check') THEN
    ALTER TABLE public.fruit_lots
      ADD CONSTRAINT fruit_lots_return_check
      CHECK (
        (
          return_qty IS NULL
          AND return_reason IS NULL
          AND return_note IS NULL
        )
        OR (
          return_qty > 0
          AND (
            (return_reason = 'exceso' AND return_note IS NULL)
            OR (
              return_reason = 'otro'
              AND return_note IS NOT NULL
              AND char_length(btrim(return_note)) BETWEEN 1 AND 200
            )
          )
        )
      );
  END IF;
END $$;

COMMENT ON COLUMN public.fruit_lots.received_at IS
  'Fecha y hora de la recepción. Nulo en lotes creados directo en inventario.';
COMMENT ON COLUMN public.fruit_lots.gross_kg IS
  'Peso bruto. Solo cuando la fruta se recibe por peso.';
COMMENT ON COLUMN public.fruit_lots.tare_kg IS
  'Tara guardada: cajas por 1,5 kg al momento de recibir.';
COMMENT ON COLUMN public.fruit_lots.waste_kg IS
  'Merma fija guardada al recibir por peso.';
COMMENT ON COLUMN public.fruit_lots.return_qty IS
  'Devolución informativa. No entra al inventario ni al bruto o al neto.';

CREATE INDEX IF NOT EXISTS fruit_lots_reception_idx
  ON public.fruit_lots (client_id, received_at DESC)
  WHERE received_at IS NOT NULL;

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

  IF NEW.responsible_worker_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.workers w
    WHERE w.id = NEW.responsible_worker_id
      AND w.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El responsable no pertenece a esta organización.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.fruit_stock_lines s
    JOIN public.fruit_types t ON t.id = NEW.fruit_type_id
    WHERE s.lot_id = NEW.id
      AND s.caliber_id IS NOT NULL
      AND t.storage_mode <> 'calibers'
  ) THEN
    RAISE EXCEPTION 'Un lote clasificado no puede pasar a una fruta que no se clasifica por calibres.';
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
