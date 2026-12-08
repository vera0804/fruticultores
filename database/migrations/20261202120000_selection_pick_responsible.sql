-- Responsable de la selección y del alistado.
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

ALTER TABLE public.fruit_lots
  ADD COLUMN IF NOT EXISTS selection_responsible_worker_id uuid;

ALTER TABLE public.fruit_selection_receipts
  ADD COLUMN IF NOT EXISTS responsible_worker_id uuid;

ALTER TABLE public.fruit_pick_lists
  ADD COLUMN IF NOT EXISTS responsible_worker_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fruit_lots_selection_responsible_fkey') THEN
    ALTER TABLE public.fruit_lots
      ADD CONSTRAINT fruit_lots_selection_responsible_fkey
      FOREIGN KEY (selection_responsible_worker_id) REFERENCES public.workers(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fruit_selection_receipts_responsible_fkey') THEN
    ALTER TABLE public.fruit_selection_receipts
      ADD CONSTRAINT fruit_selection_receipts_responsible_fkey
      FOREIGN KEY (responsible_worker_id) REFERENCES public.workers(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fruit_pick_lists_responsible_fkey') THEN
    ALTER TABLE public.fruit_pick_lists
      ADD CONSTRAINT fruit_pick_lists_responsible_fkey
      FOREIGN KEY (responsible_worker_id) REFERENCES public.workers(id);
  END IF;
END $$;

COMMENT ON COLUMN public.fruit_lots.selection_responsible_worker_id IS
  'Trabajador con el puesto Selección de Fruta que clasifica el lote. No reemplaza al responsable de la recepción.';
COMMENT ON COLUMN public.fruit_selection_receipts.responsible_worker_id IS
  'Trabajador con el puesto Selección de Fruta que queda en el recibo.';
COMMENT ON COLUMN public.fruit_pick_lists.responsible_worker_id IS
  'Trabajador con el puesto Alistado de Fruta que prepara el alistado.';

CREATE OR REPLACE FUNCTION public.fruit_operation_responsible_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'fruit_lots' THEN
    IF NEW.selection_responsible_worker_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.workers w
      WHERE w.id = NEW.selection_responsible_worker_id
        AND w.client_id = NEW.client_id
    ) THEN
      RAISE EXCEPTION 'El responsable de la selección no pertenece a esta organización.';
    END IF;
  ELSIF NEW.responsible_worker_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.workers w
    WHERE w.id = NEW.responsible_worker_id
      AND w.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El responsable no pertenece a esta organización.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fruit_lots_selection_responsible_guard ON public.fruit_lots;
CREATE TRIGGER fruit_lots_selection_responsible_guard
  BEFORE INSERT OR UPDATE OF selection_responsible_worker_id ON public.fruit_lots
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_operation_responsible_guard();

DROP TRIGGER IF EXISTS fruit_selection_receipts_responsible_guard ON public.fruit_selection_receipts;
CREATE TRIGGER fruit_selection_receipts_responsible_guard
  BEFORE INSERT OR UPDATE OF responsible_worker_id ON public.fruit_selection_receipts
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_operation_responsible_guard();

DROP TRIGGER IF EXISTS fruit_pick_lists_responsible_guard ON public.fruit_pick_lists;
CREATE TRIGGER fruit_pick_lists_responsible_guard
  BEFORE INSERT OR UPDATE OF responsible_worker_id ON public.fruit_pick_lists
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_operation_responsible_guard();

GRANT EXECUTE ON FUNCTION public.fruit_operation_responsible_guard() TO wardi_app;
