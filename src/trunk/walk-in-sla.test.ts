import { describe, expect, it } from 'vitest';
import {
  AVAILABILITY_SILENCE_WARNING_MIN,
  evaluateInstantAvailabilityVerdict,
  evaluateWalkInWarning,
  findExistingEntityNameMatches,
  OMNI_DISCOUNT_MODEL_BUYER,
  OMNI_DISCOUNT_MODEL_SELLER,
} from '../domain/omni-core-rules';

describe('Règle SLA 5 min, index dual et séparation copy vendeur/acheteur', () => {
  it('avertit l’acheteur dès 5 min sans réponse avant un déplacement', () => {
    expect(AVAILABILITY_SILENCE_WARNING_MIN).toBe(5);
    const fr = evaluateWalkInWarning({ operationalState: 'ouvert', pendingReplyMinutes: 5, locale: 'fr' });
    expect(fr.shouldWarn).toBe(true);
    expect(fr.tone).toBe('warn');
    expect(fr.label).toContain('5 min');

    const en = evaluateWalkInWarning({ operationalState: 'ouvert', pendingReplyMinutes: 7, locale: 'en' });
    expect(en.shouldWarn).toBe(true);
    expect(en.label).toContain('7 min');
  });

  it('ne déclenche pas de faux avertissement sur une confirmation récente (< 15 min)', () => {
    const res = evaluateWalkInWarning({ operationalState: 'ouvert', pendingReplyMinutes: null, signalAgeMinutes: 4, locale: 'fr' });
    expect(res.shouldWarn).toBe(false);
    expect(res.tone).toBe('ok');
  });

  it('intègre le silence de 5 min dans le verdict instantané', () => {
    const verdict = evaluateInstantAvailabilityVerdict({
      operationalState: 'ouvert',
      availabilityState: 'en_stock',
      pendingReplyMinutes: 6,
      requestedQty: 1,
    });
    expect(verdict.status).toBe('live_confirm_required');
    expect(verdict.shortLabel).toContain('6 min');
  });

  it('détecte les collisions de noms d’entités sans sensibilité aux accents/casse', () => {
    const matches = findExistingEntityNameMatches('cafe des palmiers', [
      { id: '1', name: 'Café des Palmiers' },
      { id: '2', name: 'Boulangerie Étoile' },
    ]);
    expect(matches.map((m) => m.id)).toEqual(['1']);
  });

  it('sépare strictement le message vendeur et le message acheteur', () => {
    expect(OMNI_DISCOUNT_MODEL_BUYER.headline).not.toBe(OMNI_DISCOUNT_MODEL_SELLER.headline);
    expect(OMNI_DISCOUNT_MODEL_SELLER.headline.toLowerCase()).not.toContain('votre avantage');
  });
});
