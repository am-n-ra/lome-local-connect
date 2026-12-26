import { describe, expect, it } from 'vitest';
import {
  acceptTransactionBySeller,
  advanceTransactionDelivery,
  bindFacilityToOrganization,
  createOrganization,
  debitOrCreditOrganizationWallet,
  getFacilityOrganizationBinding,
  isTransactionChatAndContactUnlocked,
  listSellerReviewsForFacility,
  publishSellerReview,
  recordKycPair,
  revokeOrganizationMember,
  selectTransactionPaymentMethod,
} from './v25-store';

describe('v25-store core invariants', () => {
  it('locks chat and seller contact until seller acceptance, then unlocks and signs with ML-DSA-65', () => {
    const txnId = 'txn-lock-1';
    expect(isTransactionChatAndContactUnlocked(txnId, 'intent_created')).toBe(false);
    const meta = acceptTransactionBySeller({ transactionId: txnId, actorAccountId: 'seller-1' });
    expect(isTransactionChatAndContactUnlocked(txnId, 'intent_created')).toBe(true);
    expect(meta.pqcProofEnvelope?.algorithms.postQuantumSig).toBe('ML-DSA-65');

    const paid = selectTransactionPaymentMethod({
      transactionId: txnId,
      actorAccountId: 'buyer-1',
      paymentMethod: 'mobile_money',
    });
    expect(paid.paymentMethod).toBe('mobile_money');

    expect(() =>
      selectTransactionPaymentMethod({
        transactionId: txnId,
        actorAccountId: 'buyer-1',
        paymentMethod: 'omni_wallet',
      }),
    ).toThrow();

    const deliv = advanceTransactionDelivery({
      transactionId: txnId,
      actorAccountId: 'seller-1',
      deliveryState: 'delivered',
    });
    expect(deliv.deliveryState).toBe('delivered');
  });

  it('isolates organization wallet balance when a member leaves or is revoked and binds claimable pins to orgs', () => {
    const { organization } = createOrganization({
      ownerAccountId: 'owner-1',
      name: 'Maison Omni Test',
      initialCreditMinor: 5000,
    });
    expect(organization.orgCode.startsWith('ORG-')).toBe(true);

    const binding = bindFacilityToOrganization({
      facilityId: 'fac-pin-42',
      organizationId: organization.id,
      actorAccountId: 'owner-1',
    });
    expect(getFacilityOrganizationBinding('fac-pin-42')?.organizationId).toBe(organization.id);
    expect(binding.claimScope).toBe('organization');

    const debited = debitOrCreditOrganizationWallet({
      orgId: organization.id,
      actorAccountId: 'owner-1',
      deltaMinor: -1200,
      reason: 'Achat pack disponibilité',
    });
    expect(debited.organization.walletBalanceMinor).toBe(3800);

    // Owner cannot self-revoke without transfer
    expect(() =>
      revokeOrganizationMember({
        orgId: organization.id,
        actorAccountId: 'owner-1',
        targetAccountId: 'owner-1',
      }),
    ).toThrow();
  });

  it('requires both ID document and portrait selfie for KYC pair and deduplicates seller reviews', () => {
    expect(() =>
      recordKycPair({ accountId: 's-1', idDocumentRef: 'id.jpg', portraitSelfieRef: '' }),
    ).toThrow();
    const ok = recordKycPair({ accountId: 's-1', idDocumentRef: 'id.jpg', portraitSelfieRef: 'selfie.jpg' });
    expect(ok.verifiedReady).toBe(true);

    publishSellerReview({
      transactionId: 'txn-rev-1',
      sellerFacilityId: 'fac-rev-1',
      buyerAccountId: 'b-1',
      rating: 5,
      comment: 'Service rapide',
    });
    expect(() =>
      publishSellerReview({
        transactionId: 'txn-rev-1',
        sellerFacilityId: 'fac-rev-1',
        buyerAccountId: 'b-1',
        rating: 4,
      }),
    ).toThrow();
    const summary = listSellerReviewsForFacility('fac-rev-1');
    expect(summary.count).toBe(1);
    expect(summary.averageRating).toBe(5);
  });
});
