-- ClaimWise product storefront: customer applications, gateway attempts and verified purchases.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin','employee','reviewer','merchant'));

ALTER TABLE policies ADD COLUMN IF NOT EXISTS customer_name TEXT;
ALTER TABLE policies ADD COLUMN IF NOT EXISTS customer_email TEXT;
ALTER TABLE policies ADD COLUMN IF NOT EXISTS premium_amount NUMERIC(12,2);
ALTER TABLE policies ADD COLUMN IF NOT EXISTS coverage_tier TEXT;
ALTER TABLE policies ADD COLUMN IF NOT EXISTS storefront_application_id UUID UNIQUE;
ALTER TABLE policies ADD COLUMN IF NOT EXISTS storefront_customer_id UUID;

CREATE TABLE IF NOT EXISTS storefront_customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  mobile_number TEXT NOT NULL,
  date_of_birth DATE NOT NULL,
  city TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS policy_applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES storefront_customers(id),
  product_id TEXT NOT NULL,
  product_title TEXT NOT NULL,
  coverage_tier TEXT NOT NULL,
  sum_insured NUMERIC(12,2) NOT NULL CHECK (sum_insured >= 0),
  premium_amount NUMERIC(12,2) NOT NULL CHECK (premium_amount > 0),
  nominee_name TEXT,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED','PAYMENT_PENDING','MANUAL_REVIEW','PAID_VERIFIED','PAYMENT_FAILED','CANCELLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE policy_applications DROP CONSTRAINT IF EXISTS policy_applications_status_check;
ALTER TABLE policy_applications ADD CONSTRAINT policy_applications_status_check CHECK (status IN ('SUBMITTED','PAYMENT_PENDING','MANUAL_REVIEW','PAID_VERIFIED','PAYMENT_FAILED','PAYMENT_REJECTED','CANCELLED'));
DO $$ BEGIN
  ALTER TABLE policies ADD CONSTRAINT policies_storefront_customer_fk FOREIGN KEY (storefront_customer_id) REFERENCES storefront_customers(id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS payment_attempts (
  order_id TEXT PRIMARY KEY,
  application_id UUID NOT NULL REFERENCES policy_applications(id),
  gateway_payment_id TEXT UNIQUE,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'CREATING' CHECK (status IN ('CREATING','PENDING','OBSERVED_PENDING_RECONCILIATION','MANUAL_REVIEW','MANUALLY_VERIFIED','RECONCILED','FAILED','EXPIRED','CANCELLED','GATEWAY_REJECTED')),
  submitted_reference TEXT,
  verified_by UUID REFERENCES users(id),
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE payment_attempts DROP CONSTRAINT IF EXISTS payment_attempts_status_check;
ALTER TABLE payment_attempts ADD CONSTRAINT payment_attempts_status_check CHECK (status IN ('CREATING','PENDING','OBSERVED_PENDING_RECONCILIATION','MANUAL_REVIEW','MANUALLY_VERIFIED','RECONCILED','FAILED','EXPIRED','CANCELLED','GATEWAY_REJECTED','REJECTED'));
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS rejected_by UUID REFERENCES users(id);
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ;
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
CREATE INDEX IF NOT EXISTS idx_storefront_applications_status ON policy_applications(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_storefront_payments_status ON payment_attempts(status, created_at DESC);
CREATE TABLE IF NOT EXISTS storefront_webhook_deliveries (
  delivery_id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES payment_attempts(order_id),
  event TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE storefront_webhook_deliveries ENABLE ROW LEVEL SECURITY;

ALTER TABLE storefront_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_attempts ENABLE ROW LEVEL SECURITY;
-- No anon/authenticated policies. Next.js uses the Supabase service role on the server only.

CREATE OR REPLACE FUNCTION verify_storefront_payment(p_order_id TEXT, p_reviewer UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE payment_row payment_attempts%ROWTYPE; app_row policy_applications%ROWTYPE;
DECLARE customer_row storefront_customers%ROWTYPE; policy_row policies%ROWTYPE; policy_no TEXT;
BEGIN
  SELECT * INTO payment_row FROM payment_attempts WHERE order_id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found'; END IF;
  IF payment_row.status NOT IN ('PENDING','MANUAL_REVIEW','OBSERVED_PENDING_RECONCILIATION','RECONCILED') THEN RAISE EXCEPTION 'Payment is not awaiting review'; END IF;
  SELECT * INTO app_row FROM policy_applications WHERE id = payment_row.application_id FOR UPDATE;
  SELECT * INTO customer_row FROM storefront_customers WHERE id = app_row.customer_id;
  policy_no := 'CW-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12));
  INSERT INTO policies(policy_number, insurer, product_name, start_date, end_date, sum_insured, customer_name, customer_email, premium_amount, coverage_tier, storefront_application_id, storefront_customer_id)
  VALUES(policy_no, 'ClaimWise', app_row.product_title, CURRENT_DATE, CURRENT_DATE + CASE WHEN app_row.product_id = 'life' THEN 3650 ELSE 365 END,
    app_row.sum_insured, customer_row.full_name, customer_row.email, app_row.premium_amount, app_row.coverage_tier, app_row.id, customer_row.id)
  RETURNING * INTO policy_row;
  UPDATE payment_attempts SET status='MANUALLY_VERIFIED', verified_by=p_reviewer, verified_at=now(), updated_at=now() WHERE order_id=p_order_id;
  UPDATE policy_applications SET status='PAID_VERIFIED', updated_at=now() WHERE id=app_row.id;
  RETURN jsonb_build_object('policy', to_jsonb(policy_row), 'application_id', app_row.id, 'customer', to_jsonb(customer_row), 'payment', to_jsonb(payment_row));
END; $$;
REVOKE ALL ON FUNCTION verify_storefront_payment(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION verify_storefront_payment(TEXT, UUID) TO service_role;

CREATE OR REPLACE FUNCTION reject_storefront_payment(p_order_id TEXT, p_reviewer UUID, p_reason TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE payment_row payment_attempts%ROWTYPE; app_row policy_applications%ROWTYPE;
BEGIN
  IF length(trim(coalesce(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'A rejection reason is required'; END IF;
  SELECT * INTO payment_row FROM payment_attempts WHERE order_id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found'; END IF;
  IF payment_row.status NOT IN ('PENDING','MANUAL_REVIEW','OBSERVED_PENDING_RECONCILIATION','RECONCILED') THEN RAISE EXCEPTION 'Payment is not awaiting review'; END IF;
  SELECT * INTO app_row FROM policy_applications WHERE id = payment_row.application_id FOR UPDATE;
  UPDATE payment_attempts SET status='REJECTED', rejected_by=p_reviewer, rejected_at=now(), rejection_reason=left(trim(p_reason),500), updated_at=now() WHERE order_id=p_order_id RETURNING * INTO payment_row;
  UPDATE policy_applications SET status='PAYMENT_REJECTED', updated_at=now() WHERE id=app_row.id;
  RETURN jsonb_build_object('payment', to_jsonb(payment_row), 'application_id', app_row.id);
END; $$;
REVOKE ALL ON FUNCTION reject_storefront_payment(TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION reject_storefront_payment(TEXT, UUID, TEXT) TO service_role;
