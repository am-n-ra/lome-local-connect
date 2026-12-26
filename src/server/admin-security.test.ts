import { describe, expect, it } from 'vitest';
import type { IncomingMessage } from 'node:http';
import { buildPqcReadyAuditDigest, isAdminApiPath, isPrivilegedApiPath, resolveCorsOrigin } from './admin-security';

function makeReq(headers: Record<string, string>): IncomingMessage {
  return { headers } as IncomingMessage;
}

describe('admin-security', () => {
  it('flags admin and privileged paths accurately', () => {
    expect(isAdminApiPath('/api/v2/admin/console')).toBe(true);
    expect(isAdminApiPath('/api/v2/public/facilities')).toBe(false);
    expect(isPrivilegedApiPath('/api/v2/v25/organizations')).toBe(true);
    expect(isPrivilegedApiPath('/api/v2/public/stats')).toBe(false);
  });

  it('blocks untrusted origins and never emits wildcard on privileged routes', () => {
    const evil = makeReq({ host: 'omni.example', origin: 'https://evil.example' });
    expect(resolveCorsOrigin(evil, '/api/v2/admin/console')).toBeNull();
    expect(resolveCorsOrigin(evil, '/api/v2/public/facilities')).toBeNull();

    const sameHost = makeReq({ host: 'omni.example', origin: 'https://omni.example' });
    expect(resolveCorsOrigin(sameHost, '/api/v2/admin/console')).toBe('https://omni.example');

    const allowlisted = makeReq({ host: 'api.omni.example', origin: 'https://app.omni.example' });
    expect(resolveCorsOrigin(allowlisted, '/api/v2/admin/console', 'https://app.omni.example')).toBe('https://app.omni.example');
  });

  it('builds deterministic chained SHA-384 PQC-ready audit digests', () => {
    const first = buildPqcReadyAuditDigest({
      actorId: 'admin-1',
      action: 'role_update',
      target: 'acct-9',
      timestampIso: '2026-12-26T12:00:00.000Z',
    });
    expect(first.scheme).toBe('sha384-chain+ml-dsa-ready');
    expect(first.digest).toHaveLength(96);

    const second = buildPqcReadyAuditDigest({
      actorId: 'admin-1',
      action: 'role_update',
      target: 'acct-9',
      timestampIso: '2026-12-26T12:01:00.000Z',
      previousDigest: first.digest,
    });
    expect(second.previousDigest).toBe(first.digest);
    expect(second.digest).not.toBe(first.digest);
  });
});
