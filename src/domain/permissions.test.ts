import { describe, expect, it } from 'vitest';
import {
  ALL_PERMISSION_KEYS,
  ROLE_META,
  computeEffectivePermissions,
  computePermissionOverrides,
  defaultPermissionsForRoles,
  isValidPermissionKey,
  sanitizePermissionList,
} from './permissions';

describe('canonical RBAC permissions catalog', () => {
  it('validates and sanitizes permission keys strictly against the allowlist', () => {
    expect(isValidPermissionKey('kyc.decide')).toBe(true);
    expect(isValidPermissionKey('invalid.perm')).toBe(false);
    expect(isValidPermissionKey(42)).toBe(false);
    expect(sanitizePermissionList(['reports.decide', 'fake.key', 'kyc.view_docs', 'reports.decide'])).toEqual([
      'kyc.view_docs',
      'reports.decide',
    ]);
  });

  it('derives role defaults cleanly for buyer, seller, operator, reviewer and admin', () => {
    expect(defaultPermissionsForRoles(['buyer', 'seller'])).toEqual([]);
    expect(defaultPermissionsForRoles(['operator'])).toEqual(['field.tours', 'field.zones', 'market.view']);
    expect(defaultPermissionsForRoles(['reviewer'])).toContain('kyc.decide');
    expect(defaultPermissionsForRoles(['reviewer'])).toContain('reports.decide');
    expect(defaultPermissionsForRoles(['admin'])).toEqual([...ALL_PERMISSION_KEYS]);
    expect(ROLE_META.admin.defaultPermissions.length).toBe(ALL_PERMISSION_KEYS.length);
  });

  it('computes effective permissions with explicit grant and revoke overrides', () => {
    const effective = computeEffectivePermissions(
      ['operator'],
      ['kyc.view_docs', 'unknown.key'],
      ['market.view'],
    );
    expect(effective).toContain('field.tours');
    expect(effective).toContain('field.zones');
    expect(effective).toContain('kyc.view_docs');
    expect(effective).not.toContain('market.view');
    expect(effective).not.toContain('unknown.key');
  });

  it('computes minimal diff overrides relative to role defaults', () => {
    const diff = computePermissionOverrides(['operator'], ['field.tours', 'field.zones', 'audit.view']);
    expect(diff).toEqual({
      grantedPermissions: ['audit.view'],
      revokedPermissions: ['market.view'],
    });
  });
});
