import { getAuthToken } from '../auth';

export type OrganizationRole = 'owner' | 'admin' | 'manager' | 'qr_cashier' | 'catalogue_op';
export type AdPreference = 'standard' | 'zero_ads' | 'targeted_ads';
export type PaymentMethodChoice = 'cash' | 'mobile_money' | 'omni_wallet';
export type DeliveryMilestone = 'none' | 'in_progress' | 'delivered';

export interface WebEntityItem {
  id: string;
  canonicalDomain: string;
  name: string;
  verifiedUrl: string;
  summary: string;
  category: string;
  sourceProvider: 'gemini_grounding' | 'wikidata' | 'duckduckgo' | 'cache';
  status: 'unclaimed' | 'claim_pending' | 'claimed';
  interestCount: number;
}

export interface OrganizationSummary {
  organization: {
    id: string;
    orgCode: string;
    name: string;
    description: string;
    ownerAccountId: string;
    walletBalanceMinor: number;
    currency: string;
    createdAt: string;
  };
  membership: {
    id: string;
    role: OrganizationRole;
    monthlySpendLimitMinor: number | null;
    status: 'active' | 'revoked';
  };
  memberCount: number;
  pendingInvites: Array<{
    id: string;
    email: string | null;
    targetRole: string;
    kind: 'invite' | 'join_request';
    status: string;
  }>;
  recentLedger: Array<{
    id: string;
    deltaMinor: number;
    balanceAfterMinor: number;
    reason: string;
    pqcDigest: string;
    createdAt: string;
  }>;
}

export interface FacilityOrgBinding {
  facilityId: string;
  organizationId: string;
  orgCode: string;
  orgName: string;
  claimScope: 'personal' | 'organization';
}

export interface TransactionV25Status {
  transactionId: string;
  acceptDeadlineAt: string;
  sellerAcceptedAt: string | null;
  paymentMethod: PaymentMethodChoice | null;
  deliveryState: DeliveryMilestone;
  deliveryStartedAt: string | null;
  deliveredAt: string | null;
  chatUnlocked: boolean;
  contactUnlocked: boolean;
  pqcProofEnvelope: {
    version: string;
    keyId: string;
    digestSha3_512: string;
    algorithms: { postQuantumSig: string; hashPrimary: string; classicalMac: string };
  } | null;
}

export interface SellerReviewsSummary {
  reviews: Array<{
    id: string;
    rating: number;
    comment: string;
    publishedAt: string;
    pqcDigest: string;
  }>;
  averageRating: number | null;
  count: number;
}

async function v25Fetch<T>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {},
): Promise<{ ok: boolean; data?: T; error?: string }> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.auth) {
    const token = await getAuthToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = (await res.json().catch(() => null)) as { ok?: boolean; data?: T; error?: { message?: string } } | null;
  if (!res.ok || !json?.ok) {
    return { ok: false, error: json?.error?.message ?? 'Action indisponible pour le moment.' };
  }
  return { ok: true, data: json.data };
}

export const v25Api = {
  searchWebEntities: (q: string) =>
    v25Fetch<{ entities: WebEntityItem[]; providerUsed: string; degraded: boolean }>(
      `/api/v2/v25/web-search?q=${encodeURIComponent(q)}`,
    ),

  getFacilityOrgBinding: (facilityId: string) =>
    v25Fetch<FacilityOrgBinding | null>(`/api/v2/v25/facility-org/${encodeURIComponent(facilityId)}`),

  listOrganizations: () =>
    v25Fetch<OrganizationSummary[]>('/api/v2/v25/organizations', { auth: true }),

  createOrganization: (name: string, description = '') =>
    v25Fetch<{ organization: OrganizationSummary['organization'] }>('/api/v2/v25/organizations', {
      method: 'POST',
      auth: true,
      body: { name, description },
    }),

  requestJoinOrganization: (orgCode: string) =>
    v25Fetch('/api/v2/v25/organizations/join-request', {
      method: 'POST',
      auth: true,
      body: { orgCode },
    }),

  inviteToOrganization: (orgId: string, email: string, targetRole: Exclude<OrganizationRole, 'owner'>) =>
    v25Fetch(`/api/v2/v25/organizations/${encodeURIComponent(orgId)}/invite`, {
      method: 'POST',
      auth: true,
      body: { email, targetRole },
    }),

  leaveOrganization: (orgId: string) =>
    v25Fetch(`/api/v2/v25/organizations/${encodeURIComponent(orgId)}/revoke`, {
      method: 'POST',
      auth: true,
      body: {},
    }),

  bindFacilityToOrganization: (orgId: string, facilityId: string) =>
    v25Fetch<FacilityOrgBinding>(`/api/v2/v25/organizations/${encodeURIComponent(orgId)}/bind-facility`, {
      method: 'POST',
      auth: true,
      body: { facilityId },
    }),

  getIntentProfile: () =>
    v25Fetch<{ categories: string[]; mode: 'local' | 'online' | 'both'; frequency: 'daily' | 'weekly' | 'occasional' } | null>(
      '/api/v2/v25/intent-profile',
      { auth: true },
    ),

  saveIntentProfile: (payload: {
    categories: string[];
    mode: 'local' | 'online' | 'both';
    frequency: 'daily' | 'weekly' | 'occasional';
  }) =>
    v25Fetch('/api/v2/v25/intent-profile', { method: 'POST', auth: true, body: payload }),

  getAdPreference: () =>
    v25Fetch<{ adPreference: AdPreference; adCategories: string[] }>('/api/v2/v25/ad-preferences', { auth: true }),

  saveAdPreference: (adPreference: AdPreference, adCategories: string[] = []) =>
    v25Fetch('/api/v2/v25/ad-preferences', {
      method: 'POST',
      auth: true,
      body: { adPreference, adCategories },
    }),

  recordKycPair: (payload: { idDocumentRef: string; portraitSelfieRef: string; facadeProofRef?: string | null }) =>
    v25Fetch('/api/v2/v25/kyc-pair', { method: 'POST', auth: true, body: payload }),

  getTransactionStatus: (transactionId: string, state?: string) =>
    v25Fetch<TransactionV25Status>(
      `/api/v2/v25/transactions/${encodeURIComponent(transactionId)}${state ? `?state=${encodeURIComponent(state)}` : ''}`,
      { auth: true },
    ),

  acceptTransaction: (transactionId: string) =>
    v25Fetch<TransactionV25Status>(`/api/v2/v25/transactions/${encodeURIComponent(transactionId)}/accept`, {
      method: 'POST',
      auth: true,
      body: {},
    }),

  selectPaymentMethod: (transactionId: string, paymentMethod: PaymentMethodChoice) =>
    v25Fetch<TransactionV25Status>(`/api/v2/v25/transactions/${encodeURIComponent(transactionId)}/payment`, {
      method: 'POST',
      auth: true,
      body: { paymentMethod },
    }),

  advanceDelivery: (transactionId: string, deliveryState: Exclude<DeliveryMilestone, 'none'>) =>
    v25Fetch<TransactionV25Status>(`/api/v2/v25/transactions/${encodeURIComponent(transactionId)}/delivery`, {
      method: 'POST',
      auth: true,
      body: { deliveryState },
    }),

  publishReview: (transactionId: string, payload: { sellerFacilityId: string; sellerEntityId?: string | null; rating: number; comment: string }) =>
    v25Fetch(`/api/v2/v25/transactions/${encodeURIComponent(transactionId)}/review`, {
      method: 'POST',
      auth: true,
      body: payload,
    }),

  getFacilityReviews: (facilityId: string) =>
    v25Fetch<SellerReviewsSummary>(`/api/v2/v25/reviews/${encodeURIComponent(facilityId)}`),
};
