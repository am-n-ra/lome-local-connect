import { describe, expect, it } from 'vitest';
import { adInsertIndices, sanitizeAdCreative, shouldRenderAdSlot } from './local-boost';

describe('local boost architecture', () => {
  it('blocks placements on trust, checkout, auth, KYC, admin, and offline surfaces', () => {
    for (const surface of ['room', 'qr', 'auth', 'kyc', 'admin', 'offline'] as const) {
      expect(shouldRenderAdSlot({ surface, isProSubscriber: false, isOnline: true })).toBe(false);
    }
  });

  it('hides placements for Pro subscribers and offline users', () => {
    expect(shouldRenderAdSlot({ surface: 'results', isProSubscriber: true, isOnline: true })).toBe(false);
    expect(shouldRenderAdSlot({ surface: 'results', isProSubscriber: false, isOnline: false })).toBe(false);
    expect(shouldRenderAdSlot({ surface: 'results', isProSubscriber: false, isOnline: true })).toBe(true);
  });

  it('always labels creatives as Sponsorisé and rejects unsafe URL schemes', () => {
    expect(
      sanitizeAdCreative({
        id: 'boost-1',
        placement: 'search_results_native',
        provider: 'omni_sponsored',
        sponsorName: 'Épicerie Centrale',
        headline: 'Livraison offerte dès 5 000 FCFA',
        ctaLabel: 'Voir',
        targetUrl: 'javascript:alert(1)',
      }),
    ).toBeNull();

    const safe = sanitizeAdCreative({
      id: 'boost-2',
      placement: 'search_results_native',
      provider: 'omni_sponsored',
      sponsorName: 'Épicerie Centrale',
      headline: 'Promo riz local',
      ctaLabel: 'Voir',
      targetUrl: 'https://omni.example/promo',
    });
    expect(safe?.badgeLabel).toBe('Sponsorisé');
  });

  it('spaces native placements at least 4 items apart', () => {
    expect(adInsertIndices(2)).toEqual([]);
    expect(adInsertIndices(4)).toEqual([3]);
    expect(adInsertIndices(10)).toEqual([3, 7]);
  });
});
