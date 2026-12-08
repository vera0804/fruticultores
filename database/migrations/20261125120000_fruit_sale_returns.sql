-- Devolución del cliente desde el tiquete de venta.
-- Los kilos vuelven como cajas fuera de cámara, sin esperar la nota de crédito.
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

CREATE TABLE IF NOT EXISTS public.fruit_sale_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  return_id uuid NOT NULL,
  sale_id uuid NOT NULL REFERENCES public.fruit_sales(id),
  sale_line_id uuid NOT NULL REFERENCES public.fruit_sale_lines(id),
  pick_line_id uuid NOT NULL REFERENCES public.fruit_pick_list_lines(id),
  kilos numeric(14,2) NOT NULL,
  moved_kg numeric(14,2) NOT NULL,
  note text,
  created_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fruit_sale_returns_kilos_check CHECK (
    kilos >= 0
    AND moved_kg >= 0
    AND kilos + moved_kg > 0
  ),
  CONSTRAINT fruit_sale_returns_note_check CHECK (
    note IS NULL OR length(btrim(note)) BETWEEN 1 AND 200
  )
);

COMMENT ON TABLE public.fruit_sale_returns IS
  'Devolución del cliente anotada en el tiquete. kilos es lo informado; moved_kg es lo que volvió al inventario.';

CREATE INDEX IF NOT EXISTS fruit_sale_returns_sale_idx
  ON public.fruit_sale_returns (client_id, sale_id, created_at);

CREATE INDEX IF NOT EXISTS fruit_sale_returns_pick_idx
  ON public.fruit_sale_returns (client_id, pick_line_id);

CREATE OR REPLACE FUNCTION public.fruit_sale_returns_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.fruit_sales s
    JOIN public.fruit_sale_lines l
      ON l.sale_id = s.id
     AND l.client_id = s.client_id
    WHERE s.id = NEW.sale_id
      AND s.client_id = NEW.client_id
      AND l.id = NEW.sale_line_id
  ) THEN
    RAISE EXCEPTION 'La devolución no pertenece a esta venta.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.fruit_pick_list_lines pl
    JOIN public.fruit_sales s
      ON s.pick_list_id = pl.pick_list_id
     AND s.client_id = pl.client_id
    WHERE pl.id = NEW.pick_line_id
      AND pl.client_id = NEW.client_id
      AND s.id = NEW.sale_id
  ) THEN
    RAISE EXCEPTION 'La fruta devuelta no pertenece a este alistado.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fruit_sale_returns_guard ON public.fruit_sale_returns;
CREATE TRIGGER fruit_sale_returns_guard
  BEFORE INSERT OR UPDATE ON public.fruit_sale_returns
  FOR EACH ROW
  EXECUTE FUNCTION public.fruit_sale_returns_guard();

ALTER TABLE public.fruit_sale_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fruit_sale_returns FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.fruit_sale_returns;
CREATE POLICY wardi_tenant_isolation ON public.fruit_sale_returns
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.fruit_sale_returns TO wardi_app;
GRANT EXECUTE ON FUNCTION public.fruit_sale_returns_guard() TO wardi_app;
