import { describe, expect, it } from 'vitest';
import {
  anonymizeLedgerRow,
  calibrateBulkCredits,
  computeSharedAssetFingerprint,
  evaluateInstantAvailabilityVerdict,
  formatOmniTransactionCode,
  normalizeOmniCode,
  rankSharedAssetListings,
  resolveHonestAvailabilityBadge,
  resolveSellerVerificationTier,
  shouldAutoDegradeOnSilence,
  validateOmniCodeReplay,
} from './omni-core-rules';

describe('omni core V2.5 rules', () => {
  it('resolves reversible 5-tier seller verification accurately', () => {
    expect(resolveSellerVerificationTier({ claimed: false, identityVerified: false, entityVerified: false, confirmedOmniSales: 0, responseRate: 0 })).toBe(0);
    expect(resolveSellerVerificationTier({ claimed: true, identityVerified: false, entityVerified: false, confirmedOmniSales: 0, responseRate: 0 })).toBe(1);
    expect(resolveSellerVerificationTier({ claimed: true, identityVerified: true, entityVerified: false, confirmedOmniSales: 0, responseRate: 0 })).toBe(2);
    expect(resolveSellerVerificationTier({ claimed: true, identityVerified: true, entityVerified: true, confirmedOmniSales: 2, responseRate: 0.9 })).toBe(3);
    expect(resolveSellerVerificationTier({ claimed: true, identityVerified: true, entityVerified: true, confirmedOmniSales: 8, responseRate: 0.92 })).toBe(4);
    expect(resolveSellerVerificationTier({ claimed: true, identityVerified: true, entityVerified: true, confirmedOmniSales: 20, responseRate: 0.99, hasActiveDisputePenalty: true })).toBe(1);
  });

  it('calibrates bulk credits proportionally (1 credit = up to 100 entities)', () => {
    expect(calibrateBulkCredits(0, 100).creditsRequired).toBe(0);
    expect(calibrateBulkCredits(25, 100)).toEqual({
      entitiesTargeted: 25,
      creditsRequired: 0.25,
      label: '25 vendeurs · 0,25 crédit',
    });
    expect(calibrateBulkCredits(340, 100)).toEqual({
      entitiesTargeted: 100,
      creditsRequired: 1,
      label: '100 vendeurs · 1,00 crédit',
    });
    expect(calibrateBulkCredits(250, 250).creditsRequired).toBe(2.5);
  });

  it('formats and normalizes Omni codes and rejects replayed, expired, or revoked codes', () => {
    expect(formatOmniTransactionCode('7k4m-9p2x-abcd')).toBe('OMN-7K4M-9P2X');
    expect(formatOmniTransactionCode('ab')).toBe('OMN-AB00-0000');
    expect(normalizeOmniCode(' omn 7k4m 9p2x ')).toBe('OMN-7K4M-9P2X');
    expect(normalizeOmniCode('7k4m9p2x:tok_123')).toBe('OMN-7K4M-9P2X');
    expect(normalizeOmniCode('bad')).toBeNull();

    const now = Date.parse('2026-12-21T12:00:00Z');
    expect(validateOmniCodeReplay({ code: 'OMN-7K4M-9P2X', status: 'active', expiresAt: '2026-12-21T12:30:00Z' }, now)).toEqual({ valid: true });
    expect(validateOmniCodeReplay({ code: 'OMN-7K4M-9P2X', status: 'consumed' }, now)).toEqual({ valid: false, reason: 'REPLAY_BLOCKED' });
    expect(validateOmniCodeReplay({ code: 'OMN-7K4M-9P2X', status: 'revoked' }, now)).toEqual({ valid: false, reason: 'REVOKED' });
    expect(validateOmniCodeReplay({ code: 'OMN-7K4M-9P2X', status: 'active', expiresAt: '2026-12-21T11:55:00Z' }, now)).toEqual({ valid: false, reason: 'EXPIRED' });
  });

  it('deduplicates shared assets and ranks verified owners before agents and unconfirmed listers', () => {
    expect(computeSharedAssetFingerprint({ category: 'Vehicule', identifier: 'TG-4821-AB' })).toBe('id:TG4821AB');
    expect(computeSharedAssetFingerprint({ category: 'Immo', lat: 6.13194, lng: 1.22274 })).toBe('geo:immo:6.1319:1.2227');

    const ranked = rankSharedAssetListings([
      { id: '3', assetKey: 'a1', title: 'Villa Tokoin', role: 'unconfirmed_announcer', sellerName: 'Tiers A', verificationTier: 1, priceMinor: 42000000, currency: 'XOF', benefitLabel: '-1 % Omni' },
      { id: '2', assetKey: 'a1', title: 'Villa Tokoin', role: 'mandated_agent', sellerName: 'Agence Kodjo', verificationTier: 3, priceMinor: 45000000, currency: 'XOF', mandateInfo: 'Mandat #812 · 5 %', benefitLabel: 'Frais dossier offerts' },
      { id: '1', assetKey: 'a1', title: 'Villa Tokoin', role: 'owner_verified', sellerName: 'M. Mensah', verificationTier: 4, priceMinor: 45000000, currency: 'XOF', benefitLabel: '-2 % via Code Omni' },
    ]);
    expect(ranked.map((r) => r.id)).toEqual(['1', '2', '3']);
  });

  it('degrades availability honestly after 2 unanswered pings or expired TTL', () => {
    expect(shouldAutoDegradeOnSilence(1)).toBe(false);
    expect(shouldAutoDegradeOnSilence(2)).toBe(true);
    const now = Date.parse('2026-12-21T12:00:00Z');
    expect(resolveHonestAvailabilityBadge({ operationalState: 'ouvert', availabilityState: 'en_stock', unansweredPings: 0, expiresAt: '2026-12-21T12:30:00Z', nowMs: now }).level).toBe('confirmed_now');
    expect(resolveHonestAvailabilityBadge({ operationalState: 'ouvert', availabilityState: 'en_stock', unansweredPings: 2, expiresAt: '2026-12-21T12:30:00Z', nowMs: now }).level).toBe('to_confirm');
    expect(resolveHonestAvailabilityBadge({ operationalState: 'ouvert', availabilityState: 'en_stock', unansweredPings: 0, expiresAt: '2026-12-21T11:30:00Z', nowMs: now }).level).toBe('recent_activity');
    expect(resolveHonestAvailabilityBadge({ operationalState: 'pause', availabilityState: 'en_stock', nowMs: now }).level).toBe('paused');
  });

  it('refuses stale 2h-old manual replies for instant quantity assurance and exposes AI-ready Pro signal', () => {
    const now = Date.parse('2026-12-21T12:00:00Z');
    const in1h = new Date(now + 3_600_000).toISOString();

    // 2 hours old manual reply must NOT confirm instant stock
    const staleManual = evaluateInstantAvailabilityVerdict({
      operationalState: 'ouvert',
      availabilityState: 'en_stock',
      signalOrigin: 'manual_reply',
      signalAgeMinutes: 120,
      availableStock: 10,
      requestedQty: 3,
      expiresAt: in1h,
      sellerProActive: false,
      nowMs: now,
    });
    expect(staleManual.status).toBe('live_confirm_required');
    expect(staleManual.requiresDirectCheck).toBe(true);

    // Live Pro AI or stock ledger with exact quantity confirms instantly
    const proAiReady = evaluateInstantAvailabilityVerdict({
      operationalState: 'ouvert',
      availabilityState: 'en_stock',
      signalOrigin: 'pro_ai_assistant',
      signalAgeMinutes: 1,
      availableStock: 8,
      requestedQty: 5,
      expiresAt: in1h,
      sellerProActive: true,
      nowMs: now,
    });
    expect(proAiReady.status).toBe('verified_instant');
    expect(proAiReady.aiAutomationReady).toBe(true);
    expect(proAiReady.requiresDirectCheck).toBe(false);

    // Insufficient quantity never falsely says available
    const insufficient = evaluateInstantAvailabilityVerdict({
      operationalState: 'ouvert',
      availabilityState: 'en_stock',
      signalOrigin: 'live_stock_ledger',
      availableStock: 2,
      requestedQty: 5,
      expiresAt: in1h,
      sellerProActive: true,
      nowMs: now,
    });
    expect(insufficient.status).toBe('insufficient_qty');
    expect(insufficient.requiresDirectCheck).toBe(true);
  });

  it('enforces k-anonymat threshold on Data Graph ledger exports', () => {
    expect(anonymizeLedgerRow({ actorKind: 'commerces', category: 'Alimentation', windowLabel: '10h-12h', zoneLabel: 'Tokoin', quantity: 42, cohortSize: 8 })).toEqual({
      cohortOk: true,
      qui: 'Cohorte commerces (8)',
      quoi: 'Alimentation',
      quand: '10h-12h',
      ou: 'Tokoin',
      combien: '42 unités',
    });
    expect(anonymizeLedgerRow({ actorKind: 'particuliers', category: 'Moto', windowLabel: '14h-16h', zoneLabel: 'Bè', quantity: 2, cohortSize: 3 }).cohortOk).toBe(false);
  });
});

