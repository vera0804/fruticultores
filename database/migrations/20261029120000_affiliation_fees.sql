-- Afiliación del asociado: monto por período, cuenta por cobrar y rebajos
-- en el recibo de selección. Solo puede aplicarse en fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.affiliation_fee_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  amount_crc numeric(14,2) NOT NULL,
  starts_on date NOT NULL,
  ends_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT affiliation_fee_periods_amount_check CHECK (amount_crc > 0),
  CONSTRAINT affiliation_fee_periods_dates_check CHECK (ends_on IS NULL OR ends_on >= starts_on)
);

COMMENT ON TABLE public.affiliation_fee_periods IS
  'Monto de afiliación vigente entre dos fechas. Solo un período por organización puede quedar sin fecha de cierre.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_affiliation_fee_open
  ON public.affiliation_fee_periods (client_id)
  WHERE ends_on IS NULL;

CREATE INDEX IF NOT EXISTS affiliation_fee_periods_client_idx
  ON public.affiliation_fee_periods (client_id, starts_on);

CREATE TABLE IF NOT EXISTS public.associate_affiliation_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  associate_id uuid NOT NULL REFERENCES public.associates(id) ON DELETE CASCADE,
  period_id uuid NOT NULL REFERENCES public.affiliation_fee_periods(id),
  affiliated_on date NOT NULL,
  original_amount numeric(14,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT associate_affiliation_accounts_amount_check CHECK (original_amount > 0),
  CONSTRAINT associate_affiliation_accounts_associate_unique UNIQUE (associate_id)
);

COMMENT ON TABLE public.associate_affiliation_accounts IS
  'Cuenta de afiliación de un asociado. El saldo es el monto original menos aportes y rebajos.';

CREATE INDEX IF NOT EXISTS associate_affiliation_accounts_client_idx
  ON public.associate_affiliation_accounts (client_id, associate_id);

CREATE TABLE IF NOT EXISTS public.associate_affiliation_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.associate_affiliation_accounts(id) ON DELETE CASCADE,
  kind text NOT NULL,
  movement_on date NOT NULL,
  amount numeric(14,2) NOT NULL,
  percent numeric(6,2),
  receipt_id uuid REFERENCES public.fruit_selection_receipts(id),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT associate_affiliation_movements_kind_check CHECK (kind IN ('pago', 'rebajo')),
  CONSTRAINT associate_affiliation_movements_amount_check CHECK (amount > 0),
  CONSTRAINT associate_affiliation_movements_percent_check CHECK (
    percent IS NULL OR (percent > 0 AND percent <= 100)
  ),
  CONSTRAINT associate_affiliation_movements_receipt_unique UNIQUE (receipt_id)
);

COMMENT ON TABLE public.associate_affiliation_movements IS
  'Aportes y rebajos de afiliación. Un rebajo queda ligado al recibo de selección.';

CREATE INDEX IF NOT EXISTS associate_affiliation_movements_account_idx
  ON public.associate_affiliation_movements (client_id, account_id, movement_on);

ALTER TABLE public.fruit_selection_receipts
  ADD COLUMN IF NOT EXISTS affiliation_percent numeric(6,2),
  ADD COLUMN IF NOT EXISTS affiliation_withholding numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS affiliation_balance_after numeric(14,2),
  ADD COLUMN IF NOT EXISTS amount_payable numeric(14,2);

ALTER TABLE public.fruit_selection_receipts
  DROP CONSTRAINT IF EXISTS fruit_selection_receipts_affiliation_check;

ALTER TABLE public.fruit_selection_receipts
  ADD CONSTRAINT fruit_selection_receipts_affiliation_check CHECK (
    affiliation_withholding >= 0
    AND affiliation_withholding <= total
    AND (
      affiliation_withholding = 0
      OR (
        affiliation_percent > 0
        AND affiliation_percent <= 100
        AND affiliation_balance_after >= 0
        AND amount_payable = total - affiliation_withholding
      )
    )
  );

COMMENT ON COLUMN public.fruit_selection_receipts.affiliation_withholding IS
  'Rebajo de afiliación aplicado en este recibo. Cero si esa entrega no rebajó saldo.';
COMMENT ON COLUMN public.fruit_selection_receipts.amount_payable IS
  'Total del aguacate menos el rebajo de afiliación. Nulo cuando no hubo rebajo.';

CREATE OR REPLACE FUNCTION public.associate_affiliation_accounts_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.associates a
    WHERE a.id = NEW.associate_id AND a.client_id = NEW.client_id AND a.not_associate = false
  ) THEN
    RAISE EXCEPTION 'La afiliación solo aplica a un asociado de esta organización.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.affiliation_fee_periods p
    WHERE p.id = NEW.period_id AND p.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El período de afiliación no pertenece a esta organización.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS associate_affiliation_accounts_guard ON public.associate_affiliation_accounts;
CREATE TRIGGER associate_affiliation_accounts_guard
  BEFORE INSERT OR UPDATE ON public.associate_affiliation_accounts
  FOR EACH ROW
  EXECUTE FUNCTION public.associate_affiliation_accounts_guard();

CREATE OR REPLACE FUNCTION public.associate_affiliation_movements_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.associate_affiliation_accounts a
    WHERE a.id = NEW.account_id AND a.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'El movimiento no pertenece a una cuenta de esta organización.';
  END IF;
  IF NEW.kind = 'rebajo' AND NEW.receipt_id IS NULL THEN
    RAISE EXCEPTION 'El rebajo de afiliación debe quedar ligado a un recibo.';
  END IF;
  IF NEW.kind = 'pago' AND NEW.receipt_id IS NOT NULL THEN
    RAISE EXCEPTION 'Un aporte de afiliación no se liga a un recibo de fruta.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS associate_affiliation_movements_guard ON public.associate_affiliation_movements;
CREATE TRIGGER associate_affiliation_movements_guard
  BEFORE INSERT OR UPDATE ON public.associate_affiliation_movements
  FOR EACH ROW
  EXECUTE FUNCTION public.associate_affiliation_movements_guard();

ALTER TABLE public.affiliation_fee_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.associate_affiliation_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.associate_affiliation_movements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.affiliation_fee_periods;
CREATE POLICY wardi_tenant_isolation ON public.affiliation_fee_periods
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.associate_affiliation_accounts;
CREATE POLICY wardi_tenant_isolation ON public.associate_affiliation_accounts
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

DROP POLICY IF EXISTS wardi_tenant_isolation ON public.associate_affiliation_movements;
CREATE POLICY wardi_tenant_isolation ON public.associate_affiliation_movements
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.affiliation_fee_periods TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.associate_affiliation_accounts TO wardi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.associate_affiliation_movements TO wardi_app;
GRANT EXECUTE ON FUNCTION public.associate_affiliation_accounts_guard() TO wardi_app;
GRANT EXECUTE ON FUNCTION public.associate_affiliation_movements_guard() TO wardi_app;
