import { randomBytes, randomUUID } from 'node:crypto';
import {
  computePqcDigest,
  getPqcPublicKeyBase64,
  signHybridPqcEnvelope,
  type HybridPqcEnvelope,
} from './pqc-crypto';
import {
  discoverWebEntities,
  extractCanonicalDomain,
  sanitizeExternalUrl,
  type DiscoveredWebEntity,
} from './web-search-provider';

export type OrganizationRole = 'owner' | 'admin' | 'manager' | 'qr_cashier' | 'catalogue_op';
export type AdPreference = 'standard' | 'zero_ads' | 'targeted_ads';
export type PaymentMethodChoice = 'cash' | 'mobile_money' | 'omni_wallet';
export type DeliveryMilestone = 'none' | 'in_progress' | 'delivered';

export interface WebEntityRecord extends DiscoveredWebEntity {
  id: string;
  interestCount: number;
  discoveredAt: string;
  updatedAt: string;
  claimedOrganizationId: string | null;
}

export interface OrganizationRecord {
  id: string;
  orgCode: string;
  name: string;
  description: string;
  ownerAccountId: string;
  walletBalanceMinor: number;
  currency: string;
  createdAt: string;
}

export interface OrganizationMemberRecord {
  id: string;
  organizationId: string;
  accountId: string;
  role: OrganizationRole;
  monthlySpendLimitMinor: number | null;
  status: 'active' | 'revoked';
  joinedAt: string;
  revokedAt: string | null;
}

export interface OrganizationInviteRecord {
  id: string;
  organizationId: string;
  email: string | null;
  requestedByAccountId: string | null;
  targetRole: Exclude<OrganizationRole, 'owner'>;
  kind: 'invite' | 'join_request';
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  createdAt: string;
}

export interface OrganizationLedgerEntry {
  id: string;
  organizationId: string;
  actorAccountId: string;
  deltaMinor: number;
  balanceAfterMinor: number;
  reason: string;
  referenceId: string | null;
  pqcDigest: string;
  createdAt: string;
}

export interface FacilityOrgBinding {
  facilityId: string;
  organizationId: string;
  orgCode: string;
  orgName: string;
  claimScope: 'personal' | 'organization';
  boundByAccountId: string;
  updatedAt: string;
}

export interface IntentProfileRecord {
  accountId: string;
  categories: string[];
  mode: 'local' | 'online' | 'both';
  frequency: 'daily' | 'weekly' | 'occasional';
  updatedAt: string;
}

export interface AdPreferenceRecord {
  accountId: string;
  adPreference: AdPreference;
  adCategories: string[];
  updatedAt: string;
}

export interface TransactionV25Meta {
  transactionId: string;
  acceptDeadlineAt: string;
  sellerAcceptedAt: string | null;
  sellerRejectedAt: string | null;
  paymentMethod: PaymentMethodChoice | null;
  deliveryState: DeliveryMilestone;
  deliveryStartedAt: string | null;
  deliveredAt: string | null;
  pqcProofEnvelope: HybridPqcEnvelope | null;
  milestones: Array<{ step: string; at: string; actorAccountId: string; digest: string }>;
}

export interface SellerReviewRecord {
  id: string;
  transactionId: string;
  sellerFacilityId: string;
  sellerEntityId: string | null;
  buyerAccountId: string;
  rating: number;
  comment: string;
  pqcDigest: string;
  publishedAt: string;
}

export interface KycPairRecord {
  accountId: string;
  idDocumentRef: string;
  portraitSelfieRef: string;
  facadeProofRef: string | null;
  verifiedReady: boolean;
  pqcDigest: string;
  updatedAt: string;
}

const ACCEPT_SLA_MS = 15 * 60 * 1000;

const webEntitiesByDomain = new Map<string, WebEntityRecord>();
const organizationsById = new Map<string, OrganizationRecord>();
const organizationsByCode = new Map<string, string>();
const membersByOrg = new Map<string, OrganizationMemberRecord[]>();
const invitesByOrg = new Map<string, OrganizationInviteRecord[]>();
const ledgerByOrg = new Map<string, OrganizationLedgerEntry[]>();
const facilityOrgBindings = new Map<string, FacilityOrgBinding>();
const intentProfiles = new Map<string, IntentProfileRecord>();
const adPreferences = new Map<string, AdPreferenceRecord>();
const txMetaById = new Map<string, TransactionV25Meta>();
const reviewsByTxn = new Map<string, SellerReviewRecord>();
const kycPairsByAccount = new Map<string, KycPairRecord>();

function generateOrgCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  const bytes = randomBytes(4);
  for (let i = 0; i < 4; i += 1) {
    suffix += alphabet[bytes[i] % alphabet.length];
  }
  const code = `ORG-${suffix}`;
  return organizationsByCode.has(code) ? generateOrgCode() : code;
}

export function getPqcStatusInfo() {
  return {
    envelopeVersion: 'pqc-v1' as const,
    hashAlgorithms: ['sha3-512', 'sha-512'] as const,
    classicalMac: 'hmac-sha512' as const,
    ...getPqcPublicKeyBase64(),
  };
}

// ── Universal Web Search (cache + provider-agnostic live discovery) ─────────
export function searchCachedWebEntities(query: string): WebEntityRecord[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const matches: WebEntityRecord[] = [];
  for (const entity of webEntitiesByDomain.values()) {
    const hay = `${entity.name} ${entity.canonicalDomain} ${entity.summary} ${entity.category}`.toLowerCase();
    if (hay.includes(needle)) matches.push(entity);
  }
  return matches.sort((a, b) => b.interestCount - a.interestCount).slice(0, 6);
}

export async function discoverAndCacheWebEntities(query: string): Promise<{
  entities: WebEntityRecord[];
  providerUsed: 'gemini_grounding' | 'open_web' | 'cache' | 'none';
  degraded: boolean;
}> {
  const cleaned = query.trim();
  if (cleaned.length < 2) {
    return { entities: [], providerUsed: 'none', degraded: false };
  }

  const cached = searchCachedWebEntities(cleaned);
  if (cached.length >= 3) {
    for (const item of cached) {
      item.interestCount += 1;
      item.updatedAt = new Date().toISOString();
    }
    return { entities: cached, providerUsed: 'cache', degraded: false };
  }

  const live = await discoverWebEntities(cleaned);
  const now = new Date().toISOString();
  const upserted: WebEntityRecord[] = [...cached];

  for (const item of live.entities) {
    const safeUrl = sanitizeExternalUrl(item.verifiedUrl);
    const domain = safeUrl ? extractCanonicalDomain(safeUrl) : null;
    if (!safeUrl || !domain) continue;
    const key = item.canonicalDomain || domain;
    const existing = webEntitiesByDomain.get(key);
    if (existing) {
      existing.interestCount += 1;
      existing.updatedAt = now;
      if (!upserted.some((u) => u.canonicalDomain === key)) upserted.push(existing);
    } else {
      const created: WebEntityRecord = {
        ...item,
        id: randomUUID(),
        canonicalDomain: key,
        verifiedUrl: safeUrl,
        status: 'unclaimed',
        interestCount: 1,
        discoveredAt: now,
        updatedAt: now,
        claimedOrganizationId: null,
      };
      webEntitiesByDomain.set(key, created);
      upserted.push(created);
    }
  }

  return {
    entities: upserted.slice(0, 6),
    providerUsed: live.entities.length > 0 ? live.providerUsed : cached.length > 0 ? 'cache' : 'none',
    degraded: live.degraded,
  };
}

// ── Isolated Organizations / Workspaces ────────────────────────────────────
export function createOrganization(input: {
  ownerAccountId: string;
  name: string;
  description?: string;
  initialCreditMinor?: number;
}): { organization: OrganizationRecord; member: OrganizationMemberRecord } {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error('Nom d’organisation requis.');
  const now = new Date().toISOString();
  const org: OrganizationRecord = {
    id: randomUUID(),
    orgCode: generateOrgCode(),
    name,
    description: (input.description ?? '').trim().slice(0, 240),
    ownerAccountId: input.ownerAccountId,
    walletBalanceMinor: Math.max(0, Math.floor(input.initialCreditMinor ?? 0)),
    currency: 'XOF',
    createdAt: now,
  };
  organizationsById.set(org.id, org);
  organizationsByCode.set(org.orgCode, org.id);

  const member: OrganizationMemberRecord = {
    id: randomUUID(),
    organizationId: org.id,
    accountId: input.ownerAccountId,
    role: 'owner',
    monthlySpendLimitMinor: null,
    status: 'active',
    joinedAt: now,
    revokedAt: null,
  };
  membersByOrg.set(org.id, [member]);
  invitesByOrg.set(org.id, []);
  ledgerByOrg.set(org.id, []);
  return { organization: org, member };
}

export function listOrganizationsForAccount(accountId: string): Array<{
  organization: OrganizationRecord;
  membership: OrganizationMemberRecord;
  memberCount: number;
  pendingInvites: OrganizationInviteRecord[];
  recentLedger: OrganizationLedgerEntry[];
}> {
  const result: Array<{
    organization: OrganizationRecord;
    membership: OrganizationMemberRecord;
    memberCount: number;
    pendingInvites: OrganizationInviteRecord[];
    recentLedger: OrganizationLedgerEntry[];
  }> = [];

  for (const [orgId, members] of membersByOrg.entries()) {
    const mine = members.find((m) => m.accountId === accountId && m.status === 'active');
    if (!mine) continue;
    const org = organizationsById.get(orgId);
    if (!org) continue;
    const activeMembers = members.filter((m) => m.status === 'active');
    const pendingInvites = (invitesByOrg.get(orgId) ?? []).filter((i) => i.status === 'pending');
    const recentLedger = (ledgerByOrg.get(orgId) ?? []).slice(0, 12);
    result.push({
      organization: org,
      membership: mine,
      memberCount: activeMembers.length,
      pendingInvites,
      recentLedger,
    });
  }
  return result;
}

export function getOrganizationByCode(orgCode: string): OrganizationRecord | null {
  const normalized = orgCode.trim().toUpperCase();
  const id = organizationsByCode.get(normalized);
  return id ? organizationsById.get(id) ?? null : null;
}

export function getActiveMembership(orgId: string, accountId: string): OrganizationMemberRecord | null {
  return (membersByOrg.get(orgId) ?? []).find((m) => m.accountId === accountId && m.status === 'active') ?? null;
}

export function canManageOrg(role: OrganizationRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager';
}

export function createOrganizationInvite(input: {
  orgId: string;
  actorAccountId: string;
  email: string;
  targetRole: Exclude<OrganizationRole, 'owner'>;
}): OrganizationInviteRecord {
  const actor = getActiveMembership(input.orgId, input.actorAccountId);
  if (!actor || !canManageOrg(actor.role)) {
    throw new Error('Droits insuffisants pour inviter un membre.');
  }
  const email = input.email.trim().toLowerCase();
  if (!email.includes('@')) throw new Error('Adresse email invalide.');
  const invite: OrganizationInviteRecord = {
    id: randomUUID(),
    organizationId: input.orgId,
    email,
    requestedByAccountId: input.actorAccountId,
    targetRole: input.targetRole,
    kind: 'invite',
    status: 'pending',
    createdAt: new Date().toISOString(),
  };
  const list = invitesByOrg.get(input.orgId) ?? [];
  list.unshift(invite);
  invitesByOrg.set(input.orgId, list);
  return invite;
}

export function createJoinRequestByCode(input: {
  orgCode: string;
  requesterAccountId: string;
}): OrganizationInviteRecord {
  const org = getOrganizationByCode(input.orgCode);
  if (!org) throw new Error('Code organisation introuvable.');
  const existingMember = getActiveMembership(org.id, input.requesterAccountId);
  if (existingMember) throw new Error('Vous êtes déjà membre de cette organisation.');
  const list = invitesByOrg.get(org.id) ?? [];
  const existingPending = list.find(
    (i) => i.kind === 'join_request' && i.requestedByAccountId === input.requesterAccountId && i.status === 'pending',
  );
  if (existingPending) return existingPending;
  const req: OrganizationInviteRecord = {
    id: randomUUID(),
    organizationId: org.id,
    email: null,
    requestedByAccountId: input.requesterAccountId,
    targetRole: 'catalogue_op',
    kind: 'join_request',
    status: 'pending',
    createdAt: new Date().toISOString(),
  };
  list.unshift(req);
  invitesByOrg.set(org.id, list);
  return req;
}

export function revokeOrganizationMember(input: {
  orgId: string;
  actorAccountId: string;
  targetAccountId: string;
}): OrganizationMemberRecord {
  const org = organizationsById.get(input.orgId);
  if (!org) throw new Error('Organisation introuvable.');
  const actor = getActiveMembership(input.orgId, input.actorAccountId);
  if (!actor) throw new Error('Accès refusé.');
  const isSelfLeave = input.actorAccountId === input.targetAccountId;
  if (!isSelfLeave && !canManageOrg(actor.role)) {
    throw new Error('Droits insuffisants pour retirer ce membre.');
  }
  const members = membersByOrg.get(input.orgId) ?? [];
  const target = members.find((m) => m.accountId === input.targetAccountId && m.status === 'active');
  if (!target) throw new Error('Membre introuvable.');
  if (target.role === 'owner') {
    throw new Error('Le propriétaire doit d’abord transférer l’organisation avant de la quitter.');
  }
  target.status = 'revoked';
  target.revokedAt = new Date().toISOString();
  // Organization walletBalanceMinor remains 100% intact!
  return target;
}

export function debitOrCreditOrganizationWallet(input: {
  orgId: string;
  actorAccountId: string;
  deltaMinor: number;
  reason: string;
  referenceId?: string;
}): { organization: OrganizationRecord; entry: OrganizationLedgerEntry } {
  const org = organizationsById.get(input.orgId);
  if (!org) throw new Error('Organisation introuvable.');
  const actor = getActiveMembership(input.orgId, input.actorAccountId);
  if (!actor) throw new Error('Accès refusé à ce portefeuille organisation.');
  const delta = Math.trunc(input.deltaMinor);
  if (delta === 0) throw new Error('Montant nul invalide.');
  if (delta < 0 && actor.monthlySpendLimitMinor !== null && Math.abs(delta) > actor.monthlySpendLimitMinor) {
    throw new Error('Plafond mensuel dépassé pour ce membre.');
  }
  const nextBalance = org.walletBalanceMinor + delta;
  if (nextBalance < 0) {
    throw new Error('Solde insuffisant sur le portefeuille de l’organisation.');
  }
  org.walletBalanceMinor = nextBalance;
  const entryData = {
    orgId: org.id,
    actorAccountId: input.actorAccountId,
    deltaMinor: delta,
    balanceAfterMinor: nextBalance,
    reason: input.reason.slice(0, 120),
    referenceId: input.referenceId ?? null,
  };
  const entry: OrganizationLedgerEntry = {
    id: randomUUID(),
    organizationId: org.id,
    actorAccountId: input.actorAccountId,
    deltaMinor: delta,
    balanceAfterMinor: nextBalance,
    reason: entryData.reason,
    referenceId: entryData.referenceId,
    pqcDigest: computePqcDigest(entryData),
    createdAt: new Date().toISOString(),
  };
  const ledger = ledgerByOrg.get(org.id) ?? [];
  ledger.unshift(entry);
  ledgerByOrg.set(org.id, ledger.slice(0, 100));
  return { organization: org, entry };
}

export function bindFacilityToOrganization(input: {
  facilityId: string;
  organizationId: string;
  actorAccountId: string;
}): FacilityOrgBinding {
  const org = organizationsById.get(input.organizationId);
  if (!org) throw new Error('Organisation introuvable.');
  const member = getActiveMembership(org.id, input.actorAccountId);
  if (!member || !canManageOrg(member.role)) {
    throw new Error('Seul un gestionnaire actif de l’organisation peut revendiquer ce lieu pour elle.');
  }
  const binding: FacilityOrgBinding = {
    facilityId: input.facilityId,
    organizationId: org.id,
    orgCode: org.orgCode,
    orgName: org.name,
    claimScope: 'organization',
    boundByAccountId: input.actorAccountId,
    updatedAt: new Date().toISOString(),
  };
  facilityOrgBindings.set(input.facilityId, binding);
  return binding;
}

export function getFacilityOrganizationBinding(facilityId: string): FacilityOrgBinding | null {
  return facilityOrgBindings.get(facilityId) ?? null;
}

// ── Onboarding Intent Profile ──────────────────────────────────────────────
export function saveIntentProfile(input: {
  accountId: string;
  categories: string[];
  mode: 'local' | 'online' | 'both';
  frequency: 'daily' | 'weekly' | 'occasional';
}): IntentProfileRecord {
  const record: IntentProfileRecord = {
    accountId: input.accountId,
    categories: input.categories.map((c) => c.trim().slice(0, 40)).filter(Boolean).slice(0, 8),
    mode: input.mode,
    frequency: input.frequency,
    updatedAt: new Date().toISOString(),
  };
  intentProfiles.set(input.accountId, record);
  return record;
}

export function getIntentProfile(accountId: string): IntentProfileRecord | null {
  return intentProfiles.get(accountId) ?? null;
}

// ── Buyer Pro+ Ad Preferences ──────────────────────────────────────────────
export function saveBuyerAdPreference(input: {
  accountId: string;
  adPreference: AdPreference;
  adCategories?: string[];
}): AdPreferenceRecord {
  const record: AdPreferenceRecord = {
    accountId: input.accountId,
    adPreference: input.adPreference,
    adCategories: (input.adCategories ?? []).map((c) => c.trim().slice(0, 40)).filter(Boolean).slice(0, 6),
    updatedAt: new Date().toISOString(),
  };
  adPreferences.set(input.accountId, record);
  return record;
}

export function getBuyerAdPreference(accountId: string): AdPreferenceRecord {
  return (
    adPreferences.get(accountId) ?? {
      accountId,
      adPreference: 'standard',
      adCategories: [],
      updatedAt: new Date(0).toISOString(),
    }
  );
}

// ── KYC Double Capture Validation ──────────────────────────────────────────
export function recordKycPair(input: {
  accountId: string;
  idDocumentRef: string;
  portraitSelfieRef: string;
  facadeProofRef?: string | null;
}): KycPairRecord {
  const idDoc = input.idDocumentRef.trim();
  const selfie = input.portraitSelfieRef.trim();
  if (!idDoc || !selfie) {
    throw new Error('Pièce d’identité et portrait/selfie sont tous les deux obligatoires.');
  }
  const facade = input.facadeProofRef?.trim() || null;
  const payload = { accountId: input.accountId, idDoc, selfie, facade };
  const record: KycPairRecord = {
    accountId: input.accountId,
    idDocumentRef: idDoc,
    portraitSelfieRef: selfie,
    facadeProofRef: facade,
    verifiedReady: true,
    pqcDigest: computePqcDigest(payload),
    updatedAt: new Date().toISOString(),
  };
  kycPairsByAccount.set(input.accountId, record);
  return record;
}

export function getKycPair(accountId: string): KycPairRecord | null {
  return kycPairsByAccount.get(accountId) ?? null;
}

// ── Transaction Lock, Contact Gating, Delivery & PQC Envelopes ─────────────
export function getOrCreateTransactionMeta(transactionId: string, createdAtIso?: string): TransactionV25Meta {
  const existing = txMetaById.get(transactionId);
  if (existing) return existing;
  const baseMs = createdAtIso ? Date.parse(createdAtIso) : Date.now();
  const deadline = new Date((Number.isFinite(baseMs) ? baseMs : Date.now()) + ACCEPT_SLA_MS).toISOString();
  const meta: TransactionV25Meta = {
    transactionId,
    acceptDeadlineAt: deadline,
    sellerAcceptedAt: null,
    sellerRejectedAt: null,
    paymentMethod: null,
    deliveryState: 'none',
    deliveryStartedAt: null,
    deliveredAt: null,
    pqcProofEnvelope: null,
    milestones: [],
  };
  txMetaById.set(transactionId, meta);
  return meta;
}

export function isTransactionChatAndContactUnlocked(transactionId: string, state: string): boolean {
  if (state !== 'intent_created') return true;
  const meta = txMetaById.get(transactionId);
  return Boolean(meta?.sellerAcceptedAt);
}

export function acceptTransactionBySeller(input: {
  transactionId: string;
  actorAccountId: string;
}): TransactionV25Meta {
  const meta = getOrCreateTransactionMeta(input.transactionId);
  const now = new Date().toISOString();
  meta.sellerAcceptedAt = meta.sellerAcceptedAt ?? now;
  const payload = {
    transactionId: input.transactionId,
    milestone: 'seller_accepted',
    actorAccountId: input.actorAccountId,
    at: meta.sellerAcceptedAt,
  };
  meta.pqcProofEnvelope = signHybridPqcEnvelope(payload);
  meta.milestones.push({
    step: 'seller_accepted',
    at: now,
    actorAccountId: input.actorAccountId,
    digest: meta.pqcProofEnvelope.digestSha3_512,
  });
  return meta;
}

export function selectTransactionPaymentMethod(input: {
  transactionId: string;
  actorAccountId: string;
  paymentMethod: PaymentMethodChoice;
}): TransactionV25Meta {
  if (input.paymentMethod === 'omni_wallet') {
    throw new Error('Le paiement via portefeuille Omni arrive bientôt.');
  }
  const meta = getOrCreateTransactionMeta(input.transactionId);
  const now = new Date().toISOString();
  meta.paymentMethod = input.paymentMethod;
  const payload = {
    transactionId: input.transactionId,
    milestone: 'payment_selected',
    paymentMethod: input.paymentMethod,
    actorAccountId: input.actorAccountId,
    at: now,
  };
  meta.pqcProofEnvelope = signHybridPqcEnvelope(payload);
  meta.milestones.push({
    step: `payment_${input.paymentMethod}`,
    at: now,
    actorAccountId: input.actorAccountId,
    digest: meta.pqcProofEnvelope.digestSha3_512,
  });
  return meta;
}

export function advanceTransactionDelivery(input: {
  transactionId: string;
  actorAccountId: string;
  deliveryState: Exclude<DeliveryMilestone, 'none'>;
}): TransactionV25Meta {
  const meta = getOrCreateTransactionMeta(input.transactionId);
  const now = new Date().toISOString();
  if (input.deliveryState === 'in_progress') {
    meta.deliveryState = 'in_progress';
    meta.deliveryStartedAt = meta.deliveryStartedAt ?? now;
  } else {
    meta.deliveryState = 'delivered';
    meta.deliveryStartedAt = meta.deliveryStartedAt ?? now;
    meta.deliveredAt = meta.deliveredAt ?? now;
  }
  const payload = {
    transactionId: input.transactionId,
    milestone: `delivery_${input.deliveryState}`,
    actorAccountId: input.actorAccountId,
    at: now,
  };
  meta.pqcProofEnvelope = signHybridPqcEnvelope(payload);
  meta.milestones.push({
    step: `delivery_${input.deliveryState}`,
    at: now,
    actorAccountId: input.actorAccountId,
    digest: meta.pqcProofEnvelope.digestSha3_512,
  });
  return meta;
}

// ── Public Seller Reviews ──────────────────────────────────────────────────
export function publishSellerReview(input: {
  transactionId: string;
  sellerFacilityId: string;
  sellerEntityId?: string | null;
  buyerAccountId: string;
  rating: number;
  comment?: string;
}): SellerReviewRecord {
  if (reviewsByTxn.has(input.transactionId)) {
    throw new Error('Un avis a déjà été publié pour cette transaction.');
  }
  const rating = Math.round(input.rating);
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
    throw new Error('La note doit être comprise entre 1 et 5.');
  }
  const comment = (input.comment ?? '').trim().slice(0, 600);
  const reviewData = {
    transactionId: input.transactionId,
    sellerFacilityId: input.sellerFacilityId,
    buyerAccountId: input.buyerAccountId,
    rating,
    comment,
  };
  const record: SellerReviewRecord = {
    id: randomUUID(),
    transactionId: input.transactionId,
    sellerFacilityId: input.sellerFacilityId,
    sellerEntityId: input.sellerEntityId ?? null,
    buyerAccountId: input.buyerAccountId,
    rating,
    comment,
    pqcDigest: computePqcDigest(reviewData),
    publishedAt: new Date().toISOString(),
  };
  reviewsByTxn.set(input.transactionId, record);
  return record;
}

export function listSellerReviewsForFacility(facilityId: string): {
  reviews: SellerReviewRecord[];
  averageRating: number | null;
  count: number;
} {
  const list = Array.from(reviewsByTxn.values())
    .filter((r) => r.sellerFacilityId === facilityId)
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  if (list.length === 0) return { reviews: [], averageRating: null, count: 0 };
  const sum = list.reduce((acc, r) => acc + r.rating, 0);
  return {
    reviews: list,
    averageRating: Math.round((sum / list.length) * 10) / 10,
    count: list.length,
  };
}
