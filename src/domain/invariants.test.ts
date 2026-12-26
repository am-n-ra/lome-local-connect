import { describe, expect, it } from 'vitest';
import type { Facility, FacilitySlot, WalletLedgerEntry } from './contracts';
import {
  FREE_OFFER_LIMIT,
  canCreateConfirmedTrust,
  canPublishFacility,
  confirmedSalesThresholdFor,
  confirmedWalletBalanceMinor,
  discountAmountMinor,
  displayCurrencyForCountry,
  evaluateQualifyingSale,
  hasFreeSlot,
  netPriceMinor,
  nextTrustAfterSale,
  offerLimitFor,
  SELLER_PRO_ANNUAL_PRICE_USD_MINOR,
  SELLER_PRO_PRICE_USD_MINOR,
} from './invariants';

const baseFacility: Facility = {
  id: 'facility-1',
  accountId: 'account-1',
  companyId: 'company-1',
  sourceKind: 'created',
  trust: 'unconfirmed',
  claimState: 'claimed',
  certificationState: 'verification_draft',
  commercialConfidence: 'not_confirmed',
  publicationState: 'draft',
  plan: 'free',
  qualifyingSales: 0,
  bonusUnlockedAt: null,
  offerLimit: FREE_OFFER_LIMIT,
};

const slot = (overrides: Partial<FacilitySlot> = {}): FacilitySlot => ({
  id: 'slot-1',
  accountId: 'account-1',
  source: 'free',
  status: 'available',
  facilityId: null,
  ...overrides,
});

const entry = (kind: WalletLedgerEntry['kind'], amountMinor: number, confirmedAt = '2026-08-22T00:00:00.000Z'): WalletLedgerEntry => ({
  id: `${kind}-${amountMinor}`,
  walletId: 'wallet-1',
  kind,
  amountMinor,
  currency: 'USD',
  reference: 'test',
  confirmedAt,
});

describe('Nature Way Roots invariants', () => {
  it('keeps trust separate from Pro catalogue capacity', () => {
    expect(offerLimitFor('pro_active', 'unconfirmed')).toBe(Number.POSITIVE_INFINITY);
    expect(nextTrustAfterSale({ ...baseFacility, plan: 'pro_active', qualifyingSales: 0 })).toBe('unconfirmed');
    expect(nextTrustAfterSale({ ...baseFacility, plan: 'pro_active', qualifyingSales: 3 })).toBe('confirmed');
  });

  it('D-C4: caps Free offers at twenty (Seed), not five', () => {
    expect(offerLimitFor('free', 'unclaimed')).toBe(0);
    expect(FREE_OFFER_LIMIT).toBe(20);
    expect(canPublishFacility({ ...baseFacility, trust: 'unconfirmed' }, 19)).toBe(true);
    expect(canPublishFacility({ ...baseFacility, trust: 'unconfirmed' }, 20)).toBe(false);
  });

  it('D-C6/S-14: the trust threshold follows the volume — individu 1, organisation 3', () => {
    expect(confirmedSalesThresholdFor('individu')).toBe(1);
    expect(confirmedSalesThresholdFor('organisation')).toBe(3);
    // Type inconnu => repli commerce : on ne confirme jamais trop vite.
    expect(confirmedSalesThresholdFor(undefined)).toBe(3);
    // Un particulier est confirmé par une seule vente — c'était impossible avec le seuil uniforme.
    expect(canCreateConfirmedTrust({ ...baseFacility, ownerKind: 'individu', qualifyingSales: 1 })).toBe(true);
    expect(canCreateConfirmedTrust({ ...baseFacility, ownerKind: 'organisation', qualifyingSales: 1 })).toBe(false);
    expect(canCreateConfirmedTrust({ ...baseFacility, ownerKind: 'organisation', qualifyingSales: 3 })).toBe(true);
  });

  it('maps supported locations to the user-facing currency without silent conversion', () => {
    expect(displayCurrencyForCountry('TG')).toBe('XOF');
    expect(displayCurrencyForCountry('GH')).toBe('GHS');
    expect(displayCurrencyForCountry('FR')).toBe('EUR');
    expect(displayCurrencyForCountry(null)).toBe('USD');
  });

  it('requires a positive Seller-funded discount and allows 100% free donations', () => {
    expect(discountAmountMinor(1000, 'percentage', 10)).toBe(100);
    expect(netPriceMinor(1000, 'percentage', 10)).toBe(900);
    expect(discountAmountMinor(1000, 'percentage', 100)).toBe(1000);
    expect(netPriceMinor(1000, 'percentage', 100)).toBe(0);
    expect(discountAmountMinor(1000, 'fixed', 250)).toBe(250);
    expect(netPriceMinor(1000, 'fixed', 1000)).toBe(0);
    expect(() => netPriceMinor(1000, 'percentage', 0)).toThrow('INVALID_DISCOUNT');
    expect(() => netPriceMinor(1000, 'percentage', 101)).toThrow('DISCOUNT_TOO_LARGE');
    expect(() => netPriceMinor(1000, 'fixed', 1001)).toThrow('DISCOUNT_TOO_LARGE');
  });

  it('keeps Seller Pro facility-scoped at the confirmed price', () => {
    expect(SELLER_PRO_PRICE_USD_MINOR).toBe(1000);
    expect(SELLER_PRO_ANNUAL_PRICE_USD_MINOR).toBe(10000);
    expect(offerLimitFor('pro_active', 'unconfirmed')).toBe(Number.POSITIVE_INFINITY);
  });

  it('creates confirmed trust only at three qualifying sales', () => {
    expect(canCreateConfirmedTrust({ ...baseFacility, qualifyingSales: 2 })).toBe(false);
    expect(canCreateConfirmedTrust({ ...baseFacility, qualifyingSales: 3 })).toBe(true);
    expect(canCreateConfirmedTrust({ ...baseFacility, trust: 'certified', qualifyingSales: 3 })).toBe(false);
  });

  it('requires the complete verified transaction and excludes fixtures from the 3/3 milestone', () => {
    const proof = {
      transactionId: 'transaction-1', facilityId: 'facility-1', buyerConfirmed: true, sellerVerified: true,
      paymentDeclared: true, sellerFulfilled: true, buyerReceived: true, cancelled: false, fixture: false,
    } as const;
    expect(evaluateQualifyingSale({ ...baseFacility, qualifyingSales: 2 }, proof)).toMatchObject({
      eligible: true, reason: 'eligible', nextQualifyingSales: 3, confirmsFacility: true, unlocksBonus: true,
    });
    expect(evaluateQualifyingSale({ ...baseFacility, qualifyingSales: 2 }, { ...proof, fixture: true }).reason).toBe('fixture');
    expect(evaluateQualifyingSale({ ...baseFacility, qualifyingSales: 2 }, { ...proof, facilityId: 'other' }).reason).toBe('wrong_facility');
    expect(evaluateQualifyingSale({ ...baseFacility, qualifyingSales: 2 }, { ...proof, buyerReceived: false }).reason).toBe('missing_buyer_receipt');
  });

  it('provides one free slot and derives only confirmed wallet funds', () => {
    expect(hasFreeSlot([slot()])).toBe(true);
    expect(hasFreeSlot([slot({ status: 'assigned', facilityId: 'facility-1' })])).toBe(false);
    expect(confirmedWalletBalanceMinor([entry('recharge', 1000), entry('slot_spend', 250), entry('facility_pro_spend', 300)])).toBe(450);
    expect(confirmedWalletBalanceMinor([entry('recharge', 1000), entry('coupon_credit', 100)])).toBe(1100);
    expect(confirmedWalletBalanceMinor([entry('recharge', 1000, '')])).toBe(0);
  });
});
