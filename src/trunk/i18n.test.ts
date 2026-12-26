import { describe, expect, it } from 'vitest';
import { detectInitialLocale, sanitizePlainText } from './i18n';
import { localizeApiError } from './api-errors';

describe('i18n & localizeApiError', () => {
  it('détecte fr/en depuis un indice de langue et se replie proprement sur fr', () => {
    expect(detectInitialLocale('en-US')).toBe('en');
    expect(detectInitialLocale('en-GB')).toBe('en');
    expect(detectInitialLocale('fr-TG')).toBe('fr');
    expect(detectInitialLocale('de-DE')).toBe('fr');
    expect(detectInitialLocale('')).toBe('fr');
  });

  it('traduit l’erreur brute signalée sur la création d’offre en français clair et en anglais', () => {
    const raw = {
      code: 'INVALID_INPUT',
      message: 'A valid facility, product, price, currency, mandatory reduction and idempotency key are required.',
    };
    const fr = localizeApiError(raw, undefined, 'fr');
    const en = localizeApiError(raw, undefined, 'en');
    expect(fr).toContain('remise entre 1 % et 100 %');
    expect(fr.toLowerCase()).not.toContain('idempotency');
    expect(en).toContain('1% to 100%');
    expect(en.toLowerCase()).not.toContain('idempotency');
  });

  it('protège contre les caractères de contrôle et chevrons HTML (anti-XSS)', () => {
    expect(sanitizePlainText('Offre <script>alert(1)</script>\u0007')).toBe('Offre scriptalert(1)/script');
    const fr = localizeApiError({ code: 'UNKNOWN', message: '<img src=x onerror=alert(1)>Erreur' }, undefined, 'fr');
    expect(fr).not.toContain('<');
    expect(fr).not.toContain('>');
  });
});
