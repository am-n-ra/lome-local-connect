import { upload as uploadBlobClient, uploadPresigned as uploadBlobClientPresigned } from '@vercel/blob/client';
import { raceWithTimeout } from './request-timeout';
import { localizeApiError } from './api-errors';
import { publicSwrCache } from './swr-cache';
import type { AccountCapabilitiesResult, AccountPermissionsResult, AdCampaignCreateResult, AdCampaignListResult, AdminAuditListResult, AdminConsoleResult, ApiResult, BulkPack, ClaimByOsmRefInput, ClaimByOsmRefResult, CreateSellerFacilityResult, CreateTeamResult, FacilityOperationalState, FacilityType, MyTeamInvite, RoleManagementAccount, RoleManagementResult, TeamInviteResult, TeamListResult, TeamMemberResult, TeamInviteAcceptResult, FacilityZoneAssignment, AvailabilityResponseStatus, AvailabilityResponsesResult, AvailabilityResult, BuyerAvailabilityRequestList, BuyerCreditSummary, BulkAvailabilityResult, CancelAvailabilityRequestResult, ClaimDraftResult, ClaimEvidenceItem, ClaimSubmitResult, EvidenceKind, PublicEntity, PublicEntityDetail, ExternalPaymentConfirmationResult, ExternalPaymentDeclarationResult, ExternalPaymentMethod, FacilityBonusPersistenceResult, FacilityBonusStatus, FacilityDetail, FacilityRenewalOptInResult, FacilityRenewalResult, FacilityRenewalStatus, NotificationInboxResult, OperatorRunsResult, PublicFacility, PublicFacilityImportResult, PublicStats, RoutingResult, PurchaseIntentResult, QrTokenIssueResult, QrRevocationResult, QrVerificationResult, DemandSignalsResult, OfferReportMotif, OfferReportCreateResult, OfferReportListResult, OfferReportOutcome, OfferReportDecisionResult, AcquisitionObjectiveListResult, AcquisitionObjectiveCreateResult, AcquisitionObjectiveState, FieldVisitSubjectType, FieldVisitCreateResult, FieldVisitListResult, FieldVisitClaimResult, FieldVisitState, VisitReportSubmitResult, OperatorEntitySideResult, ReviewClaimResult, ReviewOutcome, ReviewQueueResult, SearchChannel, SearchOptions, SellerAvailabilityQueue, SellerCatalogueResult, SellerFacilityAnalytics, SellerVerification, TransactionRatingResult, TransactionMessagesResult, TransactionState, TransactionTransitionResult, WalletOverviewResult, WalletRechargeResult, FacilityProActivationResult, OfferPositionKind, OfferUniquenessKind, OfferHandoverKind, OfferPriceKind, OfferConditionKind, OfferOwnerKind, SellerSlotStandingResult, FacilitySlotPurchaseResult } from './types';

async function parse<T>(response: Response): Promise<ApiResult<T>> {
  const payload = (await response.json()) as ApiResult<T>;
  if (!response.ok && payload.ok !== false) {
    const code = `HTTP_${response.status}`;
    return { ok: false, correlationId: 'client-error', error: { code, message: localizeApiError({ code, message: null }), retryable: response.status >= 500 } };
  }
  if (payload.ok === false && payload.error) {
    return {
      ...payload,
      error: {
        ...payload.error,
        message: localizeApiError(payload.error),
      },
    };
  }
  return payload;
}

async function fetchWithRecovery(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  // HP-3 : borner l'attente pour qu'un réseau mobile qui ne répond jamais produise une erreur
  // honnête (et libère l'écran) au lieu d'un « Chargement… » sans fin.
  let response = await raceWithTimeout(fetch(input, init));
  if (response.status >= 500) {
    await new Promise((resolve) => window.setTimeout(resolve, 650));
    response = await raceWithTimeout(fetch(input, init));
  }
  return response;
}

export async function getAccountCapabilities(input: { token: string }): Promise<ApiResult<AccountCapabilitiesResult>> {
  const response = await fetchWithRecovery('/api/v2/account/context', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<AccountCapabilitiesResult>(response);
}

// S3-a — déclare (ou efface avec null) un numéro Togo. DÉCLARÉ, jamais vérifié.
export async function setDeclaredPhone(input: { token: string; phone: string | null }): Promise<ApiResult<{ phoneDeclared: string | null; declaration: string }>> {
  const response = await fetchWithRecovery('/api/v2/account/phone', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ phone: input.phone }),
  });
  return parse(response);
}

// BRANCHES-DELETE — supprime le compte (Option A) : détache les lieux (non revendiqués),
// dépublie les offres, anonymise. Refusé si une transaction est ouverte.
export async function deleteAccount(input: { token: string; reason?: string | null }): Promise<ApiResult<{ accountId: string; facilitiesDetached: number; offersArchived: number; detachedAs: string }>> {
  const response = await fetchWithRecovery('/api/v2/account/delete', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ reason: input.reason ?? null }),
  });
  return parse(response);
}

export async function getRoleManagementAccounts(input: { token: string }): Promise<ApiResult<{ authorized: boolean; accounts: RoleManagementAccount[] }>> {
  const response = await fetchWithRecovery('/api/v2/admin/role-management', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse(response);
}

export async function setManagedStaffRole(input: { token: string; accountId: string; role: 'operator' | 'reviewer'; status: 'active' | 'revoked'; reason: string }): Promise<ApiResult<RoleManagementResult>> {
  const response = await fetchWithRecovery('/api/v2/admin/role-management', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ accountId: input.accountId, role: input.role, status: input.status, reason: input.reason }),
  });
  return parse(response);
}

export async function setAccountPermissions(input: {
  token: string;
  accountId: string;
  grantedPermissions: string[];
  revokedPermissions: string[];
  reason: string;
}): Promise<ApiResult<AccountPermissionsResult>> {
  const response = await fetchWithRecovery('/api/v2/admin/account-permissions', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({
      accountId: input.accountId,
      grantedPermissions: input.grantedPermissions,
      revokedPermissions: input.revokedPermissions,
      reason: input.reason,
    }),
  });
  return parse(response);
}

export async function listTeams(input: { token: string }): Promise<ApiResult<TeamListResult>> {
  const response = await fetchWithRecovery('/api/v2/admin/teams', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  const result = await parse<{ authorized: boolean; data: TeamListResult }>(response);
  if (!result.ok || !result.data) return { ok: false, correlationId: result.correlationId, error: result.error };
  return { ok: true, correlationId: result.correlationId, data: result.data.data };
}

export async function createTeam(input: { token: string; name: string; zone?: string | null; description?: string | null }): Promise<ApiResult<CreateTeamResult>> {
  const response = await fetchWithRecovery('/api/v2/admin/teams', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ name: input.name, zone: input.zone ?? null, description: input.description ?? null }),
  });
  return parse(response);
}

export async function inviteTeamMember(input: { token: string; teamId: string; email: string; roleInTeam: 'lead' | 'member' }): Promise<ApiResult<TeamInviteResult>> {
  const response = await fetchWithRecovery(`/api/v2/admin/teams/${input.teamId}/invite`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ email: input.email, roleInTeam: input.roleInTeam }),
  });
  return parse(response);
}

export async function revokeTeamInvite(input: { token: string; inviteId: string; reason: string }): Promise<ApiResult<{ id: string; status: 'revoked' }>> {
  const response = await fetchWithRecovery(`/api/v2/admin/team-invites/${input.inviteId}/revoke`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ reason: input.reason }),
  });
  return parse(response);
}

export async function setTeamMemberStatus(input: { token: string; teamId: string; accountId: string; roleInTeam: 'lead' | 'member'; status: 'active' | 'revoked'; reason: string }): Promise<ApiResult<TeamMemberResult>> {
  const response = await fetchWithRecovery(`/api/v2/admin/teams/${input.teamId}/members/${input.accountId}/status`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ roleInTeam: input.roleInTeam, status: input.status, reason: input.reason }),
  });
  return parse(response);
}

export async function listMyTeamInvites(input: { token: string }): Promise<ApiResult<{ invites: MyTeamInvite[] }>> {
  const response = await fetchWithRecovery('/api/v2/team/invites', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse(response);
}

export async function acceptTeamInvite(input: { token: string; inviteId: string }): Promise<ApiResult<TeamInviteAcceptResult>> {
  const response = await fetchWithRecovery(`/api/v2/team/invites/${input.inviteId}/accept`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({}),
  });
  return parse(response);
}

export async function assignFacilityZone(input: { token: string; facilityId: string; zone: string | null }): Promise<ApiResult<FacilityZoneAssignment>> {
  const response = await fetchWithRecovery(`/api/v2/admin/facilities/${input.facilityId}/zone`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ zone: input.zone ?? null }),
  });
  return parse(response);
}

export async function getAdminConsole(input: { token: string }): Promise<ApiResult<AdminConsoleResult>> {
  const response = await fetchWithRecovery('/api/v2/admin/console', { headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` } });
  return parse(response);
}

export async function listAdminAuditEvents(input: { token: string; eventType?: string; limit?: number }): Promise<ApiResult<AdminAuditListResult>> {
  const params = new URLSearchParams();
  if (input.eventType?.trim()) params.set('event_type', input.eventType.trim());
  if (typeof input.limit === 'number') params.set('limit', String(input.limit));
  const response = await fetchWithRecovery(`/api/v2/admin/audit-events?${params.toString()}`, { headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` } });
  return parse(response);
}

export async function setSellerFacilityOperationalState(input: { token: string; facilityId: string; state: FacilityOperationalState }): Promise<ApiResult<{ facilityId: string; operationalState: FacilityOperationalState }>> {
  const response = await fetchWithRecovery(`/api/v2/seller/facilities/${encodeURIComponent(input.facilityId)}/operational-state`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ state: input.state }),
  });
  return parse(response);
}

export async function getFacilityBonusStatus(input: { token: string; facilityId: string }): Promise<ApiResult<FacilityBonusStatus>> {
  const response = await fetchWithRecovery(`/api/v2/seller/facilities/${encodeURIComponent(input.facilityId)}/bonus`, { headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` } });
  return parse(response);
}

export async function getFacilityAnalytics(input: { token: string; facilityId: string }): Promise<ApiResult<SellerFacilityAnalytics>> {
  const response = await fetchWithRecovery(`/api/v2/seller/facilities/${encodeURIComponent(input.facilityId)}/analytics`, { headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` } });
  return parse(response);
}

export async function getSellerVerification(input: { token: string; facilityId: string }): Promise<ApiResult<SellerVerification>> {
  const response = await fetchWithRecovery(`/api/v2/seller/facilities/${encodeURIComponent(input.facilityId)}/verification`, { headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` } });
  return parse(response);
}

export async function getKycEnvironmentStatus(input: { token: string }): Promise<ApiResult<{ externalKyc: { configured: boolean; provider: 'didit' | null; providerLabel: string | null }; privateStorageAvailable: boolean }>> {
  const response = await fetchWithRecovery('/api/v2/kyc/status', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse(response);
}

export async function createSellerKycDraft(input: { token: string; facilityId: string }): Promise<ApiResult<ClaimDraftResult>> {
  const response = await fetchWithRecovery(`/api/v2/seller/facilities/${encodeURIComponent(input.facilityId)}/verification-draft`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({}),
  });
  return parse<ClaimDraftResult>(response);
}

export async function submitSellerKycEvidence(input: {
  token: string;
  requestId: string;
  version: number;
  evidence: ClaimEvidenceItem[];
  declaredPhone?: string | null;
  note?: string | null;
}): Promise<ApiResult<ClaimSubmitResult>> {
  const response = await fetchWithRecovery(`/api/v2/seller/facilities/${encodeURIComponent(input.requestId)}/verification-submit`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({
      version: input.version,
      evidence: input.evidence,
      declaredPhone: input.declaredPhone ?? null,
      note: input.note ?? null,
    }),
  });
  return parse<ClaimSubmitResult>(response);
}

export async function startExternalKycSession(input: { token: string; facilityId: string }): Promise<ApiResult<{ provider: 'didit'; sessionId: string; verificationUrl: string; requestId: string }>> {
  const response = await fetchWithRecovery(`/api/v2/seller/facilities/${encodeURIComponent(input.facilityId)}/kyc-external`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({}),
  });
  return parse(response);
}

export async function listFacilityAdCampaigns(input: { token: string; facilityId: string }): Promise<ApiResult<AdCampaignListResult>> {
  const response = await fetchWithRecovery(`/api/v2/seller/facilities/${encodeURIComponent(input.facilityId)}/campaigns`, { headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` } });
  return parse(response);
}

export async function createFacilityAdCampaign(input: { token: string; facilityId: string; name: string; budgetMinor: number; startsAt: string; endsAt: string; idempotencyKey: string }): Promise<ApiResult<AdCampaignCreateResult>> {
  const response = await fetchWithRecovery(`/api/v2/seller/facilities/${encodeURIComponent(input.facilityId)}/campaigns`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}`, 'Idempotency-Key': input.idempotencyKey },
    body: JSON.stringify({ name: input.name, budgetMinor: input.budgetMinor, startsAt: input.startsAt, endsAt: input.endsAt }),
  });
  return parse(response);
}

export async function unlockFacilityBonus(input: { token: string; facilityId: string }): Promise<ApiResult<FacilityBonusPersistenceResult>> {
  const response = await fetchWithRecovery(`/api/v2/seller/facilities/${encodeURIComponent(input.facilityId)}/bonus/unlock`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({}),
  });
  return parse(response);
}

export async function getFacilityRenewalStatus(input: { token: string; facilityId: string }): Promise<ApiResult<FacilityRenewalStatus>> {
  const response = await fetchWithRecovery(`/api/v2/seller/facilities/${encodeURIComponent(input.facilityId)}/pro/renewal-status`, { headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` } });
  return parse(response);
}

export async function setFacilityRenewalOptIn(input: { token: string; facilityId: string; optIn: boolean }): Promise<ApiResult<FacilityRenewalOptInResult>> {
  const response = await fetchWithRecovery(`/api/v2/seller/facilities/${encodeURIComponent(input.facilityId)}/pro/renewal-opt-in`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ optIn: input.optIn }),
  });
  return parse(response);
}

export async function renewFacilityPro(input: { token: string; facilityId: string }): Promise<ApiResult<FacilityRenewalResult>> {
  const response = await fetchWithRecovery(`/api/v2/seller/facilities/${encodeURIComponent(input.facilityId)}/pro/renew`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({}),
  });
  return parse(response);
}

export async function setFacilityOperationalState(input: { token: string; facilityId: string; state: FacilityOperationalState; reason: string }): Promise<ApiResult<{ facilityId: string; operationalState: FacilityOperationalState }>> {
  const response = await fetchWithRecovery(`/api/v2/admin/facilities/${encodeURIComponent(input.facilityId)}/operational-state`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ state: input.state, reason: input.reason }),
  });
  return parse(response);
}

export async function correctFacilitySalesCounter(input: { token: string; facilityId: string; qualifyingSales: number; reason: string }): Promise<ApiResult<{ facilityId: string; qualifyingSales: number; previousQualifyingSales: number }>> {
  const response = await fetchWithRecovery(`/api/v2/admin/facilities/${encodeURIComponent(input.facilityId)}/sales-counter`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ qualifyingSales: input.qualifyingSales, reason: input.reason }),
  });
  return parse(response);
}

/** Synchronous cache lookup for instant optimistic entity opening. */
export function peekCachedEntity(id: string): PublicEntityDetail | undefined {
  const cached = publicSwrCache.getFresh<ApiResult<PublicEntityDetail>>(`entity:${id}`);
  return cached?.ok && cached.data ? cached.data : undefined;
}

/** Synchronous cache lookup for instant optimistic facility opening. */
export function peekCachedFacility(id: string): FacilityDetail | undefined {
  const cached = publicSwrCache.getFresh<ApiResult<FacilityDetail>>(`facility:${id}`);
  return cached?.ok && cached.data ? cached.data : undefined;
}

/** Background prefetch helper (safe to call on hover/focus/QR hint). */
export function prefetchPublicEntity(id: string): void {
  if (!id) return;
  void getPublicEntity(id).catch(() => undefined);
}

/** Background prefetch helper for facility details. */
export function prefetchFacilityDetail(id: string): void {
  if (!id) return;
  void getFacilityDetail(id).catch(() => undefined);
}

/** R-E (S-11) — level ENTITY: find an offerer by its identity or digital bio. Public, no account needed. */
export async function searchPublicEntities(query?: string, channel?: SearchChannel): Promise<ApiResult<PublicEntity[]>> {
  const params = new URLSearchParams();
  if (query?.trim()) params.set('q', query.trim());
  if (channel && channel !== 'all') params.set('channel', channel);
  const qs = params.toString();
  const key = `entities:${qs}`;
  return publicSwrCache.fetch(
    key,
    async () => {
      const response = await fetchWithRecovery(`/api/v2/public/entities?${qs}`, { headers: { Accept: 'application/json' } });
      return parse<PublicEntity[]>(response);
    },
    { freshMs: 25_000, maxAgeMs: 180_000 },
    (r) => r.ok,
  );
}

/** R-E (S-11) — the entity's public page (identity + its published offers). Never carries contact. */
export async function getPublicEntity(id: string): Promise<ApiResult<PublicEntityDetail>> {
  const key = `entity:${id}`;
  return publicSwrCache.fetch(
    key,
    async () => {
      const response = await fetchWithRecovery(`/api/v2/public/entities/${encodeURIComponent(id)}`, { headers: { Accept: 'application/json' } });
      return parse<PublicEntityDetail>(response);
    },
    { freshMs: 45_000, maxAgeMs: 300_000 },
    (r) => r.ok,
  );
}

export async function listPublicFacilities(bounds?: [number, number, number, number], query?: string, options?: SearchOptions): Promise<ApiResult<PublicFacility[]>> {
  const params = new URLSearchParams();
  if (bounds) ['west', 'south', 'east', 'north'].forEach((key, index) => params.set(key, String(bounds[index])));
  if (query?.trim()) params.set('q', query.trim());
  if (options?.category) params.set('category', options.category);
  if (typeof options?.budgetMaxMinor === 'number') {
    params.set('budget_max', String(options.budgetMaxMinor));
    // D-LOC-3 — send the currency the budget is expressed in, so the server
    // never compares it to a price in another currency.
    if (options.budgetCurrency) params.set('budget_currency', options.budgetCurrency);
    if (typeof options.budgetRatePerUsdMinor === 'number') params.set('budget_rate_per_usd_minor', String(options.budgetRatePerUsdMinor));
  }
  if (typeof options?.quantiteMin === 'number') params.set('quantite_min', String(options.quantiteMin));
  if (typeof options?.rayonKm === 'number') params.set('rayon_km', String(options.rayonKm));
  if (options?.operationalState) params.set('operational_state', options.operationalState);
  if (options?.channel && options.channel !== 'all') params.set('channel', options.channel);
  const qs = params.toString();
  const key = `facilities:${qs}`;
  return publicSwrCache.fetch(
    key,
    async () => {
      const response = await fetchWithRecovery(`/api/v2/public/facilities?${qs}`, { headers: { Accept: 'application/json' } });
      return parse<PublicFacility[]>(response);
    },
    { freshMs: 20_000, maxAgeMs: 180_000 },
    (r) => r.ok,
  );
}

export async function getFacilityDetail(id: string): Promise<ApiResult<FacilityDetail>> {
  const key = `facility:${id}`;
  return publicSwrCache.fetch(
    key,
    async () => {
      const response = await fetchWithRecovery(`/api/v2/facilities/${encodeURIComponent(id)}`, { headers: { Accept: 'application/json' } });
      return parse<FacilityDetail>(response);
    },
    { freshMs: 30_000, maxAgeMs: 240_000 },
    (r) => r.ok,
  );
}

/** X5 — compte public honnête (facilités visibles, offres publiées) pour la
 *  preuve sociale de l'onboarding. Lecture publique, sans session. */
export async function getPublicStats(): Promise<ApiResult<PublicStats>> {
  return publicSwrCache.fetch(
    'stats:public',
    async () => {
      const response = await fetchWithRecovery('/api/v2/public/stats', { headers: { Accept: 'application/json' } });
      return parse<PublicStats>(response);
    },
    { freshMs: 60_000, maxAgeMs: 600_000 },
    (r) => r.ok,
  );
}

/** Ask the server for a real road itinerary. The provider is never called from
 * the browser, so no endpoint or key reaches the bundle. An `available: false`
 * answer is expected while no provider is configured.
 *
 * RT-D1: when a billed provider is active the endpoint requires an identity and
 * enforces a per-buyer budget, so the caller's token is sent when one exists.
 * A signed-out visitor sends no token and keeps working against a free provider. */
export async function getRoadRoute(input: {
  from: { latitude: number; longitude: number };
  to: { latitude: number; longitude: number };
  profile?: 'driving' | 'foot';
  token?: string | null;
}): Promise<ApiResult<RoutingResult>> {
  const params = new URLSearchParams({
    from_lat: String(input.from.latitude),
    from_lng: String(input.from.longitude),
    to_lat: String(input.to.latitude),
    to_lng: String(input.to.longitude),
  });
  if (input.profile) params.set('profile', input.profile);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (input.token) headers.Authorization = `Bearer ${input.token}`;
  const response = await fetchWithRecovery(`/api/v2/public/routing?${params.toString()}`, { headers });
  return parse<RoutingResult>(response);
}

export async function requestAvailability(input: {
  productId: string;
  facilityId: string;
  quantity: number;
  budgetMode: 'unlimited' | 'maximum';
  budgetMinor: number | null;
  proposedPriceMinor?: number | null;
  deliveryMode: 'retrait' | 'livraison';
  note: string | null;
  token: string;
  idempotencyKey: string;
}): Promise<ApiResult<AvailabilityResult>> {
  const response = await fetchWithRecovery('/api/v2/availability', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${input.token}`,
      'Idempotency-Key': input.idempotencyKey,
    },
    body: JSON.stringify({
      productId: input.productId,
      facilityId: input.facilityId,
      quantity: input.quantity,
      budgetMode: input.budgetMode,
      budgetMinor: input.budgetMinor,
      proposedPriceMinor: input.proposedPriceMinor ?? null,
      deliveryMode: input.deliveryMode,
      note: input.note,
    }),
  });
  return parse<AvailabilityResult>(response);
}

export async function requestBulkAvailability(input: {
  productId: string;
  facilityIds: string[];
  quantity: number;
  budgetMode: 'unlimited' | 'maximum';
  budgetMinor: number | null;
  deliveryMode: 'retrait' | 'livraison';
  note: string | null;
  token: string;
  idempotencyKey: string;
}): Promise<ApiResult<BulkAvailabilityResult>> {
  const response = await fetchWithRecovery('/api/v2/bulk-availability', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${input.token}`,
      'Idempotency-Key': input.idempotencyKey,
    },
    body: JSON.stringify({
      productId: input.productId,
      facilityIds: input.facilityIds,
      quantity: input.quantity,
      budgetMode: input.budgetMode,
      budgetMinor: input.budgetMinor,
      deliveryMode: input.deliveryMode,
      note: input.note,
    }),
  });
  return parse<BulkAvailabilityResult>(response);
}

export async function getBuyerCreditSummary(input: { token: string }): Promise<ApiResult<BuyerCreditSummary>> {
  const response = await fetchWithRecovery('/api/v2/buyer/credits', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<BuyerCreditSummary>(response);
}

export async function getBuyerProStatus(input: { token: string }): Promise<ApiResult<import('./types').BuyerProStatus>> {
  const response = await fetchWithRecovery('/api/v2/buyer/pro-status', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<import('./types').BuyerProStatus>(response);
}

export async function activateBuyerPro(input: { token: string; idempotencyKey: string }): Promise<ApiResult<import('./types').BuyerProActivationResult>> {
  const response = await fetchWithRecovery('/api/v2/buyer/pro', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}`, 'Idempotency-Key': input.idempotencyKey },
    body: JSON.stringify({ reference: input.idempotencyKey }),
  });
  return parse<import('./types').BuyerProActivationResult>(response);
}

export async function listFavorites(input: { token: string }): Promise<ApiResult<import('./types').FavoritesResult>> {
  const response = await fetchWithRecovery('/api/v2/buyer/favorites', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<import('./types').FavoritesResult>(response);
}

export async function addFavorite(input: { token: string; facilityId: string }): Promise<ApiResult<{ favoriteId: string; facilityId: string }>> {
  const response = await fetchWithRecovery('/api/v2/buyer/favorites', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ facilityId: input.facilityId }),
  });
  return parse<{ favoriteId: string; facilityId: string }>(response);
}

export async function removeFavorite(input: { token: string; facilityId: string }): Promise<ApiResult<{ removed: true }>> {
  const response = await fetchWithRecovery(`/api/v2/buyer/favorites/${input.facilityId}`, {
    method: 'DELETE',
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<{ removed: true }>(response);
}

export async function setBuyerProRenewalOptIn(input: { token: string; optIn: boolean }): Promise<ApiResult<import('./types').BuyerProOptInResult>> {
  const response = await fetchWithRecovery('/api/v2/buyer/pro/renewal-opt-in', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ optIn: input.optIn }),
  });
  return parse<import('./types').BuyerProOptInResult>(response);
}

export async function renewBuyerPro(input: { token: string }): Promise<ApiResult<import('./types').BuyerProRenewalResult>> {
  const response = await fetchWithRecovery('/api/v2/buyer/pro/renew', {
    method: 'POST',
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
    body: '{}',
  });
  return parse<import('./types').BuyerProRenewalResult>(response);
}

export async function getBuyerAvailabilityRequests(input: { token: string }): Promise<ApiResult<BuyerAvailabilityRequestList>> {
  const response = await fetchWithRecovery('/api/v2/availability-responses', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<BuyerAvailabilityRequestList>(response);
}

export async function cancelAvailabilityRequest(input: { requestId: string; token: string }): Promise<ApiResult<CancelAvailabilityRequestResult>> {
  const response = await fetchWithRecovery(`/api/v2/buyer/availability-requests/${encodeURIComponent(input.requestId)}/cancel`, {
    method: 'POST',
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<CancelAvailabilityRequestResult>(response);
}

export async function getAvailabilityResponses(input: { requestId: string; token: string }): Promise<ApiResult<AvailabilityResponsesResult>> {
  const params = new URLSearchParams({ requestId: input.requestId });
  const response = await fetchWithRecovery(`/api/v2/availability-responses?${params.toString()}`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<AvailabilityResponsesResult>(response);
}

export async function getWalletOverview(input: { token: string }): Promise<ApiResult<WalletOverviewResult>> {
  const response = await fetchWithRecovery('/api/v2/wallet', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<WalletOverviewResult>(response);
}
export async function createWalletRecharge(input: { token: string; amountMinor: number; currency: string; callbackUrl: string; customer?: { email?: string | null; firstName?: string | null; lastName?: string | null }; idempotencyKey: string }): Promise<ApiResult<WalletRechargeResult>> {
  const response = await fetchWithRecovery('/api/v2/wallet/recharges', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}`, 'Idempotency-Key': input.idempotencyKey },
    body: JSON.stringify({ amountMinor: input.amountMinor, currency: input.currency, callbackUrl: input.callbackUrl, customer: input.customer ?? {} }),
  });
  return parse<WalletRechargeResult>(response);
}
export async function getBulkPacks(input: { token: string }): Promise<ApiResult<BulkPack[]>> {
  const response = await fetchWithRecovery('/api/v2/buyer/credit-packs', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<BulkPack[]>(response);
}
export async function purchaseBulkPack(input: { token: string; packId: string; callbackUrl: string; customer?: { email?: string | null; firstName?: string | null; lastName?: string | null }; idempotencyKey: string }): Promise<ApiResult<WalletRechargeResult>> {
  const response = await fetchWithRecovery('/api/v2/buyer/credit-packs', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}`, 'Idempotency-Key': input.idempotencyKey },
    body: JSON.stringify({ packId: input.packId, callbackUrl: input.callbackUrl, customer: input.customer ?? {} }),
  });
  return parse<WalletRechargeResult>(response);
}
export async function activateFacilityPro(input: { token: string; facilityId: string; reference: string }): Promise<ApiResult<FacilityProActivationResult>> {
  const response = await fetchWithRecovery('/api/v2/wallet/pro', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}`, 'Idempotency-Key': input.reference },
    body: JSON.stringify({ facilityId: input.facilityId, reference: input.reference }),
  });
  return parse<FacilityProActivationResult>(response);
}
export async function getSellerAvailabilityQueue(input: { token: string }): Promise<ApiResult<SellerAvailabilityQueue>> {
  const response = await fetchWithRecovery('/api/v2/seller/availability-requests', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<SellerAvailabilityQueue>(response);
}

export async function createSellerFacility(input: { token: string; name: string; facilityType: FacilityType; ownerKind?: OfferOwnerKind; category?: string | null; description?: string | null; address?: string | null; latitude?: number | null; longitude?: number | null; rayonKm?: number | null; contactPhone?: string | null; contactWhatsapp?: string | null; idempotencyKey: string }): Promise<ApiResult<CreateSellerFacilityResult>> {
  const response = await fetchWithRecovery('/api/v2/seller/facilities', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}`, 'Idempotency-Key': input.idempotencyKey },
    body: JSON.stringify({ name: input.name, facilityType: input.facilityType, ownerKind: input.ownerKind ?? 'organisation', category: input.category ?? null, description: input.description ?? null, address: input.address ?? null, latitude: input.latitude ?? null, longitude: input.longitude ?? null, rayonKm: input.rayonKm ?? null, contactPhone: input.contactPhone ?? null, contactWhatsapp: input.contactWhatsapp ?? null }),
  });
  return parse(response);
}

export async function updateSellerFacilityContact(input: { token: string; facilityId: string; contactPhone: string | null; contactWhatsapp: string | null }): Promise<ApiResult<{ facilityId: string; contactPhone: string | null; contactWhatsapp: string | null }>> {
  const response = await fetchWithRecovery(`/api/v2/seller/facilities/${input.facilityId}/contact`, {
    method: 'PATCH',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ contactPhone: input.contactPhone, contactWhatsapp: input.contactWhatsapp }),
  });
  return parse(response);
}

// POINT 6 (2026-10-16) — le vendeur déclare ce qu'il accepte au point de remise.
export async function updateSellerPaymentMethods(input: { token: string; facilityId: string; methods: string[] | null }): Promise<ApiResult<{ facilityId: string; methods: string[] | null }>> {
  const response = await fetchWithRecovery(`/api/v2/seller/facilities/${input.facilityId}/payment-methods`, {
    method: 'PATCH',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ methods: input.methods }),
  });
  return parse(response);
}

// BRANCHES-MOBILE-POSITION — an ambulant says "je suis ici". One manual gesture; the position
// is DECLARED, never verified (S-31).
export async function declareSellerFacilityPosition(input: { token: string; facilityId: string; latitude: number; longitude: number }): Promise<ApiResult<{ facilityId: string; latitude: number; longitude: number; positionDeclaredAt: string; facilityType: string | null }>> {
  const response = await fetchWithRecovery(`/api/v2/seller/facilities/${input.facilityId}/position`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ latitude: input.latitude, longitude: input.longitude }),
  });
  return parse(response);
}

// BRANCHES-SLOT (D-J) — solde d'emplacements + achat d'un emplacement payant.
export async function getSellerSlots(input: { token: string }): Promise<ApiResult<SellerSlotStandingResult>> {
  const response = await fetchWithRecovery('/api/v2/seller/slots', { headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` } });
  return parse(response);
}

export async function purchaseSellerSlot(input: { token: string; idempotencyKey: string }): Promise<ApiResult<FacilitySlotPurchaseResult>> {
  const response = await fetchWithRecovery('/api/v2/seller/slots', {
    method: 'POST',
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}`, 'Idempotency-Key': input.idempotencyKey },
  });
  return parse(response);
}

export async function createSellerProductDraft(input: { token: string; facilityId: string; name: string; description?: string | null; unit?: string; prixOriginal: number; currency: string; pourcentageReduction: number; stockLoueOmni: number; idempotencyKey: string; positionKind?: OfferPositionKind | null; uniquenessKind?: OfferUniquenessKind | null; handoverKind?: OfferHandoverKind | null; priceKind?: OfferPriceKind | null; conditionKind?: OfferConditionKind | null }): Promise<ApiResult<{ productId: string; facilityId: string; publicationState: 'draft'; prixReduit: number }>> {
  const response = await fetchWithRecovery('/api/v2/seller/catalogue', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}`, 'Idempotency-Key': input.idempotencyKey },
    body: JSON.stringify({ facilityId: input.facilityId, name: input.name, description: input.description ?? null, unit: input.unit ?? 'unit', prixOriginal: input.prixOriginal, currency: input.currency, pourcentageReduction: input.pourcentageReduction, stockLoueOmni: input.stockLoueOmni, positionKind: input.positionKind ?? null, uniquenessKind: input.uniquenessKind ?? null, handoverKind: input.handoverKind ?? null, priceKind: input.priceKind ?? null, conditionKind: input.conditionKind ?? null }),
  });
  return parse(response);
}

export async function updateSellerProductDraft(input: {
  token: string;
  productId: string;
  name: string;
  description?: string | null;
  unit?: string;
  prixOriginal: number;
  currency: string;
  pourcentageReduction: number;
  stockLoueOmni: number;
  positionKind?: OfferPositionKind | null;
  uniquenessKind?: OfferUniquenessKind | null;
  handoverKind?: OfferHandoverKind | null;
  priceKind?: OfferPriceKind | null;
  conditionKind?: OfferConditionKind | null;
}): Promise<ApiResult<{ productId: string; publicationState: 'draft' | 'published'; prixReduit: number }>> {
  const response = await fetchWithRecovery(`/api/v2/seller/catalogue/${input.productId}`, {
    method: 'PATCH',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({
      name: input.name,
      description: input.description ?? null,
      unit: input.unit ?? 'unit',
      prixOriginal: input.prixOriginal,
      currency: input.currency,
      pourcentageReduction: input.pourcentageReduction,
      stockLoueOmni: input.stockLoueOmni,
      ...(input.positionKind !== undefined ? { positionKind: input.positionKind } : {}),
      ...(input.uniquenessKind !== undefined ? { uniquenessKind: input.uniquenessKind } : {}),
      ...(input.handoverKind !== undefined ? { handoverKind: input.handoverKind } : {}),
      ...(input.priceKind !== undefined ? { priceKind: input.priceKind } : {}),
      ...(input.conditionKind !== undefined ? { conditionKind: input.conditionKind } : {}),
    }),
  });
  return parse(response);
}

export async function transitionSellerProduct(input: { token: string; productId: string; to: 'published' | 'draft' | 'archived' }): Promise<ApiResult<{ productId: string; publicationState: 'published' | 'draft' | 'archived' }>> {
  const response = await fetchWithRecovery(`/api/v2/seller/catalogue/${input.productId}`, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` }, body: JSON.stringify({ to: input.to }) });
  return parse(response);
}

export async function updateSellerEntityProfile(input: {
  token: string;
  entityId: string;
  displayName?: string;
  archetype?: import('../domain/entity-media').EntityArchetype | null;
  category?: string | null;
  bio?: string | null;
  logoUrl?: string | null;
  coverUrl?: string | null;
  media?: import('../domain/entity-media').EntityMediaItem[];
  socialLinks?: import('../domain/entity-media').SocialLinks;
  openingHours?: import('../domain/entity-media').OpeningHoursConfig | null;
  parentEntityId?: string | null;
}): Promise<ApiResult<import('./types').SellerEntityProfile>> {
  const response = await fetchWithRecovery(`/api/v2/seller/entities/${encodeURIComponent(input.entityId)}`, {
    method: 'PATCH',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({
      displayName: input.displayName,
      archetype: input.archetype,
      category: input.category,
      bio: input.bio,
      logoUrl: input.logoUrl,
      coverUrl: input.coverUrl,
      media: input.media,
      socialLinks: input.socialLinks,
      openingHours: input.openingHours,
      parentEntityId: input.parentEntityId,
    }),
  });
  return parse(response);
}

export async function setSellerProductMedia(input: { token: string; productId: string; media: import('./types').ProductMediaItem[] }): Promise<ApiResult<{ productId: string; media: import('./types').ProductMediaItem[] }>> {
  const response = await fetchWithRecovery(`/api/v2/seller/catalogue/${input.productId}/media`, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` }, body: JSON.stringify({ media: input.media }) });
  return parse(response);
}

/** S-20 / E-03 — uploads one public offer visual, then records the verified reference. */
export async function uploadSellerProductMedia(input: { token: string; productId: string; file: File; onProgress?: (percentage: number) => void }): Promise<ApiResult<{ productId: string; media: import('./types').ProductMediaItem[] }>> {
  const safeName = input.file.name.normalize('NFKC').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'visual';
  const pathname = `offers/${input.productId}/${safeName}`;
  const handleUploadUrl = `/api/v2/seller/catalogue/${encodeURIComponent(input.productId)}/media-upload`;
  const options = {
    access: 'public' as const,
    contentType: input.file.type,
    clientPayload: JSON.stringify({ productId: input.productId }),
    handleUploadUrl,
    headers: { Authorization: `Bearer ${input.token}` },
    onUploadProgress: (event: { percentage: number }) => input.onProgress?.(event.percentage),
  };
  // An OIDC-connected public store has no read-write token, so the server issues a PRESIGNED URL;
  // a store with a token uses the classic client-token flow. Ask the server which one to use.
  const mode = await getSellerProductMediaUploadMode(input);
  const blob = mode === 'presigned'
    ? await uploadBlobClientPresigned(pathname, input.file, options)
    : await uploadBlobClient(pathname, input.file, options);
  return setSellerProductMedia({ token: input.token, productId: input.productId, media: [{ url: blob.url, kind: 'image' }] });
}

async function getSellerProductMediaUploadMode(input: { token: string; productId: string }): Promise<'token' | 'presigned' | 'none'> {
  try {
    const response = await fetchWithRecovery(`/api/v2/seller/catalogue/${encodeURIComponent(input.productId)}/media-upload`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
    });
    const payload = (await response.json()) as ApiResult<{ mode: 'token' | 'presigned' | 'none' }>;
    return payload.ok ? (payload.data?.mode ?? 'token') : 'token';
  } catch {
    // The POST still fails honestly if the store is absent; a failed probe must not block a
    // classic (token) store, which is the historical default.
    return 'token';
  }
}

export async function setProductAvailability(input: { token: string; productId: string; to: import('./types').ProductAvailabilityState; expiresInHours: number | null }): Promise<ApiResult<{ productId: string; availabilityState: string; previousState: string | null }>> {
  const response = await fetchWithRecovery(`/api/v2/seller/catalogue/${input.productId}/availability`, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` }, body: JSON.stringify({ to: input.to, expiresInHours: input.expiresInHours }) });
  return parse(response);
}

// TRUNK-X2 : disponibilité automatique (Pro) — bascule + « mettre à jour maintenant ».
export async function setProductAutoAvailability(input: { token: string; productId: string; enabled: boolean }): Promise<ApiResult<import('./types').AutoAvailabilityResult>> {
  const response = await fetchWithRecovery(`/api/v2/seller/catalogue/${input.productId}/auto-availability`, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` }, body: JSON.stringify({ enabled: input.enabled }) });
  return parse(response);
}

export async function refreshProductAvailability(input: { token: string; productId: string }): Promise<ApiResult<import('./types').AutoAvailabilityRefreshResult>> {
  const response = await fetchWithRecovery(`/api/v2/seller/catalogue/${input.productId}/availability/refresh`, { method: 'POST', headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` } });
  return parse(response);
}

export async function getProductStockEvents(input: { token: string; productId: string }): Promise<ApiResult<{ authorized: boolean; events: import('./types').ProductStockEvent[] }>> {
  const response = await fetchWithRecovery(`/api/v2/seller/catalogue/${input.productId}/stock-events`, { headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` } });
  return parse(response);
}

export async function listSavedSearches(input: { token: string }): Promise<ApiResult<import('./types').SavedSearchListResult>> {
  const response = await fetchWithRecovery('/api/v2/saved-searches', { headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` } });
  return parse(response);
}

export async function createSavedSearch(input: { token: string; query: string; constraints?: Record<string, unknown> }): Promise<ApiResult<{ id: string; query: string; createdAt: string }>> {
  const response = await fetchWithRecovery('/api/v2/saved-searches', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` }, body: JSON.stringify({ query: input.query, constraints: input.constraints ?? {} }) });
  return parse(response);
}

export async function deleteSavedSearch(input: { token: string; searchId: string }): Promise<ApiResult<{ deleted: true }>> {
  const response = await fetchWithRecovery(`/api/v2/saved-searches/${input.searchId}`, { method: 'DELETE', headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` } });
  return parse(response);
}

export async function getSellerCatalogue(input: { token: string }): Promise<ApiResult<SellerCatalogueResult>> {
  const response = await fetchWithRecovery('/api/v2/seller/catalogue', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<SellerCatalogueResult>(response);
}

export async function rebindDemoSeller(input: { token: string }): Promise<ApiResult<{ authorized: true }>> {
  const response = await fetchWithRecovery('/api/v2/seller/demo-rebind', {
    method: 'POST',
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({}),
  });
  return parse<{ authorized: true }>(response);
}

export async function getTransaction(input: { transactionId: string; token: string }): Promise<ApiResult<import('./types').TransactionSnapshotResult>> {
  const response = await fetchWithRecovery(`/api/v2/transaction-transitions?action=snapshot&transactionId=${encodeURIComponent(input.transactionId)}`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<import('./types').TransactionSnapshotResult>(response);
}

export async function listOpenTransactions(input: { token: string }): Promise<ApiResult<import('./types').OpenTransactionsResult>> {
  const response = await fetchWithRecovery('/api/v2/buyer/transactions', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<import('./types').OpenTransactionsResult>(response);
}

// X3 — chemin NEUTRE (acheteur ET vendeur) : la lecture renvoie `actorRole`, donc le même
// appel sert les deux rôles. `/buyer/transactions` reste l'alias historique.
export async function listTransactions(input: { token: string }): Promise<ApiResult<import('./types').OpenTransactionsResult>> {
  const response = await fetchWithRecovery('/api/v2/transactions', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<import('./types').OpenTransactionsResult>(response);
}

// Payload scannable par le vendeur (le QR du bac à sable) : `transactionId:token`.
// Défini ici une seule fois — BuyerFlowV13 et la Room le réutilisent.
export function qrPayload(transactionId: string, token: string): string {
  return `${transactionId}:${token}`;
}

// S-26 / B18 : l'historique des closes (versions gelées). Même garde que l'ouvert.
export async function listClosedTransactions(input: { token: string }): Promise<ApiResult<import('./types').ClosedTransactionsResult>> {
  const response = await fetchWithRecovery('/api/v2/buyer/transactions/closed', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<import('./types').ClosedTransactionsResult>(response);
}

export async function createPurchaseIntent(input: { responseId: string; token: string; idempotencyKey: string }): Promise<ApiResult<PurchaseIntentResult>> {
  const response = await fetchWithRecovery('/api/v2/purchase-intents', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${input.token}`,
      'Idempotency-Key': input.idempotencyKey,
    },
    body: JSON.stringify({ responseId: input.responseId }),
  });
  return parse<PurchaseIntentResult>(response);
}

export async function issueBuyerQrToken(input: { transactionId: string; token: string; ttlMinutes?: number }): Promise<ApiResult<QrTokenIssueResult>> {
  const response = await fetchWithRecovery('/api/v2/qr-issuances?actor=buyer', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ transactionId: input.transactionId, ttlMinutes: input.ttlMinutes }),
  });
  return parse<QrTokenIssueResult>(response);
}

/** FF-5 — révoque un QR non encore scanné (acheteur ou vendeur). */
export async function revokeQrToken(input: { transactionId: string; token: string }): Promise<ApiResult<QrRevocationResult>> {
  const response = await fetchWithRecovery('/api/v2/qr-revocations', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ transactionId: input.transactionId }),
  });
  return parse<QrRevocationResult>(response);
}

/** @deprecated Seller-issued QR is retained only for the bounded legacy path. New flows must use issueBuyerQrToken. */
export async function issueQrToken(input: { transactionId: string; token: string }): Promise<ApiResult<QrTokenIssueResult>> {
  const response = await fetchWithRecovery('/api/v2/qr-issuances', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ transactionId: input.transactionId }),
  });
  return parse<QrTokenIssueResult>(response);
}

export async function verifyQrToken(input: { transactionId: string; tokenHash: string; token: string }): Promise<ApiResult<QrVerificationResult>> {
  const response = await fetchWithRecovery('/api/v2/qr-verifications', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ transactionId: input.transactionId, tokenHash: input.tokenHash }),
  });
  return parse<QrVerificationResult>(response);
}

export async function declareExternalPayment(input: { transactionId: string; method: ExternalPaymentMethod; token: string }): Promise<ApiResult<ExternalPaymentDeclarationResult>> {
  const response = await fetchWithRecovery('/api/v2/external-payment-declarations', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ transactionId: input.transactionId, method: input.method }),
  });
  return parse<ExternalPaymentDeclarationResult>(response);
}

export async function confirmExternalPayment(input: { transactionId: string; token: string }): Promise<ApiResult<ExternalPaymentConfirmationResult>> {
  const response = await fetchWithRecovery('/api/v2/external-payment-confirmations', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ transactionId: input.transactionId }),
  });
  return parse<ExternalPaymentConfirmationResult>(response);
}

export async function transitionTransaction(input: { transactionId: string; from: TransactionState; to: TransactionState; actorRole: 'buyer' | 'seller'; token: string }): Promise<ApiResult<TransactionTransitionResult>> {
  const response = await fetchWithRecovery('/api/v2/transaction-transitions', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ transactionId: input.transactionId, from: input.from, to: input.to, actorRole: input.actorRole }),
  });
  return parse<TransactionTransitionResult>(response);
}

export async function getTransactionMessages(input: { transactionId: string; token: string }): Promise<ApiResult<TransactionMessagesResult>> {
  const response = await fetchWithRecovery(`/api/v2/transaction-messages?transactionId=${encodeURIComponent(input.transactionId)}`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<TransactionMessagesResult>(response);
}
export async function sendTransactionMessage(input: { transactionId: string; body: string; token: string }): Promise<ApiResult<TransactionMessagesResult['messages'][number]>> {
  const response = await fetchWithRecovery(`/api/v2/transaction-messages?transactionId=${encodeURIComponent(input.transactionId)}`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ body: input.body }),
  });
  return parse<TransactionMessagesResult['messages'][number]>(response);
}
export async function submitTransactionRating(input: { transactionId: string; score: number; note: string; token: string }): Promise<ApiResult<TransactionRatingResult>> {
  const response = await fetchWithRecovery('/api/v2/transaction-ratings', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ transactionId: input.transactionId, score: input.score, note: input.note }),
  });
  return parse<TransactionRatingResult>(response);
}

export async function requestSellerAvailabilityResponse(input: {
  requestId: string;
  facilityId: string;
  productId: string;
  status: Extract<AvailabilityResponseStatus, 'available' | 'partial' | 'unavailable'>;
  quantityAvailable: number | null;
  priceMinor: number | null;
  sellerMessage: string | null;
  token: string;
  idempotencyKey: string;
}): Promise<ApiResult<{ responseId: string; requestId: string; facilityId: string; productId: string; status: AvailabilityResponseStatus; quantityAvailable: number | null; priceMinor: number | null; observedAt: string }>> {
  const response = await fetchWithRecovery('/api/v2/availability-responses', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${input.token}`,
      'Idempotency-Key': input.idempotencyKey,
    },
    body: JSON.stringify({
      requestId: input.requestId,
      facilityId: input.facilityId,
      productId: input.productId,
      status: input.status,
      quantityAvailable: input.quantityAvailable,
      priceMinor: input.priceMinor,
      sellerMessage: input.sellerMessage,
    }),
  });
  return parse(response);
}


export async function importPublicFacilityBatch(input: { token: string; items: Array<{ sourceRef: string; name: string; category?: string | null; address?: string | null; latitude: number; longitude: number }>; attribution: string }): Promise<ApiResult<{ imported: number; created: number; existing: number; results: PublicFacilityImportResult[] }>> {
  const response = await fetchWithRecovery('/api/v2/public/facilities?action=operator-import-batch', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ provider: 'openstreetmap', attribution: input.attribution, items: input.items }),
  });
  return parse(response);
}
export async function getOperatorRuns(input: { token: string }): Promise<ApiResult<OperatorRunsResult>> {
  const response = await fetchWithRecovery('/api/v2/public/facilities?operator=runs', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<OperatorRunsResult>(response);
}

export async function reconcileRecharges(input: { token: string }): Promise<ApiResult<{ rechecked: number; credited: number; unchanged: number; skipped: Array<{ providerTransactionId: string; providerStatus: string | null; reason: string }>; errors: Array<{ providerTransactionId: string; message: string }> }>> {
  const response = await fetchWithRecovery('/api/v2/admin/reconcile-recharges', {
    method: 'POST',
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<{ rechecked: number; credited: number; unchanged: number; skipped: Array<{ providerTransactionId: string; providerStatus: string | null; reason: string }>; errors: Array<{ providerTransactionId: string; message: string }> }>(response);
}

export async function createFacilityClaimDraft(input: { facilityId: string; token: string }): Promise<ApiResult<ClaimDraftResult>> {
  const response = await fetchWithRecovery(`/api/v2/facilities/${encodeURIComponent(input.facilityId)}?action=claim`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({}),
  });
  return parse<ClaimDraftResult>(response);
}

// DEC-V2-30: a place known only from the tiles has no facilityId. The tile facts travel in
// the body; sourceRef is derived server-side and never accepted from the client.
export async function claimFacilityByOsmRef(input: ClaimByOsmRefInput & { token: string }): Promise<ApiResult<ClaimByOsmRefResult>> {
  const { token, ...facts } = input;
  const response = await fetchWithRecovery('/api/v2/facilities?action=claim-by-osm-ref', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(facts),
  });
  return parse<ClaimByOsmRefResult>(response);
}

export async function getClaimStorageStatus(input: { facilityId: string; token: string }): Promise<ApiResult<{ available: boolean }>> {
  const response = await fetchWithRecovery(`/api/v2/facilities/${encodeURIComponent(input.facilityId)}?action=claim-storage-status`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<{ available: boolean }>(response);
}

// MV1 X03 — lecture d'une demande pour deep-link notification (demandeur ou reviewer).
export async function getClaimRequest(input: { requestId: string; token: string }): Promise<ApiResult<{ requestId: string; facilityId: string; state: string; version: number }>> {
  const response = await fetchWithRecovery(`/api/v2/facilities/${encodeURIComponent(input.requestId)}?action=claim-request`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<{ requestId: string; facilityId: string; state: string; version: number }>(response);
}

export async function uploadFacilityEvidence(input: { requestId: string; evidenceKind: EvidenceKind; file: File; token: string; onProgress?: (percentage: number) => void }): Promise<ClaimEvidenceItem> {
  const safeName = input.file.name.normalize('NFKC').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'evidence';
  const pathname = `claims/${input.requestId}/${input.evidenceKind}/${safeName}`;
  const blob = await uploadBlobClient(pathname, input.file, {
    access: 'private',
    contentType: input.file.type,
    multipart: input.file.size > 4 * 1024 * 1024,
    clientPayload: JSON.stringify({ evidenceKind: input.evidenceKind }),
    handleUploadUrl: `/api/v2/facilities/${encodeURIComponent(input.requestId)}?action=claim-upload`,
    headers: { Authorization: `Bearer ${input.token}` },
    onUploadProgress: (event) => input.onProgress?.(event.percentage),
  });
  return { evidenceKind: input.evidenceKind, objectKey: `private://omni/${blob.pathname}`, checksum: null };
}

export async function submitFacilityClaim(input: { requestId: string; version: number; evidence: ClaimEvidenceItem[]; token: string }): Promise<ApiResult<ClaimSubmitResult>> {
  const response = await fetchWithRecovery(`/api/v2/facilities/${encodeURIComponent(input.requestId)}?action=claim-submit`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ version: input.version, evidence: input.evidence }),
  });
  return parse<ClaimSubmitResult>(response);
}

export async function cancelFacilityClaim(input: { requestId: string; version: number; token: string }): Promise<ApiResult<{ requestId: string; facilityId: string; state: 'cancelled'; version: number }>> {
  const response = await fetchWithRecovery(`/api/v2/facilities/${encodeURIComponent(input.requestId)}?action=claim-cancel`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ version: input.version }),
  });
  return parse(response);
}

export async function getReviewQueue(input: { token: string }): Promise<ApiResult<ReviewQueueResult>> {
  const response = await fetchWithRecovery('/api/v2/public/facilities?reviewer=queue', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<ReviewQueueResult>(response);
}

// MV1 X04 — signaux de demande : lecture staff-only, même garde que les files.
export async function getDemandSignals(input: { token: string }): Promise<ApiResult<DemandSignalsResult>> {
  const response = await fetchWithRecovery('/api/v2/public/facilities?reviewer=demand-signals', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<DemandSignalsResult>(response);
}

// TF-5 — signaler une offre (D-SIG-3 : re-clic = no-op renvoyé, pas une erreur).
export async function createOfferReport(input: { token: string; productId: string; motif: OfferReportMotif; detail?: string | null }): Promise<ApiResult<OfferReportCreateResult>> {
  const response = await fetchWithRecovery('/api/v2/buyer/offer-reports', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ productId: input.productId, motif: input.motif, detail: input.detail ?? null }),
  });
  return parse<OfferReportCreateResult>(response);
}

export async function listOfferReports(input: { token: string }): Promise<ApiResult<OfferReportListResult>> {
  const response = await fetchWithRecovery('/api/v2/public/facilities?reviewer=offer-reports', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<OfferReportListResult>(response);
}

// TF-5 / D-SIG-1 — trancher après constat (motif obligatoire).
export async function decideOfferReport(input: { reportId: string; outcome: OfferReportOutcome; reason: string; token: string }): Promise<ApiResult<OfferReportDecisionResult>> {
  const response = await fetchWithRecovery(`/api/v2/facilities/${encodeURIComponent(input.reportId)}?action=decide-report`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ outcome: input.outcome, reason: input.reason }),
  });
  return parse<OfferReportDecisionResult>(response);
}

// TF-5 / D-SIG-4 — objectifs d'acquisition (staff only).
export async function listAcquisitionObjectives(input: { token: string }): Promise<ApiResult<AcquisitionObjectiveListResult>> {
  const response = await fetchWithRecovery('/api/v2/public/facilities?reviewer=acquisition-objectives', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<AcquisitionObjectiveListResult>(response);
}

export async function createAcquisitionObjective(input: { token: string; query: string; zone?: string | null; seekersSnapshot?: number }): Promise<ApiResult<AcquisitionObjectiveCreateResult>> {
  const response = await fetchWithRecovery('/api/v2/public/facilities?action=acquisition-objective', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ query: input.query, zone: input.zone ?? null, seekersSnapshot: input.seekersSnapshot ?? 0 }),
  });
  return parse<AcquisitionObjectiveCreateResult>(response);
}

export async function setAcquisitionObjectiveState(input: { objectiveId: string; state: AcquisitionObjectiveState; token: string }): Promise<ApiResult<{ id: string; state: AcquisitionObjectiveState }>> {
  const response = await fetchWithRecovery(`/api/v2/facilities/${encodeURIComponent(input.objectiveId)}?action=acquisition-objective-state`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ state: input.state }),
  });
  return parse(response);
}

// TF-6 — ops terrain : tournée scopée zone, prise, constat transmis, reprogrammation.
export async function createFieldVisit(input: { token: string; subjectType: FieldVisitSubjectType; subjectId: string; zone?: string | null }): Promise<ApiResult<FieldVisitCreateResult>> {
  const response = await fetchWithRecovery('/api/v2/admin/field-visits', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ subjectType: input.subjectType, subjectId: input.subjectId, zone: input.zone ?? null }),
  });
  return parse<FieldVisitCreateResult>(response);
}

export async function listVisitQueue(input: { token: string }): Promise<ApiResult<FieldVisitListResult>> {
  const response = await fetchWithRecovery('/api/v2/public/facilities?reviewer=field-visits', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<FieldVisitListResult>(response);
}

export async function getOperatorEntitySide(input: { token: string; visitId: string }): Promise<ApiResult<OperatorEntitySideResult>> {
  const response = await fetchWithRecovery(`/api/v2/public/facilities?reviewer=op-side&visit=${encodeURIComponent(input.visitId)}`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<OperatorEntitySideResult>(response);
}

export async function claimVisit(input: { visitId: string; token: string }): Promise<ApiResult<FieldVisitClaimResult>> {
  const response = await fetchWithRecovery(`/api/v2/facilities/${encodeURIComponent(input.visitId)}?action=visit-claim`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({}),
  });
  return parse<FieldVisitClaimResult>(response);
}

export async function submitVisitReport(input: { visitId: string; lieuOk: boolean; activite: string; contactOk: boolean; reserve?: string | null; photoRefs: string[]; latitude: number; longitude: number; token: string }): Promise<ApiResult<VisitReportSubmitResult>> {
  const response = await fetchWithRecovery(`/api/v2/facilities/${encodeURIComponent(input.visitId)}?action=visit-report`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ lieuOk: input.lieuOk, activite: input.activite, contactOk: input.contactOk, reserve: input.reserve ?? null, photoRefs: input.photoRefs, latitude: input.latitude, longitude: input.longitude }),
  });
  return parse<VisitReportSubmitResult>(response);
}

export async function reprogramVisit(input: { visitId: string; reason: string; token: string }): Promise<ApiResult<{ id: string; state: FieldVisitState }>> {
  const response = await fetchWithRecovery(`/api/v2/facilities/${encodeURIComponent(input.visitId)}?action=visit-reprogram`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ reason: input.reason }),
  });
  return parse(response);
}

// TF-6 / D-OPS-6 — photos de visite : même backend Blob privé, scope `visit`.
export async function uploadVisitEvidence(input: { visitId: string; file: File; token: string; onProgress?: (percentage: number) => void }): Promise<{ objectKey: string }> {
  const safeName = input.file.name.normalize('NFKC').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'evidence';
  const pathname = `visits/${input.visitId}/photo/${safeName}`;
  const blob = await uploadBlobClient(pathname, input.file, {
    access: 'private',
    contentType: input.file.type,
    multipart: input.file.size > 4 * 1024 * 1024,
    clientPayload: JSON.stringify({}),
    handleUploadUrl: `/api/v2/facilities/${encodeURIComponent(input.visitId)}?action=visit-upload`,
    headers: { Authorization: `Bearer ${input.token}` },
    onUploadProgress: (event) => input.onProgress?.(event.percentage),
  });
  return { objectKey: `private://omni/${blob.pathname}` };
}

export async function reviewFacilityClaim(input: { requestId: string; outcome: ReviewOutcome; reason: string; token: string }): Promise<ApiResult<ReviewClaimResult>> {
  const response = await fetchWithRecovery(`/api/v2/facilities/${encodeURIComponent(input.requestId)}?action=review`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ outcome: input.outcome, reason: input.reason }),
  });
  return parse<ReviewClaimResult>(response);
}

export async function setSellerAccountSuspension(input: { accountId: string; suspended: boolean; reason: string; token: string }): Promise<ApiResult<{ accountId: string; suspended: boolean }>> {
  const response = await fetchWithRecovery(`/api/v2/facilities/${encodeURIComponent(input.accountId)}?action=reviewer-seller-suspension`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ suspended: input.suspended, reason: input.reason }),
  });
  return parse(response);
}
export async function activateSellerAccount(input: { accountId: string; token: string }): Promise<ApiResult<{ accountId: string; onboardingState: 'seller_ready'; activated: true }>> {
  const response = await fetchWithRecovery(`/api/v2/facilities/${encodeURIComponent(input.accountId)}?action=reviewer-seller-activation`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({}),
  });
  return parse(response);
}
export async function getAdminSellerActivationQueue(input: { token: string }): Promise<ApiResult<{ candidates: Array<{ accountId: string; authUserId: string; onboardingState: string; facilityCount: number; createdAt: string; suspended: boolean }> }>> {
  const response = await fetchWithRecovery('/api/v2/admin/seller-activations', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse(response);
}
export async function adminActivateSellerAccount(input: { accountId: string; token: string }): Promise<ApiResult<{ accountId: string; onboardingState: 'seller_ready'; activated: true }>> {
  const response = await fetchWithRecovery(`/api/v2/admin/seller-activations/${encodeURIComponent(input.accountId)}`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({}),
  });
  return parse(response);
}
export async function getNotificationInbox(input: { token: string }): Promise<ApiResult<NotificationInboxResult>> {
  const response = await fetchWithRecovery('/api/v2/public/facilities?inbox=1', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<NotificationInboxResult>(response);
}

export async function getWebPushKey(): Promise<ApiResult<{ publicKey: string | null; configured: boolean }>> {
  const response = await fetchWithRecovery('/api/v2/notifications/push-key', { headers: { Accept: 'application/json' } });
  return parse<{ publicKey: string | null; configured: boolean }>(response);
}
export async function getWebPushStatus(input: { token: string }): Promise<ApiResult<{ active: number }>> {
  const response = await fetchWithRecovery('/api/v2/notifications/push?status=1', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<{ active: number }>(response);
}
export async function subscribeWebPush(input: { subscription: PushSubscriptionJSON; token: string }): Promise<ApiResult<{ subscriptionId: string; state: 'granted'; created: boolean }>> {
  const response = await fetchWithRecovery('/api/v2/notifications/push?action=subscribe', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ endpoint: input.subscription.endpoint, keys: input.subscription.keys, userAgent: navigator.userAgent }),
  });
  return parse<{ subscriptionId: string; state: 'granted'; created: boolean }>(response);
}
export async function revokeWebPush(input: { endpoint: string; token: string }): Promise<ApiResult<{ revoked: true; endpoint: string }>> {
  const response = await fetchWithRecovery('/api/v2/notifications/push?action=revoke', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ endpoint: input.endpoint }),
  });
  return parse<{ revoked: true; endpoint: string }>(response);
}
export async function markNotificationSeen(input: { notificationId: string; token: string }): Promise<ApiResult<{ notificationId: string; seen: true }>> {
  const response = await fetchWithRecovery(`/api/v2/facilities/${encodeURIComponent(input.notificationId)}?action=notification-seen`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({}),
  });
  return parse<{ notificationId: string; seen: true }>(response);
}

export async function runMultimodalSearch(input: {
  mode: import('./types').MultimodalMode;
  query: string;
  mediaName?: string | null;
  mimeType?: string | null;
  quantity?: number | null;
  budgetMaxMinor?: number | null;
}): Promise<ApiResult<import('./types').MultimodalSearchResult>> {
  const response = await fetchWithRecovery('/api/v2/search/multimodal', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: input.mode,
      query: input.query,
      mediaName: input.mediaName ?? null,
      mimeType: input.mimeType ?? null,
      quantity: input.quantity ?? null,
      budgetMaxMinor: input.budgetMaxMinor ?? null,
    }),
  });
  return parse<import('./types').MultimodalSearchResult>(response);
}

export async function getSharedAssetListings(facilityId: string): Promise<ApiResult<import('./types').SharedAssetGroupResult>> {
  const response = await fetchWithRecovery(`/api/v2/public/shared-assets/${encodeURIComponent(facilityId)}`, {
    headers: { Accept: 'application/json' },
  });
  return parse<import('./types').SharedAssetGroupResult>(response);
}

export async function submitSharedAssetReclaim(input: {
  token: string;
  facilityId: string;
  assetKey: string;
  justification: string;
}): Promise<ApiResult<import('./types').SharedAssetReclaimResult>> {
  const response = await fetchWithRecovery('/api/v2/shared-assets/reclaim', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({
      facilityId: input.facilityId,
      assetKey: input.assetKey,
      justification: input.justification,
    }),
  });
  return parse<import('./types').SharedAssetReclaimResult>(response);
}

export async function lookupOmniCodeRoom(input: {
  token: string;
  code: string;
  consume?: boolean;
}): Promise<ApiResult<import('./types').ExpressRoomLookupResult>> {
  const response = await fetchWithRecovery('/api/v2/seller/rooms/lookup', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ code: input.code, consume: input.consume ?? false }),
  });
  return parse<import('./types').ExpressRoomLookupResult>(response);
}

export async function getAdminDataLedger(input: { token: string }): Promise<ApiResult<import('./types').AdminDataLedgerResult>> {
  const response = await fetchWithRecovery('/api/v2/admin/ledger', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse<import('./types').AdminDataLedgerResult>(response);
}

export async function fetchPrivateClaimEvidenceBlob(input: {
  token: string;
  facilityId: string;
  requestId: string;
  index: number;
}): Promise<{ ok: true; objectUrl: string; contentType: string } | { ok: false; message: string }> {
  const params = new URLSearchParams({
    action: 'claim-evidence',
    requestId: input.requestId,
    index: String(input.index),
  });
  const response = await fetchWithRecovery(`/api/v2/facilities/${encodeURIComponent(input.facilityId)}?${params.toString()}`, {
    headers: { Authorization: `Bearer ${input.token}` },
  });
  if (!response.ok) {
    return { ok: false, message: 'Justificatif privé indisponible.' };
  }
  const contentType = response.headers.get('content-type') || 'application/octet-stream';
  const blob = await response.blob();
  return { ok: true, objectUrl: URL.createObjectURL(blob), contentType };
}

export type VideoOAuthProviderClient = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'linkedin';

export type ImportedVideoCandidateClient = {
  id: string;
  provider: VideoOAuthProviderClient;
  kind?: 'video_embed' | 'image';
  title: string;
  url: string;
  thumbnailUrl: string | null;
  publishedAt: string | null;
};

export type OAuthAccountProfileClient = {
  provider: VideoOAuthProviderClient;
  displayName?: string | null;
  username?: string | null;
  profileUrl?: string | null;
  avatarUrl?: string | null;
  bio?: string | null;
};

export type VideoOAuthStatusMap = Record<VideoOAuthProviderClient, { configured: boolean; connected: boolean }>;

export async function getVideoOAuthStatus(): Promise<ApiResult<VideoOAuthStatusMap>> {
  const response = await fetchWithRecovery('/api/v2/oauth/video/status', {
    headers: { Accept: 'application/json' },
  });
  return parse(response);
}

export async function getVideoOAuthUrl(input: { token: string; provider: VideoOAuthProviderClient }): Promise<ApiResult<{ url: string; provider: VideoOAuthProviderClient }>> {
  const response = await fetchWithRecovery(`/api/v2/oauth/video/url?provider=${encodeURIComponent(input.provider)}`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse(response);
}

export async function listOAuthVideos(input: { token: string; provider: VideoOAuthProviderClient }): Promise<ApiResult<{
  provider: VideoOAuthProviderClient;
  videos: ImportedVideoCandidateClient[];
  profile?: OAuthAccountProfileClient | null;
}>> {
  const response = await fetchWithRecovery(`/api/v2/oauth/video/list?provider=${encodeURIComponent(input.provider)}`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${input.token}` },
  });
  return parse(response);
}

export async function logoutVideoOAuth(input: { provider: VideoOAuthProviderClient }): Promise<ApiResult<{ disconnected: true; provider: VideoOAuthProviderClient }>> {
  const response = await fetchWithRecovery('/api/v2/oauth/video/logout', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: input.provider }),
  });
  return parse(response);
}

export async function importPublicChannelVideos(input: { token: string; url: string }): Promise<ApiResult<{ videos: ImportedVideoCandidateClient[] }>> {
  const response = await fetchWithRecovery('/api/v2/media/channel-import', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ url: input.url }),
  });
  return parse(response);
}
