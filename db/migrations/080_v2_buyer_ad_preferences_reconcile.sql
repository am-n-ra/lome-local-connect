-- Migration 080: Reconcile v2_buyer_ad_preferences columns between 077 and 079.
-- Strictly additive & idempotent. Safe to run regardless of whether 077 or 079 ran first.
-- Never drops or overwrites existing rows, Neon Auth OTP, or verification data.

DO $$
BEGIN
  IF to_regclass('public.v2_buyer_ad_preferences') IS NULL THEN
    CREATE TABLE public.v2_buyer_ad_preferences (
      account_id text PRIMARY KEY,
      ad_mode text NOT NULL DEFAULT 'standard',
      muted_categories text[] NOT NULL DEFAULT '{}'::text[],
      ad_preference text NOT NULL DEFAULT 'standard',
      ad_categories text[] NOT NULL DEFAULT '{}'::text[],
      updated_at timestamptz NOT NULL DEFAULT now()
    );
  ELSE
    -- Ensure columns introduced by 077 exist even if 079 created the table first.
    ALTER TABLE public.v2_buyer_ad_preferences
      ADD COLUMN IF NOT EXISTS ad_mode text NOT NULL DEFAULT 'standard',
      ADD COLUMN IF NOT EXISTS muted_categories text[] NOT NULL DEFAULT '{}'::text[];

    -- Ensure columns introduced by 079 exist even if 077 created the table first.
    ALTER TABLE public.v2_buyer_ad_preferences
      ADD COLUMN IF NOT EXISTS ad_preference text NOT NULL DEFAULT 'standard',
      ADD COLUMN IF NOT EXISTS ad_categories text[] NOT NULL DEFAULT '{}'::text[];
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'v2_buyer_ad_preferences_ad_mode_reconcile_check'
      AND conrelid = 'public.v2_buyer_ad_preferences'::regclass
  ) THEN
    ALTER TABLE public.v2_buyer_ad_preferences
      ADD CONSTRAINT v2_buyer_ad_preferences_ad_mode_reconcile_check
      CHECK (ad_mode IN ('standard', 'relevant_only', 'hide_all'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'v2_buyer_ad_preferences_ad_pref_reconcile_check'
      AND conrelid = 'public.v2_buyer_ad_preferences'::regclass
  ) THEN
    ALTER TABLE public.v2_buyer_ad_preferences
      ADD CONSTRAINT v2_buyer_ad_preferences_ad_pref_reconcile_check
      CHECK (ad_preference IN ('standard', 'zero_ads', 'targeted_ads'));
  END IF;
END $$;

-- Keep both legacy and V2.5 columns aligned on existing rows (additive backfill).
UPDATE public.v2_buyer_ad_preferences
SET ad_preference = CASE
  WHEN ad_mode = 'hide_all' THEN 'zero_ads'
  WHEN ad_mode = 'relevant_only' THEN 'targeted_ads'
  ELSE ad_preference
END
WHERE ad_preference = 'standard' AND ad_mode <> 'standard';

COMMENT ON TABLE public.v2_buyer_ad_preferences IS
  'Unified Buyer Pro+ ad controls reconciled across migrations 077 and 079 without data loss.';
