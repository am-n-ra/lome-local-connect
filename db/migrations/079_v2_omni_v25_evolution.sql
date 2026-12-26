-- Migration 079: Omni V2.5 Evolution (strictly additive & idempotent)
-- Covers: Web entity cache (unclaimed), Isolated Organizations & Credit Ledger,
-- Organization-linked claimable pins, Onboarding Intent Profiles,
-- Buyer Pro+ Ad Preferences, KYC Double Capture (ID + Portrait Selfie),
-- Transaction Lock (15-min accept SLA, contact gating, payment method, delivery, PQC envelope),
-- Public Seller Reviews.

-- 1. Universal Web Entities cache (external online brands/sites, always 'unclaimed' initially)
CREATE TABLE IF NOT EXISTS public.v2_web_entities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_domain text NOT NULL UNIQUE,
  name text NOT NULL,
  verified_url text NOT NULL,
  summary text,
  category text,
  source_provider text NOT NULL DEFAULT 'open_web',
  status text NOT NULL DEFAULT 'unclaimed' CHECK (status IN ('unclaimed', 'claim_pending', 'claimed')),
  claimed_organization_id uuid,
  interest_count integer NOT NULL DEFAULT 0,
  last_query text,
  discovered_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS v2_web_entities_name_idx ON public.v2_web_entities (lower(name));
CREATE INDEX IF NOT EXISTS v2_web_entities_status_idx ON public.v2_web_entities (status, discovered_at DESC);

-- 2. Isolated Organizations / Companies (Personal workspace remains strictly separate)
CREATE TABLE IF NOT EXISTS public.v2_organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_code text NOT NULL UNIQUE,
  name text NOT NULL,
  description text,
  owner_account_id text NOT NULL,
  wallet_balance_minor bigint NOT NULL DEFAULT 0 CHECK (wallet_balance_minor >= 0),
  currency text NOT NULL DEFAULT 'XOF',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS v2_organizations_owner_idx ON public.v2_organizations (owner_account_id);

CREATE TABLE IF NOT EXISTS public.v2_organization_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.v2_organizations(id) ON DELETE CASCADE,
  account_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'manager', 'qr_cashier', 'catalogue_op')),
  monthly_spend_limit_minor bigint CHECK (monthly_spend_limit_minor IS NULL OR monthly_spend_limit_minor >= 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  UNIQUE (organization_id, account_id)
);
CREATE INDEX IF NOT EXISTS v2_organization_members_account_idx ON public.v2_organization_members (account_id, status);

CREATE TABLE IF NOT EXISTS public.v2_organization_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.v2_organizations(id) ON DELETE CASCADE,
  email text,
  requested_by_account_id text,
  target_role text NOT NULL DEFAULT 'catalogue_op' CHECK (target_role IN ('admin', 'manager', 'qr_cashier', 'catalogue_op')),
  kind text NOT NULL CHECK (kind IN ('invite', 'join_request')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE INDEX IF NOT EXISTS v2_organization_invitations_org_idx ON public.v2_organization_invitations (organization_id, status);

CREATE TABLE IF NOT EXISTS public.v2_organization_credit_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.v2_organizations(id) ON DELETE CASCADE,
  actor_account_id text NOT NULL,
  delta_minor bigint NOT NULL,
  balance_after_minor bigint NOT NULL CHECK (balance_after_minor >= 0),
  reason text NOT NULL,
  reference_id text,
  pqc_digest text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS v2_organization_credit_ledger_org_idx ON public.v2_organization_credit_ledger (organization_id, created_at DESC);

-- 3. Additive organization ownership on claimable map pins, entities & claims
DO $$
BEGIN
  IF to_regclass('public.v2_facilities') IS NOT NULL THEN
    ALTER TABLE public.v2_facilities
      ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.v2_organizations(id) ON DELETE SET NULL;
  END IF;
  IF to_regclass('public.v2_entities') IS NOT NULL THEN
    ALTER TABLE public.v2_entities
      ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.v2_organizations(id) ON DELETE SET NULL;
  END IF;
  IF to_regclass('public.v2_facility_claims') IS NOT NULL THEN
    ALTER TABLE public.v2_facility_claims
      ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.v2_organizations(id) ON DELETE SET NULL;
    ALTER TABLE public.v2_facility_claims
      ADD COLUMN IF NOT EXISTS claim_scope text NOT NULL DEFAULT 'personal';
  END IF;
END $$;

-- 4. Onboarding Intent Profiles (saved preferences)
CREATE TABLE IF NOT EXISTS public.v2_onboarding_intent_profiles (
  account_id text PRIMARY KEY,
  categories text[] NOT NULL DEFAULT '{}',
  mode text NOT NULL DEFAULT 'both' CHECK (mode IN ('local', 'online', 'both')),
  frequency text NOT NULL DEFAULT 'weekly' CHECK (frequency IN ('daily', 'weekly', 'occasional')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 5. Buyer Pro+ Ad Preferences (Buyer Pro keeps ads; Pro+ unlocks 0 ads or curated targeted ads)
CREATE TABLE IF NOT EXISTS public.v2_buyer_ad_preferences (
  account_id text PRIMARY KEY,
  ad_preference text NOT NULL DEFAULT 'standard' CHECK (ad_preference IN ('standard', 'zero_ads', 'targeted_ads')),
  ad_categories text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 6. Additive KYC double-capture column (ID document + Portrait selfie + optional Facade)
DO $$
BEGIN
  IF to_regclass('public.v2_claim_evidence') IS NOT NULL THEN
    ALTER TABLE public.v2_claim_evidence
      ADD COLUMN IF NOT EXISTS kyc_kind text CHECK (kyc_kind IS NULL OR kyc_kind IN ('id_document', 'portrait_selfie', 'facade_proof'));
  END IF;
  IF to_regclass('public.v2_verification_documents') IS NOT NULL THEN
    ALTER TABLE public.v2_verification_documents
      ADD COLUMN IF NOT EXISTS kyc_kind text CHECK (kyc_kind IS NULL OR kyc_kind IN ('id_document', 'portrait_selfie', 'facade_proof'));
  END IF;
END $$;

-- 7. Additive Transaction Lock, SLA, Payment Choice, Delivery Milestones & PQC Proof Envelope
DO $$
BEGIN
  IF to_regclass('public.v2_transactions') IS NOT NULL THEN
    ALTER TABLE public.v2_transactions
      ADD COLUMN IF NOT EXISTS accept_deadline_at timestamptz,
      ADD COLUMN IF NOT EXISTS seller_accepted_at timestamptz,
      ADD COLUMN IF NOT EXISTS payment_method text CHECK (payment_method IS NULL OR payment_method IN ('cash', 'mobile_money', 'omni_wallet')),
      ADD COLUMN IF NOT EXISTS delivery_state text NOT NULL DEFAULT 'none' CHECK (delivery_state IN ('none', 'in_progress', 'delivered')),
      ADD COLUMN IF NOT EXISTS delivery_started_at timestamptz,
      ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
      ADD COLUMN IF NOT EXISTS pqc_proof_envelope jsonb;
  END IF;
END $$;

-- 8. Public Seller Reviews (one verified review per completed transaction)
CREATE TABLE IF NOT EXISTS public.v2_seller_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id text NOT NULL UNIQUE,
  seller_facility_id text NOT NULL,
  seller_entity_id text,
  buyer_account_id text NOT NULL,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text,
  pqc_digest text,
  published_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS v2_seller_reviews_facility_idx ON public.v2_seller_reviews (seller_facility_id, published_at DESC);
