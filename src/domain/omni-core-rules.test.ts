import { describe, expect, it } from 'vitest';
import {
  calibrateBulkCredits,
  formatOmniTransactionCode,
  resolveSellerVerificationTier,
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

  it('formats unique cross-platform Omni transaction codes consistently', () => {
    expect(formatOmniTransactionCode('7k4m-9p2x-abcd')).toBe('OMN-7K4M-9P2X');
    expect(formatOmniTransactionCode('ab')).toBe('OMN-AB00-0000');
  });
});
