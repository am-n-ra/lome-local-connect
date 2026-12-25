import { describe, expect, it } from 'vitest';
import { availabilityLabel, formatMoney, generateOmniCode, trustLabel } from './dataAdapter';

describe('Omni 2027 dataAdapter', () => {
  it('formats XOF FCFA prices cleanly', () => {
    expect(formatMoney(225000, 'XOF')).toContain('2');
    expect(formatMoney(225000, 'XOF')).toContain('FCFA');
    expect(formatMoney(undefined)).toBe('Prix à confirmer');
  });

  it('generates valid OMN-XXXX transaction codes', () => {
    const code = generateOmniCode('test-seed');
    expect(code).toMatch(/^OMN-[A-Z0-9]{4}$/);
  });

  it('separates trust and availability labels cleanly', () => {
    expect(trustLabel('confirmed').text).toBe('Confirmée');
    expect(trustLabel('unclaimed').text).toBe('Non revendiquée');
    expect(availabilityLabel('en_stock').text).toBe('En stock');
    expect(availabilityLabel('a_valider').text).toContain('15 min');
  });
});
