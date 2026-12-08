-- Identificador que envía la computadora al guardar una recepción sin red.
-- Si el envío se repite, se devuelve la misma recepción y no se crea otro lote.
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
  ADD COLUMN IF NOT EXISTS client_request_id uuid;

COMMENT ON COLUMN public.fruit_lots.client_request_id IS
  'Identificador creado en el navegador. Repetir el alta con el mismo valor devuelve el lote ya guardado.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_fruit_lots_client_request
  ON public.fruit_lots (client_id, client_request_id)
  WHERE client_request_id IS NOT NULL;
