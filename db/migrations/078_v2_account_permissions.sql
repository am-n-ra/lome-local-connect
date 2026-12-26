-- Omni V2: Fine-grained per-account admin permission overrides.
-- Additive only, idempotent, safe to re-run on Neon PostgreSQL.
-- Preserves all existing tables, rows, Neon Auth OTP, and verification storage.

CREATE TABLE IF NOT EXISTS public.v2_account_permissions (
  account_id uuid PRIMARY KEY REFERENCES public.v2_accounts(id) ON DELETE CASCADE,
  granted_permissions text[] NOT NULL DEFAULT '{}',
  revoked_permissions text[] NOT NULL DEFAULT '{}',
  updated_by_account_id uuid REFERENCES public.v2_accounts(id) ON DELETE SET NULL,
  reason text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'v2_account_permissions_reason_check'
      AND conrelid = 'public.v2_account_permissions'::regclass
  ) THEN
    ALTER TABLE public.v2_account_permissions
      ADD CONSTRAINT v2_account_permissions_reason_check
      CHECK (char_length(trim(reason)) >= 3 AND char_length(reason) <= 1000);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS v2_account_permissions_updated_at_idx
  ON public.v2_account_permissions (updated_at DESC);
