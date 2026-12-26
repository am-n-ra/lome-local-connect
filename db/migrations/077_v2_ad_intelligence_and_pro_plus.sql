-- Omni V2: QR Transactional Intelligence Bank, Ad Credits, Contextual Targeting & Buyer Pro+ Preferences.
-- Additive only, idempotent, safe to re-run on Neon PostgreSQL.
-- Preserves all existing tables, rows, Neon Auth OTP, and verification storage.

-- 1. Extend v2_ad_campaigns with contextual targeting, map card copy, and credit accounting.
ALTER TABLE public.v2_ad_campaigns
  ADD COLUMN IF NOT EXISTS surface text NOT NULL DEFAULT 'both',
  ADD COLUMN IF NOT EXISTS offer_id uuid,
  ADD COLUMN IF NOT EXISTS headline text,
  ADD COLUMN IF NOT EXISTS subtitle text,
  ADD COLUMN IF NOT EXISTS cta_label text NOT NULL DEFAULT 'Voir l''offre',
  ADD COLUMN IF NOT EXISTS target_category text,
  ADD COLUMN IF NOT EXISTS target_lat double precision,
  ADD COLUMN IF NOT EXISTS target_lng double precision,
  ADD COLUMN IF NOT EXISTS radius_km numeric(7,2),
  ADD COLUMN IF NOT EXISTS price_min_minor integer,
  ADD COLUMN IF NOT EXISTS price_max_minor integer,
  ADD COLUMN IF NOT EXISTS target_time_window text,
  ADD COLUMN IF NOT EXISTS target_fulfillment text,
  ADD COLUMN IF NOT EXISTS billing_mode text NOT NULL DEFAULT 'cpm',
  ADD COLUMN IF NOT EXISTS credits_reserved integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS credits_spent integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS impressions_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS clicks_count integer NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'v2_ad_campaigns_surface_check'
      AND conrelid = 'public.v2_ad_campaigns'::regclass
  ) THEN
    ALTER TABLE public.v2_ad_campaigns
      ADD CONSTRAINT v2_ad_campaigns_surface_check
      CHECK (surface IN ('map_pin', 'search_native', 'both'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'v2_ad_campaigns_fulfillment_check'
      AND conrelid = 'public.v2_ad_campaigns'::regclass
  ) THEN
    ALTER TABLE public.v2_ad_campaigns
      ADD CONSTRAINT v2_ad_campaigns_fulfillment_check
      CHECK (target_fulfillment IS NULL OR target_fulfillment IN ('pickup', 'delivery', 'online', 'any'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'v2_ad_campaigns_billing_mode_check'
      AND conrelid = 'public.v2_ad_campaigns'::regclass
  ) THEN
    ALTER TABLE public.v2_ad_campaigns
      ADD CONSTRAINT v2_ad_campaigns_billing_mode_check
      CHECK (billing_mode IN ('cpm', 'cpc', 'fixed_duration'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'v2_ad_campaigns_credits_check'
      AND conrelid = 'public.v2_ad_campaigns'::regclass
  ) THEN
    ALTER TABLE public.v2_ad_campaigns
      ADD CONSTRAINT v2_ad_campaigns_credits_check
      CHECK (credits_reserved >= 0 AND credits_spent >= 0 AND credits_spent <= credits_reserved);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS v2_ad_campaigns_geo_idx
  ON public.v2_ad_campaigns (status, target_category, target_lat, target_lng)
  WHERE status = 'active';

-- 2. Dedicated seller Ad Credit wallets (isolated from deposit/recharge wallet balance).
CREATE TABLE IF NOT EXISTS public.v2_ad_credit_wallets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL UNIQUE,
  balance_credits integer NOT NULL DEFAULT 0 CHECK (balance_credits >= 0),
  reserved_credits integer NOT NULL DEFAULT 0 CHECK (reserved_credits >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT v2_ad_credit_wallets_account_fkey
    FOREIGN KEY (account_id) REFERENCES public.v2_accounts (id) ON DELETE CASCADE
);

-- 3. Immutable ledger for every ad credit movement.
CREATE TABLE IF NOT EXISTS public.v2_ad_credit_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ad_wallet_id uuid NOT NULL,
  campaign_id uuid,
  kind text NOT NULL CHECK (kind IN ('purchase', 'bonus', 'reserve', 'spend', 'release', 'refund')),
  delta_credits integer NOT NULL CHECK (delta_credits <> 0),
  reference text NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT v2_ad_credit_ledger_wallet_fkey
    FOREIGN KEY (ad_wallet_id) REFERENCES public.v2_ad_credit_wallets (id) ON DELETE CASCADE,
  CONSTRAINT v2_ad_credit_ledger_campaign_fkey
    FOREIGN KEY (campaign_id) REFERENCES public.v2_ad_campaigns (id) ON DELETE SET NULL,
  CONSTRAINT v2_ad_credit_ledger_ref_unique UNIQUE (reference)
);

CREATE INDEX IF NOT EXISTS v2_ad_credit_ledger_wallet_idx
  ON public.v2_ad_credit_ledger (ad_wallet_id, created_at DESC);

-- 4. Ad impression, hover preview, click, and QR-attributed conversion events.
CREATE TABLE IF NOT EXISTS public.v2_ad_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL,
  surface text NOT NULL CHECK (surface IN ('map_pin', 'search_native', 'entity_footer', 'bulk_native')),
  event_type text NOT NULL CHECK (event_type IN ('impression', 'preview_open', 'click', 'qr_conversion')),
  transaction_id uuid,
  grid_cell text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT v2_ad_events_campaign_fkey
    FOREIGN KEY (campaign_id) REFERENCES public.v2_ad_campaigns (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS v2_ad_events_campaign_idx
  ON public.v2_ad_events (campaign_id, event_type, created_at DESC);

-- 5. Privacy-preserving QR Transactional Intelligence Bank.
-- Fed exclusively from validated QR transactions (zero PII: no email, phone, or name).
-- Answers: WHAT was bought, WHERE (rounded cell/zone), WHEN (hour/day bucket),
-- AT WHAT PRICE, with which discount and fulfillment mode.
CREATE TABLE IF NOT EXISTS public.v2_qr_transaction_signals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL UNIQUE,
  facility_id uuid,
  entity_id uuid,
  offer_category text,
  item_label text,
  zone_label text,
  geo_cell text,
  lat_rounded numeric(7,3),
  lng_rounded numeric(7,3),
  unit_price_minor integer CHECK (unit_price_minor IS NULL OR unit_price_minor >= 0),
  total_price_minor integer NOT NULL CHECK (total_price_minor >= 0),
  discount_percent numeric(5,2) CHECK (discount_percent IS NULL OR (discount_percent >= 0 AND discount_percent <= 100)),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  currency text NOT NULL DEFAULT 'XOF',
  fulfillment_mode text CHECK (fulfillment_mode IS NULL OR fulfillment_mode IN ('pickup', 'delivery', 'online')),
  buyer_cohort_hash text,
  hour_bucket smallint NOT NULL CHECK (hour_bucket BETWEEN 0 AND 23),
  day_of_week smallint NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  validated_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS v2_qr_signals_geo_time_idx
  ON public.v2_qr_transaction_signals (offer_category, geo_cell, day_of_week, hour_bucket, validated_at DESC);

CREATE INDEX IF NOT EXISTS v2_qr_signals_cohort_idx
  ON public.v2_qr_transaction_signals (buyer_cohort_hash, offer_category, validated_at DESC);

-- 6. Buyer Pro+ ad control preferences (ad-free or interest-only mode).
CREATE TABLE IF NOT EXISTS public.v2_buyer_ad_preferences (
  account_id uuid PRIMARY KEY,
  ad_mode text NOT NULL DEFAULT 'standard' CHECK (ad_mode IN ('standard', 'relevant_only', 'hide_all')),
  muted_categories text[] NOT NULL DEFAULT '{}'::text[],
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT v2_buyer_ad_preferences_account_fkey
    FOREIGN KEY (account_id) REFERENCES public.v2_accounts (id) ON DELETE CASCADE
);

-- 7. Support Buyer Pro+ tier cleanly inside v2_buyer_pro_entitlements (backwards compatible).
ALTER TABLE public.v2_buyer_pro_entitlements
  ADD COLUMN IF NOT EXISTS tier text NOT NULL DEFAULT 'pro';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'v2_buyer_pro_entitlements_tier_check'
      AND conrelid = 'public.v2_buyer_pro_entitlements'::regclass
  ) THEN
    ALTER TABLE public.v2_buyer_pro_entitlements
      ADD CONSTRAINT v2_buyer_pro_entitlements_tier_check
      CHECK (tier IN ('pro', 'pro_plus'));
  END IF;
END $$;

COMMENT ON TABLE public.v2_qr_transaction_signals IS
  'Anonymized transactional intelligence bank fed by validated QR handovers (what/where/when/price/fulfillment, zero PII) to power hyper-relevant contextual ads and market analytics.';
COMMENT ON TABLE public.v2_buyer_ad_preferences IS
  'Buyer Pro+ ad controls: hide_all (zero ads), relevant_only (strictly matched interests), or standard (labeled contextual ads).';
