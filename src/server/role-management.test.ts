import { describe, expect, it } from 'vitest';
import { neon } from '@neondatabase/serverless';
import { createTrunkRepository, FieldPilotPolicyError } from './trunk-repository';

type SqlStub = ReturnType<typeof neon>;

function stubSql(rows: Record<string, unknown>[]): { sql: SqlStub; queries: string[] } {
  const queries: string[] = [];
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    queries.push(strings.raw.join('¦'));
    void values;
    return Promise.resolve(rows);
  }) as SqlStub;
  return { sql, queries };
}

function stubSqlSequence(sequence: Record<string, unknown>[][]): { sql: SqlStub; queries: string[] } {
  const queries: string[] = [];
  let index = 0;
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    queries.push(strings.raw.join('¦'));
    void values;
    const rows = sequence[Math.min(index, sequence.length - 1)];
    index += 1;
    return Promise.resolve(rows);
  }) as SqlStub;
  return { sql, queries };
}

describe('admin role management Root seam ( NW-12.5)', () => {
  it('locks the role list for a session without an active admin role', async () => {
    const call = stubSql([]);
    const repository = createTrunkRepository(call.sql);
    await expect(repository.listRoleManagementAccounts({ authUserId: 'auth-user-1' })).resolves.toEqual({ authorized: false, accounts: [] });
    expect(call.queries).toHaveLength(1);
    expect(call.queries[0]).toContain("ar.role = 'admin'");
  });

  it('maps real accounts with active roles, facility counts and derived permissions', async () => {
    const rows = [
      { account_id: 'account-1', auth_user_id: 'auth-1', email: 'a@example.com', name: 'Alpha', onboarding_state: 'seller_ready', suspended_at: null, facility_count: 2, roles: ['buyer', 'seller', 'operator', 'revoked'] },
      { account_id: 'account-2', auth_user_id: 'auth-2', email: null, name: null, onboarding_state: 'created', suspended_at: '2026-09-01T10:00:00.000Z', facility_count: 0, roles: ['buyer', 'reviewer'] },
    ];
    const call = stubSqlSequence([rows, []]);
    const repository = createTrunkRepository(call.sql);
    const result = await repository.listRoleManagementAccounts({ authUserId: 'auth-admin' });
    expect(result.authorized).toBe(true);
    expect(result.accounts[0]).toMatchObject({
      accountId: 'account-1',
      authUserId: 'auth-1',
      email: 'a@example.com',
      name: 'Alpha',
      roles: ['buyer', 'seller', 'operator'],
      onboardingState: 'seller_ready',
      suspended: false,
      facilityCount: 2,
      grantedPermissions: [],
      revokedPermissions: [],
      permissionsStorageReady: true,
    });
    expect(result.accounts[0].effectivePermissions).toEqual(['field.tours', 'field.zones', 'market.view']);
    expect(result.accounts[1]).toMatchObject({
      accountId: 'account-2',
      authUserId: 'auth-2',
      email: null,
      name: null,
      roles: ['buyer', 'reviewer'],
      onboardingState: 'created',
      suspended: true,
      facilityCount: 0,
      grantedPermissions: [],
      revokedPermissions: [],
      permissionsStorageReady: true,
    });
    expect(result.accounts[1].effectivePermissions).toContain('kyc.decide');
    expect(call.queries[0]).toContain('count(distinct f.id)::int as facility_count');
    expect(call.queries[0]).toContain('left join v2_account_roles ar');
    expect(call.queries[0]).toContain('left join neon_auth."user" u on u.id::text = candidate.auth_user_id');
    expect(call.queries[0]).toContain('u.email, u.name');
  });

  it('merges explicit permission overrides when v2_account_permissions returns rows', async () => {
    const call = stubSqlSequence([
      [{ account_id: 'account-1', auth_user_id: 'auth-1', email: 'a@example.com', name: 'Alpha', onboarding_state: 'seller_ready', suspended_at: null, facility_count: 1, roles: ['buyer', 'operator'] }],
      [{ account_id: 'account-1', granted_permissions: ['kyc.view_docs'], revoked_permissions: ['market.view'] }],
    ]);
    const repository = createTrunkRepository(call.sql);
    const result = await repository.listRoleManagementAccounts({ authUserId: 'auth-admin' });
    expect(result.accounts[0].grantedPermissions).toEqual(['kyc.view_docs']);
    expect(result.accounts[0].revokedPermissions).toEqual(['market.view']);
    expect(result.accounts[0].effectivePermissions).toEqual(['kyc.view_docs', 'field.tours', 'field.zones']);
  });

  it('grants and revokes a managed staff role with an audit trail', async () => {
    const call = stubSqlSequence([
      [{ account_id: 'account-1', role: 'operator', status: 'active' }],
    ]);
    const repository = createTrunkRepository(call.sql);
    const result = await repository.setManagedStaffRole({
      authUserId: 'auth-admin', accountId: 'account-1', role: 'operator', status: 'active', reason: 'Activation pour tournée', correlationId: 'corr-role',
    });
    expect(result).toMatchObject({ accountId: 'account-1', role: 'operator', status: 'active' });
    expect(call.queries[0]).toContain("ar.role = 'admin'");
    expect(call.queries[0]).toContain('on conflict (account_id, role) do update set status = excluded.status');
    expect(call.queries[0]).toContain("'staff_role_granted'");
    expect(call.queries[0]).toContain('insert into v2_notification_events');
    expect(call.queries[0]).toContain('insert into v2_notification_deliveries');
    // ROLE-SELF — un admin DOIT pouvoir s'octroyer opérateur/réviseur ; l'ancien garde
    // `a.id <> admin.id` rejetait silencieusement l'auto-octroi (target vide → 0 ligne).
    expect(call.queries[0]).not.toContain('a.id <> admin.id');
  });

  it('rejects invalid managed role inputs before any query', async () => {
    const call = stubSql([]);
    const repository = createTrunkRepository(call.sql);
    await expect(repository.setManagedStaffRole({ authUserId: 'auth-admin', accountId: 'account-1', role: 'owner' as never, status: 'active', reason: 'x', correlationId: 'corr-role' })).rejects.toBeInstanceOf(FieldPilotPolicyError);
    expect(call.queries).toHaveLength(0);
  });

  it('saves fine-grained account permissions with audit trail and rejects invalid keys', async () => {
    const call = stubSqlSequence([
      [{ account_id: 'account-1', granted_permissions: ['kyc.view_docs'], revoked_permissions: ['market.view'], roles: ['operator'] }],
    ]);
    const repository = createTrunkRepository(call.sql);
    const result = await repository.setAccountPermissions({
      authUserId: 'auth-admin',
      accountId: 'account-1',
      grantedPermissions: ['kyc.view_docs'],
      revokedPermissions: ['market.view'],
      reason: 'Habilitation ponctuelle',
      correlationId: 'corr-perm',
    });
    expect(result).toEqual({
      accountId: 'account-1',
      grantedPermissions: ['kyc.view_docs'],
      revokedPermissions: ['market.view'],
      effectivePermissions: ['kyc.view_docs', 'field.tours', 'field.zones'],
    });
    expect(call.queries[0]).toContain("'account_permissions_updated'");
    expect(call.queries[0]).toContain('insert into v2_notification_events');
    await expect(repository.setAccountPermissions({
      authUserId: 'auth-admin',
      accountId: 'account-1',
      grantedPermissions: ['not.real'],
      revokedPermissions: [],
      reason: 'Test invalide',
      correlationId: 'corr-perm-bad',
    })).rejects.toBeInstanceOf(FieldPilotPolicyError);
  });
});