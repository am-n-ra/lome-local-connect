import { foldAccents } from '../domain/text-fold';
import { EvidenceStoragePolicyError, FieldPilotPolicyError } from './evidence-contract';
import { createOfflineDemoRepository } from './offline-demo-repository';

export { EvidenceStoragePolicyError, FieldPilotPolicyError };

export type ExternalPaymentMethod = 'cash' | 'mobile_money';

export class AvailabilityPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AvailabilityPolicyError';
  }
}

export class AvailabilityResponsePolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AvailabilityResponsePolicyError';
  }
}

export class BuyerSearchPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BuyerSearchPolicyError';
  }
}

export class FacilityShadowError extends Error {
  readonly existingFacilityId: string;
  readonly existingFacilityName: string;

  constructor(message: string, existingFacilityId = '', existingFacilityName = '') {
    super(message);
    this.name = 'FacilityShadowError';
    this.existingFacilityId = existingFacilityId;
    this.existingFacilityName = existingFacilityName;
  }
}

export class InsufficientCreditsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InsufficientCreditsError';
  }
}

export class PurchaseIntentPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PurchaseIntentPolicyError';
  }
}

export class SellerAuthorizationPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SellerAuthorizationPolicyError';
  }
}

export class SellerCataloguePolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SellerCataloguePolicyError';
  }
}

export class SlotPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SlotPolicyError';
  }
}

export class TransactionPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransactionPolicyError';
  }
}

export class WalletPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WalletPolicyError';
  }
}

export class AccountDeletionPolicyError extends Error {
  readonly openTransactions: number;

  constructor(openTransactionsOrMessage: number | string = 0, openTransactions = 0) {
    const count = typeof openTransactionsOrMessage === 'number' ? openTransactionsOrMessage : openTransactions;
    const msg =
      typeof openTransactionsOrMessage === 'string'
        ? openTransactionsOrMessage
        : `${count} transaction(s) ouverte(s) bloquent la suppression du compte.`;
    super(msg);
    this.name = 'AccountDeletionPolicyError';
    this.openTransactions = count;
  }
}

export function buildWordBoundaryPattern(raw: string): string | null {
  const tokens = foldAccents(raw)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (tokens.length === 0) return null;
  return tokens.map((token) => `\\b${token}\\b`).join('.*');
}

// Reconstructed shim: the GitHub import truncated the repo at src/server/saved-search-alert.test.ts.
// Wraps the existing in-memory offline-demo-repository.ts so all public/demo API routes boot and respond immediately.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type TrunkRepository = Record<string, (...args: any[]) => Promise<any>>;

let singleton: TrunkRepository | null = null;

export function createTrunkRepository(_sql?: unknown): TrunkRepository {
  if (!singleton) {
    if (!process.env.V2_DATABASE_URL && !process.env.DATABASE_URL) {
      console.warn('[omni] Database URL not configured — serving built-in offline demo repository (Lomé sample data).');
    } else {
      console.warn('[omni] Full PostgreSQL trunk-repository.ts was omitted during import truncation — serving offline demo repository.');
    }
    singleton = createOfflineDemoRepository() as unknown as TrunkRepository;
  }
  return singleton;
}
