-- Puestos de la plataforma y ficha del trabajador. Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.job_positions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_by_user_id uuid,
  updated_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT job_positions_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  CONSTRAINT job_positions_sort_order_check CHECK (sort_order >= 0)
);

COMMENT ON TABLE public.job_positions IS
  'Catálogo global de puestos. Lo administra el superadmin. No tiene client_id.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_job_positions_name
  ON public.job_positions (lower(btrim(name)));

INSERT INTO public.job_positions (name, sort_order)
SELECT v.name, v.sort_order
FROM (
  VALUES
    ('Administrador', 1),
    ('Asistente Administrativo', 2),
    ('Chofer', 3),
    ('Encargado de planta', 4),
    ('Oficinista', 5),
    ('Recepción de Fruta', 6),
    ('Selección de Fruta', 7),
    ('Alistado de Fruta', 8),
    ('Entrega de Fruta', 9),
    ('Encargado de Limpieza', 10)
) AS v(name, sort_order)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.job_positions p
  WHERE lower(btrim(p.name)) = lower(btrim(v.name))
);

ALTER TABLE public.workers
  ADD COLUMN IF NOT EXISTS birth_date date,
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS province_id integer,
  ADD COLUMN IF NOT EXISTS canton_id integer,
  ADD COLUMN IF NOT EXISTS district_id integer,
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS pay_basis text,
  ADD COLUMN IF NOT EXISTS pay_rate numeric(14, 2);

COMMENT ON COLUMN public.workers.pay_basis IS
  'hour | day | quincena | bisemana | month. Opcional. La tarifa de la ficha no sustituye la de cada labor.';
COMMENT ON COLUMN public.workers.pay_rate IS 'Tarifa en colones según pay_basis. Opcional y se guarda junto con el tipo de pago.';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workers_email_check') THEN
    ALTER TABLE public.workers
      ADD CONSTRAINT workers_email_check
      CHECK (email IS NULL OR char_length(btrim(email)) BETWEEN 3 AND 120);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workers_address_check') THEN
    ALTER TABLE public.workers
      ADD CONSTRAINT workers_address_check
      CHECK (address IS NULL OR char_length(btrim(address)) <= 200);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workers_pay_basis_check') THEN
    ALTER TABLE public.workers
      ADD CONSTRAINT workers_pay_basis_check
      CHECK (pay_basis IS NULL OR pay_basis IN ('hour', 'day', 'quincena', 'bisemana', 'month'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workers_pay_pair_check') THEN
    ALTER TABLE public.workers
      ADD CONSTRAINT workers_pay_pair_check
      CHECK (
        (pay_basis IS NULL AND pay_rate IS NULL)
        OR (pay_basis IS NOT NULL AND pay_rate IS NOT NULL AND pay_rate >= 0)
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workers_province_id_fkey') THEN
    ALTER TABLE public.workers
      ADD CONSTRAINT workers_province_id_fkey
      FOREIGN KEY (province_id) REFERENCES public.provinces(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workers_canton_id_fkey') THEN
    ALTER TABLE public.workers
      ADD CONSTRAINT workers_canton_id_fkey
      FOREIGN KEY (canton_id) REFERENCES public.cantons(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workers_district_id_fkey') THEN
    ALTER TABLE public.workers
      ADD CONSTRAINT workers_district_id_fkey
      FOREIGN KEY (district_id) REFERENCES public.districts(id);
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.workers
    WHERE id_number IS NOT NULL
      AND btrim(id_number) <> ''
    GROUP BY client_id, lower(btrim(id_number))
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Hay identificaciones repetidas en trabajadores. Corrija esos registros antes de continuar.';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_workers_client_id_number
  ON public.workers (client_id, lower(btrim(id_number)))
  WHERE id_number IS NOT NULL AND btrim(id_number) <> '';

CREATE TABLE IF NOT EXISTS public.worker_job_positions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  worker_id uuid NOT NULL REFERENCES public.workers(id) ON DELETE CASCADE,
  job_position_id uuid NOT NULL REFERENCES public.job_positions(id),
  created_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT worker_job_positions_unique UNIQUE (worker_id, job_position_id)
);

COMMENT ON TABLE public.worker_job_positions IS
  'Puestos asignados a la ficha del trabajador. Al menos uno al crear.';

CREATE INDEX IF NOT EXISTS worker_job_positions_client_worker_idx
  ON public.worker_job_positions (client_id, worker_id);

CREATE OR REPLACE FUNCTION public.worker_job_positions_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.workers w
    WHERE w.id = NEW.worker_id
      AND w.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El puesto debe pertenecer al mismo cliente que el trabajador.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS worker_job_positions_guard ON public.worker_job_positions;
CREATE TRIGGER worker_job_positions_guard
  BEFORE INSERT OR UPDATE ON public.worker_job_positions
  FOR EACH ROW
  EXECUTE FUNCTION public.worker_job_positions_guard();

ALTER TABLE public.worker_job_positions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.worker_job_positions;
CREATE POLICY wardi_tenant_isolation ON public.worker_job_positions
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

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wardi_app') THEN
    RAISE EXCEPTION 'Rol wardi_app no existe.';
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE ON public.job_positions TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.worker_job_positions TO wardi_app;
GRANT EXECUTE ON FUNCTION public.worker_job_positions_guard() TO wardi_app;
