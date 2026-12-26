import { neon } from '@neondatabase/serverless';
import { createHash, randomBytes } from 'node:crypto';
import { BULK_PACKS, bulkPackById, convertUsdMinorToLocal, OMNI_BASE_CURRENCY, OMNI_DEFAULT_LOCAL_CURRENCY, OMNI_PLAN_PRICES_USD_MINOR, OMNI_SLOT_PRICE_USD_MINOR, SELLER_BONUS_USD_MINOR } from '../domain/pricing';
import { findShadowedPlace, shadowRefusalMessage, slotStanding } from '../trunk/facility-identity';
import { CONFIRMED_SALES_THRESHOLD, FREE_OFFER_LIMIT, INDIVIDUAL_CONFIRMED_SALES_THRESHOLD } from '../domain/invariants';

import type { OfferOwnerKind, QrVerificationResult, TransactionState, WalletEntryKind } from '../domain/contracts';
import { EvidenceStoragePolicyError, FieldPilotPolicyError, hasPrivateBlobConfiguration, verifyPrivateEvidenceObjects } from './evidence-contract';
export { EvidenceStoragePolicyError, FieldPilotPolicyError } from './evidence-contract';
import type { AdCampaignCreateResult, AdCampaignListResult, AvailabilityResponseStatus as BuyerAvailabilityResponseStatus, AvailabilityResponsesResult, AvailabilityResult, AccountFavorite, BuyerCreditSummary, BuyerProActivationResult, BuyerProOptInResult, BuyerProRenewalResult, BuyerProStatus, BulkAvailabilityResult, CancelAvailabilityRequestResult, ClaimEvidenceItem, CreateSellerFacilityResult, FavoritesResult, FacilityDetail, FacilityRenewalOptInResult, FacilityRenewalResult, FacilityRenewalStatus, FacilityType, MyTeamInvite, PublicEntity, PublicEntityBranch, PublicEntityDetail, PublicFacility, PublicProduct, ProductMediaItem, SellerAdCampaign, SellerCatalogueFacility, SellerCatalogueProduct, SellerEntityProfile, Team, TeamInvite, TeamListResult, TeamMember, TeamMemberResult, TeamInviteResult, TeamInviteAcceptResult, CreateTeamResult, FacilityZoneAssignment, TransactionMessage, TransactionSnapshotResult, WalletOverviewResult } from '../trunk/types';
import { createFedaPayCheckout, fetchFedaPayTransaction, isFedaPayConfigured } from './fedapay-adapter';
import { qrExpiryFrom, resolveQrTtlMinutes } from '../trunk/transaction-time';
import { computeIntegrity, computeReputation, existenceFor, normalizeProductMedia } from '../trunk/offer-existence';
import { normalizeStockForUniqueness, uniquenessStockRejection } from '../trunk/offer-uniqueness';
import { proposedPriceRejection } from '../trunk/offer-price';
import { decideAutoResponse } from '../trunk/auto-response';
import { normalizeTogoPhone } from '../domain/phone';
import { normalizeEntityArchetype, normalizeEntityMedia, normalizeOpeningHours, normalizeSocialLinks, sanitizeExternalUrl } from '../domain/entity-media';
import { computeEffectivePermissions, isValidPermissionKey, sanitizePermissionList, type OmniPermission } from '../domain/permissions';
import { isInsidePilotZone } from './routing-adapter';
import { createOfflineDemoRepository } from './offline-demo-repository';

export interface DatabaseClient {
  query(strings: TemplateStringsArray, ...values: unknown[]): Promise<unknown[]>;
  transaction?(queries: unknown[], options?: Record<string, unknown>): Promise<unknown[]>;
}

function database(): ReturnType<typeof neon> {
  const url = process.env.V2_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error('V2_DATABASE_URL is not configured for the server runtime.');
  return neon(url);
}

const PUBLIC_TRUST_STATES = new Set<PublicFacility['trust']>(['unclaimed', 'unconfirmed', 'confirmed']);

// SEARCH-03 (2026-10-07) : le matcher de recherche. Une recherche tapée par un humain
// doit tolérer l'accent (`marche` → « Marché ») et exiger le MOT ENTIER, pas la
// sous-chaîne. `ilike '%pain%'` remontait `painter`/`paint`/`copain` quand on cherchait
// « pain » — un faux positif mesuré en prod (29 résultats pour 5 vrais). On plie donc les
// accents (translate) puis on exige chaque mot de la requête comme mot entier, pluriel
// s/x toléré. Les jetons proviennent d'un split sur `[^a-z0-9]+` : seuls `[a-z0-9]`
// survivent, donc AUCUN métacaractère regex n'atteint le motif (pas d'injection).
// Les accents d'ENTRÉE sont pliés côté SQL pour une seule source de vérité.
import { ACCENT_FOLD_FROM, ACCENT_FOLD_TO, foldAccents } from '../domain/text-fold';

export { foldAccents };

/**
 * Turn a raw query into a word-boundary regex, or `null` when it has no searchable
 * token. Tokens are `[a-z0-9]+` only (split on everything else), so no regex
 * metacharacter can reach the pattern — the query cannot inject regex. Each token is
 * matched as a WHOLE word (windows on both sides) with an optional plural `s`/`x`;
 * multiple tokens are ANDed in order. This is what turns `pain` → 5 bakery/shop
 * results instead of the 29 that `ilike '%pain%'` returned (painter, paints, copain).
 */
export function buildWordBoundaryPattern(raw: string): string | null {
  const tokens = foldAccents(raw)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return null;
  // Non-consuming boundaries (lookbehind/lookahead): a CONSUMING boundary would eat the
  // separator and break multi-token queries ("au bon pain"), so the next token then had no
  // delimiter left to anchor on. Postgres `~` (ARE) and JS RegExp both support these.
  return tokens
    .map((t) => `(?<![a-z0-9])${t}[sx]?(?![a-z0-9])`)
    .join('.*');
}

// NOTE: the folded haystack is written INLINE in each query template. A helper returning a
// prebuilt JS string like `translate(...)` would be passed to `sql` as a BOUND PARAMETER,
// so the query compared the literal string "translate(...)" against the pattern instead of
// the column — every search returned 0 rows (caught by the read-path proof, not by tsc or
// the unit suite). The fold-map constants themselves are safe as parameters of `translate`.
// Only the regex `namePattern` is generated per query.

// D-MAP-1 (fondateur 2026-10-07) : la découverte est plafonnée PAR FENÊTRE de viewport.
// Le monde compte 13 744 lieux ; l'ancien `limit 250` absolu n'en montrait que 250 au
// centre d'une vue ville (Lomé : 5 992 réels → 4 %). On relève le plafond à 2 000 par
// fenêtre : une ville entière (5 992) reste bornée à 2 000, mais la carte est peuplée
// dans TOUTE la fenêtre au lieu d'un amas central, et la charge utile reste ≈ 1 Mo.
// Un plafond global (13 744) coûterait ~6,5 Mo par requête sans bénéfice de découverte.
const PUBLIC_FACILITIES_WINDOW_LIMIT = 2000;

const toEntity = (row: Record<string, unknown>): PublicEntity => ({
  id: String(row.id),
  name: String(row.name),
  kind: String(row.kind) === 'individu' ? 'individu' : 'organisation',
  // D-01: `certified` is an INTERNAL milestone and must never be a public claim — the
  // same convention `toFacility` already applies. Anything not publicly claimable reads
  // as `unconfirmed` (an entity was created by someone, unlike a cold-start place).
  trust: PUBLIC_TRUST_STATES.has(String(row.trust_state) as PublicFacility['trust'])
    ? String(row.trust_state) as PublicEntity['trust']
    : 'unconfirmed',
  category: row.category === null || row.category === undefined ? null : String(row.category),
  address: row.address === null || row.address === undefined ? null : String(row.address),
  latitude: row.latitude === null || row.latitude === undefined ? null : Number(row.latitude),
  longitude: row.longitude === null || row.longitude === undefined ? null : Number(row.longitude),
  offerCount: Number(row.offer_count ?? 0),
  minPriceMinor: row.min_price_minor === null || row.min_price_minor === undefined ? null : Number(row.min_price_minor),
  currency: row.currency === null || row.currency === undefined ? null : String(row.currency),
  ...(row.archetype !== undefined ? { archetype: normalizeEntityArchetype(row.archetype) } : {}),
  ...(row.bio !== undefined ? { bio: row.bio === null ? null : String(row.bio) } : {}),
  ...(row.logo_url !== undefined ? { logoUrl: sanitizeExternalUrl(row.logo_url) } : {}),
  ...(row.cover_url !== undefined ? { coverUrl: sanitizeExternalUrl(row.cover_url) } : {}),
  ...(row.social_links !== undefined ? { socialLinks: normalizeSocialLinks(row.social_links) } : {}),
  ...(row.facility_type !== undefined
    ? {
        facilityType: row.facility_type === 'fixe' || row.facility_type === 'mobile' || row.facility_type === 'digital'
          ? (String(row.facility_type) as NonNullable<PublicFacility['facilityType']>)
          : null,
      }
    : {}),
});

const toFacility = (row: Record<string, unknown>): PublicFacility => ({
  id: String(row.id),
  name: String(row.name),
  category: String(row.category ?? 'Local supply'),
  address: row.address ? String(row.address) : null,
  latitude: Number(row.latitude),
  longitude: Number(row.longitude),
  // Internal verification states are never a public trust claim. Before review, the public meaning remains unclaimed.
  trust: PUBLIC_TRUST_STATES.has(String(row.trust_state) as PublicFacility['trust']) ? String(row.trust_state) as PublicFacility['trust'] : 'unclaimed',
  plan: String(row.commercial_plan) as PublicFacility['plan'],
  productCount: Number(row.product_count ?? 0),
  // SEARCH-01 — real entry price of the place's cheapest published offer (discount
  // applied), with its OWN currency. Absent on read paths that don't aggregate it.
  minPriceMinor: row.min_price_minor === null || row.min_price_minor === undefined ? undefined : Number(row.min_price_minor),
  // BRANCHES-PRICE-DISPLAY : l'origine (sans remise) de cette même offre la moins chère.
  // Présente seulement quand le chemin de lecture agrège les prix.
  minPriceOriginalMinor: row.min_price_original_minor === null || row.min_price_original_minor === undefined ? undefined : Number(row.min_price_original_minor),
  priceCurrency: row.price_currency === null || row.price_currency === undefined ? undefined : String(row.price_currency),
  maxDiscountPercent: row.max_discount_percent === null || row.max_discount_percent === undefined ? undefined : Number(row.max_discount_percent),
  // R-E (S-11): the entity behind the place. A place may exist without one (cold-start, S-05).
  entityId: row.entity_id === null || row.entity_id === undefined ? null : String(row.entity_id),
  entityName: row.entity_name === null || row.entity_name === undefined ? null : String(row.entity_name),
  entityKind: row.entity_kind === null || row.entity_kind === undefined ? null : String(row.entity_kind) as PublicFacility['entityKind'],
  // NW-13j: an active sponsored campaign exists when the aggregate row says so.
  sponsored: row.sponsored !== undefined ? Boolean(row.sponsored) : (row.sponsored_campaign_id !== undefined && row.sponsored_campaign_id !== null),
  // S-06: the place's level is the max of its published offers — projected in SQL, absent on
  // read paths that do not compute it (never invented).
  existenceLevel: row.existence_level === null || row.existence_level === undefined ? undefined : Number(row.existence_level) as PublicFacility['existenceLevel'],
  // SEARCH-02 (D-03): the place's freshness is the worst of its published offers — a projection
  // of the same rule as the offer level, absent when the read path doesn't compute it.
  availabilityExpiresAt:
    row.availability_expires_at === null || row.availability_expires_at === undefined
      ? (row.availability_expires_at === undefined ? undefined : null)
      : new Date(String(row.availability_expires_at)).toISOString(),
  availabilityState:
    row.availability_state === undefined
      ? undefined
      : (row.availability_state === null ? null : String(row.availability_state) as PublicFacility['availabilityState']),
  // S4 (Heartwood) — la FORME du lieu, telle que déclarée. `null` = non déclarée (fond de
  // carte, S-05) : jamais inventée. `rayonKm` n'a de sens que pour `mobile`.
  facilityType:
    row.facility_type === null || row.facility_type === undefined
      ? (row.facility_type === undefined ? undefined : null)
      : (row.facility_type === 'fixe' || row.facility_type === 'mobile' || row.facility_type === 'digital'
        ? String(row.facility_type) as NonNullable<PublicFacility['facilityType']>
        : null),
  rayonKm: row.rayon_km === null || row.rayon_km === undefined ? null : Number(row.rayon_km),
  ...(row.website_url !== undefined ? { websiteUrl: sanitizeExternalUrl(row.website_url) } : {}),
  ...(row.entity_bio !== undefined ? { entityBio: row.entity_bio === null ? null : String(row.entity_bio) } : {}),
});

const retryDatabase = async <T>(operation: () => Promise<T>): Promise<T> => {
  let lastError: unknown;
  for (const delay of [0, 800, 1800]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      return await operation();
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Neon database request failed after bounded recovery attempts.');
};

export class AvailabilityPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AvailabilityPolicyError';
  }
}

export class InsufficientCreditsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InsufficientCreditsError';
  }
}

export type QrVerificationPersistenceResult = QrVerificationResult | {
  accepted: false;
  transactionId: string;
  reason: 'NOT_VERIFIED';
};

export class SellerCataloguePolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SellerCataloguePolicyError';
  }
}

/**
 * BRANCHES-IDENTITY — la création recouvrirait un lieu déjà sur la carte. Distinct de
 * `SellerCataloguePolicyError` parce que le client doit pouvoir router vers la
 * REVENDICATION (il lui faut l'id du lieu existant), pas seulement afficher un refus.
 */
export class FacilityShadowError extends Error {
  existingFacilityId: string;
  existingFacilityName: string;
  constructor(existingFacilityId: string, existingFacilityName: string) {
    super(shadowRefusalMessage(existingFacilityName));
    this.name = 'FacilityShadowError';
    this.existingFacilityId = existingFacilityId;
    this.existingFacilityName = existingFacilityName;
  }
}

/** BRANCHES-SLOT — plus de slot libre : il faut en acheter un (D-J). */
export class SlotPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SlotPolicyError';
  }
}

/**
 * BRANCHES-DELETE — la suppression de compte est refusée tant qu'une transaction est
 * ouverte. Le motif nomme le fait (nombre de transactions) pour que le client puisse
 * agir (terminer ou laisser expirer), pas seulement afficher un refus.
 */
export class AccountDeletionPolicyError extends Error {
  openTransactions: number;
  constructor(openTransactions: number) {
    super(
      openTransactions > 0
        ? `Vous avez ${openTransactions} transaction${openTransactions > 1 ? 's' : ''} en cours. Terminez-la (ou laissez-la expirer) avant de supprimer votre compte.`
        : 'La suppression du compte a été refusée.',
    );
    this.name = 'AccountDeletionPolicyError';
    this.openTransactions = openTransactions;
  }
}

export class BuyerSearchPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BuyerSearchPolicyError';
  }
}

export class PurchaseIntentPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PurchaseIntentPolicyError';
  }
}

export interface PurchaseIntentPersistenceResult {
  intentId: string;
  responseId: string;
  transactionId: string;
  buyerAccountId: string;
  state: string;
  qrToken: string | null;
  qrExpiresAt: string | null;
}

export type AvailabilityResponseStatus = 'available' | 'partial' | 'unavailable';

export interface AvailabilityResponsePersistenceResult {
  responseId: string;
  requestId: string;
  facilityId: string;
  productId: string;
  status: AvailabilityResponseStatus;
  quantityAvailable: number | null;
  priceMinor: number | null;
  observedAt: string;
}

export interface QrTokenIssuePersistenceResult {
  transactionId: string;
  token: string;
  expiresAt: string;
}

export type WalletSpendKind = Extract<WalletEntryKind, 'slot_spend' | 'facility_pro_spend' | 'ad_spend' | 'bonus_spend' | 'buyer_pro_spend'>;

export interface WalletSpendPersistenceResult {
  ledgerEntryId: string;
  walletId: string;
  kind: WalletSpendKind;
  amountMinor: number;
  status: 'confirmed';
  facilityId: string;
}

export interface WalletRechargePersistenceResult {
  rechargeId: string;
  accountId: string;
  amountMinor: number;
  currency: string;
  status: 'pending';
  providerTransactionId: string;
  checkoutUrl: string;
  purpose: 'wallet' | 'pack';
  packCredits: number | null;
}

export interface BulkPackCatalogItem {
  id: string;
  credits: number;
  priceMinor: number;
  billingCurrency: string;
}

export interface FacilityProActivationPersistenceResult {
  facilityId: string;
  entitlementId: string;
  endsAt: string;
  spendLedgerEntryId: string;
}

export interface FacilityBonusPersistenceResult {
  ledgerEntryId: string;
  walletId: string;
  kind: 'bonus_grant';
  amountMinor: number;
  status: 'confirmed';
  facilityId: string;
}

export interface FacilityBonusStatus {
  facilityId: string;
  unlockType: 'pro_test_credit_20_usd';
  distinctBuyerCount: number;
  requiredCount: number;
  status: 'locked' | 'eligible' | 'granted';
  amountMinor: number;
  trustState: 'unclaimed' | 'verification_draft' | 'verification_submitted' | 'admin_review' | 'certified' | 'unconfirmed' | 'confirmed' | 'rejected' | 'suspended';
  qualifyingSales: number;
  bonusUnlockedAt: string | null;
}

export interface SellerFacilityAnalytics {
  facilityId: string;
  facilityName: string;
  requests: number;
  responsesAvailable: number;
  transactionsStarted: number;
  qrScansVerified: number;
  transactionsClosed: number;
  grossRevenueMinor: number;
  billingCurrency: string;
  scanToVerifyAvgMs: number | null;
}

export interface TransactionTransitionPersistenceResult {
  accepted: true;
  transactionId: string;
  from: TransactionState;
  to: TransactionState;
  actorRole: 'buyer' | 'seller';
}

export interface TransactionRatingPersistenceResult {
  ratingId: string;
  transactionId: string;
  score: number;
  note: string | null;
  state: 'rated';
}

export type ExternalPaymentMethod = 'cash' | 'mobile_money';

export interface ExternalPaymentDeclarationPersistenceResult {
  declarationId: string;
  transactionId: string;
  method: ExternalPaymentMethod;
  buyerAccountId: string;
}

export interface ExternalPaymentConfirmationPersistenceResult {
  declarationId: string;
  transactionId: string;
  buyerAccountId: string;
  sellerAccountId: string;
  state: 'payment_confirmed';
}

export class AvailabilityResponsePolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AvailabilityResponsePolicyError';
  }
}

export class SellerAuthorizationPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SellerAuthorizationPolicyError';
  }
}



export interface PublicFacilityImportInput {
  authUserId: string;
  provider: 'openstreetmap';
  attribution: string;
  sourceRef: string;
  name: string;
  category: string | null;
  latitude: number;
  longitude: number;
  address: string | null;
  correlationId: string;
  // POP-1a: intake tier (place-intake.ts) recorded into raw_metadata. Optional so
  // historical callers behave exactly as before; admission rules live in http.ts.
  intakeTier?: string;
}

export interface PublicFacilityImportResult {
  runId: string;
  facilityId: string;
  sourceRef: string;
  created: boolean;
  trust: 'unclaimed';
}

export interface OperatorRunSummary {
  id: string;
  operation: string;
  provider: string | null;
  outcome: string;
  resultCount: number;
  errorClass: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface ClaimDraftResult {
  requestId: string;
  facilityId: string;
  state: 'draft' | 'submitted' | 'admin_review' | 'needs_more_evidence';
  version: number;
  created: boolean;
}

// DEC-V2-30 claim-by-OSM-reference: a place known ONLY from the map tiles has no row, so
// createClaimDraft cannot be reached. This input carries the tile facts and NOTHING that the
// server derives itself — there is deliberately no sourceRef field.
export interface ClaimByOsmRefInput {
  authUserId: string;
  osmType: 'node' | 'way' | 'relation';
  osmId: number;
  name: string;
  category: string | null;
  address: string | null;
  latitude: number;
  longitude: number;
  intakeTier: 'pilot' | 'world' | 'quarantine';
}

export interface ClaimByOsmRefResult extends ClaimDraftResult {
  /** true when this call created the facility row (materialised at claim, never before). */
  materialized: boolean;
}

export interface ClaimSubmitInput {
  authUserId: string;
  requestId: string;
  version: number;
  evidence: ClaimEvidenceItem[];
  correlationId: string;
}

export interface ClaimSubmitResult {
  requestId: string;
  facilityId: string;
  state: 'submitted';
  facilityTrust: 'verification_submitted';
  version: number;
  evidenceCount: number;
  created: boolean;
}

export type ReviewOutcome = 'certified' | 'rejected' | 'needs_more_evidence';

export interface ReviewQueueItem {
  requestId: string;
  facilityId: string;
  facilityName: string;
  facilityTrust: string;
  latitude: number;
  longitude: number;
  state: string;
  version: number;
  createdAt: string;
  submittedAt: string | null;
  evidenceCount: number;
  evidenceKinds: string[];
  zone?: string | null;
  isSellerKyc?: boolean;
  submittedPhone?: string | null;
  submittedNote?: string | null;
  evidenceItems?: Array<{ index: number; evidenceKind: string }>;
}

export interface ReviewClaimResult {
  requestId: string;
  facilityId: string;
  outcome: ReviewOutcome;
  state: ReviewOutcome;
  facilityTrust: 'unconfirmed' | 'confirmed' | 'rejected' | 'verification_draft';
  version: number;
}
export interface AccountContextResult {
  accountId: string;
  roles: Array<'buyer' | 'seller' | 'admin' | 'operator' | 'reviewer'>;
  onboardingState: string;
  suspended: boolean;
  facilityCount: number;
  // Ids of the facilities owned by this account (rule 7 Evergreen pin ring).
  // Owned data only — no product, stock or revenue detail leaves the server.
  ownedFacilityIds: string[];
  capabilities: {
    sellerWorkspace: boolean;
    operatorTools: boolean;
    reviewerWorkspace: boolean;
    adminTools: boolean;
  };
  // S3-a : numéro DÉCLARÉ (+228XXXXXXXX) ou null. Jamais « vérifié » — confiance déclarée.
  phoneDeclared: string | null;
}

export type ManagedStaffRole = 'operator' | 'reviewer';

export interface RoleManagementAccount {
  accountId: string;
  authUserId: string;
  email: string | null;
  name: string | null;
  roles: Array<'buyer' | 'seller' | 'admin' | 'operator' | 'reviewer'>;
  onboardingState: string;
  suspended: boolean;
  facilityCount: number;
  grantedPermissions: OmniPermission[];
  revokedPermissions: OmniPermission[];
  effectivePermissions: OmniPermission[];
  permissionsStorageReady: boolean;
}

export interface RoleManagementResult {
  accountId: string;
  role: ManagedStaffRole;
  status: 'active' | 'revoked';
}

export interface AccountPermissionsResult {
  accountId: string;
  grantedPermissions: OmniPermission[];
  revokedPermissions: OmniPermission[];
  effectivePermissions: OmniPermission[];
}

export type FacilityOperationalState = 'ouvert' | 'ferme' | 'temporairement_indisponible';

export const FACILITY_OPERATIONAL_STATES: readonly FacilityOperationalState[] = ['ouvert', 'ferme', 'temporairement_indisponible'];

export interface AdminConsoleResult {
  authorized: boolean;
  pendingClaims: number;
  pendingActivations: number;
  operatorRuns: number;
  auditEventsToday: number;
  // TF-5 — signalements d'offre en attente (maquette `admin-console`).
  pendingReports: number;
}

export interface FacilityOperationalStateResult {
  facilityId: string;
  operationalState: FacilityOperationalState;
}

export interface SalesCounterCorrectionResult {
  facilityId: string;
  qualifyingSales: number;
  previousQualifyingSales: number;
}

export interface AdminAuditEvent {
  id: string;
  eventType: string;
  entityType: string;
  entityId: string;
  actorAccountId: string | null;
  reason: string | null;
  createdAt: string;
  facilityName: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface AdminAuditListResult {
  authorized: boolean;
  events: AdminAuditEvent[];
}

export interface SellerActivationCandidate {
  accountId: string;
  authUserId: string;
  onboardingState: string;
  facilityCount: number;
  createdAt: string;
  suspended: boolean;
}
export interface SellerActivationResult {
  accountId: string;
  onboardingState: 'seller_ready';
  activated: true;
}
export interface SellerAccountSuspensionResult {
  accountId: string;
  suspended: boolean;
}

export interface NotificationSummary {
  id: string;
  eventType: string;
  entityType: string;
  entityId: string;
  state: string;
  createdAt: string;
  seenAt: string | null;
}
export interface WebPushSubscriptionInput {
  authUserId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string | null;
}
export interface WebPushSubscriptionResult {
  subscriptionId: string;
  state: 'granted';
  created: boolean;
}
export interface WebPushSubscriptionRevokeResult {
  revoked: true;
  endpoint: string;
}

export class TransactionPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransactionPolicyError';
  }
}

export class WalletPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WalletPolicyError';
  }
}

export const toProduct = (row: Record<string, unknown>): PublicProduct => {
  const priceMinor = Number(row.price_minor ?? 0);
  const discountValueMinor = row.discount_value === null || row.discount_value === undefined ? 0 : Number(row.discount_value);
  const percentage = row.discount_kind === 'percentage' ? Math.round(discountValueMinor) : 0;
  const discountAmount = percentage > 0 ? Math.floor((priceMinor * percentage) / 100) : 0;
  const prixReduit = Math.max(0, priceMinor - discountAmount);
  // S-06/S-32 are derived from the raw facts the query supplies. A surface that does not
  // select them (legacy read paths) simply omits the fields rather than inventing a value.
  const hasExistenceFacts = row.publication_state !== undefined;
  const hasEntity = row.has_entity === true || row.entity_id !== null && row.entity_id !== undefined;
  const reputationCount = row.reputation_count === null || row.reputation_count === undefined ? 0 : Number(row.reputation_count);
  const reputationSum = row.reputation_sum === null || row.reputation_sum === undefined ? null : Number(row.reputation_sum);
  return {
    id: String(row.id),
    facilityId: String(row.facility_id),
    name: String(row.name),
    description: row.description ? String(row.description) : null,
    category: row.category ? String(row.category) : null,
    unit: String(row.unit ?? 'unit'),
    couponLabel: row.coupon_label ? String(row.coupon_label) : null,
    currency: String(row.currency ?? 'XOF'),
    stockLoueOmni: row.quantity_allocated_omni === null || row.quantity_allocated_omni === undefined ? 0 : Math.max(0, Number(row.quantity_allocated_omni) - Number(row.quantity_reserved_omni ?? 0)),
    prixOriginal: priceMinor,
    prixReduit,
    pourcentageReduction: percentage,
    positionKind: (['fixe', 'mobile', 'immaterielle'].includes(String(row.position_kind)) ? String(row.position_kind) : null) as PublicProduct['positionKind'],
    uniquenessKind: (['renouvelable', 'piece_unique'].includes(String(row.uniqueness_kind)) ? String(row.uniqueness_kind) : null) as PublicProduct['uniquenessKind'],
    handoverKind: (['retrait', 'livraison', 'immateriel'].includes(String(row.handover_kind)) ? String(row.handover_kind) : null) as PublicProduct['handoverKind'],
    priceKind: (['fixe', 'negociable'].includes(String(row.price_kind)) ? String(row.price_kind) : null) as PublicProduct['priceKind'],
    conditionKind: (['neuf', 'occasion'].includes(String(row.condition_kind)) ? String(row.condition_kind) : null) as PublicProduct['conditionKind'],
    media: normalizeProductMedia(row.media),
    ...(row.availability_state !== undefined
      ? {
          availabilityState: (['en_stock', 'verifie', 'a_valider', 'bientot'].includes(String(row.availability_state))
            ? String(row.availability_state)
            : 'a_valider') as PublicProduct['availabilityState'],
          availabilityExpiresAt:
            row.availability_expires_at === null || row.availability_expires_at === undefined
              ? null
              : new Date(String(row.availability_expires_at)).toISOString(),
        }
      : {}),
    ...(hasExistenceFacts
      ? {
          existence: existenceFor({
            publicationState: row.publication_state === null || row.publication_state === undefined ? null : String(row.publication_state),
            hasEntity,
            availabilityState: row.availability_state === null || row.availability_state === undefined ? null : String(row.availability_state),
            availabilityExpiresAt: (row.availability_expires_at as string | Date | null) ?? null,
            quantityAllocated: Number(row.quantity_allocated_omni ?? 0),
            quantityReserved: Number(row.quantity_reserved_omni ?? 0),
            uniquenessKind: row.uniqueness_kind === null || row.uniqueness_kind === undefined ? null : String(row.uniqueness_kind),
          }),
          integrity: computeIntegrity({
            media: row.media,
            priceMinor,
            description: row.description ? String(row.description) : null,
            duplicate: row.is_duplicate === true,
          }),
          reputation: computeReputation(reputationCount, reputationSum),
        }
      : {}),
  };
};

const OFFER_POSITION_KINDS = ['fixe', 'mobile', 'immaterielle'] as const;
const OFFER_UNIQUENESS_KINDS = ['renouvelable', 'piece_unique'] as const;
const OFFER_HANDOVER_KINDS = ['retrait', 'livraison', 'immateriel'] as const;
const OFFER_PRICE_KINDS = ['fixe', 'negociable'] as const;
const OFFER_CONDITION_KINDS = ['neuf', 'occasion'] as const;

/**
 * S-01 — normalise an offer's characteristics. `null` means "not declared yet" and is allowed
 * (the columns are nullable by design); any *present* value must be one of the allowed ones.
 * A wrong value throws rather than silently writing a value the DB CHECK would reject later.
 */
function normalizeOfferCharacteristics(input: {
  positionKind?: string | null;
  uniquenessKind?: string | null;
  handoverKind?: string | null;
  priceKind?: string | null;
  conditionKind?: string | null;
}): {
  positionKind: string | null;
  uniquenessKind: string | null;
  handoverKind: string | null;
  priceKind: string | null;
  conditionKind: string | null;
} {
  const pick = (value: string | null | undefined, allowed: readonly string[]): string | null => {
    if (value === null || value === undefined || value === '') return null;
    if (!allowed.includes(value)) throw new SellerCataloguePolicyError('INVALID_INPUT');
    return value;
  };
  return {
    positionKind: pick(input.positionKind, OFFER_POSITION_KINDS),
    uniquenessKind: pick(input.uniquenessKind, OFFER_UNIQUENESS_KINDS),
    handoverKind: pick(input.handoverKind, OFFER_HANDOVER_KINDS),
    priceKind: pick(input.priceKind, OFFER_PRICE_KINDS),
    conditionKind: pick(input.conditionKind, OFFER_CONDITION_KINDS),
  };
}

/**
 * La nature EXISTANTE d'une offre, bornée à son propriétaire.
 *
 * Sert à appliquer l'invariant de pièce unique quand l'appelant ne fournit pas la
 * caractéristique (édition partielle) : sans cette lecture, un PATCH contournerait l'invariant et
 * écraserait la nature de l'offre. Un appelant non-propriétaire obtient `null` — il n'apprend rien.
 */
async function readProductUniquenessKind(sql: ReturnType<typeof neon>, authUserId: string, productId: string): Promise<string | null> {
  const rows = await retryDatabase(() => sql`
    select p.uniqueness_kind
    from v2_products p
    join v2_facilities f on f.id = p.facility_id
    join v2_accounts a on a.id = f.account_id
    where p.id = ${productId}::uuid and a.auth_user_id = ${authUserId} and a.suspended_at is null
    limit 1
  `);
  const row = (rows as Record<string, unknown>[])[0];
  if (!row) return null;
  return row.uniqueness_kind === null || row.uniqueness_kind === undefined ? null : String(row.uniqueness_kind);
}

/**
 * Le prix AFFICHÉ d'une offre — celui que l'acheteur voit, remise Omni appliquée. C'est la
 * référence de la négociation : « moins cher que ce qui est affiché ». Doit rester aligné sur la
 * projection publique (`toProduct`) et sur la garde SQL `price_rule` du dépôt.
 */
function listedPriceMinor(row: Record<string, unknown>): number {
  const priceMinor = Number(row.price_minor ?? 0);
  const kind = row.discount_kind === null || row.discount_kind === undefined ? null : String(row.discount_kind);
  const value = Number(row.discount_value ?? 0);
  if (kind === 'percentage') return priceMinor - Math.floor((priceMinor * value) / 100);
  if (kind === 'fixed') return Math.max(0, priceMinor - value);
  return priceMinor;
}

function createLiveTrunkRepository(sql: ReturnType<typeof neon>) {
  return {
    async getAccountContext(input: { authUserId: string }): Promise<AccountContextResult | null> {
      // S-31 — self-heal a stale onboarding cache. Holding an ASSIGNED slot IS the seller
      // capability (it is what `createSellerProductDraft`/`transitionSellerProduct`/
      // `setSellerFacilityOperationalState` join on), so `onboarding_state` must never sit
      // below `seller_ready` while a slot is assigned. This repairs accounts desynced by
      // legacy paths that created the facility before `account_promoted` existed (BRANCHES-
      // IDENTITY): their seller workspace opened, but offer creation refused
      // FORBIDDEN_OR_SLOT_REQUIRED with no visible cause. Idempotent: it touches only rows
      // that are already inconsistent, so a normal load is a 0-row no-op.
      await retryDatabase(() => sql`
        update v2_accounts a
        set onboarding_state = 'seller_ready', updated_at = now()
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
          and a.onboarding_state in ('new', 'buyer_ready')
          and exists (
            select 1 from v2_facility_slots fs
            where fs.account_id = a.id and fs.status = 'assigned'
          )
      `).catch(() => [] as unknown[]);
      const rows = await retryDatabase(() => sql`
        select a.id, a.onboarding_state, a.suspended_at, a.phone_declared,
          count(distinct f.id)::int as facility_count,
          coalesce(array_agg(distinct f.id) filter (where f.id is not null), '{}') as facility_ids,
          coalesce(array_agg(distinct ar.role) filter (where ar.role is not null and ar.status = 'active'), '{}') as roles,
          exists (
            select 1 from v2_facility_slots fs
            where fs.account_id = a.id and fs.status = 'assigned'
          ) as has_seller_slot
        from v2_accounts a
        left join v2_account_roles ar on ar.account_id = a.id and ar.status = 'active'
        left join v2_facilities f on f.account_id = a.id
        where a.auth_user_id = ${input.authUserId}
          and a.deleted_at is null
        group by a.id, a.onboarding_state, a.suspended_at, a.phone_declared
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) return null;
      const roles = Array.isArray(row.roles) ? row.roles.map(String).filter((role): role is AccountContextResult['roles'][number] => ['buyer', 'seller', 'admin', 'operator', 'reviewer'].includes(role)) : [];
      const suspended = row.suspended_at !== null;
      return {
        accountId: String(row.id),
        roles,
        onboardingState: String(row.onboarding_state),
        suspended,
        facilityCount: Number(row.facility_count ?? 0),
        ownedFacilityIds: Array.isArray(row.facility_ids) ? row.facility_ids.map(String) : [],
        capabilities: {
          sellerWorkspace: !suspended && (String(row.onboarding_state) === 'seller_ready' || row.has_seller_slot === true),
          operatorTools: !suspended && roles.includes('operator'),
          reviewerWorkspace: !suspended && roles.includes('reviewer'),
          adminTools: !suspended && roles.includes('admin'),
        },
        phoneDeclared: row.phone_declared === null || row.phone_declared === undefined ? null : String(row.phone_declared),
      };
    },

    /**
     * S3-a — déclaration d'un numéro Togo (+228XXXXXXXX). CONFIANCE DÉCLARÉE, jamais vérifiée :
     * aucun code n'est envoyé, aucun retour WhatsApp n'est attendu (S3-0 = A + B, contrat
     * `omni-heartwood-s3-phone-free-contract-2026-10-07.md`). Un numéro invalide est REJETÉ
     * (jamais stocké) ; `null` efface la déclaration. La contrainte SQL est la garde en profondeur.
     */
    async setDeclaredPhone(input: { authUserId: string; phone: string | null }): Promise<{ phoneDeclared: string | null } | null> {
      const normalized = input.phone === null || input.phone.trim() === '' ? null : normalizeTogoPhone(input.phone);
      if (input.phone !== null && input.phone.trim() !== '' && normalized === null) {
        throw new SellerCataloguePolicyError('INVALID_PHONE');
      }
      const rows = await retryDatabase(() => sql`
        insert into v2_accounts (auth_user_id, onboarding_state, phone_declared, phone_declared_at)
        values (
          ${input.authUserId},
          'new',
          ${normalized},
          case when ${normalized}::text is null then null else now() end
        )
        on conflict (auth_user_id) do update
          set phone_declared = excluded.phone_declared,
              phone_declared_at = excluded.phone_declared_at,
              updated_at = now()
        returning phone_declared
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) return null;
      return { phoneDeclared: row.phone_declared === null ? null : String(row.phone_declared) };
    },
    async deleteAccount(input: { authUserId: string; reason?: string | null }): Promise<{ accountId: string; facilitiesDetached: number; offersArchived: number }> {
      const reason = input.reason?.trim() ? input.reason.trim().slice(0, 280) : null;
      const rows = await retryDatabase(() => sql`
        with actor as (
          select a.id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
            and a.deleted_at is null
          limit 1
        ),
        mine as (
          select f.id
          from v2_facilities f
          join actor a on a.id = f.account_id
        ),
        -- BRANCHES-DELETE : une transaction ouverte bloque la suppression. On compte les
        -- états NON TERMINAUX (mêmes bornes que listOpenTransactions : closed/expired sortent).
        open_txn as (
          select count(distinct s.transaction_id)::int as n
          from v2_transaction_snapshots s
          join v2_transaction_members m on m.transaction_id = s.transaction_id
          join actor a on a.id = m.account_id
          where coalesce((
            select e.state
            from v2_transaction_events e
            where e.transaction_id = s.transaction_id
            order by e.created_at desc, e.state_rank desc
            limit 1
          ), 'intent_created') not in ('closed', 'expired')
        ),
        -- Le refus est un GATE : aucun des CTE destructifs ne s'exécute quand une
        -- transaction est ouverte. Sans ce gate, ils s'exécuteraient tous et le CTE
        -- marked seul resterait vide (les CTE de données modifient la base indépendamment).
        gate as (
          select 1 as ok where (select n from open_txn) = 0
        ),
        archived as (
          update v2_products p
          set publication_state = 'archived', updated_at = now()
          where p.facility_id in (select id from mine)
            and p.publication_state <> 'archived'
            and exists (select 1 from gate)
          returning p.id
        ),
        detached as (
          update v2_facilities f
          set account_id = null,
              entity_id = null,
              trust_state = 'unclaimed',
              commercial_plan = 'free',
              contact_phone = null,
              contact_whatsapp = null,
              updated_at = now()
          where f.id in (select id from mine)
            and exists (select 1 from gate)
          returning f.id
        ),
        freed_slots as (
          update v2_facility_slots fs
          set status = 'revoked', facility_id = null
          from actor a
          where fs.account_id = a.id and fs.status = 'assigned'
            and exists (select 1 from gate)
          returning fs.id
        ),
        cleared_roles as (
          update v2_account_roles ar
          set status = 'revoked', revoked_at = now()
          from actor a
          where ar.account_id = a.id and ar.status = 'active'
            and exists (select 1 from gate)
          returning ar.id
        ),
        purged as (
          delete from v2_account_favorites fav
          using actor a
          where fav.account_id = a.id
            and exists (select 1 from gate)
          returning fav.id
        ),
        purged_saved as (
          delete from v2_saved_searches ss
          using actor a
          where ss.account_id = a.id
            and exists (select 1 from gate)
          returning ss.id
        ),
        purged_push as (
          delete from v2_web_push_subscriptions ws
          using actor a
          where ws.account_id = a.id
            and exists (select 1 from gate)
          returning ws.id
        ),
        marked as (
          update v2_accounts a
          set deleted_at = now(),
              deletion_reason = ${reason},
              phone_declared = null,
              phone_declared_at = null,
              updated_at = now()
          from actor act
          where a.id = act.id
            and exists (select 1 from gate)
          returning a.id
        ),
        audited as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select marked.id, 'account_deleted', 'account', marked.id::text, gen_random_uuid()::text, ${reason}
          from marked
          returning id
        )
        select
          marked.id as account_id,
          (select count(*)::int from detached) as facilities_detached,
          (select count(*)::int from archived) as offers_archived,
          (select n from open_txn) as open_transactions
        from marked
        left join audited on true
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) {
        // Aucune ligne : soit le compte n'existe pas / est déjà supprimé, soit une
        // transaction est ouverte. On distingue les deux pour un message honnête.
        const probe = await retryDatabase(() => sql`
          select a.id, a.deleted_at,
            (select count(distinct s.transaction_id)::int
             from v2_transaction_snapshots s
             join v2_transaction_members m on m.transaction_id = s.transaction_id
             where m.account_id = a.id
               and coalesce((
                 select e.state from v2_transaction_events e
                 where e.transaction_id = s.transaction_id
                 order by e.created_at desc, e.state_rank desc limit 1
               ), 'intent_created') not in ('closed', 'expired')) as open_txn
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
          limit 1
        `);
        const probeRow = (probe as Record<string, unknown>[])[0];
        if (probeRow && Number(probeRow.open_txn ?? 0) > 0) {
          throw new AccountDeletionPolicyError(Number(probeRow.open_txn));
        }
        throw new SellerCataloguePolicyError('FORBIDDEN_OR_ACCOUNT_UNAVAILABLE');
      }
      return {
        accountId: String(row.account_id),
        facilitiesDetached: Number(row.facilities_detached ?? 0),
        offersArchived: Number(row.offers_archived ?? 0),
      };
    },
    async listRoleManagementAccounts(input: { authUserId: string }): Promise<{ authorized: boolean; accounts: RoleManagementAccount[] }> {
      const rows = await retryDatabase(() => sql`
        with admin as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role = 'admin' AND ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        )
        select candidate.id as account_id, candidate.auth_user_id, candidate.onboarding_state, candidate.suspended_at,
          u.email, u.name,
          count(distinct f.id)::int as facility_count,
          coalesce(array_agg(distinct ar.role) filter (where ar.role is not null and ar.status = 'active'), '{}') as roles
        from admin
        cross join v2_accounts candidate
        left join neon_auth."user" u on u.id::text = candidate.auth_user_id
        left join v2_account_roles ar on ar.account_id = candidate.id
        left join v2_facilities f on f.account_id = candidate.id
        group by candidate.id, candidate.auth_user_id, candidate.onboarding_state, candidate.suspended_at, u.email, u.name
        order by candidate.created_at asc, candidate.id asc
        limit 200
      `);
      const baseAccounts = (rows as Record<string, unknown>[]).map((row) => ({
        accountId: String(row.account_id),
        authUserId: String(row.auth_user_id),
        email: row.email ? String(row.email) : null,
        name: row.name ? String(row.name) : null,
        roles: (Array.isArray(row.roles) ? row.roles.map(String) : []).filter((role): role is RoleManagementAccount['roles'][number] => ['buyer', 'seller', 'admin', 'operator', 'reviewer'].includes(role)),
        onboardingState: String(row.onboarding_state),
        suspended: row.suspended_at !== null,
        facilityCount: Number(row.facility_count ?? 0),
      }));
      const authorized = baseAccounts.length > 0;
      let permissionsStorageReady = true;
      const overrides = new Map<string, { granted: OmniPermission[]; revoked: OmniPermission[] }>();
      if (authorized) {
        try {
          const permRows = await retryDatabase(() => sql`
            select p.account_id, p.granted_permissions, p.revoked_permissions
            from v2_account_permissions p
            where exists (
              select 1 from v2_accounts a
              join v2_account_roles ar on ar.account_id = a.id and ar.role = 'admin' and ar.status = 'active'
              where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
            )
            limit 500
          `);
          for (const row of permRows as Record<string, unknown>[]) {
            if (!Array.isArray(row.granted_permissions) && !Array.isArray(row.revoked_permissions)) continue;
            overrides.set(String(row.account_id), {
              granted: sanitizePermissionList(row.granted_permissions),
              revoked: sanitizePermissionList(row.revoked_permissions),
            });
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const code = (err as { code?: string })?.code;
          if (code === '42P01' || /v2_account_permissions/i.test(msg)) {
            permissionsStorageReady = false;
          } else {
            throw err;
          }
        }
      }
      const accounts: RoleManagementAccount[] = baseAccounts.map((acc) => {
        const entry = overrides.get(acc.accountId);
        const grantedPermissions = entry?.granted ?? [];
        const revokedPermissions = entry?.revoked ?? [];
        return {
          ...acc,
          grantedPermissions,
          revokedPermissions,
          effectivePermissions: computeEffectivePermissions(acc.roles, grantedPermissions, revokedPermissions),
          permissionsStorageReady,
        };
      });
      return { authorized, accounts };
    },
    async setManagedStaffRole(input: { authUserId: string; accountId: string; role: ManagedStaffRole; status: 'active' | 'revoked'; reason: string; correlationId: string }): Promise<RoleManagementResult> {
      if (!['operator', 'reviewer'].includes(input.role) || !['active', 'revoked'].includes(input.status) || input.reason.trim().length < 3 || input.reason.trim().length > 1000) {
        throw new FieldPilotPolicyError('A valid managed role, status and bounded reason are required.');
      }
      const rows = await retryDatabase(() => sql`
        with admin as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role = 'admin' AND ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), target as (
          select a.id, admin.id as admin_id
          from v2_accounts a cross join admin
          where a.id = ${input.accountId}::uuid
            and a.suspended_at is null
        ), upserted as (
          insert into v2_account_roles (account_id, role, status, granted_by_account_id, revoked_at)
          select target.id, ${input.role}, ${input.status}, target.admin_id, case when ${input.status} = 'revoked' then now() else null end
          from target
          on conflict (account_id, role) do update set status = excluded.status, granted_by_account_id = excluded.granted_by_account_id, revoked_at = excluded.revoked_at
          returning account_id, role, status
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select target.admin_id, case when ${input.status} = 'active' then 'staff_role_granted' else 'staff_role_revoked' end, 'account_role', upserted.account_id::text, ${input.correlationId}, ${input.reason.trim()}
          from upserted join target on target.id = upserted.account_id
          returning entity_id
        ), notif as (
          insert into v2_notification_events (recipient_account_id, event_type, entity_type, entity_id, dedupe_key, payload, correlation_id)
          select upserted.account_id,
            case when ${input.status} = 'active' then 'staff_role_granted' else 'staff_role_revoked' end,
            'account_role',
            upserted.account_id::text,
            concat('staff-role:', upserted.account_id::text, ':', upserted.role, ':', upserted.status, ':', ${input.correlationId}),
            jsonb_build_object('role', upserted.role, 'status', upserted.status, 'reason', ${input.reason.trim()}),
            ${input.correlationId}
          from upserted
          on conflict (dedupe_key) do nothing
          returning id
        ), delivery as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select notif.id, 'in_app', 'pending'
          from notif
          on conflict (event_id, channel) do nothing
          returning event_id
        )
        select upserted.account_id, upserted.role, upserted.status
        from upserted join audit on audit.entity_id = upserted.account_id::text
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The Admin session is not authorized or the target account is unavailable.');
      return { accountId: String(row.account_id), role: String(row.role) as ManagedStaffRole, status: String(row.status) as 'active' | 'revoked' };
    },
    async setAccountPermissions(input: {
      authUserId: string;
      accountId: string;
      grantedPermissions: readonly string[];
      revokedPermissions: readonly string[];
      reason: string;
      correlationId: string;
    }): Promise<AccountPermissionsResult> {
      const reason = input.reason.trim();
      if (reason.length < 3 || reason.length > 1000) {
        throw new FieldPilotPolicyError('Un motif de 3 caractères minimum est requis pour modifier les autorisations.');
      }
      if (
        !input.grantedPermissions.every((k) => isValidPermissionKey(k))
        || !input.revokedPermissions.every((k) => isValidPermissionKey(k))
      ) {
        throw new FieldPilotPolicyError('Une ou plusieurs autorisations demandées sont invalides.');
      }
      const granted = sanitizePermissionList(input.grantedPermissions);
      const revokedSet = new Set<OmniPermission>(sanitizePermissionList(input.revokedPermissions));
      const cleanGranted = granted.filter((k) => !revokedSet.has(k));
      const cleanRevoked = [...revokedSet];
      let rows: unknown;
      try {
        rows = await retryDatabase(() => sql`
          with admin as (
            select a.id
            from v2_accounts a
            join v2_account_roles ar on ar.account_id = a.id and ar.role = 'admin' and ar.status = 'active'
            where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
            limit 1
          ), target as (
            select a.id, admin.id as admin_id,
              coalesce((
                select array_agg(distinct ar.role)
                from v2_account_roles ar
                where ar.account_id = a.id and ar.status = 'active'
              ), '{}') as roles
            from v2_accounts a cross join admin
            where a.id = ${input.accountId}::uuid
              and a.suspended_at is null
          ), upserted as (
            insert into v2_account_permissions (account_id, granted_permissions, revoked_permissions, updated_by_account_id, reason, updated_at)
            select target.id, ${cleanGranted}::text[], ${cleanRevoked}::text[], target.admin_id, ${reason}, now()
            from target
            on conflict (account_id) do update set
              granted_permissions = excluded.granted_permissions,
              revoked_permissions = excluded.revoked_permissions,
              updated_by_account_id = excluded.updated_by_account_id,
              reason = excluded.reason,
              updated_at = now()
            returning account_id, granted_permissions, revoked_permissions
          ), audit as (
            insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
            select target.admin_id, 'account_permissions_updated', 'account_permissions', upserted.account_id::text, ${input.correlationId}, ${reason}
            from upserted join target on target.id = upserted.account_id
            returning entity_id
          ), notif as (
            insert into v2_notification_events (recipient_account_id, event_type, entity_type, entity_id, dedupe_key, payload, correlation_id)
            select upserted.account_id,
              'account_permissions_updated',
              'account_permissions',
              upserted.account_id::text,
              concat('account-perms:', upserted.account_id::text, ':', ${input.correlationId}),
              jsonb_build_object('granted', upserted.granted_permissions, 'revoked', upserted.revoked_permissions, 'reason', ${reason}),
              ${input.correlationId}
            from upserted
            on conflict (dedupe_key) do nothing
            returning id
          ), delivery as (
            insert into v2_notification_deliveries (event_id, channel, state)
            select notif.id, 'in_app', 'pending'
            from notif
            on conflict (event_id, channel) do nothing
            returning event_id
          )
          select upserted.account_id, upserted.granted_permissions, upserted.revoked_permissions, target.roles
          from upserted
          join target on target.id = upserted.account_id
          join audit on audit.entity_id = upserted.account_id::text
        `);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const code = (err as { code?: string })?.code;
        if (code === '42P01' || /v2_account_permissions/i.test(msg)) {
          throw new FieldPilotPolicyError('La migration 078_v2_account_permissions.sql doit être appliquée sur Neon avant d’enregistrer des autorisations personnalisées.');
        }
        throw err;
      }
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('La session Admin n’est pas autorisée ou le compte cible est indisponible.');
      const roles = (Array.isArray(row.roles) ? row.roles.map(String) : []).filter((r): r is RoleManagementAccount['roles'][number] => ['buyer', 'seller', 'admin', 'operator', 'reviewer'].includes(r));
      const savedGranted = sanitizePermissionList(row.granted_permissions);
      const savedRevoked = sanitizePermissionList(row.revoked_permissions);
      return {
        accountId: String(row.account_id),
        grantedPermissions: savedGranted,
        revokedPermissions: savedRevoked,
        effectivePermissions: computeEffectivePermissions(roles, savedGranted, savedRevoked),
      };
    },

    async listMyTeamInvites(input: { authUserId: string }): Promise<{ authorized: boolean; invites: MyTeamInvite[] }> {
        const accountRows = await retryDatabase(() => sql`
          select a.id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        `);
        if (!(accountRows as Record<string, unknown>[])[0]) return { authorized: false, invites: [] };
        const rows = await retryDatabase(() => sql`
          select ti.id, ti.team_id, t.name as team_name, t.zone as team_zone, ti.role_in_team, ti.status,
            ti.invited_by_account_id, ti.created_at, ti.accepted_at
          from v2_accounts a
          join neon_auth."user" u on u.id::text = a.auth_user_id
          join v2_team_invites ti on lower(ti.email) = lower(u.email)
          join v2_teams t on t.id = ti.team_id
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
            and ti.status = 'pending'
          order by ti.created_at desc, ti.id
          limit 50
        `);
        return {
          authorized: true,
          invites: (rows as Record<string, unknown>[]).map((row) => ({
            id: String(row.id),
            teamId: String(row.team_id),
            teamName: String(row.team_name),
            teamZone: row.team_zone === null || row.team_zone === undefined ? null : String(row.team_zone),
            roleInTeam: String(row.role_in_team) as 'lead' | 'member',
            status: String(row.status) as 'pending' | 'accepted' | 'revoked',
            invitedByAccountId: row.invited_by_account_id === null || row.invited_by_account_id === undefined ? null : String(row.invited_by_account_id),
            createdAt: String(row.created_at),
            acceptedAt: row.accepted_at === null || row.accepted_at === undefined ? null : String(row.accepted_at),
          })),
        };
      },

      async acceptTeamInvite(input: { authUserId: string; inviteId: string; correlationId: string }): Promise<TeamInviteAcceptResult> {
        const rows = await retryDatabase(() => sql`
          with me as (
            select a.id as account_id, lower(u.email) as my_email
            from v2_accounts a
            join neon_auth."user" u on u.id::text = a.auth_user_id
            where a.auth_user_id = ${input.authUserId}
              and a.suspended_at is null
            limit 1
          ), invite as (
            select ti.id as invite_id, ti.team_id, ti.role_in_team
            from v2_team_invites ti
            join me on lower(ti.email) = me.my_email
            where ti.id = ${input.inviteId}::uuid
              and ti.status = 'pending'
              and not exists (
                select 1 from v2_team_members tm
                join me on me.account_id = tm.account_id
                where tm.team_id = ti.team_id and tm.status = 'active'
              )
            limit 1
          ), membership as (
            insert into v2_team_members (team_id, account_id, role_in_team, status)
            select invite.team_id, me.account_id, invite.role_in_team, 'active'
            from invite cross join me
            on conflict (team_id, account_id) do update set status = 'active', revoked_at = null
            returning id as member_id, team_id
          ), accept as (
            update v2_team_invites ti
            set status = 'accepted', accepted_at = now()
            from invite
            where ti.id = invite.invite_id
            returning ti.id as id, invite.team_id as team_id
          ), audit as (
            insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
            select me.account_id, 'team_invite_accepted', 'team_invite', accept.id::text, ${input.correlationId}, 'Accepted invitation to join team'
            from accept cross join me
            returning entity_id
          )
          select accept.id as id, accept.team_id as team_id, membership.member_id as member_id, invite.role_in_team as role_in_team
          from invite
          join membership on true
          join accept on true
          join audit on audit.entity_id = accept.id::text
        `);
        const row = (rows as Record<string, unknown>[])[0];
        if (!row) throw new FieldPilotPolicyError('The invitation is not available for this account or is no longer pending.');
        return { id: String(row.id), teamId: String(row.team_id), roleInTeam: String(row.role_in_team) as 'lead' | 'member', status: 'accepted', memberId: String(row.member_id) };
      },

      async assignFacilityZone(input: { authUserId: string; facilityId: string; zone: string | null; correlationId: string }): Promise<FacilityZoneAssignment> {
        const zone = input.zone === null ? null : input.zone.trim();
        const rows = await retryDatabase(() => sql`
          with admin as (
            select a.id
            from v2_accounts a
            join v2_account_roles ar on ar.account_id = a.id and ar.role = 'admin' and ar.status = 'active'
            where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
            limit 1
          ), updated as (
            update v2_facilities f
            set zone = ${zone}, updated_at = now()
            from admin
            where f.id = ${input.facilityId}::uuid
            returning f.id, f.zone
          ), audit as (
            insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
            select admin.id, 'facility_zone_assigned', 'facility', updated.id::text, ${input.correlationId}, ${'Assigned zone ' + (zone ?? '∅')}
            from updated cross join admin
            returning entity_id
          )
          select updated.id as facility_id, updated.zone
          from updated
          where exists (select 1 from audit where audit.entity_id = updated.id::text)
        `);
        const row = (rows as Record<string, unknown>[])[0];
        if (!row) throw new FieldPilotPolicyError('The Admin session is not authorized or the facility is unavailable.');
        return { facilityId: String(row.facility_id), zone: row.zone === null || row.zone === undefined ? null : String(row.zone) };
      },

    async listTeams(input: { authUserId: string }): Promise<{ authorized: boolean; data: TeamListResult }> {
      const rows = await retryDatabase(() => sql`
        with admin as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role = 'admin' and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        )
        select
          exists (select 1 from admin) as authorized,
          coalesce((select json_agg(row_to_json(t)) from (
            select t.id, t.name, t.zone, t.description, t.created_by_account_id, t.created_at,
              (select count(*)::int from v2_team_members tm where tm.team_id = t.id and tm.status = 'active') as member_count
            from v2_teams t
            order by t.created_at desc, t.id
            limit 100
          ) t), '[]'::json) as teams,
          coalesce((select json_agg(row_to_json(m)) from (
            select tm.id, tm.team_id, tm.account_id, a.auth_user_id, tm.role_in_team, tm.status, tm.added_by_account_id, tm.created_at, tm.revoked_at
            from v2_team_members tm
            join v2_accounts a on a.id = tm.account_id
            order by tm.created_at desc, tm.id
            limit 200
          ) m), '[]'::json) as members,
          coalesce((select json_agg(row_to_json(i)) from (
            select ti.id, ti.team_id, ti.email, ti.role_in_team, ti.status, ti.invited_by_account_id, ti.created_at, ti.accepted_at, ti.revoked_at
            from v2_team_invites ti
            order by ti.created_at desc, ti.id
            limit 200
          ) i), '[]'::json) as invites
        from admin
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('Team listing is unavailable.');
      const parseArray = (raw: unknown): Record<string, unknown>[] => {
        if (!Array.isArray(raw)) return [];
        return raw as Record<string, unknown>[];
      };
      const teams: Team[] = parseArray(row.teams).map((r) => ({
        id: String(r.id),
        name: String(r.name),
        zone: r.zone === null || r.zone === undefined ? null : String(r.zone),
        description: r.description === null || r.description === undefined ? null : String(r.description),
        createdByAccountId: r.created_by_account_id === null || r.created_by_account_id === undefined ? null : String(r.created_by_account_id),
        createdAt: String(r.created_at),
        memberCount: Number(r.member_count ?? 0),
      }));
      const members: TeamMember[] = parseArray(row.members).map((r) => ({
        id: String(r.id),
        teamId: String(r.team_id),
        accountId: String(r.account_id),
        authUserId: String(r.auth_user_id ?? ''),
        roleInTeam: String(r.role_in_team) as TeamMember['roleInTeam'],
        status: String(r.status) as TeamMember['status'],
        addedByAccountId: r.added_by_account_id === null || r.added_by_account_id === undefined ? null : String(r.added_by_account_id),
        createdAt: String(r.created_at),
        revokedAt: r.revoked_at === null || r.revoked_at === undefined ? null : String(r.revoked_at),
      }));
      const invites: TeamInvite[] = parseArray(row.invites).map((r) => ({
        id: String(r.id),
        teamId: String(r.team_id),
        email: String(r.email),
        roleInTeam: String(r.role_in_team) as TeamInvite['roleInTeam'],
        status: String(r.status) as TeamInvite['status'],
        invitedByAccountId: r.invited_by_account_id === null || r.invited_by_account_id === undefined ? null : String(r.invited_by_account_id),
        createdAt: String(r.created_at),
        acceptedAt: r.accepted_at === null || r.accepted_at === undefined ? null : String(r.accepted_at),
        revokedAt: r.revoked_at === null || r.revoked_at === undefined ? null : String(r.revoked_at),
      }));
      return { authorized: Boolean(row.authorized), data: { teams, members, invites } };
    },

    async createTeam(input: { authUserId: string; name: string; zone?: string | null; description?: string | null; correlationId: string }): Promise<CreateTeamResult> {
      const name = input.name.trim();
      if (name.length < 1 || name.length > 60) throw new FieldPilotPolicyError('A team name between 1 and 60 characters is required.');
      const rows = await retryDatabase(() => sql`
        with admin as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role = 'admin' and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), created as (
          insert into v2_teams (name, zone, description, created_by_account_id)
          select ${name}, ${input.zone?.trim() || null}, ${input.description?.trim() || null}, admin.id
          from admin
          returning id, name, zone, created_by_account_id
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select created.created_by_account_id, 'team_created', 'team', created.id::text, ${input.correlationId}, ${'Created team ' + name}
          from created
          returning entity_id
        )
        select created.id, created.name, created.zone
        from created
        where exists (select 1 from audit where audit.entity_id = created.id::text)
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The Admin session is not authorized to create teams.');
      return { id: String(row.id), name: String(row.name), zone: row.zone === null || row.zone === undefined ? null : String(row.zone) };
    },

    async inviteTeamMember(input: { authUserId: string; teamId: string; email: string; roleInTeam: 'lead' | 'member'; correlationId: string }): Promise<TeamInviteResult> {
      const email = input.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new FieldPilotPolicyError('A valid email is required for the invite.');
      if (input.roleInTeam !== 'lead' && input.roleInTeam !== 'member') throw new FieldPilotPolicyError('roleInTeam must be lead or member.');
      const rows = await retryDatabase(() => sql`
        with admin as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role = 'admin' and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), team as (
          select t.id
          from v2_teams t cross join admin
          where t.id = ${input.teamId}::uuid
            and not exists (select 1 from v2_team_members tm where tm.team_id = t.id and tm.account_id = admin.id)
        ), invite as (
          insert into v2_team_invites (team_id, email, role_in_team, status, invited_by_account_id)
          select team.id, ${email}, ${input.roleInTeam}, 'pending', admin.id
          from team cross join admin
          returning id, team_id, email, role_in_team, status, invited_by_account_id
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select admin.id, 'team_invite_created', 'team_invite', invite.id::text, ${input.correlationId}, ${'Invited ' + email + ' to team ' + input.teamId}
          from invite cross join admin
          returning entity_id
        )
        select invite.id, invite.team_id, invite.email, invite.role_in_team, invite.status
        from invite
        where exists (select 1 from audit where audit.entity_id = invite.id::text)
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The Admin session is not authorized or the team is unavailable.');
      return { id: String(row.id), teamId: String(row.team_id), email: String(row.email), roleInTeam: String(row.role_in_team) as 'lead' | 'member', status: String(row.status) as 'pending' | 'accepted' | 'revoked' };
    },

    async revokeTeamInvite(input: { authUserId: string; invokeId: string; correlationId: string; reason: string }): Promise<{ id: string; status: 'revoked' }> {
      const rows = await retryDatabase(() => sql`
        with admin as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role = 'admin' and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), updated as (
          update v2_team_invites ti
          set status = 'revoked', revoked_at = now()
          where ti.id = ${input.invokeId}::uuid
            and ti.status = 'pending'
            and exists (select 1 from admin)
          returning id, status
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select admin.id, 'team_invite_revoked', 'team_invite', updated.id::text, ${input.correlationId}, ${input.reason.trim()}
          from updated cross join admin
          returning entity_id
        )
        select updated.id, updated.status
        from updated
        where exists (select 1 from audit where audit.entity_id = updated.id::text)
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The Admin session is not authorized or the invite is no longer pending.');
      return { id: String(row.id), status: 'revoked' };
    },

    async setTeamMemberStatus(input: { authUserId: string; teamId: string; accountId: string; roleInTeam: 'lead' | 'member'; status: 'active' | 'revoked'; correlationId: string; reason: string }): Promise<TeamMemberResult> {
      if (input.roleInTeam !== 'lead' && input.roleInTeam !== 'member') throw new FieldPilotPolicyError('roleInTeam must be lead or member.');
      if (input.status !== 'active' && input.status !== 'revoked') throw new FieldPilotPolicyError('status must be active or revoked.');
      if (input.reason.trim().length < 3) throw new FieldPilotPolicyError('A reason at least 3 characters is required.');
      const rows = await retryDatabase(() => sql`
        with admin as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role = 'admin' and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), updated as (
          update v2_team_members tm
          set role_in_team = ${input.roleInTeam}, status = ${input.status},
              revoked_at = case when ${input.status} = 'revoked' then now() else tm.revoked_at end
          where tm.team_id = ${input.teamId}::uuid
            and tm.account_id = ${input.accountId}::uuid
            and exists (select 1 from admin)
          returning id, team_id, account_id, role_in_team, status
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select admin.id, case when ${input.status} = 'active' then 'team_member_active' else 'team_member_revoked' end, 'team_member', updated.id::text, ${input.correlationId}, ${input.reason.trim()}
          from updated cross join admin
          returning entity_id
        )
        select updated.team_id, updated.account_id, updated.role_in_team, updated.status
        from updated
        where exists (select 1 from audit where audit.entity_id = updated.id::text)
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The Admin session is not authorized or the membership is unavailable.');
      return { teamId: String(row.team_id), accountId: String(row.account_id), roleInTeam: String(row.role_in_team) as 'lead' | 'member', status: String(row.status) as 'active' | 'revoked' };
    },

    async getAdminConsole(input: { authUserId: string }): Promise<AdminConsoleResult> {
      const rows = await retryDatabase(() => sql`
        with admin as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role = 'admin' AND ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        )
        select
          (select count(*)::int from admin) as is_admin,
          (select count(*)::int from v2_verification_requests where state in ('submitted', 'admin_review')) as pending_claims,
          (select count(distinct candidate.id)::int
             from v2_accounts candidate
             join v2_facilities f on f.account_id = candidate.id
             left join v2_entities e on e.id = f.entity_id
             where coalesce(e.trust_state, f.trust_state) in ('unconfirmed', 'confirmed', 'certified')
               and candidate.onboarding_state <> 'seller_ready' and candidate.suspended_at is null) as pending_activations,
          (select count(*)::int from v2_discovery_runs where created_at >= now() - interval '7 days') as operator_runs,
          (select count(*)::int from v2_audit_events where created_at >= date_trunc('day', now())) as audit_today,
          (select count(*)::int from v2_offer_reports where state = 'nouveau') as pending_reports
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row || Number(row.is_admin) === 0) return { authorized: false, pendingClaims: 0, pendingActivations: 0, operatorRuns: 0, auditEventsToday: 0, pendingReports: 0 };
      return { authorized: true, pendingClaims: Number(row.pending_claims), pendingActivations: Number(row.pending_activations), operatorRuns: Number(row.operator_runs), auditEventsToday: Number(row.audit_today), pendingReports: Number(row.pending_reports ?? 0) };
    },

    async setFacilityOperationalState(input: { authUserId: string; facilityId: string; state: FacilityOperationalState; reason: string; correlationId: string }): Promise<FacilityOperationalStateResult> {
      if (!FACILITY_OPERATIONAL_STATES.includes(input.state) || input.reason.trim().length < 3 || input.reason.trim().length > 1000) {
        throw new FieldPilotPolicyError('A valid operational state and a bounded reason are required.');
      }
      const rows = await retryDatabase(() => sql`
        with admin as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role = 'admin' AND ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), target as (
          select f.id, admin.id as admin_id
          from v2_facilities f cross join admin
          where f.id = ${input.facilityId}::uuid
        ), updated as (
          update v2_facilities f
          set operational_state = ${input.state}, updated_at = now()
          from target
          where f.id = target.id
          returning f.id, f.operational_state, target.admin_id
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select updated.admin_id, 'facility_operational_state_changed', 'facility', updated.id::text, ${input.correlationId}, ${input.reason.trim()}
          from updated
          returning entity_id
        )
        select updated.id, updated.operational_state
        from updated join audit on audit.entity_id = updated.id::text
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The Admin session is not authorized or the facility is unavailable.');
      return { facilityId: String(row.id), operationalState: String(row.operational_state) as FacilityOperationalState };
    },

    async setSellerFacilityOperationalState(input: { authUserId: string; facilityId: string; state: FacilityOperationalState; correlationId: string }): Promise<FacilityOperationalStateResult> {
      if (!FACILITY_OPERATIONAL_STATES.includes(input.state)) {
        throw new FieldPilotPolicyError('A valid operational state is required.');
      }
      const reason = input.state === 'ouvert' ? 'Ouverture déclarée par le vendeur' : 'Fermeture déclarée par le vendeur';
      const rows = await retryDatabase(() => sql`
        with seller as (
          select a.id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
            and a.onboarding_state = 'seller_ready'
          limit 1
        ), target as (
          select f.id, seller.id as seller_id
          from v2_facilities f cross join seller
          where f.id = ${input.facilityId}::uuid
            and f.account_id = seller.id
        ), updated as (
          update v2_facilities f
          set operational_state = ${input.state}, updated_at = now()
          from target
          where f.id = target.id
          returning f.id, f.operational_state, target.seller_id
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select updated.seller_id, 'facility_operational_state_changed', 'facility', updated.id::text, ${input.correlationId}, ${reason}
          from updated
          returning entity_id
        )
        select updated.id, updated.operational_state
        from updated join audit on audit.entity_id = updated.id::text
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The Seller session is not authorized for this facility or the facility is unavailable.');
      return { facilityId: String(row.id), operationalState: String(row.operational_state) as FacilityOperationalState };
    },

    async correctFacilitySalesCounter(input: { authUserId: string; facilityId: string; qualifyingSales: number; reason: string; correlationId: string }): Promise<SalesCounterCorrectionResult> {
      if (!Number.isInteger(input.qualifyingSales) || input.qualifyingSales < 0 || input.qualifyingSales > 3 || input.reason.trim().length < 3 || input.reason.trim().length > 1000) {
        throw new FieldPilotPolicyError('A counter value between 0 and 3 and a bounded reason are required.');
      }
      // Exceptional bookkeeping only (A6): trust transitions stay system-driven on completed
      // transactions (D-01); this correction never fabricates or revokes trust.
      const rows = await retryDatabase(() => sql`
        with admin as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role = 'admin' AND ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), target as (
          select f.id, f.qualifying_sales as previous_sales, admin.id as admin_id
          from v2_facilities f cross join admin
          where f.id = ${input.facilityId}::uuid
            and f.qualifying_sales <> ${input.qualifyingSales}
        ), updated as (
          update v2_facilities f
          set qualifying_sales = ${input.qualifyingSales}, updated_at = now()
          from target
          where f.id = target.id
          returning f.id, f.qualifying_sales, target.previous_sales, target.admin_id, f.entity_id
        ), entity_updated as (
          -- R-3b : la correction exceptionnelle du compteur doit valoir aussi sur l'entite (S-30).
          update v2_entities e
          set qualifying_sales = updated.qualifying_sales, updated_at = now()
          from updated
          where e.id = updated.entity_id
          returning e.id
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select updated.admin_id, 'facility_sales_counter_corrected', 'facility', updated.id::text, ${input.correlationId}, updated.previous_sales::text || ' -> ' || ${input.qualifyingSales}::text || ' : ' || ${input.reason.trim()}
          from updated
          returning entity_id
        )
        select updated.id, updated.qualifying_sales, updated.previous_sales
        from updated join audit on audit.entity_id = updated.id::text
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The Admin session is not authorized, the facility is unavailable, or the counter already holds that value.');
      return { facilityId: String(row.id), qualifyingSales: Number(row.qualifying_sales), previousQualifyingSales: Number(row.previous_sales) };
    },

    async listAdminAuditEvents(input: { authUserId: string; eventType?: string; limit?: number }): Promise<AdminAuditListResult> {
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        join v2_account_roles ar on ar.account_id = a.id and ar.role = 'admin' AND ar.status = 'active'
        where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
        limit 1
      `);
      if (!(authorizationRows as Record<string, unknown>[])[0]) return { authorized: false, events: [] };
      const limit = Math.min(Math.max(Math.trunc(input.limit ?? 50), 1), 100);
      const eventType = input.eventType?.trim() ?? '';
      const rows = eventType
        ? await retryDatabase(() => sql`
            select e.id, e.event_type, e.entity_type, e.entity_id, e.actor_account_id, e.reason, e.created_at,
              f.name as facility_name, f.latitude, f.longitude
            from v2_audit_events e
            left join v2_facilities f on e.entity_type = 'facility' and f.id::text = e.entity_id
            where e.event_type = ${eventType}
            order by e.created_at desc, e.id desc
            limit ${limit}
          `)
        : await retryDatabase(() => sql`
            select e.id, e.event_type, e.entity_type, e.entity_id, e.actor_account_id, e.reason, e.created_at,
              f.name as facility_name, f.latitude, f.longitude
            from v2_audit_events e
            left join v2_facilities f on e.entity_type = 'facility' and f.id::text = e.entity_id
            order by e.created_at desc, e.id desc
            limit ${limit}
          `);
      return { authorized: true, events: (rows as Record<string, unknown>[]).map((row) => ({ id: String(row.id), eventType: String(row.event_type), entityType: String(row.entity_type), entityId: String(row.entity_id), actorAccountId: row.actor_account_id === null ? null : String(row.actor_account_id), reason: row.reason === null ? null : String(row.reason), createdAt: new Date(String(row.created_at)).toISOString(), facilityName: row.facility_name === null ? null : String(row.facility_name), latitude: row.latitude === null ? null : Number(row.latitude), longitude: row.longitude === null ? null : Number(row.longitude) })) };
    },
    async createSellerFacility(input: {
      authUserId: string;
      name: string;
      facilityType: FacilityType;
      ownerKind: OfferOwnerKind;
      category: string | null;
      description: string | null;
      address: string | null;
      latitude: number | null;
      longitude: number | null;
      rayonKm: number | null;
      contactPhone: string | null;
      contactWhatsapp: string | null;
      idempotencyKey: string;
    }): Promise<CreateSellerFacilityResult> {
      const typeValid = input.facilityType === 'fixe' || input.facilityType === 'mobile' || input.facilityType === 'digital';
      const nameValid = input.name.trim().length > 0 && input.name.trim().length <= 180;
      const keyValid = input.idempotencyKey.trim().length > 0 && input.idempotencyKey.length <= 180;
      const latitudeValid = input.latitude === null || (Number.isFinite(input.latitude) && input.latitude >= -90 && input.latitude <= 90);
      const longitudeValid = input.longitude === null || (Number.isFinite(input.longitude) && input.longitude >= -180 && input.longitude <= 180);
      const rayonValid = input.rayonKm === null || (Number.isFinite(input.rayonKm) && input.rayonKm > 0 && input.rayonKm <= 500);
      const contactValid = (v: string | null) => v === null || (v.trim().length >= 5 && v.trim().length <= 40);
      if (!typeValid || !nameValid || !keyValid || !latitudeValid || !longitudeValid || !rayonValid || !contactValid(input.contactPhone) || !contactValid(input.contactWhatsapp)) {
        throw new SellerCataloguePolicyError('INVALID_INPUT');
      }
      // D-F: a physical facility (fixe/mobile) needs coordinates; a digital facility has no point.
      if (input.facilityType !== 'digital' && (input.latitude === null || input.longitude === null)) {
        throw new SellerCataloguePolicyError('INVALID_INPUT');
      }
      // The discovery radius only applies to mobile facilities.
      if (input.rayonKm !== null && input.facilityType !== 'mobile') {
        throw new SellerCataloguePolicyError('INVALID_INPUT');
      }
      // The universal seller (D-A) can create a facility from an account that is not yet
      // `seller_ready`: creation is the P2→P3 hand-off. A free slot is provisioned if the
      // account has none (D-J Free = 1 free slot per account). A brand-new authenticated user
      // may have NO row yet — signup creates one only when a phone is declared — so we
      // materialise it here at `buyer_ready`, exactly as the claim path does. Without this the
      // first facility a new user creates is refused with a misleading "buy a slot" error.
      // The upsert RETURNING carries the id and suspension: a same-statement re-read of
      // v2_accounts would not see the inserted row (Postgres snapshot).
      await retryDatabase(() => sql`
        with ensured as (
          insert into v2_accounts (auth_user_id, onboarding_state)
          select ${input.authUserId}, 'buyer_ready'
          on conflict (auth_user_id) do update set updated_at = now()
          returning id, suspended_at
        )
        insert into v2_facility_slots (account_id, source)
        select e.id, 'free'
        from ensured e
        where e.suspended_at is null
          and not exists (
            select 1 from v2_facility_slots fs where fs.account_id = e.id and fs.source = 'free'
          )
        on conflict (account_id) where source = 'free' do nothing
      `);
      // BRANCHES-IDENTITY — créer ne doit pas recouvrir un lieu DÉJÀ sur la carte. Le SQL fournit
      // les candidats d'une boîte géographique étroite ; la décision (nom normalisé + rayon) est
      // PURE (`findShadowedPlace`), donc prouvable sans base. Sans coordonnées (digital) il n'y a
      // pas de recouvrement géographique à vérifier.
      if (input.latitude !== null && input.longitude !== null) {
        const box = 0.01; // ≈ 1,1 km : couvre largement le seuil de recouvrement (250 m)
        const candidateRows = await retryDatabase(() => sql`
          select f.id, f.name, f.latitude, f.longitude
          from v2_facilities f
          where f.latitude between ${input.latitude! - box} and ${input.latitude! + box}
            and f.longitude between ${input.longitude! - box} and ${input.longitude! + box}
            and f.trust_state <> 'rejected'
            and not exists (
              select 1 from v2_accounts a
              where a.auth_user_id = ${input.authUserId} and a.id = f.account_id
            )
          limit 200
        `);
        const shadowed = findShadowedPlace(
          (candidateRows as Record<string, unknown>[]).map((r) => ({ id: String(r.id), name: String(r.name), latitude: Number(r.latitude), longitude: Number(r.longitude) })),
          { name: input.name, latitude: input.latitude, longitude: input.longitude },
        );
        if (shadowed) throw new FacilityShadowError(shadowed.id, shadowed.name);
      }
      const rows = await retryDatabase(() => sql`
        with seller as (
          select a.id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ), existing as (
          select f.id as facility_id, fs.id as slot_id, false as created
          from v2_facilities f
          join v2_facility_slots fs on fs.facility_id = f.id and fs.account_id = f.account_id and fs.status = 'assigned'
          join seller s on s.id = f.account_id
          where f.source_kind = 'created' and f.source_name = 'seller' and f.source_ref = ${input.idempotencyKey.trim()}
          limit 1
        ), available_slot as (
          select fs.id, fs.account_id
          from v2_facility_slots fs
          join seller s on s.id = fs.account_id
          where fs.status = 'available'
          order by fs.created_at, fs.id
          limit 1
        ), entity_new as (
          -- R-2/S-25 : toute offre appartient à une ENTITÉ, et la publication exige ce lien.
          -- Un vendeur qui crée une facilité reçoit donc son entité dans la même instruction —
          -- sinon il ne pourrait jamais publier. S-13 : l'identité qui offre EST l'entité.
          insert into v2_entities (account_id, kind, display_name, trust_state, qualifying_sales, commercial_plan)
          select s.account_id, ${input.ownerKind}, ${input.name.trim()}, 'unconfirmed', 0, 'free'
          from available_slot s
          where not exists (
            select 1 from v2_entities e where e.account_id = s.account_id
          )
          returning id, account_id
        ), entity_pick as (
          -- L'entité vient d'un CTE (valeur), jamais d'une relecture de table : une CTE qui écrit
          -- n'est pas visible par les autres CTE de la même instruction. Un compte déjà doté
          -- d'une entité la réutilise — S-13, une identité par compte.
          select e.id from v2_entities e join available_slot s on s.account_id = e.account_id
          union all
          select id from entity_new
        ), inserted as (
          insert into v2_facilities
            (account_id, entity_id, source_kind, source_name, source_ref, name, facility_type, category, description, latitude, longitude, rayon_km, address, contact_phone, contact_whatsapp, trust_state)
          select available_slot.account_id, (select id from entity_pick limit 1), 'created', 'seller', ${input.idempotencyKey.trim()}, ${input.name.trim()}, ${input.facilityType}, ${input.category?.trim() || null}, ${input.description?.trim() || null}, ${input.latitude}, ${input.longitude}, ${input.rayonKm}, ${input.address?.trim() || null}, ${input.contactPhone?.trim() || null}, ${input.contactWhatsapp?.trim() || null}, 'unconfirmed'
          from available_slot
          where not exists (select 1 from existing)
          returning id as facility_id, account_id, name
        ), assigned as (
          update v2_facility_slots fs
          set status = 'assigned', facility_id = inserted.facility_id, assigned_at = now()
          from inserted
          where fs.id = (select id from available_slot)
          returning fs.id as slot_id, fs.facility_id
        ), account_promoted as (
          -- S-31 : créer (ou revendiquer) une entité débloque la publication. Sans cette
          -- promotion, l'offre exige seller_ready que SEULE l'activation admin accordait —
          -- un créateur ne pouvait jamais vendre (le bug rapporté). Même geste que le claim.
          update v2_accounts a
          set onboarding_state = 'seller_ready', updated_at = now()
          from inserted i
          where a.id = i.account_id and a.onboarding_state <> 'seller_ready'
          returning a.id
        )
        select existing.facility_id, existing.slot_id, existing.created
        from existing
        union all
        -- LEFT join : account_promoted est VIDE quand le vendeur est déjà seller_ready
        -- (2ᵉ facilité, multi-emplacement). Un inner join supprimerait la ligne créée et la
        -- fonction renverrait « aucun emplacement » alors que le lieu ET le slot existent.
        select assigned.facility_id, assigned.slot_id, true
        from assigned left join account_promoted on true
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) {
        // Aucune ligne : soit le compte n'a plus de slot libre (D-J → acheter), soit il n'est
        // pas autorisé. On sépare les deux pour que le client puisse agir (message honnête).
        const slotRows = await retryDatabase(() => sql`
          select count(*)::int as available
          from v2_facility_slots fs
          join v2_accounts a on a.id = fs.account_id
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null and fs.status = 'available'
        `);
        const available = Number((slotRows as Record<string, unknown>[])[0]?.available ?? 0);
        if (available === 0) throw new SlotPolicyError('Aucun emplacement disponible : achetez un emplacement pour créer une autre facilité.');
        throw new SellerCataloguePolicyError('FORBIDDEN_OR_SLOT_REQUIRED');
      }
      return { facilityId: String(row.facility_id), slotId: String(row.slot_id), trustState: 'unconfirmed', facilityType: input.facilityType, created: row.created === true };
    },
    async getSellerSlotStanding(input: { authUserId: string }): Promise<{ standing: { freeTotal: number; freeUsed: number; freeAvailable: number; paidTotal: number; paidUsed: number; paidAvailable: number; canCreate: boolean; needsPaidSlot: boolean }; slotPriceMinor: number; billingCurrency: string }> {
      const rows = await retryDatabase(() => sql`
        select fs.source, fs.status
        from v2_facility_slots fs
        join v2_accounts a on a.id = fs.account_id
        where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
      `);
      const facts = (rows as Record<string, unknown>[]).map((r) => ({ source: String(r.source), status: String(r.status) }));
      return {
        standing: slotStanding(facts),
        slotPriceMinor: convertUsdMinorToLocal(OMNI_SLOT_PRICE_USD_MINOR, OMNI_DEFAULT_LOCAL_CURRENCY),
        billingCurrency: OMNI_DEFAULT_LOCAL_CURRENCY,
      };
    },
    async purchaseFacilitySlot(input: { authUserId: string; idempotencyKey: string }): Promise<{ slotId: string | null; walletId: string; amountMinor: number; billingCurrency: string; purchased: boolean }> {
      if (!input.idempotencyKey.trim() || input.idempotencyKey.length > 180) throw new SlotPolicyError('A bounded idempotency key is required to purchase a slot.');
      const priceMinor = convertUsdMinorToLocal(OMNI_SLOT_PRICE_USD_MINOR, OMNI_DEFAULT_LOCAL_CURRENCY);
      const reference = `facility-slot:${input.idempotencyKey.trim()}`;
      const rows = await retryDatabase(() => sql`
        with seller as (
          select a.id as account_id, w.id as wallet_id
          from v2_accounts a
          join v2_wallets w on w.account_id = a.id
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
          limit 1
        ), balance as (
          select coalesce(sum(case when e.kind in ('recharge', 'bonus_grant', 'reversal', 'coupon_credit') then e.amount_minor else -e.amount_minor end), 0)::int as balance_minor
          from v2_wallet_ledger_entries e
          join seller s on s.wallet_id = e.wallet_id
          where e.status = 'confirmed'
        ), existing_spend as (
          select e.wallet_id, e.amount_minor
          from v2_wallet_ledger_entries e
          join seller s on s.wallet_id = e.wallet_id
          where e.kind = 'slot_spend' and e.reference = ${reference}
          limit 1
        ), spend as (
          insert into v2_wallet_ledger_entries (wallet_id, kind, amount_minor, status, reference, created_at, confirmed_at)
          select s.wallet_id, 'slot_spend', ${priceMinor}, 'confirmed', ${reference}, now(), now()
          from seller s cross join balance b
          where b.balance_minor >= ${priceMinor} and not exists (select 1 from existing_spend)
          on conflict (wallet_id, kind, reference) do nothing
          returning wallet_id, amount_minor
        ), slot as (
          -- Le slot est créé UNIQUEMENT par le débit FRAIS. Un rejeu (existing_spend) ne doit
          -- jamais créer un second slot — sinon un retry réseau donnerait deux slots pour un paiement.
          insert into v2_facility_slots (account_id, source, status)
          select s.account_id, 'wallet', 'available'
          from seller s join spend sp on sp.wallet_id = s.wallet_id
          returning id, account_id
        )
        select slot.id as slot_id, s.wallet_id, sp.amount_minor, true as purchased
        from slot cross join seller s cross join spend sp
        union all
        select null as slot_id, es.wallet_id, es.amount_minor, false as purchased
        from existing_spend es
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) {
        const balanceRows = await retryDatabase(() => sql`
          select coalesce(sum(case when e.kind in ('recharge', 'bonus_grant', 'reversal', 'coupon_credit') then e.amount_minor else -e.amount_minor end), 0)::int as balance_minor
          from v2_wallet_ledger_entries e
          join v2_wallets w on w.id = e.wallet_id
          join v2_accounts a on a.id = w.account_id
          where a.auth_user_id = ${input.authUserId} and e.status = 'confirmed'
        `);
        const balance = Number((balanceRows as Record<string, unknown>[])[0]?.balance_minor ?? 0);
        throw new SlotPolicyError(`Solde insuffisant pour acheter un emplacement (${priceMinor} requis, ${Math.max(0, balance)} disponible).`);
      }
      return { slotId: row.slot_id === null || row.slot_id === undefined ? null : String(row.slot_id), walletId: String(row.wallet_id), amountMinor: Number(row.amount_minor), billingCurrency: OMNI_DEFAULT_LOCAL_CURRENCY, purchased: row.purchased === true };
    },
    async updateSellerFacilityContact(input: {
      authUserId: string;
      facilityId: string;
      contactPhone: string | null;
      contactWhatsapp: string | null;
    }): Promise<{ facilityId: string; contactPhone: string | null; contactWhatsapp: string | null }> {
      const contactValid = (v: string | null) => v === null || (v.trim().length >= 5 && v.trim().length <= 40);
      if (!contactValid(input.contactPhone) || !contactValid(input.contactWhatsapp)) {
        throw new SellerCataloguePolicyError('INVALID_INPUT');
      }
      const rows = await retryDatabase(() => sql`
        update v2_facilities f
        set contact_phone = ${input.contactPhone?.trim() || null},
            contact_whatsapp = ${input.contactWhatsapp?.trim() || null}
        from v2_accounts a
        where f.id = ${input.facilityId}::uuid
          and f.account_id = a.id
          and a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        returning f.id as facility_id, f.contact_phone, f.contact_whatsapp
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new SellerCataloguePolicyError('FORBIDDEN_OR_FACILITY_NOT_FOUND');
      return {
        facilityId: String(row.facility_id),
        contactPhone: row.contact_phone === null || row.contact_phone === undefined ? null : String(row.contact_phone),
        contactWhatsapp: row.contact_whatsapp === null || row.contact_whatsapp === undefined ? null : String(row.contact_whatsapp),
      };
    },
    // POINT 6 (2026-10-16) — le vendeur DÉCLARE les moyens de paiement acceptés au point de
    // remise. Avant, la Room proposait deux boutons figés (Mobile Money, cash) : le vendeur
    // n'avait aucun endroit pour dire ce qu'il accepte, l'acheteur ne choisissait rien.
    // Null = non déclaré (l'acheteur voit les deux, repli honnête) ; sinon un sous-ensemble
    // non vide de {cash, mobile_money} — le CHECK de la migration 072 le garantit.
    async updateSellerPaymentMethods(input: {
      authUserId: string;
      facilityId: string;
      methods: string[] | null;
    }): Promise<{ facilityId: string; methods: string[] | null }> {
      const allowed = new Set(['cash', 'mobile_money']);
      const cleaned = input.methods === null
        ? null
        : Array.from(new Set(input.methods.filter((m) => allowed.has(m))));
      if (cleaned !== null && (cleaned.length === 0 || cleaned.length > 2)) {
        throw new SellerCataloguePolicyError('INVALID_INPUT');
      }
      const rows = await retryDatabase(() => sql`
        update v2_facilities f
        set accepted_payment_methods = ${cleaned === null ? null : sql`${cleaned}::text[]`}
        from v2_accounts a
        where f.id = ${input.facilityId}::uuid
          and f.account_id = a.id
          and a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        returning f.id as facility_id, f.accepted_payment_methods
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new SellerCataloguePolicyError('FORBIDDEN_OR_FACILITY_NOT_FOUND');
      return {
        facilityId: String(row.facility_id),
        methods: Array.isArray(row.accepted_payment_methods)
          ? (row.accepted_payment_methods as unknown[]).map((m) => String(m))
          : null,
      };
    },
    // BRANCHES-MOBILE-POSITION — a mobile seller (ambulant) says "je suis ici". The point moves;
    // the declaration is timestamped but NEVER marked verified (S-31): `position_declared_at`
    // records the seller's own claim, `position_verified_at` stays untouched. A `digital`
    // facility has an immaterial origin and no place to move — the write is refused. Out-of-zone
    // coordinates are refused too (the same perimeter that gates routing and import, S-15).
    async declareSellerFacilityPosition(input: {
      authUserId: string;
      facilityId: string;
      latitude: number;
      longitude: number;
    }): Promise<{ facilityId: string; latitude: number; longitude: number; positionDeclaredAt: string; facilityType: FacilityType | null }> {
      if (!Number.isFinite(input.latitude) || input.latitude < -90 || input.latitude > 90 || !Number.isFinite(input.longitude) || input.longitude < -180 || input.longitude > 180) {
        throw new SellerCataloguePolicyError('INVALID_COORDINATES');
      }
      if (!isInsidePilotZone({ latitude: input.latitude, longitude: input.longitude })) {
        throw new SellerCataloguePolicyError('OUT_OF_ZONE');
      }
      const rows = await retryDatabase(() => sql`
        update v2_facilities f
        set latitude = ${input.latitude},
            longitude = ${input.longitude},
            position_declared_at = now(),
            updated_at = now()
        from v2_accounts a
        where f.id = ${input.facilityId}::uuid
          and f.account_id = a.id
          and a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
          and f.facility_type in ('fixe', 'mobile')
        returning f.id as facility_id, f.latitude, f.longitude, f.position_declared_at, f.facility_type
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new SellerCataloguePolicyError('FORBIDDEN_OR_FACILITY_NOT_FOUND');
      return {
        facilityId: String(row.facility_id),
        latitude: Number(row.latitude),
        longitude: Number(row.longitude),
        positionDeclaredAt: String(row.position_declared_at),
        facilityType: (row.facility_type === 'fixe' || row.facility_type === 'mobile' || row.facility_type === 'digital' ? String(row.facility_type) : null) as FacilityType | null,
      };
    },
    async createPublicFacilityImport(input: PublicFacilityImportInput): Promise<PublicFacilityImportResult> {
      if (input.provider !== 'openstreetmap' || !input.sourceRef.trim() || !input.name.trim() || !Number.isFinite(input.latitude) || !Number.isFinite(input.longitude) || input.latitude < -90 || input.latitude > 90 || input.longitude < -180 || input.longitude > 180) {
        throw new FieldPilotPolicyError('The public facility import payload is invalid.');
      }
      const actorRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        join v2_account_roles ar on ar.account_id = a.id
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
          and ar.role = 'operator'
          and ar.status = 'active'
        limit 1
      `);
      const actor = (actorRows as Record<string, unknown>[])[0];
      if (!actor) throw new FieldPilotPolicyError('An active Omni operator role is required for public imports.');

      let sourceRows = await retryDatabase(() => sql`
        select id from v2_public_sources where provider = ${input.provider} limit 1
      `);
      if (!(sourceRows as Record<string, unknown>[])[0]) {
        sourceRows = await retryDatabase(() => sql`
          insert into v2_public_sources (provider, attribution)
          values (${input.provider}, ${input.attribution})
          returning id
        `);
      }
      const source = (sourceRows as Record<string, unknown>[])[0];
      if (!source) throw new FieldPilotPolicyError('The public source could not be prepared.');

      const rows = await retryDatabase(() => sql`
        with existing as (
          select f.id, false as created
          from v2_facilities f
          join v2_facility_source_refs fr on fr.facility_id = f.id
          where fr.source_id = ${String(source.id)}::uuid
            and fr.source_ref = ${input.sourceRef.trim()}
          limit 1
        ), inserted as (
          insert into v2_facilities
            (account_id, source_kind, source_name, source_ref, name, category, latitude, longitude, address, trust_state)
          select null, 'public_import', ${input.provider}, ${input.sourceRef.trim()}, ${input.name.trim()}, ${input.category?.trim() || null}, ${input.latitude}, ${input.longitude}, ${input.address?.trim() || null}, 'unclaimed'
          where not exists (select 1 from existing)
          returning id, true as created
        ), selected as (
          select id, created from inserted
          union all
          select id, created from existing
          limit 1
        ), refreshed as (
          update v2_facilities f
          set name = ${input.name.trim()},
              category = ${input.category?.trim() || null},
              latitude = ${input.latitude},
              longitude = ${input.longitude},
              address = ${input.address?.trim() || null},
              updated_at = now()
          from selected
          where f.id = selected.id
            and f.account_id is null
            and f.source_kind = 'public_import'
            and f.trust_state = 'unclaimed'
          returning f.id
        ), referenced as (
          insert into v2_facility_source_refs (facility_id, source_id, source_ref, raw_metadata)
          select id, ${String(source.id)}::uuid, ${input.sourceRef.trim()}, ${JSON.stringify({ provider: input.provider, name: input.name.trim(), category: input.category?.trim() || null, latitude: input.latitude, longitude: input.longitude, address: input.address?.trim() || null, ...(input.intakeTier ? { intake_tier: input.intakeTier } : {}) })}::jsonb
          from selected
          on conflict (source_id, source_ref) do update set raw_metadata = excluded.raw_metadata, last_seen_at = now()
          returning facility_id
        ), run as (
          insert into v2_operator_runs
            (operator_account_id, operation, provider, west, south, east, north, outcome, result_count, correlation_id, finished_at)
          select ${String(actor.id)}::uuid, 'public_import', ${input.provider}, ${input.longitude}, ${input.latitude}, ${input.longitude}, ${input.latitude}, 'success', 1,
            md5(${String(actor.id)} || ':public_import:' || ${input.provider} || ':' || ${input.sourceRef.trim()})::uuid, now()
          on conflict (correlation_id) do update
            set west = excluded.west,
                south = excluded.south,
                east = excluded.east,
                north = excluded.north,
                outcome = excluded.outcome,
                result_count = excluded.result_count,
                finished_at = excluded.finished_at
          returning id
        )
        select run.id as run_id, selected.id as facility_id, selected.created
        from run cross join selected
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The public facility import did not produce a recoverable result.');
      return { runId: String(row.run_id), facilityId: String(row.facility_id), sourceRef: input.sourceRef.trim(), created: row.created === true, trust: 'unclaimed' };
    },

    async listOperatorRuns(input: { authUserId: string }): Promise<{ authorized: boolean; runs: OperatorRunSummary[] }> {
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        join v2_account_roles ar on ar.account_id = a.id and ar.role in ('operator', 'reviewer') and ar.status = 'active'
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        limit 1
      `);
      if (!(authorizationRows as Record<string, unknown>[])[0]) return { authorized: false, runs: [] };
      const rows = await retryDatabase(() => sql`
        select r.id, r.operation, r.provider, r.outcome, r.result_count, r.error_class, r.started_at, r.finished_at
        from v2_operator_runs r
        join v2_accounts a on a.id = r.operator_account_id
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        order by r.started_at desc, r.id desc
        limit 100
      `);
      return { authorized: true, runs: (rows as Record<string, unknown>[]).map((row) => ({ id: String(row.id), operation: String(row.operation), provider: row.provider === null ? null : String(row.provider), outcome: String(row.outcome), resultCount: Number(row.result_count), errorClass: row.error_class === null ? null : String(row.error_class), startedAt: new Date(String(row.started_at)).toISOString(), finishedAt: row.finished_at === null ? null : new Date(String(row.finished_at)).toISOString() })) };
    },

    async canUploadClaimEvidence(input: { authUserId: string; requestId: string }): Promise<boolean> {
      const rows = await retryDatabase(() => sql`
        select 1
        from v2_verification_requests vr
        join v2_accounts a on a.id = vr.claimant_account_id
        join v2_facilities f on f.id = vr.facility_id
        where vr.id = ${input.requestId}::uuid
          and a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
          and (f.account_id is null or f.account_id = a.id)
          and vr.state in ('draft', 'needs_more_evidence')
        limit 1
      `);
      return Boolean((rows as Record<string, unknown>[])[0]);
    },

    async getClaimEvidenceForViewer(input: { authUserId: string; facilityId: string; requestId: string; index: number }): Promise<{ objectKey: string; evidenceKind: string; contentType: string | null; size: number | null } | null> {
      if (!Number.isInteger(input.index) || input.index < 0 || input.index >= 12) throw new FieldPilotPolicyError('The evidence index is invalid.');
      const rows = await retryDatabase(() => sql`
        select ve.object_key, ve.evidence_kind, null::text as content_type, null::integer as size
        from v2_verification_evidence ve
        join v2_verification_requests vr on vr.id = ve.request_id
        join v2_facilities f on f.id = vr.facility_id
        where ve.request_id = ${input.requestId}::uuid
          and vr.facility_id = ${input.facilityId}::uuid
          and ve.visibility in ('private', 'admin_only')
          and (
            exists (
              select 1 from v2_accounts claimant
              where claimant.id = vr.claimant_account_id
                and claimant.auth_user_id = ${input.authUserId}
                and claimant.suspended_at is null
            )
            or exists (
              select 1 from v2_accounts reviewer
              join v2_account_roles ar on ar.account_id = reviewer.id and ar.role = 'reviewer' and ar.status = 'active'
              where reviewer.auth_user_id = ${input.authUserId}
                and reviewer.suspended_at is null
            )
          )
        order by ve.created_at asc, ve.id asc
        offset ${input.index}
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) return null;
      return { objectKey: String(row.object_key), evidenceKind: String(row.evidence_kind), contentType: row.content_type === null ? null : String(row.content_type), size: row.size === null ? null : Number(row.size) };
    },

    async createClaimDraft(input: { authUserId: string; facilityId: string }): Promise<ClaimDraftResult> {
      const rows = await retryDatabase(() => sql`
        with account as (
          insert into v2_accounts (auth_user_id, onboarding_state)
          values (${input.authUserId}, 'seller_ready')
          on conflict (auth_user_id) do update set updated_at = now()
          returning id
        ), actor as (
          select id from account
          union all
          select id from v2_accounts where auth_user_id = ${input.authUserId} limit 1
        ), facility as (
          select id from v2_facilities
          where id = ${input.facilityId}::uuid
            and account_id is null
            and trust_state in ('unclaimed', 'verification_draft', 'needs_more_evidence')
          limit 1
        ), existing as (
          select vr.id, vr.facility_id, vr.version, false as created
          from v2_verification_requests vr
          join actor on actor.id = vr.claimant_account_id
          where vr.facility_id = ${input.facilityId}::uuid
            and vr.state in ('draft', 'submitted', 'admin_review', 'needs_more_evidence')
          limit 1
        ), inserted as (
          insert into v2_verification_requests (facility_id, claimant_account_id, state, version)
          select facility.id, actor.id, 'draft', 1
          from facility cross join actor
          where not exists (select 1 from existing)
          returning id, facility_id, version, true as created
        ), selected as (
          select id, facility_id, version, created from inserted
          union all
          select id, facility_id, version, created from existing
          limit 1
        ), marked as (
          update v2_facilities f
          set trust_state = 'verification_draft', updated_at = now()
          from selected
          where f.id = selected.facility_id
            and selected.created
          returning f.id
        )
        select selected.id as request_id, selected.facility_id, selected.version, selected.created,
          coalesce((select state from v2_verification_requests where id = selected.id), 'draft') as state
        from selected
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The facility is unavailable for a claim or already claimed by another account.');
      return { requestId: String(row.request_id), facilityId: String(row.facility_id), state: (row.state ? String(row.state) : 'draft') as ClaimDraftResult['state'], version: Number(row.version), created: row.created === true };
    },

    // DEC-V2-30 claim-by-OSM-reference. A place known ONLY from the map tiles has no row, so
    // createClaimDraft cannot be reached. One guarded statement resolves or materialises the
    // facility AND creates the draft: the claim is the moment of materialisation (no OSM call,
    // no backfill, no eager import).
    async createClaimDraftFromOsmRef(input: ClaimByOsmRefInput): Promise<ClaimByOsmRefResult> {
      const osmType = input.osmType;
      const osmId = input.osmId;
      const name = String(input.name ?? '').trim();
      const category = input.category === null || input.category === undefined ? null : String(input.category).trim() || null;
      const address = input.address === null || input.address === undefined ? null : String(input.address).trim() || null;
      const intakeTier = input.intakeTier;
      if (osmType !== 'node' && osmType !== 'way' && osmType !== 'relation') throw new FieldPilotPolicyError('The OpenStreetMap reference type is invalid.');
      if (!Number.isSafeInteger(osmId) || osmId < 1) throw new FieldPilotPolicyError('The OpenStreetMap reference id is invalid.');
      if (name.length < 1 || name.length > 180) throw new FieldPilotPolicyError('The facility name must be 1 to 180 characters.');
      if (!Number.isFinite(input.latitude) || input.latitude < -90 || input.latitude > 90) throw new FieldPilotPolicyError('The facility latitude is invalid.');
      if (!Number.isFinite(input.longitude) || input.longitude < -180 || input.longitude > 180) throw new FieldPilotPolicyError('The facility longitude is invalid.');
      if ((category !== null && category.length > 120) || (address !== null && address.length > 240)) throw new FieldPilotPolicyError('The facility category or address is too long.');
      if (intakeTier !== 'pilot' && intakeTier !== 'world' && intakeTier !== 'quarantine') throw new FieldPilotPolicyError('The intake tier is invalid.');

      // Derived SERVER-side and NEVER accepted from the client: two clients naming the same OSM
      // node differently would otherwise create two rows for one place.
      const sourceRef = `${osmType}/${osmId}`;
      const rawMetadata = JSON.stringify({
        provider: 'openstreetmap',
        name,
        category,
        latitude: input.latitude,
        longitude: input.longitude,
        address,
        intake_tier: intakeTier,
        origin: 'claim-on-sight',
      });

      const rows = await retryDatabase(() => sql`
        with src_existing as (
          select id from v2_public_sources where provider = 'openstreetmap' limit 1
        ), src_inserted as (
          insert into v2_public_sources (provider, attribution)
          select 'openstreetmap', 'OpenStreetMap contributors'
          where not exists (select 1 from src_existing)
          returning id
        ), src as (
          select id from src_existing
          union all
          select id from src_inserted
          limit 1
        ), resolved as (
          select f.id, f.account_id, f.trust_state, false as created
          from v2_facility_source_refs fr
          join v2_facilities f on f.id = fr.facility_id
          join src on src.id = fr.source_id
          where fr.source_ref = ${sourceRef}
          union
          select f.id, f.account_id, f.trust_state, false as created
          from v2_facilities f
          where f.source_name = 'openstreetmap' and f.source_ref = ${sourceRef}
        ), materialized as (
          insert into v2_facilities
            (account_id, source_kind, source_name, source_ref, name, category, latitude, longitude, address, trust_state)
          select null, 'public_import', 'openstreetmap', ${sourceRef}, ${name}, ${category},
            ${input.latitude}, ${input.longitude}, ${address}, 'verification_draft'
          where not exists (select 1 from resolved)
            and exists (select 1 from src)
          returning id, account_id, trust_state, true as created
        ), placed as (
          select id, account_id, trust_state, created from resolved
          union all
          select id, account_id, trust_state, created from materialized
          limit 1
        ), referenced as (
          insert into v2_facility_source_refs (facility_id, source_id, source_ref, raw_metadata)
          select placed.id, src.id, ${sourceRef}, ${rawMetadata}::jsonb
          from placed cross join src
          where placed.created
          on conflict (source_id, source_ref) do nothing
          returning facility_id
        ), account as (
          insert into v2_accounts (auth_user_id, onboarding_state)
          values (${input.authUserId}, 'seller_ready')
          on conflict (auth_user_id) do update set updated_at = now()
          returning id
        ), actor as (
          select id from account
          union all
          select id from v2_accounts where auth_user_id = ${input.authUserId} limit 1
        ), facility as (
          select id from placed
          where account_id is null
            and trust_state in ('unclaimed', 'verification_draft', 'needs_more_evidence')
          limit 1
        ), existing as (
          select vr.id, vr.facility_id, vr.version, false as created
          from v2_verification_requests vr
          join actor on actor.id = vr.claimant_account_id
          join facility on facility.id = vr.facility_id
          where vr.state in ('draft', 'submitted', 'admin_review', 'needs_more_evidence')
          limit 1
        ), inserted as (
          insert into v2_verification_requests (facility_id, claimant_account_id, state, version)
          select facility.id, actor.id, 'draft', 1
          from facility cross join actor
          where not exists (select 1 from existing)
          returning id, facility_id, version, true as created
        ), selected as (
          select id, facility_id, version, created from inserted
          union all
          select id, facility_id, version, created from existing
          limit 1
        ), marked as (
          update v2_facilities f
          set trust_state = 'verification_draft', updated_at = now()
          from selected
          where f.id = selected.facility_id
            and selected.created
          returning f.id
        )
        select selected.id as request_id, selected.facility_id, selected.version, selected.created,
          coalesce((select state from v2_verification_requests where id = selected.id), 'draft') as state,
          coalesce((select created from placed limit 1), false) as materialized
        from selected
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The facility is unavailable for a claim or already claimed by another account.');
      return {
        requestId: String(row.request_id),
        facilityId: String(row.facility_id),
        state: (row.state ? String(row.state) : 'draft') as ClaimDraftResult['state'],
        version: Number(row.version),
        created: row.created === true,
        materialized: row.materialized === true,
      };
    },

    // MV1 X03 — deep-link d'une notification vers sa demande : lecture membre-scopée
    // (demandeur) ou reviewer actif. Un étranger reçoit la même absence qu'un id inconnu.
    async getClaimRequest(input: { authUserId: string; requestId: string }): Promise<{ requestId: string; facilityId: string; state: string; version: number } | null> {
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(input.requestId)) throw new FieldPilotPolicyError('The claim request id is invalid.');
      const rows = await retryDatabase(() => sql`
        with me as (
          select id from v2_accounts where auth_user_id = ${input.authUserId} and suspended_at is null limit 1
        )
        select vr.id, vr.facility_id, vr.state, vr.version
        from v2_verification_requests vr
        where vr.id = ${input.requestId}::uuid
          and (
            vr.claimant_account_id = (select id from me)
            or exists (
              select 1 from v2_account_roles ar
              where ar.account_id = (select id from me)
                and ar.role in ('reviewer', 'admin', 'operator')
                and ar.status = 'active'
            )
          )
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) return null;
      return {
        requestId: String(row.id),
        facilityId: String(row.facility_id),
        state: String(row.state),
        version: Number(row.version),
      };
    },

    async cancelClaim(input: { authUserId: string; requestId: string; version: number; correlationId: string }): Promise<{ requestId: string; facilityId: string; state: 'cancelled'; version: number }> {
      if (!Number.isInteger(input.version) || input.version < 1) throw new FieldPilotPolicyError('The claim version is invalid.');
      const rows = await retryDatabase(() => sql`
        with claimant as (
          select id from v2_accounts where auth_user_id = ${input.authUserId} and suspended_at is null limit 1
        ), candidate as (
          select vr.id, vr.facility_id, vr.version, f.trust_state, claimant.id as claimant_id
          from v2_verification_requests vr
          join claimant on claimant.id = vr.claimant_account_id
          join v2_facilities f on f.id = vr.facility_id
          where vr.id = ${input.requestId}::uuid
            and vr.version = ${input.version}
            and vr.state in ('draft', 'needs_more_evidence')
          limit 1
        ), request_update as (
          update v2_verification_requests vr
          set state = 'cancelled', version = vr.version + 1, updated_at = now()
          from candidate
          where vr.id = candidate.id
          returning vr.id, vr.facility_id, vr.version
        ), facility_update as (
          update v2_facilities f
          set trust_state = 'unclaimed', updated_at = now()
          from candidate join request_update on request_update.facility_id = candidate.facility_id
          where f.id = candidate.facility_id and f.account_id is null and f.source_kind = 'public_import'
          returning f.id
        ), history_insert as (
          insert into v2_facility_status_history (facility_id, prior_state, next_state, actor_account_id, reason, request_id, correlation_id)
          select candidate.facility_id, candidate.trust_state, 'unclaimed', candidate.claimant_id, 'claim_cancelled', candidate.id, ${input.correlationId}
          from candidate join request_update on request_update.facility_id = candidate.facility_id
          where exists (select 1 from facility_update)
          returning request_id
        )
        select request_update.id as request_id, request_update.facility_id, request_update.version
        from request_update join history_insert on history_insert.request_id = request_update.id
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The claim cannot be cancelled from this account or version.');
      return { requestId: String(row.request_id), facilityId: String(row.facility_id), state: 'cancelled', version: Number(row.version) };
    },

    async submitClaimEvidence(input: ClaimSubmitInput): Promise<ClaimSubmitResult> {
      const allowedKinds = new Set(['identity', 'company', 'facility', 'product', 'service', 'location']);
      if (!Number.isInteger(input.version) || input.version < 1 || !Array.isArray(input.evidence) || input.evidence.length < 1 || input.evidence.length > 12 || input.evidence.some((item) => !allowedKinds.has(item.evidenceKind) || typeof item.objectKey !== 'string' || !item.objectKey.startsWith('private://omni/') || item.objectKey.length > 512 || /(?:https?:|data:|\s)/i.test(item.objectKey) || (item.checksum !== null && item.checksum !== undefined && (typeof item.checksum !== 'string' || item.checksum.length > 128)))) {
        throw new FieldPilotPolicyError('Provide one to twelve typed private evidence references; raw files and public URLs are not accepted.');
      }
      if (!hasPrivateBlobConfiguration()) throw new EvidenceStoragePolicyError('Private evidence storage is not configured; the claim remains a resumable draft.');
      const candidateRows = await retryDatabase(() => sql`
        select vr.id
        from v2_verification_requests vr
        join v2_accounts a on a.id = vr.claimant_account_id
        join v2_facilities f on f.id = vr.facility_id
        where vr.id = ${input.requestId}::uuid
          and a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
          and vr.version = ${input.version}
          and vr.state in ('draft', 'needs_more_evidence')
          and f.account_id is null
        limit 1
      `);
      if (!(candidateRows as Record<string, unknown>[])[0]) throw new FieldPilotPolicyError('The claim cannot be submitted from this account or version.');
      const verifiedEvidence = await verifyPrivateEvidenceObjects(input.requestId, input.evidence);
      const evidenceJson = JSON.stringify(verifiedEvidence.map((item) => ({ evidence_kind: item.evidenceKind, object_key: item.objectKey, checksum: item.checksum ?? null })));
      const rows = await retryDatabase(() => sql`
        with claimant as (
          select id from v2_accounts where auth_user_id = ${input.authUserId} and suspended_at is null limit 1
        ), candidate as (
          select vr.id, vr.facility_id, vr.claimant_account_id, vr.version, f.trust_state
          from v2_verification_requests vr
          join claimant on claimant.id = vr.claimant_account_id
          join v2_facilities f on f.id = vr.facility_id
          where vr.id = ${input.requestId}::uuid
            and vr.version = ${input.version}
            and vr.state in ('draft', 'needs_more_evidence')
            and f.account_id is null
          limit 1
        ), evidence_insert as (
          insert into v2_verification_evidence (request_id, evidence_kind, object_key, checksum, visibility)
          select candidate.id, item.evidence_kind, item.object_key, item.checksum, 'private'
          from candidate cross join jsonb_to_recordset(${evidenceJson}::jsonb) as item(evidence_kind text, object_key text, checksum text)
          returning id, request_id
        ), request_update as (
          update v2_verification_requests vr
          set state = 'submitted', version = vr.version + 1, submitted_at = now(), updated_at = now()
          from candidate
          where vr.id = candidate.id and exists (select 1 from evidence_insert)
          returning vr.id, vr.facility_id, vr.version
        ), facility_update as (
          update v2_facilities f
          set trust_state = 'verification_submitted', updated_at = now()
          from candidate join request_update on request_update.facility_id = candidate.facility_id
          where f.id = candidate.facility_id
          returning f.id
        ), history_insert as (
          insert into v2_facility_status_history (facility_id, prior_state, next_state, actor_account_id, reason, request_id, correlation_id)
          select candidate.facility_id, candidate.trust_state, 'verification_submitted', candidate.claimant_account_id, 'claim_submitted', candidate.id, ${input.correlationId}
          from candidate join request_update on request_update.facility_id = candidate.facility_id
          where exists (select 1 from facility_update)
          returning request_id
        ), reviewer_events as (
          insert into v2_notification_events (recipient_account_id, event_type, entity_type, entity_id, dedupe_key, payload, correlation_id)
          select ar.account_id, 'claim_submitted', 'verification_request', request_update.id::text, request_update.id::text || ':submitted:' || request_update.version::text, jsonb_build_object('state', 'submitted'), ${input.correlationId}
          from request_update cross join v2_account_roles ar
          where ar.role = 'reviewer' and ar.status = 'active'
          on conflict (recipient_account_id, dedupe_key) do nothing
          returning id
        ), reviewer_deliveries as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select id, 'in_app', 'queued' from reviewer_events
          on conflict (event_id, channel) do nothing
          returning id
        )
        select request_update.id as request_id, request_update.facility_id, request_update.version, (select count(*) from evidence_insert)::int as evidence_count
        from request_update join facility_update on facility_update.id = request_update.facility_id join history_insert on history_insert.request_id = request_update.id
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The claim cannot be submitted from this account or version.');
      return { requestId: String(row.request_id), facilityId: String(row.facility_id), state: 'submitted', facilityTrust: 'verification_submitted', version: Number(row.version), evidenceCount: Number(row.evidence_count), created: true };
    },

    async ensureSellerKycDraft(input: { authUserId: string; facilityId: string }): Promise<ClaimDraftResult> {
      const rows = await retryDatabase(() => sql`
        with owner as (
          select a.id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
          limit 1
        ), owned_facility as (
          select f.id, o.id as account_id
          from v2_facilities f
          join owner o on o.id = f.account_id
          where f.id = ${input.facilityId}::uuid
          limit 1
        ), existing as (
          select vr.id, vr.facility_id, vr.state, vr.version, false as created
          from v2_verification_requests vr
          join owned_facility ofac on ofac.id = vr.facility_id and ofac.account_id = vr.claimant_account_id
          where vr.state in ('draft', 'needs_more_evidence', 'submitted', 'admin_review')
          order by case vr.state when 'draft' then 0 when 'needs_more_evidence' then 1 when 'admin_review' then 2 else 3 end,
            vr.created_at desc
          limit 1
        ), inserted as (
          insert into v2_verification_requests (facility_id, claimant_account_id, state, version)
          select ofac.id, ofac.account_id, 'draft', 1
          from owned_facility ofac
          where not exists (select 1 from existing)
          returning id, facility_id, state, version, true as created
        )
        select id as request_id, facility_id, state, version, created from inserted
        union all
        select id as request_id, facility_id, state, version, created from existing
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('Ce lieu n’appartient pas à votre compte vendeur.');
      return {
        requestId: String(row.request_id),
        facilityId: String(row.facility_id),
        state: String(row.state) as ClaimDraftResult['state'],
        version: Number(row.version),
        created: row.created === true,
      };
    },

    async submitSellerKycEvidence(input: {
      authUserId: string;
      requestId: string;
      version: number;
      evidence: ClaimEvidenceItem[];
      declaredPhone?: string | null;
      note?: string | null;
      correlationId: string;
    }): Promise<ClaimSubmitResult> {
      const allowedKinds = new Set(['identity', 'company', 'facility', 'product', 'service', 'location']);
      if (!Number.isInteger(input.version) || input.version < 1 || !Array.isArray(input.evidence) || input.evidence.length < 1 || input.evidence.length > 12 || input.evidence.some((item) => !allowedKinds.has(item.evidenceKind) || typeof item.objectKey !== 'string' || !item.objectKey.startsWith('private://omni/') || item.objectKey.length > 512 || /(?:https?:|data:|\s)/i.test(item.objectKey) || (item.checksum !== null && item.checksum !== undefined && (typeof item.checksum !== 'string' || item.checksum.length > 128)))) {
        throw new FieldPilotPolicyError('Joignez au moins une photo ou un document PDF valide.');
      }
      if (!hasPrivateBlobConfiguration()) throw new EvidenceStoragePolicyError('Le coffre privé de justificatifs n’est pas configuré dans cet environnement.');
      const candidateRows = await retryDatabase(() => sql`
        select vr.id
        from v2_verification_requests vr
        join v2_accounts a on a.id = vr.claimant_account_id
        join v2_facilities f on f.id = vr.facility_id
        where vr.id = ${input.requestId}::uuid
          and a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
          and vr.version = ${input.version}
          and vr.state in ('draft', 'needs_more_evidence')
          and f.account_id = a.id
        limit 1
      `);
      if (!(candidateRows as Record<string, unknown>[])[0]) throw new FieldPilotPolicyError('Ce dossier ne peut pas être soumis depuis ce compte.');
      const verifiedEvidence = await verifyPrivateEvidenceObjects(input.requestId, input.evidence);
      const evidenceJson = JSON.stringify(verifiedEvidence.map((item) => ({ evidence_kind: item.evidenceKind, object_key: item.objectKey, checksum: item.checksum ?? null })));
      const phoneClean = input.declaredPhone?.trim().slice(0, 40) || null;
      const noteClean = input.note?.trim().slice(0, 320) || null;
      const auditPayload = JSON.stringify({ declaredPhone: phoneClean, note: noteClean, isSellerKyc: true });
      const rows = await retryDatabase(() => sql`
        with owner as (
          select id from v2_accounts where auth_user_id = ${input.authUserId} and suspended_at is null limit 1
        ), candidate as (
          select vr.id, vr.facility_id, vr.claimant_account_id, vr.version
          from v2_verification_requests vr
          join owner on owner.id = vr.claimant_account_id
          join v2_facilities f on f.id = vr.facility_id
          where vr.id = ${input.requestId}::uuid
            and vr.version = ${input.version}
            and vr.state in ('draft', 'needs_more_evidence')
            and f.account_id = owner.id
          limit 1
        ), evidence_insert as (
          insert into v2_verification_evidence (request_id, evidence_kind, object_key, checksum, visibility)
          select candidate.id, item.evidence_kind, item.object_key, item.checksum, 'private'
          from candidate cross join jsonb_to_recordset(${evidenceJson}::jsonb) as item(evidence_kind text, object_key text, checksum text)
          returning id, request_id
        ), request_update as (
          update v2_verification_requests vr
          set state = 'submitted', version = vr.version + 1, submitted_at = now(), updated_at = now()
          from candidate
          where vr.id = candidate.id and exists (select 1 from evidence_insert)
          returning vr.id, vr.facility_id, vr.version
        ), audit_insert as (
          insert into v2_audit_events (event_type, entity_type, entity_id, actor_account_id, payload, correlation_id)
          select 'seller_kyc_submitted', 'verification_request', request_update.id::text, candidate.claimant_account_id, ${auditPayload}::jsonb, ${input.correlationId}
          from candidate join request_update on request_update.id = candidate.id
          returning id
        ), reviewer_events as (
          insert into v2_notification_events (recipient_account_id, event_type, entity_type, entity_id, dedupe_key, payload, correlation_id)
          select ar.account_id, 'claim_submitted', 'verification_request', request_update.id::text, request_update.id::text || ':kyc:' || request_update.version::text, jsonb_build_object('state', 'submitted', 'kind', 'seller_kyc'), ${input.correlationId}
          from request_update cross join v2_account_roles ar
          where ar.role = 'reviewer' and ar.status = 'active'
          on conflict (recipient_account_id, dedupe_key) do nothing
          returning id
        ), reviewer_deliveries as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select id, 'in_app', 'queued' from reviewer_events
          on conflict (event_id, channel) do nothing
          returning id
        )
        select request_update.id as request_id, request_update.facility_id, request_update.version, (select count(*) from evidence_insert)::int as evidence_count
        from request_update
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('Ce dossier KYC n’a pas pu être soumis.');
      return {
        requestId: String(row.request_id),
        facilityId: String(row.facility_id),
        state: 'submitted',
        facilityTrust: 'verification_submitted',
        version: Number(row.version),
        evidenceCount: Number(row.evidence_count),
        created: true,
      };
    },

    async recordExternalKycOutcome(input: {
      requestId: string;
      facilityId: string | null;
      sessionId: string | null;
      status: 'approved' | 'declined' | 'pending';
      correlationId: string;
    }): Promise<void> {
      const payload = JSON.stringify({
        provider: 'didit',
        sessionId: input.sessionId,
        status: input.status,
        facilityId: input.facilityId,
      });
      await retryDatabase(() => sql`
        insert into v2_audit_events (event_type, entity_type, entity_id, payload, correlation_id)
        values ('external_kyc_status', 'verification_request', ${input.requestId}, ${payload}::jsonb, ${input.correlationId})
      `);
    },

    async listReviewQueue(input: { authUserId: string }): Promise<{ authorized: boolean; requests: ReviewQueueItem[] }> {
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        join v2_account_roles ar on ar.account_id = a.id and ar.role = 'reviewer' and ar.status = 'active'
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        limit 1
      `);
      if (!(authorizationRows as Record<string, unknown>[])[0]) return { authorized: false, requests: [] };
      const reviewerAccountId = String((authorizationRows as Record<string, unknown>[])[0].id);
      const rows = await retryDatabase(() => sql`
        -- R-3a (delibere) : lecture FACILITE pour la file de revue. Les demandes de revendication
        -- portent sur des imports sans entite (5/5 en base, entity_id NULL) : aucun miroir
        -- d'ecriture n'existe pour elles. Lire l'entite d'abord servirait un etat perime.
        select vr.id as request_id, vr.facility_id, f.name as facility_name, f.trust_state, f.latitude, f.longitude, f.zone, vr.state, vr.version, vr.created_at, vr.submitted_at,
          (f.account_id is not null and f.account_id = vr.claimant_account_id) as is_seller_kyc,
          count(ve.id)::int as evidence_count,
          coalesce(array_agg(distinct ve.evidence_kind) filter (where ve.id is not null), '{}'::text[]) as evidence_kinds,
          coalesce(array_agg(ve.evidence_kind order by ve.created_at asc, ve.id asc) filter (where ve.id is not null), '{}'::text[]) as ordered_evidence_kinds,
          ae.payload ->> 'declaredPhone' as submitted_phone,
          ae.payload ->> 'note' as submitted_note
        from v2_verification_requests vr
        join v2_facilities f on f.id = vr.facility_id
        left join v2_verification_evidence ve on ve.request_id = vr.id and ve.visibility in ('private', 'admin_only')
        left join lateral (
          select payload from v2_audit_events
          where entity_type = 'verification_request'
            and entity_id = vr.id::text
            and event_type = 'seller_kyc_submitted'
          order by created_at desc
          limit 1
        ) ae on true
        where vr.state in ('submitted', 'admin_review')
          and (
            not exists (
              select 1 from v2_team_members tmz
              join v2_teams tz on tz.id = tmz.team_id and tz.zone is not null
              where tmz.account_id = ${reviewerAccountId}::uuid and tmz.status = 'active'
            )
            or exists (
              select 1 from v2_team_members tm
              join v2_teams t on t.id = tm.team_id and t.zone is not null and t.zone = f.zone
              where tm.account_id = ${reviewerAccountId}::uuid and tm.status = 'active'
            )
          )
        group by vr.id, f.id, ae.payload
        order by vr.submitted_at nulls last, vr.created_at asc, vr.id asc
        limit 100
      `);
      return {
        authorized: true,
        requests: (rows as Record<string, unknown>[]).map((row) => {
          const orderedKinds = Array.isArray(row.ordered_evidence_kinds) ? row.ordered_evidence_kinds.map(String) : [];
          return {
            requestId: String(row.request_id),
            facilityId: String(row.facility_id),
            facilityName: String(row.facility_name),
            facilityTrust: String(row.trust_state),
            latitude: Number(row.latitude),
            longitude: Number(row.longitude),
            state: String(row.state),
            version: Number(row.version),
            createdAt: new Date(String(row.created_at)).toISOString(),
            submittedAt: row.submitted_at === null ? null : new Date(String(row.submitted_at)).toISOString(),
            evidenceCount: Number(row.evidence_count ?? 0),
            evidenceKinds: Array.isArray(row.evidence_kinds) ? row.evidence_kinds.map(String) : [],
            zone: row.zone === null || row.zone === undefined ? null : String(row.zone),
            isSellerKyc: row.is_seller_kyc === true,
            submittedPhone: row.submitted_phone === null || row.submitted_phone === undefined ? null : String(row.submitted_phone),
            submittedNote: row.submitted_note === null || row.submitted_note === undefined ? null : String(row.submitted_note),
            evidenceItems: orderedKinds.map((kind, index) => ({ index, evidenceKind: kind })),
          };
        }),
      };
    },

    async reviewFacilityClaim(input: { authUserId: string; requestId: string; outcome: ReviewOutcome; reason: string; correlationId: string }): Promise<ReviewClaimResult> {
      if (!['certified', 'rejected', 'needs_more_evidence'].includes(input.outcome) || input.reason.trim().length < 3 || input.reason.trim().length > 1000) {
        throw new FieldPilotPolicyError('A review outcome and a bounded reason are required.');
      }
      // BRANCHES-SLOT (étape 1/2) : avant la revue, si le demandeur n'a AUCUN slot gratuit,
      // on lui en provisionne un. Fait AVANT l'instruction de revue : une CTE qui écrit n'est
      // pas visible des CTE sœurs de la même instruction (sémantique de snapshot Postgres), donc
      // provisionner et assigner dans la même requête que la revue serait un no-op silencieux.
      await retryDatabase(() => sql`
        insert into v2_facility_slots (account_id, source)
        select vr.claimant_account_id, 'free'
        from v2_verification_requests vr
        where vr.id = ${input.requestId}::uuid
          and vr.state in ('submitted', 'admin_review')
          and not exists (
            select 1 from v2_facility_slots fs where fs.account_id = vr.claimant_account_id and fs.source = 'free'
          )
        on conflict (account_id) where source = 'free' do nothing
      `);
      const rows = await retryDatabase(() => sql`
        with reviewer as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role = 'reviewer' and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
          limit 1
        ), candidate as (
          select vr.id, vr.facility_id, vr.claimant_account_id, vr.version, f.trust_state as facility_trust,
            (f.account_id is not null and f.account_id = vr.claimant_account_id) as facility_already_owned
          from v2_verification_requests vr
          join v2_facilities f on f.id = vr.facility_id
          cross join reviewer
          where vr.id = ${input.requestId}::uuid
            and vr.state in ('submitted', 'admin_review')
            and exists (select 1 from v2_verification_evidence ve where ve.request_id = vr.id and ve.visibility in ('private', 'admin_only'))
            and vr.claimant_account_id <> reviewer.id
          limit 1
        ), review_insert as (
          insert into v2_verification_reviews (request_id, admin_account_id, outcome, reason)
          select candidate.id, reviewer.id, ${input.outcome}, ${input.reason.trim()}
          from candidate cross join reviewer
          returning request_id
        ), request_update as (
          update v2_verification_requests vr
          set state = ${input.outcome}, version = vr.version + 1, updated_at = now()
          from candidate
          join review_insert on review_insert.request_id = candidate.id
          where vr.id = candidate.id
          returning vr.id, vr.facility_id, vr.version
        ), facility_update as (
          update v2_facilities f
          set trust_state = case
                when ${input.outcome} = 'needs_more_evidence' then 'verification_draft'
                when ${input.outcome} = 'certified' then (case when candidate.facility_already_owned then 'confirmed' else 'unconfirmed' end)
                else 'rejected'
              end,
              account_id = case when ${input.outcome} = 'certified' then candidate.claimant_account_id else f.account_id end,
              updated_at = now()
          from candidate join request_update on request_update.facility_id = candidate.facility_id
          where f.id = candidate.facility_id
          returning f.id, f.entity_id, f.trust_state, f.account_id
        ), entity_update as (
          -- R-3b : S-30 veut la confiance sur l'ENTITE. Sans ce miroir, la colonne d'entite
          -- reste celle du backfill et sert une confiance perimee des la premiere transition.
          update v2_entities e
          set trust_state = facility_update.trust_state, updated_at = now()
          from facility_update
          where e.id = facility_update.entity_id
          returning e.id
        ), history_insert as (
          insert into v2_facility_status_history (facility_id, prior_state, next_state, actor_account_id, reason, request_id, correlation_id)
          select candidate.facility_id, candidate.facility_trust,
            case
              when ${input.outcome} = 'needs_more_evidence' then 'verification_draft'
              when ${input.outcome} = 'certified' then (case when candidate.facility_already_owned then 'confirmed' else 'unconfirmed' end)
              else 'rejected'
            end,
            reviewer.id, ${input.reason.trim()}, candidate.id, ${input.correlationId}
          from candidate cross join reviewer join request_update on request_update.facility_id = candidate.facility_id
          where exists (select 1 from facility_update)
          returning id, facility_id
        ), notification_insert as (
          insert into v2_notification_events (recipient_account_id, event_type, entity_type, entity_id, dedupe_key, payload, correlation_id)
          select candidate.claimant_account_id, 'claim_reviewed', 'verification_request', request_update.id::text, request_update.id::text || ':' || request_update.version::text || ':' || ${input.outcome}, jsonb_build_object('outcome', ${input.outcome}::text), ${input.correlationId}
          from candidate join request_update on request_update.id = candidate.id
          on conflict (recipient_account_id, dedupe_key) do nothing
          returning id
        ), delivery_insert as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select id, 'in_app', 'queued' from notification_insert
          on conflict (event_id, channel) do nothing
          returning id
        )
        select request_update.id as request_id, request_update.facility_id, ${input.outcome} as outcome, request_update.version,
          facility_update.trust_state as facility_trust
        from request_update join facility_update on facility_update.id = request_update.facility_id join history_insert on history_insert.facility_id = request_update.facility_id
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The claim is not reviewable by this reviewer or is no longer pending.');
      // BRANCHES-SLOT (étape 2/2) : une fois la revue validée, la facilité revendiquée doit tenir
      // un slot ASSIGNÉ — sinon le catalogue vendeur et la création d'offre (qui joignent
      // `status='assigned'`) ne la verraient pas : propriété sans visibilité. On assigne un slot
      // libre (gratuit ou payé), une seule fois. Lecture APRÈS la revue ⇒ voit le slot provisionné.
      if (input.outcome === 'certified') {
        await retryDatabase(() => sql`
          update v2_facility_slots fs
          set status = 'assigned', facility_id = f.id, assigned_at = now()
          from v2_facilities f
          where f.id = ${String(row.facility_id)}::uuid
            and fs.account_id = f.account_id
            and fs.status = 'available'
            and not exists (select 1 from v2_facility_slots x where x.facility_id = f.id)
        `);
      }
      const facilityTrust = row.facility_trust ? String(row.facility_trust) : input.outcome === 'certified' ? 'unconfirmed' : input.outcome === 'needs_more_evidence' ? 'verification_draft' : 'rejected';
      return { requestId: String(row.request_id), facilityId: String(row.facility_id), outcome: input.outcome, state: input.outcome, facilityTrust: facilityTrust as ReviewClaimResult['facilityTrust'], version: Number(row.version) };
    },

    async listSellerActivationQueue(input: { authUserId: string }): Promise<{ candidates: SellerActivationCandidate[] }> {
      const rows = await retryDatabase(() => sql`
        with reviewer as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role = 'reviewer' and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        )
        select candidate.id as account_id, candidate.auth_user_id, candidate.onboarding_state,
          count(distinct f.id)::int as facility_count, candidate.created_at, candidate.suspended_at
        from reviewer
        join v2_accounts candidate on true
        join v2_facilities f on f.account_id = candidate.id
        left join v2_entities e on e.id = f.entity_id
        where coalesce(e.trust_state, f.trust_state) in ('unconfirmed', 'confirmed', 'certified')
          and (
          not exists (
            select 1 from v2_team_members tmz
            join v2_teams tz on tz.id = tmz.team_id and tz.zone is not null
            where tmz.account_id = reviewer.id and tmz.status = 'active'
          )
          or exists (
            select 1 from v2_team_members tm
            join v2_teams t on t.id = tm.team_id and t.zone is not null and t.zone = f.zone
            where tm.account_id = reviewer.id and tm.status = 'active'
          )
        )
        group by candidate.id, candidate.auth_user_id, candidate.onboarding_state, candidate.created_at, candidate.suspended_at
        order by candidate.suspended_at nulls first, candidate.created_at asc
        limit 100
      `);
      const reviewerRows = await retryDatabase(() => sql`select 1 from v2_accounts a join v2_account_roles ar on ar.account_id = a.id and ar.role = 'reviewer' and ar.status = 'active' where a.auth_user_id = ${input.authUserId} and a.suspended_at is null limit 1`);
      if (!(rows as Record<string, unknown>[]).length && !(reviewerRows as Record<string, unknown>[]).length) {
        throw new FieldPilotPolicyError('The account is not authorized to review seller activation.');
      }
      return { candidates: (rows as Record<string, unknown>[]).map((row) => ({ accountId: String(row.account_id), authUserId: String(row.auth_user_id), onboardingState: String(row.onboarding_state), facilityCount: Number(row.facility_count), createdAt: new Date(String(row.created_at)).toISOString(), suspended: row.suspended_at !== null })) };
    },
    async activateSellerAccount(input: { authUserId: string; accountId: string; correlationId: string }): Promise<SellerActivationResult> {
      const rows = await retryDatabase(() => sql`
        with reviewer as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role = 'reviewer' and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ), candidate as (
          select a.id, a.auth_user_id, a.onboarding_state, reviewer.id as reviewer_id
          from v2_accounts a
          cross join reviewer
          where a.id = ${input.accountId}::uuid
            and a.suspended_at is null
            and a.onboarding_state <> 'seller_ready'
            and exists (
              select 1 from v2_facilities f
              left join v2_entities e on e.id = f.entity_id
              where f.account_id = a.id
                and coalesce(e.trust_state, f.trust_state) in ('unconfirmed', 'confirmed', 'certified')
            )
        ), updated as (
          update v2_accounts a
          set onboarding_state = 'seller_ready', updated_at = now()
          from candidate
          where a.id = candidate.id
          returning a.id, a.auth_user_id, candidate.reviewer_id
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select reviewer_id, 'seller_account_activated', 'account', id::text, ${input.correlationId}, 'Seller activation approved separately after facility certification.'
          from updated
          returning entity_id
        ), notification_insert as (
          insert into v2_notification_events (recipient_account_id, event_type, entity_type, entity_id, dedupe_key, payload, correlation_id)
          select updated.id, 'seller_account_activated', 'account', updated.id::text, updated.id::text || ':seller_ready', jsonb_build_object('onboardingState', 'seller_ready'), ${input.correlationId}
          from updated join audit on audit.entity_id = updated.id::text
          on conflict (recipient_account_id, dedupe_key) do nothing
          returning id
        )
        select updated.id from updated
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The account is not eligible for separate seller activation.');
      return { accountId: String(row.id), onboardingState: 'seller_ready', activated: true };
    },
    async setSellerAccountSuspension(input: { authUserId: string; accountId: string; suspended: boolean; reason: string; correlationId: string }): Promise<SellerAccountSuspensionResult> {
      const rows = await retryDatabase(() => sql`
        with reviewer as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role = 'reviewer' and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ), candidate as (
          select a.id, a.suspended_at, reviewer.id as reviewer_id
          from v2_accounts a cross join reviewer
          where a.id = ${input.accountId}::uuid
            and (a.suspended_at is null) is distinct from ${input.suspended}
        ), updated as (
          update v2_accounts a
          set suspended_at = case when ${input.suspended} then now() else null end, updated_at = now()
          from candidate
          where a.id = candidate.id
          returning a.id, candidate.reviewer_id
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select reviewer_id, case when ${input.suspended} then 'seller_account_suspended' else 'seller_account_reactivated' end, 'account', id::text, ${input.correlationId}, ${input.reason.trim()}
          from updated
          returning entity_id
        ), notification_insert as (
          insert into v2_notification_events (recipient_account_id, event_type, entity_type, entity_id, dedupe_key, payload, correlation_id)
          select updated.id, case when ${input.suspended} then 'seller_account_suspended' else 'seller_account_reactivated' end, 'account', updated.id::text, updated.id::text || case when ${input.suspended} then ':suspended' else ':reactivated' end || ':' || ${input.correlationId}, jsonb_build_object('suspended', ${input.suspended}), ${input.correlationId}
          from updated join audit on audit.entity_id = updated.id::text
          on conflict (recipient_account_id, dedupe_key) do nothing
          returning id
        )
        select updated.id from updated
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The account is not eligible for this suspension change.');
      return { accountId: String(row.id), suspended: input.suspended };
    },
    async listNotificationInbox(input: { authUserId: string }): Promise<{ notifications: NotificationSummary[] }> {
      const rows = await retryDatabase(() => sql`
        select e.id, e.event_type, e.entity_type, e.entity_id, e.state, e.created_at, e.seen_at, e.payload
        from v2_notification_events e
        join v2_accounts a on a.id = e.recipient_account_id
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        order by e.created_at desc, e.id desc
        limit 100
      `);
      return { notifications: (rows as Record<string, unknown>[]).map((row) => { const payload = row.payload && typeof row.payload === 'object' ? row.payload as Record<string, unknown> : {}; const outcome = payload.outcome; return { id: String(row.id), eventType: String(row.event_type), entityType: String(row.entity_type), entityId: String(row.entity_id), state: String(row.state), createdAt: new Date(String(row.created_at)).toISOString(), seenAt: row.seen_at === null ? null : new Date(String(row.seen_at)).toISOString(), ...(outcome === 'certified' || outcome === 'needs_more_evidence' || outcome === 'rejected' ? { reviewOutcome: outcome } : {}) }; }) };
    },

    async markNotificationSeen(input: { authUserId: string; notificationId: string }): Promise<{ notificationId: string; seen: true }> {
      const rows = await retryDatabase(() => sql`
        update v2_notification_events e
        set seen_at = coalesce(e.seen_at, now()), state = case when e.state = 'queued' then 'delivered' else e.state end
        from v2_accounts a
        where e.id = ${input.notificationId}::uuid
          and a.id = e.recipient_account_id
          and a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        returning e.id
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The notification is not available to this account.');
      return { notificationId: String(row.id), seen: true };
    },

    async upsertWebPushSubscription(input: WebPushSubscriptionInput): Promise<WebPushSubscriptionResult> {
      if (!/^https:\/\//.test(input.endpoint) || input.endpoint.length > 2048 || !input.p256dh.trim() || !input.auth.trim() || (input.userAgent?.length ?? 0) > 512) {
        throw new FieldPilotPolicyError('The Web Push subscription payload is invalid.');
      }
      const rows = await retryDatabase(() => sql`
        with account as (
          select a.id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ), upserted as (
          insert into v2_web_push_subscriptions (account_id, endpoint, p256dh, auth, user_agent, permission_state, revoked_at, last_seen_at)
          select id, ${input.endpoint}, ${input.p256dh.trim()}, ${input.auth.trim()}, ${input.userAgent?.trim() || null}, 'granted', null, now()
          from account
          on conflict (account_id, endpoint) do update set
            p256dh = excluded.p256dh,
            auth = excluded.auth,
            user_agent = excluded.user_agent,
            permission_state = 'granted',
            revoked_at = null,
            last_seen_at = now()
          returning id, (xmax = 0) as created
        )
        select id, created from upserted
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('The subscription account is not available.');
      return { subscriptionId: String(row.id), state: 'granted', created: row.created === true };
    },
    async revokeWebPushSubscription(input: { authUserId: string; endpoint: string }): Promise<WebPushSubscriptionRevokeResult> {
      if (!/^https:\/\//.test(input.endpoint) || input.endpoint.length > 2048) throw new FieldPilotPolicyError('The Web Push endpoint is invalid.');
      const rows = await retryDatabase(() => sql`
        update v2_web_push_subscriptions s
        set permission_state = 'revoked', revoked_at = coalesce(revoked_at, now()), last_seen_at = now()
        from v2_accounts a
        where s.account_id = a.id
          and a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
          and s.endpoint = ${input.endpoint}
          and s.permission_state = 'granted'
        returning s.endpoint
      `);
      if (!(rows as Record<string, unknown>[])[0]) throw new FieldPilotPolicyError('The subscription is not available to this account.');
      return { revoked: true, endpoint: input.endpoint };
    },
    async listWebPushSubscriptionStatus(input: { authUserId: string }): Promise<{ active: number }> {
      const rows = await retryDatabase(() => sql`
        select count(*)::int as active
        from v2_web_push_subscriptions s
        join v2_accounts a on a.id = s.account_id
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
          and s.permission_state = 'granted'
          and s.revoked_at is null
      `);
      return { active: Number((rows as Record<string, unknown>[])[0]?.active ?? 0) };
    },
    // Web Push — la file que personne ne dépilait. Un événement vise un compte ; on
    // ramasse TOUS ses appareils vivants pour livrer une fois par compte.
    async listPendingPushDeliveries(input: { limit: number }): Promise<Array<{ deliveryId: string; attemptCount: number; payload: Record<string, unknown>; entityType: string | null; entityId: string | null; targets: Array<{ endpoint: string; p256dh: string; auth: string }> }>> {
      const rows = await retryDatabase(() => sql`
        with pending as (
          select d.id as delivery_id, d.attempt_count, e.recipient_account_id, e.payload, e.entity_type, e.entity_id
          from v2_notification_deliveries d
          join v2_notification_events e on e.id = d.event_id
          where d.channel = 'web_push'
            and d.state in ('queued', 'retrying')
            and (d.next_attempt_at is null or d.next_attempt_at <= now())
          order by d.created_at
          limit ${input.limit}
        )
        select p.delivery_id, p.attempt_count, p.payload, p.entity_type, p.entity_id,
          coalesce(
            json_agg(json_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
              filter (where s.id is not null), '[]'::json
          ) as targets
        from pending p
        left join v2_web_push_subscriptions s
          on s.account_id = p.recipient_account_id
         and s.permission_state = 'granted'
         and s.revoked_at is null
        group by p.delivery_id, p.attempt_count, p.payload, p.entity_type, p.entity_id
      `);
      return (rows as Record<string, unknown>[]).map((row) => ({
        deliveryId: String(row.delivery_id),
        attemptCount: Number(row.attempt_count ?? 0),
        payload: (row.payload ?? {}) as Record<string, unknown>,
        entityType: row.entity_type === null || row.entity_type === undefined ? null : String(row.entity_type),
        entityId: row.entity_id === null || row.entity_id === undefined ? null : String(row.entity_id),
        targets: Array.isArray(row.targets) ? (row.targets as Array<{ endpoint: string; p256dh: string; auth: string }>) : [],
      }));
    },
    async markPushDeliveryDelivered(input: { deliveryId: string; providerReference: string }): Promise<void> {
      await retryDatabase(() => sql`
        update v2_notification_deliveries
        set state = 'delivered', delivered_at = now(), provider_reference = ${input.providerReference}
        where id = ${input.deliveryId}
      `);
    },
    async markPushDeliveryRetry(input: { deliveryId: string; attemptCount: number; nextAttemptAt: string; errorClass: string }): Promise<void> {
      await retryDatabase(() => sql`
        update v2_notification_deliveries
        set state = 'retrying', attempt_count = ${input.attemptCount}, next_attempt_at = ${input.nextAttemptAt}::timestamptz, last_error_class = ${input.errorClass}
        where id = ${input.deliveryId}
      `);
    },
    async markPushDeliveryExhausted(input: { deliveryId: string; errorClass: string }): Promise<void> {
      await retryDatabase(() => sql`
        update v2_notification_deliveries
        set state = 'exhausted', attempt_count = attempt_count + 1, last_error_class = ${input.errorClass}
        where id = ${input.deliveryId}
      `);
    },
    // Un endpoint 404/410 n'existe plus : on révoque l'abonnement pour ne plus le viser.
    async revokePushEndpoints(input: { endpoints: string[] }): Promise<number> {
      if (input.endpoints.length === 0) return 0;
      const rows = await retryDatabase(() => sql`
        update v2_web_push_subscriptions
        set permission_state = 'revoked', revoked_at = coalesce(revoked_at, now())
        where endpoint = any(${input.endpoints}::text[])
          and permission_state = 'granted'
        returning endpoint
      `);
      return (rows as Record<string, unknown>[]).length;
    },
    async listPublicFacilities(bounds?: [number, number, number, number], query?: string, category?: string, constraints?: { budgetMaxMinor?: number | null; budgetCurrency?: string | null; budgetRatePerUsdMinor?: number | null; quantiteMin?: number | null; rayonKm?: number | null; operationalState?: 'ouvert' | null; channel?: 'all' | 'physical' | 'digital' | 'service' }): Promise<PublicFacility[]> {
      return retryDatabase(async () => {
        const [west, south, east, north] = bounds ?? [-180, -90, 180, 90];
        const queryText = query?.trim() ?? '';
        // SEARCH-03 : mot entier + accents pliés (le sous-chaîne remontait `painter`/
        // `paint`/`copain` pour « pain » — un faux positif mesuré en prod).
        const namePattern = buildWordBoundaryPattern(queryText);
        const categoryText = category?.trim() ?? '';
        const budgetMaxMinor = constraints?.budgetMaxMinor ?? null;
        // D-LOC-3 — the budget is expressed in the user's currency. Never compare
        // two price_minor of different currencies: the offer price is normalised
        // into the budget currency first, and an unknown conversion yields null
        // (the offer is excluded) rather than a silent wrong answer.
        const budgetCurrency = (constraints?.budgetCurrency?.trim() || 'XOF').toUpperCase();
        const budgetRatePerUsdMinor = constraints?.budgetRatePerUsdMinor ?? 500;
        const quantiteMin = constraints?.quantiteMin ?? null;
        const rayonKm = constraints?.rayonKm ?? null;
        const operationalState = constraints?.operationalState ?? null;
        const channel = constraints?.channel ?? 'all';
        const centerLat = bounds ? (south + north) / 2 : null;
        const centerLng = bounds ? (west + east) / 2 : null;
        const rows = await sql`
          select
            f.id, f.name, f.category, f.address, f.latitude, f.longitude,
            -- S4 (Heartwood) : la FORME du lieu (fixe/mobile/digital) — c'est ce qui rend
            -- un ambulant découvrable. NULL = non déclarée (fond de carte) → la surface se tait.
            f.facility_type, f.rayon_km,
            coalesce(e.trust_state, f.trust_state) as trust_state,
            -- R-E (S-11) : l'entite derriere le lieu, pour que l'offre mene a son offreur.
            f.entity_id,
            coalesce(e.display_name, f.name) as entity_name,
            coalesce(e.kind, 'organisation') as entity_kind,
            e.social_links ->> 'website' as website_url,
            e.bio as entity_bio,
            -- R-4b : Pro vit sur l'ENTITE. La colonne commercial_plan n'est jamais remise a 'free'
            -- (aucun balayage d'expiration) : elle ne sert donc que d'indice. On affiche Pro seulement
            -- si la colonne le dit ET qu'un entitlement vivant le confirme — sinon un Pro echou
            -- s'afficherait 'pro_active' a vie.
            case
              when (coalesce(e.commercial_plan, 'free') = 'pro_active' or coalesce(f.commercial_plan, 'free') = 'pro_active')
                   and exists (
                     select 1 from v2_facility_entitlements fe
                     where fe.facility_id = f.id and fe.entitlement_kind = 'facility_pro'
                       and fe.state = 'active' and fe.ends_at > now()
                   ) then 'pro_active'
              when coalesce(e.commercial_plan, 'free') <> 'free' or coalesce(f.commercial_plan, 'free') <> 'free' then 'pro_expired'
              else 'free'
            end as commercial_plan,
            count(p.id)::int as product_count,
            -- SEARCH-01 : prix d'appel réel (offre publiée la moins chère, remise Omni
            -- appliquée — même expression que le filtre budget). Alimente le tri
            -- « Prix le plus bas » et l'affichage de la carte résultat. La devise est
            -- prise de LA MÊME ligne (array_agg trié identiquement) pour ne jamais
            -- étiqueter un prix avec la devise d'une autre offre.
            (array_agg(p.price_minor - (case when p.discount_kind = 'percentage' and p.discount_value between 1 and 100
                then floor(p.price_minor * p.discount_value / 100.0) else 0 end)
                order by (p.price_minor - (case when p.discount_kind = 'percentage' and p.discount_value between 1 and 100
                then floor(p.price_minor * p.discount_value / 100.0) else 0 end)))
                filter (where p.id is not null))[1] as min_price_minor,
            -- BRANCHES-PRICE-DISPLAY : l'origine (prix sans remise) de LA MÊME offre la moins
            -- chère — même tri que min_price_minor, donc les deux décrivent une seule offre
            -- et ne peuvent pas afficher un prix d'origine d'une autre ligne.
            (array_agg(p.price_minor
                order by (p.price_minor - (case when p.discount_kind = 'percentage' and p.discount_value between 1 and 100
                then floor(p.price_minor * p.discount_value / 100.0) else 0 end)))
                filter (where p.id is not null))[1] as min_price_original_minor,
            (array_agg(upper(coalesce(p.currency, 'XOF'))
                order by (p.price_minor - (case when p.discount_kind = 'percentage' and p.discount_value between 1 and 100
                then floor(p.price_minor * p.discount_value / 100.0) else 0 end)))
                filter (where p.id is not null))[1] as price_currency,
            (count(camp.id) > 0) as sponsored,
            -- SEARCH-01 : meilleure remise Omni (%) sur les offres publiées — alimente le tri
            -- « Remise Omni ». 0 quand aucune remise pourcentage.
            coalesce(max(case when p.discount_kind = 'percentage' and p.discount_value between 1 and 100
              then p.discount_value else 0 end), 0)::int as max_discount_percent,
            -- S-06 projection: the place shows the max existence level of its PUBLISHED offers.
            -- Derived in SQL from the same rule as the offer level, so the two never disagree.
            coalesce((
              select max(case
                when p2.availability_state in ('en_stock', 'verifie')
                     and (p2.availability_expires_at is null or p2.availability_expires_at > now())
                     and greatest(p2.quantity_allocated_omni - p2.quantity_reserved_omni, 0) > 0 then 4
                when p2.availability_state in ('en_stock', 'verifie')
                     and (p2.availability_expires_at is null or p2.availability_expires_at > now()) then 3
                else 2 end)
              from v2_products p2
              where p2.facility_id = f.id and p2.publication_state = 'published'
            ), case when f.entity_id is null then 0 else 1 end)::int as existence_level,
            -- SEARCH-02 (D-03) : fraîcheur projetée du lieu — la fenêtre de son offre VIVANTE.
            -- availability_state dit s'il y a de la dispo vivante (en_stock/verifie) ; sinon
            -- a_valider quand il n'y a que des offres non vivantes ; null quand aucune offre.
            -- availability_expires_at = l'échéance la plus proche portée par une offre vivante.
            -- Nuls quand il n'y a pas de fenêtre : la surface se tait (elle n'invente pas, R-F).
            (select case
               when bool_or(p2.availability_state in ('en_stock','verifie')) then 'en_stock'
               when bool_or(p2.availability_state in ('a_valider','bientot')) then 'a_valider'
               else null end
             from v2_products p2
             where p2.facility_id = f.id and p2.publication_state = 'published') as availability_state,
            (select min(p2.availability_expires_at) from v2_products p2
             where p2.facility_id = f.id and p2.publication_state = 'published'
               and p2.availability_state in ('en_stock','verifie')
               and p2.availability_expires_at is not null) as availability_expires_at
          from v2_facilities f
          left join v2_entities e on e.id = f.entity_id
          left join v2_products p
            on p.facility_id = f.id and p.publication_state = 'published'
          left join v2_ad_campaigns camp
            on camp.facility_id = f.id
               and camp.status = 'active'
               and camp.starts_at <= now() and camp.ends_at > now()
          where (${namePattern}::text is not null
              -- A typed search is GLOBAL. The viewport bounds belong to map browsing
              -- (the loadPublic discovery path); scoping a search to the visible box
              -- made an offer that exists on the map unfindable when the viewport was
              -- elsewhere, while the entity level of the SAME search searched the whole
              -- corpus — two levels, two scopes (founder 2026-10-07: « pain » → 0 offers,
              -- 6 places). Distance is expressed by the radius constraint, never by the
              -- screen. The bounds still apply to the unfiltered browse below.
              or (f.longitude between ${west} and ${east}
                and f.latitude between ${south} and ${north}))
            and (${namePattern}::text is null
              or translate(lower(
                coalesce(f.name, '') || ' ' || coalesce(f.category, '') || ' ' || coalesce(f.description, '')
                || ' ' || coalesce(e.display_name, '') || ' ' || coalesce(e.bio, '') || ' ' || coalesce(e.category, '')
                || ' ' || coalesce(e.social_links::text, '')
              ), ${ACCENT_FOLD_FROM}, ${ACCENT_FOLD_TO}) ~ ${namePattern}
              or exists (
                select 1 from v2_products matched
                where matched.facility_id = f.id
                  and matched.publication_state = 'published'
                  and translate(lower(coalesce(matched.name, '') || ' ' || coalesce(matched.category, '') || ' ' || coalesce(matched.description, '')), ${ACCENT_FOLD_FROM}, ${ACCENT_FOLD_TO}) ~ ${namePattern}
              ))
            and (${categoryText} = '' or coalesce(f.category, e.category, '') = ${categoryText})
            ${channel === 'digital' ? sql`and (f.facility_type = 'digital' or coalesce(e.social_links ->> 'website', '') <> '')` : channel === 'physical' ? sql`and (f.facility_type is null or f.facility_type in ('fixe', 'mobile'))` : channel === 'service' ? sql`and (translate(lower(coalesce(f.category, '') || ' ' || coalesce(e.category, '') || ' ' || coalesce(f.description, '') || ' ' || coalesce(e.bio, '')), ${ACCENT_FOLD_FROM}, ${ACCENT_FOLD_TO}) ~ 'service|reparation|livraison|abonnement|artisan|installation|coiffure|conseil' or exists (select 1 from v2_products sp where sp.facility_id = f.id and sp.publication_state = 'published' and translate(lower(coalesce(sp.category, '') || ' ' || coalesce(sp.name, '') || ' ' || coalesce(sp.description, '')), ${ACCENT_FOLD_FROM}, ${ACCENT_FOLD_TO}) ~ 'service|reparation|abonnement|livraison|forfait|prestation|maintenance'))` : sql``}
            ${quantiteMin === null ? sql`` : sql`and exists (
              select 1 from v2_products avqp
              where avqp.facility_id = f.id
                and avqp.publication_state = 'published'
                and greatest(avqp.quantity_allocated_omni - avqp.quantity_reserved_omni, 0) >= ${quantiteMin}
            )`}
            ${budgetMaxMinor === null ? sql`` : sql`and exists (
              select 1 from v2_products bpp
              where bpp.facility_id = f.id
                and bpp.publication_state = 'published'
                and (
                  -- same currency: direct comparison
                  (upper(coalesce(bpp.currency, 'XOF')) = ${budgetCurrency}
                    and (bpp.price_minor - (case when bpp.discount_kind = 'percentage' and bpp.discount_value between 1 and 100 then floor(bpp.price_minor * bpp.discount_value / 100.0) else 0 end)) <= ${budgetMaxMinor})
                  -- USD-priced offer against a local budget: convert through the USD base.
                  -- A currency we cannot convert is EXCLUDED, never silently compared.
                  or (upper(coalesce(bpp.currency, 'XOF')) = 'USD' and ${budgetCurrency} = 'XOF'
                    and round((bpp.price_minor - (case when bpp.discount_kind = 'percentage' and bpp.discount_value between 1 and 100 then floor(bpp.price_minor * bpp.discount_value / 100.0) else 0 end)) * ${budgetRatePerUsdMinor}) <= ${budgetMaxMinor})
                )
            )`}
            ${centerLng === null || centerLat === null || rayonKm === null ? sql`` : sql`and (
              6371 * acos(
                least(1, cos(radians(${centerLat})) * cos(radians(f.latitude)) * cos(radians(f.longitude) - radians(${centerLng})) + sin(radians(${centerLat})) * sin(radians(f.latitude)))
              )
            ) <= ${rayonKm}`}
            ${operationalState === null ? sql`` : sql`and (f.operational_state = ${operationalState} or f.operational_state is null)`}
          group by f.id, e.id, e.trust_state
          -- Viewport exploration: inside a viewport the nearest places come first (sponsored
          -- promises stay on top, NW-13j). Without bounds the legacy order is preserved.
          order by (count(camp.id) > 0)::int desc${centerLat === null || centerLng === null ? sql`` : sql`,
            6371 * acos(
              least(1, cos(radians(${centerLat})) * cos(radians(f.latitude)) * cos(radians(f.longitude) - radians(${centerLng})) + sin(radians(${centerLat})) * sin(radians(f.latitude)))
            )`},
            coalesce(e.trust_state, f.trust_state) = 'unclaimed', f.name
          limit ${PUBLIC_FACILITIES_WINDOW_LIMIT}
        `;
        return (rows as Record<string, unknown>[]).map(toFacility);
      });
    },

    /**
     * X5 — compte public honnête pour la preuve sociale de l'onboarding.
     * Réutilise EXACTEMENT la porte de visibilité de `listPublicFacilities`
     * (états de confiance publics), sans filtre géo (la recherche publique n'en a
     * pas par défaut). Le chiffre affiché = « ce que la carte montre », jamais un
     * total interne trompeur. Aucun frais (S-15).
     */
    async getPublicStats(): Promise<{ facilities: number; offers: number }> {
      const rows = await retryDatabase(() => sql`
        with visible as (
          select f.id
          from v2_facilities f
          left join v2_entities e on e.id = f.entity_id
          where coalesce(e.trust_state, f.trust_state) in ('unclaimed', 'unconfirmed', 'confirmed')
        )
        select
          (select count(*)::int from visible) as facilities,
          (select count(*)::int from v2_products p where p.publication_state = 'published'
             and (p.facility_id is null or p.facility_id in (select id from visible))) as offers
      `);
      const row = (rows as Record<string, unknown>[])[0];
      return { facilities: Number(row?.facilities ?? 0), offers: Number(row?.offers ?? 0) };
    },

    async getFacilityDetail(id: string): Promise<FacilityDetail | null> {
      const facilities = await retryDatabase(() => sql`
        select
          f.id, f.name, f.category, f.address, f.latitude, f.longitude,
          f.facility_type, f.rayon_km,
          coalesce(e.trust_state, f.trust_state) as trust_state, f.commercial_plan,
          f.entity_id,
          coalesce(e.display_name, f.name) as entity_name,
          coalesce(e.kind, 'organisation') as entity_kind,
          count(p.id)::int as product_count,
          coalesce((
            select max(case
              when p2.availability_state in ('en_stock', 'verifie')
                   and (p2.availability_expires_at is null or p2.availability_expires_at > now())
                   and greatest(p2.quantity_allocated_omni - p2.quantity_reserved_omni, 0) > 0 then 4
              when p2.availability_state in ('en_stock', 'verifie')
                   and (p2.availability_expires_at is null or p2.availability_expires_at > now()) then 3
              else 2 end)
            from v2_products p2
            where p2.facility_id = f.id and p2.publication_state = 'published'
          ), case when f.entity_id is null then 0 else 1 end)::int as existence_level,
          -- SEARCH-02 (D-03) : même projection de fraîcheur que la recherche (voir listPublicFacilities).
          (select case
             when bool_or(p2.availability_state in ('en_stock','verifie')) then 'en_stock'
             when bool_or(p2.availability_state in ('a_valider','bientot')) then 'a_valider'
             else null end
           from v2_products p2
           where p2.facility_id = f.id and p2.publication_state = 'published') as availability_state,
          (select min(p2.availability_expires_at) from v2_products p2
           where p2.facility_id = f.id and p2.publication_state = 'published'
             and p2.availability_state in ('en_stock','verifie')
             and p2.availability_expires_at is not null) as availability_expires_at
        from v2_facilities f
        left join v2_entities e on e.id = f.entity_id
        left join v2_products p
          on p.facility_id = f.id and p.publication_state = 'published'
        where f.id = ${id}::uuid
        group by f.id, e.id, e.trust_state
        limit 1
      `);
      const row = (facilities as Record<string, unknown>[])[0];
      if (!row) return null;
      const products = await retryDatabase(() => sql`
        select p.id, p.facility_id, p.name, p.description, p.category, p.unit,
               p.price_minor, p.currency, p.discount_kind, p.discount_value,
               p.quantity_allocated_omni, p.quantity_reserved_omni,
               p.position_kind, p.uniqueness_kind, p.handover_kind, p.price_kind, p.condition_kind,
               p.media, p.publication_state, p.availability_state, p.availability_expires_at,
               (coalesce(p.entity_id, f.entity_id) is not null) as has_entity,
               -- S-32 reputation: ratings reachable through the transactions that traced THIS offer (S-26).
               (select count(*)::int from v2_ratings r
                  join v2_transaction_snapshots ts on ts.transaction_id = r.transaction_id
                 where ts.product_id = p.id) as reputation_count,
               (select sum(r.score)::int from v2_ratings r
                  join v2_transaction_snapshots ts on ts.transaction_id = r.transaction_id
                 where ts.product_id = p.id) as reputation_sum,
               -- S-32 doublon: another PUBLISHED offer of the SAME entity with the same normalised name.
               exists (
                 select 1 from v2_products d
                 join v2_facilities df on df.id = d.facility_id
                 where d.id <> p.id
                   and d.publication_state = 'published'
                   and lower(btrim(d.name)) = lower(btrim(p.name))
                   and coalesce(d.entity_id, df.entity_id) is not distinct from coalesce(p.entity_id, f.entity_id)
               ) as is_duplicate,
               null::text as coupon_label
        from v2_products p
        join v2_facilities f on f.id = p.facility_id
        left join v2_entities e on e.id = coalesce(p.entity_id, f.entity_id)
        where p.facility_id = ${id}::uuid
          and p.publication_state = 'published'
          and coalesce(e.trust_state, f.trust_state) in ('certified', 'unconfirmed', 'confirmed')
        order by p.name
      `);
      return { ...toFacility(row), products: (products as Record<string, unknown>[]).map(toProduct) };
    },

    /**
     * R-E (S-11) — level ENTITY: find an OFFERER by its identity.
     * Public read (D-05: browsing needs no account). Never returns contact (E-2),
     * and never filters on offer constraints (E-5) — those belong to the offer level.
     */
    async searchPublicEntities(query?: string, channel?: 'all' | 'physical' | 'digital' | 'service'): Promise<PublicEntity[]> {
      const queryText = query?.trim() ?? '';
      // SEARCH-03 : mot entier + accents pliés, au lieu du sous-chaîne sensible à l'accent.
      const namePattern = buildWordBoundaryPattern(queryText);
      const activeChannel = channel ?? 'all';
      const rows = await retryDatabase(() => sql`
        select
          e.id,
          e.display_name as name,
          e.kind,
          e.trust_state as trust_state,
          e.archetype,
          e.bio,
          e.logo_url,
          e.cover_url,
          e.social_links,
          coalesce(e.category, f.category) as category,
          f.address,
          f.latitude,
          f.longitude,
          f.facility_type,
          count(p.id)::int as offer_count,
          min(p.price_minor)::int as min_price_minor,
          min(p.currency) as currency
        from v2_entities e
        -- The entity's principal place is only "where"; a digital entity has none.
        left join lateral (
          select pf.id, pf.category, pf.address, pf.latitude, pf.longitude, pf.facility_type
          from v2_facilities pf
          where pf.entity_id = e.id
          order by pf.created_at asc
          limit 1
        ) f on true
        left join v2_products p
          on p.entity_id = e.id and p.publication_state = 'published'
        where e.trust_state in ('unconfirmed', 'confirmed', 'certified')
          and (${namePattern}::text is null
            or translate(lower(
              coalesce(e.display_name, '') || ' ' || coalesce(e.bio, '') || ' ' || coalesce(e.category, f.category, '')
              || ' ' || coalesce(e.social_links::text, '')
            ), ${ACCENT_FOLD_FROM}, ${ACCENT_FOLD_TO}) ~ ${namePattern}
            or exists (
              select 1 from v2_products pe
              where pe.entity_id = e.id and pe.publication_state = 'published'
                and translate(lower(coalesce(pe.name, '') || ' ' || coalesce(pe.category, '') || ' ' || coalesce(pe.description, '')), ${ACCENT_FOLD_FROM}, ${ACCENT_FOLD_TO}) ~ ${namePattern}
            ))
          ${activeChannel === 'digital'
            ? sql`and (f.facility_type = 'digital' or coalesce(e.social_links ->> 'website', '') <> '' or f.id is null)`
            : activeChannel === 'physical'
              ? sql`and (f.id is not null and (f.facility_type is null or f.facility_type in ('fixe', 'mobile')))`
              : activeChannel === 'service'
                ? sql`and translate(lower(coalesce(e.category, f.category, '') || ' ' || coalesce(e.bio, '') || ' ' || coalesce(e.display_name, '')), ${ACCENT_FOLD_FROM}, ${ACCENT_FOLD_TO}) ~ 'service|reparation|livraison|abonnement|artisan|installation|coiffure|conseil'`
                : sql``}
        group by e.id, e.display_name, e.kind, e.trust_state, e.archetype, e.bio, e.logo_url, e.cover_url, e.social_links, f.category, f.address, f.latitude, f.longitude, f.facility_type
        order by e.trust_state = 'certified' desc, count(p.id) desc, e.display_name
        limit 100
      `);
      return (rows as Record<string, unknown>[]).map(toEntity);
    },

    /** R-E (S-11) — the entity's public page: identity + digital showcase + branches + published offers. No contact. */
    async getPublicEntity(id: string): Promise<PublicEntityDetail | null> {
      const isMissingColumnError = (err: unknown): boolean => {
        if (!err || typeof err !== 'object') return false;
        const code = (err as { code?: unknown }).code;
        const message = String((err as { message?: unknown }).message ?? '');
        return code === '42703' || /column .* does not exist/i.test(message);
      };
      let rows: unknown[];
      try {
        rows = await retryDatabase(() => sql`
          select
            e.id,
            e.display_name as name,
            e.kind,
            e.trust_state as trust_state,
            e.archetype,
            e.bio,
            e.logo_url,
            e.cover_url,
            e.media,
            e.social_links,
            e.opening_hours,
            e.parent_entity_id,
            coalesce(e.category, f.category) as category,
            f.address,
            f.latitude,
            f.longitude,
            count(p.id)::int as offer_count,
            min(p.price_minor)::int as min_price_minor,
            min(p.currency) as currency
          from v2_entities e
          left join lateral (
            select pf.id, pf.category, pf.address, pf.latitude, pf.longitude
            from v2_facilities pf
            where pf.entity_id = e.id
            order by pf.created_at asc
            limit 1
          ) f on true
          left join v2_products p
            on p.entity_id = e.id and p.publication_state = 'published'
          where e.id = ${id}::uuid
            and e.trust_state in ('unconfirmed', 'confirmed', 'certified')
          group by e.id, e.display_name, e.kind, e.trust_state, e.archetype, e.bio, e.logo_url, e.cover_url, e.media, e.social_links, e.opening_hours, e.parent_entity_id, e.category, f.category, f.address, f.latitude, f.longitude
          limit 1
        `) as unknown[];
      } catch (err) {
        if (!isMissingColumnError(err)) throw err;
        rows = await retryDatabase(() => sql`
          select
            e.id,
            e.display_name as name,
            e.kind,
            e.trust_state as trust_state,
            null::text as archetype,
            null::text as bio,
            null::text as logo_url,
            null::text as cover_url,
            '[]'::jsonb as media,
            '{}'::jsonb as social_links,
            null::jsonb as opening_hours,
            null::uuid as parent_entity_id,
            f.category as category,
            f.address,
            f.latitude,
            f.longitude,
            count(p.id)::int as offer_count,
            min(p.price_minor)::int as min_price_minor,
            min(p.currency) as currency
          from v2_entities e
          left join lateral (
            select pf.id, pf.category, pf.address, pf.latitude, pf.longitude
            from v2_facilities pf
            where pf.entity_id = e.id
            order by pf.created_at asc
            limit 1
          ) f on true
          left join v2_products p
            on p.entity_id = e.id and p.publication_state = 'published'
          where e.id = ${id}::uuid
            and e.trust_state in ('unconfirmed', 'confirmed', 'certified')
          group by e.id, e.display_name, e.kind, e.trust_state, f.category, f.address, f.latitude, f.longitude
          limit 1
        `) as unknown[];
      }
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) return null;
      const [offers, branchRows] = await Promise.all([
        retryDatabase(() => sql`
          select p.id, p.facility_id, p.name, p.description, p.category, p.unit,
                 p.price_minor, p.currency, p.discount_kind, p.discount_value,
                 p.quantity_allocated_omni, p.quantity_reserved_omni,
                 p.position_kind, p.uniqueness_kind, p.handover_kind, p.price_kind, p.condition_kind,
                 p.media, p.publication_state, p.availability_state, p.availability_expires_at,
                 true as has_entity,
                 (select count(*)::int from v2_ratings r
                    join v2_transaction_snapshots ts on ts.transaction_id = r.transaction_id
                   where ts.product_id = p.id) as reputation_count,
                 (select sum(r.score)::int from v2_ratings r
                    join v2_transaction_snapshots ts on ts.transaction_id = r.transaction_id
                   where ts.product_id = p.id) as reputation_sum,
                 exists (
                   select 1 from v2_products d
                   where d.id <> p.id
                     and d.publication_state = 'published'
                     and lower(btrim(d.name)) = lower(btrim(p.name))
                     and d.entity_id is not distinct from p.entity_id
                 ) as is_duplicate,
                 null::text as coupon_label
          from v2_products p
          join v2_entities e on e.id = p.entity_id
          where p.entity_id = ${id}::uuid
            and p.publication_state = 'published'
            and e.trust_state in ('unconfirmed', 'confirmed', 'certified')
          order by p.name
        `),
        retryDatabase(() => sql`
          select
            f.id,
            f.name,
            f.category,
            f.address,
            f.facility_type,
            f.operational_state,
            f.latitude,
            f.longitude
          from v2_facilities f
          where f.entity_id = ${id}::uuid
          order by f.created_at asc, f.name asc
        `),
      ]);
      const branches: PublicEntityBranch[] = (branchRows as Record<string, unknown>[]).map((b) => ({
        id: String(b.id),
        name: String(b.name),
        category: b.category === null || b.category === undefined ? null : String(b.category),
        address: b.address === null || b.address === undefined ? null : String(b.address),
        facilityType: (b.facility_type === 'fixe' || b.facility_type === 'mobile' || b.facility_type === 'digital' ? String(b.facility_type) : null) as FacilityType | null,
        operationalState: (['ouvert', 'ferme', 'temporairement_indisponible'].includes(String(b.operational_state)) ? String(b.operational_state) : 'ouvert') as PublicEntityBranch['operationalState'],
        latitude: b.latitude === null || b.latitude === undefined ? null : Number(b.latitude),
        longitude: b.longitude === null || b.longitude === undefined ? null : Number(b.longitude),
      }));
      return {
        ...toEntity(row),
        media: normalizeEntityMedia(row.media),
        socialLinks: normalizeSocialLinks(row.social_links),
        openingHours: normalizeOpeningHours(row.opening_hours),
        parentEntityId: row.parent_entity_id === null || row.parent_entity_id === undefined ? null : String(row.parent_entity_id),
        branches,
        offers: (offers as Record<string, unknown>[]).map(toProduct),
      };
    },

    async rebindDemoSeller(input: { authUserId: string }): Promise<{ authorized: true }> {
      const rows = await retryDatabase(() => sql`
        select
          a.id,
          a.auth_user_id,
          exists (
            select 1 from v2_accounts existing
            where existing.auth_user_id = ${input.authUserId}
              and existing.id <> a.id
          ) as conflicting_auth_binding,
          exists (
            select 1 from v2_facilities f
            where f.id = '20000000-0000-0000-0000-000000000101'::uuid
              and f.account_id = a.id
              and f.name = 'Omni Demo Seller Hub'
              and f.source_ref = 'D-V2-DEMO-FACILITY'
          ) as labeled_demo_facility
        from v2_accounts a
        where a.id = '10000000-0000-0000-0000-000000000101'::uuid
          and a.onboarding_state in ('seller_ready', 'complete')
          and a.suspended_at is null
        limit 1
      `);
      const target = (rows as Record<string, unknown>[])[0];
      if (!target || target.labeled_demo_facility !== true) {
        throw new SellerAuthorizationPolicyError('The labeled Seller demonstration fixture is unavailable.');
      }
      if (target.conflicting_auth_binding === true) {
        throw new SellerAuthorizationPolicyError('This Auth identity is already bound to another Omni account.');
      }
      if (String(target.auth_user_id) === input.authUserId) return { authorized: true };
      const updated = await retryDatabase(() => sql`
        with rebound as (
          update v2_accounts a
          set auth_user_id = ${input.authUserId}
          where a.id = '10000000-0000-0000-0000-000000000101'::uuid
            and a.auth_user_id is distinct from ${input.authUserId}
            and a.onboarding_state in ('seller_ready', 'complete')
            and a.suspended_at is null
            and not exists (
              select 1 from v2_accounts existing
              where existing.auth_user_id = ${input.authUserId}
                and existing.id <> a.id
            )
            and exists (
              select 1 from v2_facilities f
              where f.id = '20000000-0000-0000-0000-000000000101'::uuid
                and f.account_id = a.id
                and f.name = 'Omni Demo Seller Hub'
                and f.source_ref = 'D-V2-DEMO-FACILITY'
            )
          returning a.id
        ), audit as (
          insert into v2_audit_events
            (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason, created_at)
          select id, 'seller_demo_rebound', 'account', id::text, 'bounded-demo-seller-rebind', 'official-auth-session', now()
          from rebound
          on conflict (correlation_id, event_type, entity_type, entity_id) do nothing
          returning entity_id
        )
        select id from rebound
      `);
      if (!(updated as Record<string, unknown>[])[0]) {
        throw new SellerAuthorizationPolicyError('The Seller demonstration fixture could not be safely rebound.');
      }
      return { authorized: true };
    },

    async listSellerCatalogue(input: { authUserId: string }): Promise<{ authorized: boolean; catalogReady: boolean; facilities: SellerCatalogueFacility[]; products: SellerCatalogueProduct[]; entities: SellerEntityProfile[] }> {
      // D-03: opportunistic freshness expiry (deterministic auto-transition, facility_pro only)
      await retryDatabase(() => sql`select v2_expire_stale_availability()`).catch(() => [] as unknown[]);
      // TRUNK-X2: opportunistic auto-availability reconciliation (Pro, auto_availability only).
      await retryDatabase(() => sql`select v2_reconcile_auto_availability()`).catch(() => [] as unknown[]);
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        limit 1
      `);
      if (!(authorizationRows as Record<string, unknown>[])[0]) return { authorized: false, catalogReady: false, facilities: [], products: [], entities: [] };
      const isMissingColumnError = (err: unknown): boolean => {
        if (!err || typeof err !== 'object') return false;
        const code = (err as { code?: unknown }).code;
        const message = String((err as { message?: unknown }).message ?? '');
        return code === '42703' || /column .* does not exist/i.test(message);
      };
      let facilityRows: unknown[];
      try {
        facilityRows = await retryDatabase(() => sql`
          select
            f.id,
            f.name,
            coalesce(f.category, 'Autre') as category,
            f.address,
            f.operational_state,
            f.facility_type,
            f.rayon_km,
            coalesce(e.trust_state, f.trust_state) as trust_state,
            f.contact_phone,
            f.contact_whatsapp,
            f.accepted_payment_methods,
            f.position_declared_at,
            f.entity_id,
            coalesce(e.kind, 'organisation') as entity_kind,
            e.display_name as entity_display_name,
            e.archetype as entity_archetype,
            e.category as entity_category,
            e.bio as entity_bio,
            e.logo_url as entity_logo_url,
            e.cover_url as entity_cover_url,
            e.media as entity_media,
            e.social_links as entity_social_links,
            e.opening_hours as entity_opening_hours,
            e.parent_entity_id as entity_parent_entity_id,
            coalesce(e.qualifying_sales, f.qualifying_sales, 0)::int as qualifying_sales,
            (coalesce(e.commercial_plan, 'free') = 'pro_active' or coalesce(f.commercial_plan, 'free') = 'pro_active' or exists (
              select 1 from v2_facility_entitlements fe
              where fe.entitlement_kind = 'facility_pro' and fe.state = 'active' and fe.ends_at > now()
                and (fe.facility_id = f.id or (fe.entity_id is not null and fe.entity_id = e.id))
            )) as availability_pro_eligible,
            'XOF' as currency,
            count(p.id)::int as product_count
          from v2_facilities f
          left join v2_entities e on e.id = f.entity_id
          join v2_accounts a on a.id = f.account_id
          join v2_facility_slots fs on fs.facility_id = f.id and fs.account_id = a.id and fs.status = 'assigned'
          left join v2_products p on p.facility_id = f.id and p.publication_state <> 'archived'
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
          group by f.id, e.id
          order by f.name asc, f.id asc
        `) as unknown[];
      } catch (err) {
        if (!isMissingColumnError(err)) throw err;
        // Fallback when migration 076_v2_entity_showcase.sql is not yet applied on the DB.
        facilityRows = await retryDatabase(() => sql`
          select
            f.id,
            f.name,
            coalesce(f.category, 'Autre') as category,
            f.address,
            f.operational_state,
            f.facility_type,
            f.rayon_km,
            coalesce(e.trust_state, f.trust_state) as trust_state,
            f.contact_phone,
            f.contact_whatsapp,
            f.accepted_payment_methods,
            f.position_declared_at,
            f.entity_id,
            coalesce(e.kind, 'organisation') as entity_kind,
            e.display_name as entity_display_name,
            null::text as entity_archetype,
            null::text as entity_category,
            null::text as entity_bio,
            null::text as entity_logo_url,
            null::text as entity_cover_url,
            '[]'::jsonb as entity_media,
            '{}'::jsonb as entity_social_links,
            null::jsonb as entity_opening_hours,
            null::uuid as entity_parent_entity_id,
            coalesce(e.qualifying_sales, f.qualifying_sales, 0)::int as qualifying_sales,
            (coalesce(e.commercial_plan, 'free') = 'pro_active' or coalesce(f.commercial_plan, 'free') = 'pro_active' or exists (
              select 1 from v2_facility_entitlements fe
              where fe.entitlement_kind = 'facility_pro' and fe.state = 'active' and fe.ends_at > now()
                and (fe.facility_id = f.id or (fe.entity_id is not null and fe.entity_id = e.id))
            )) as availability_pro_eligible,
            'XOF' as currency,
            count(p.id)::int as product_count
          from v2_facilities f
          left join v2_entities e on e.id = f.entity_id
          join v2_accounts a on a.id = f.account_id
          join v2_facility_slots fs on fs.facility_id = f.id and fs.account_id = a.id and fs.status = 'assigned'
          left join v2_products p on p.facility_id = f.id and p.publication_state <> 'archived'
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
          group by f.id, e.id
          order by f.name asc, f.id asc
        `) as unknown[];
      }
      const facilities: SellerCatalogueFacility[] = (facilityRows as Record<string, unknown>[]).map((row) => ({
        id: String(row.id),
        name: String(row.name),
        category: String(row.category),
        address: row.address === null ? null : String(row.address),
        currency: String(row.currency),
        slotState: 'active' as const,
        operationalState: (['ouvert', 'ferme', 'temporairement_indisponible'].includes(String(row.operational_state)) ? String(row.operational_state) : 'ouvert') as SellerCatalogueFacility['operationalState'],
        productCount: Number(row.product_count ?? 0),
        facilityType: (row.facility_type === 'fixe' || row.facility_type === 'mobile' || row.facility_type === 'digital' ? String(row.facility_type) : null) as SellerCatalogueFacility['facilityType'],
        rayonKm: row.rayon_km === null ? null : Number(row.rayon_km),
        trustState: String(row.trust_state ?? 'unclaimed'),
        contactPhone: row.contact_phone === null || row.contact_phone === undefined ? null : String(row.contact_phone),
        contactWhatsapp: row.contact_whatsapp === null || row.contact_whatsapp === undefined ? null : String(row.contact_whatsapp),
        paymentMethods: Array.isArray(row.accepted_payment_methods) ? (row.accepted_payment_methods as unknown[]).map((m) => String(m)) : null,
        positionDeclaredAt: row.position_declared_at === null || row.position_declared_at === undefined ? null : String(row.position_declared_at),
        entityId: row.entity_id === null || row.entity_id === undefined ? null : String(row.entity_id),
        entityKind: String(row.entity_kind) === 'individu' ? 'individu' : 'organisation',
        qualifyingSales: Number(row.qualifying_sales ?? 0),
        availabilityProEligible: row.availability_pro_eligible === true,
      }));
      const entityMap = new Map<string, SellerEntityProfile>();
      for (const row of facilityRows as Record<string, unknown>[]) {
        const eid = row.entity_id === null || row.entity_id === undefined ? null : String(row.entity_id);
        if (!eid || entityMap.has(eid)) continue;
        entityMap.set(eid, {
          id: eid,
          displayName: String(row.entity_display_name ?? row.name ?? ''),
          kind: String(row.entity_kind) === 'individu' ? 'individu' : 'organisation',
          archetype: normalizeEntityArchetype(row.entity_archetype),
          category: row.entity_category === null || row.entity_category === undefined ? null : String(row.entity_category),
          bio: row.entity_bio === null || row.entity_bio === undefined ? null : String(row.entity_bio),
          logoUrl: sanitizeExternalUrl(row.entity_logo_url),
          coverUrl: sanitizeExternalUrl(row.entity_cover_url),
          media: normalizeEntityMedia(row.entity_media),
          socialLinks: normalizeSocialLinks(row.entity_social_links),
          openingHours: normalizeOpeningHours(row.entity_opening_hours),
          parentEntityId: row.entity_parent_entity_id === null || row.entity_parent_entity_id === undefined ? null : String(row.entity_parent_entity_id),
          trustState: String(row.trust_state ?? 'unconfirmed'),
          qualifyingSales: Number(row.qualifying_sales ?? 0),
          isPro: row.availability_pro_eligible === true,
        });
      }
      const entities = Array.from(entityMap.values());
      const rows = await retryDatabase(() => sql`
        select
          p.id,
          e.id as entity_id,
          e.display_name as entity_name,
          p.facility_id,
          f.name as facility_name,
          p.name,
          p.description,
          p.unit,
          p.price_minor,
          p.currency,
          p.discount_kind,
          p.discount_value,
          p.quantity_allocated_omni,
          p.quantity_reserved_omni,
          case
            when p.discount_kind = 'percentage' and p.discount_value between 1 and 100
              then p.price_minor - floor((p.price_minor * p.discount_value) / 100.0)
            when p.discount_kind = 'fixed' and p.discount_value > 0 and p.discount_value < p.price_minor
              then p.price_minor - p.discount_value
            else null
          end as net_price_minor,
          p.publication_state,
          p.availability_state,
          p.availability_expires_at,
          p.position_kind,
          p.uniqueness_kind,
          p.handover_kind,
          p.price_kind,
          p.condition_kind,
          p.media,
          p.auto_availability,
          (coalesce(e.commercial_plan, 'free') = 'pro_active' or coalesce(f.commercial_plan, 'free') = 'pro_active' or exists (
            select 1 from v2_facility_entitlements fe
            where f.id is not null
              and fe.entitlement_kind = 'facility_pro' and fe.state = 'active'
              -- Un entitlement n'est jamais bascule a 'expired' en base : sans ce test de date,
              -- un Pro echou resterait eligible a vie (contournement D-04).
              and fe.ends_at > now()
              and (fe.facility_id = f.id or (fe.entity_id is not null and fe.entity_id = e.id))
          )) as availability_pro_eligible
        from v2_products p
        left join v2_facilities f on f.id = p.facility_id
        join v2_entities e on e.id = coalesce(p.entity_id, f.entity_id)
        join v2_accounts a on a.id = e.account_id
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
          and a.onboarding_state = 'seller_ready'
        order by coalesce(e.display_name, p.name) asc, p.updated_at desc, p.id desc
      `);
      const products = (rows as Record<string, unknown>[]).map((row) => ({
        id: String(row.id),
        entityId: String(row.entity_id),
        entityName: String(row.entity_name),
        facilityId: row.facility_id === null || row.facility_id === undefined ? null : String(row.facility_id),
        facilityName: row.facility_name === null || row.facility_name === undefined ? null : String(row.facility_name),
        name: String(row.name),
        description: row.description === null ? null : String(row.description),
        unit: String(row.unit),
        currency: String(row.currency),
        stockLoueOmni: row.quantity_allocated_omni === null || row.quantity_allocated_omni === undefined ? 0 : Math.max(0, Number(row.quantity_allocated_omni) - Number(row.quantity_reserved_omni ?? 0)),
        prixOriginal: Number(row.price_minor),
        prixReduit: row.net_price_minor === null || row.net_price_minor === undefined ? Number(row.price_minor) : Number(row.net_price_minor),
        pourcentageReduction: row.discount_kind === 'percentage' ? Math.round(Number(row.discount_value ?? 0)) : 0,
        publicationState: String(row.publication_state) as SellerCatalogueProduct['publicationState'],
        availabilityState: (['en_stock', 'verifie', 'a_valider', 'bientot'].includes(String(row.availability_state)) ? String(row.availability_state) : 'a_valider') as SellerCatalogueProduct['availabilityState'],
        availabilityExpiresAt: row.availability_expires_at === null || row.availability_expires_at === undefined ? null : new Date(String(row.availability_expires_at)).toISOString(),
        availabilityProEligible: row.availability_pro_eligible === true,
        autoAvailability: row.auto_availability === true,
        positionKind: (OFFER_POSITION_KINDS as readonly string[]).includes(String(row.position_kind)) ? String(row.position_kind) as SellerCatalogueProduct['positionKind'] : null,
        uniquenessKind: (OFFER_UNIQUENESS_KINDS as readonly string[]).includes(String(row.uniqueness_kind)) ? String(row.uniqueness_kind) as SellerCatalogueProduct['uniquenessKind'] : null,
        handoverKind: (OFFER_HANDOVER_KINDS as readonly string[]).includes(String(row.handover_kind)) ? String(row.handover_kind) as SellerCatalogueProduct['handoverKind'] : null,
        priceKind: (OFFER_PRICE_KINDS as readonly string[]).includes(String(row.price_kind)) ? String(row.price_kind) as SellerCatalogueProduct['priceKind'] : null,
        conditionKind: (OFFER_CONDITION_KINDS as readonly string[]).includes(String(row.condition_kind)) ? String(row.condition_kind) as SellerCatalogueProduct['conditionKind'] : null,
        media: normalizeProductMedia(row.media),
      }));
            const catalogReady = products.length > 0 && products.some((p) => (p.stockLoueOmni ?? 0) > 0);
            return { authorized: true, facilities, products, entities, catalogReady };
    },
    async createSellerProductDraft(input: {
      authUserId: string;
      facilityId: string;
      name: string;
      description: string | null;
      unit: string;
      prixOriginal: number;
      currency: string;
      pourcentageReduction: number;
      stockLoueOmni: number;
      idempotencyKey: string;
      positionKind?: string | null;
      uniquenessKind?: string | null;
      handoverKind?: string | null;
      priceKind?: string | null;
      conditionKind?: string | null;
    }): Promise<{ productId: string; facilityId: string; publicationState: 'draft'; prixReduit: number }> {
      if (!input.name.trim() || input.name.trim().length > 180 || !Number.isInteger(input.prixOriginal) || input.prixOriginal <= 0 || !Number.isInteger(input.pourcentageReduction) || input.pourcentageReduction < 1 || input.pourcentageReduction > 100 || !Number.isInteger(input.stockLoueOmni) || input.stockLoueOmni < 0) {
        throw new SellerCataloguePolicyError('INVALID_INPUT');
      }
      // S-01 — the offer's characteristics are the day-1 model: an offer IS described by them,
      // not by a separate "type". Validated here (not only at the HTTP edge) so the repository
      // cannot be driven around by an internal caller.
      const carac = normalizeOfferCharacteristics(input);
      // S-01 : une pièce unique se déclare 1 (présente) ou 0 (retirée), jamais « 3 exemplaires ».
      const rejectStock = uniquenessStockRejection(input.stockLoueOmni, carac.uniquenessKind);
      if (rejectStock) throw new SellerCataloguePolicyError('UNIQUENESS_INCOHERENT_STOCK');
      const stockLoueOmni = normalizeStockForUniqueness(input.stockLoueOmni, carac.uniquenessKind);
      const discount = Math.floor(input.prixOriginal * input.pourcentageReduction / 100);
      const rows = await retryDatabase(() => sql`
        with seller as (
          select a.id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
            and a.onboarding_state = 'seller_ready'
        ), owned_facility as (
          select f.id, f.commercial_plan, e.id as entity_id
          from v2_facilities f
          join seller s on s.id = f.account_id
          left join v2_entities e on e.id = f.entity_id or (e.account_id = f.account_id and e.display_name = f.name)
          where f.id = ${input.facilityId}::uuid
        ), slot_check as (
          select 1
          from v2_facility_slots fs
          join seller s on s.id = fs.account_id
          where fs.facility_id = ${input.facilityId}::uuid
            and fs.status = 'assigned'
        ), inserted as (
          insert into v2_products
            (facility_id, entity_id, name, description, unit, price_minor, currency, discount_kind, discount_value, quantity_allocated_omni, idempotency_key, publication_state,
             position_kind, uniqueness_kind, handover_kind, price_kind, condition_kind)
          select of.id, of.entity_id, ${input.name.trim()}, ${input.description?.trim() || null}, ${input.unit.trim() || 'unit'}, ${input.prixOriginal}, ${input.currency.toUpperCase()}, 'percentage', ${input.pourcentageReduction}, ${stockLoueOmni}, ${input.idempotencyKey}, 'draft',
                 ${carac.positionKind}, ${carac.uniquenessKind}, ${carac.handoverKind}, ${carac.priceKind}, ${carac.conditionKind}
          from owned_facility of
          where exists (select 1 from slot_check)
          on conflict (facility_id, idempotency_key) where idempotency_key is not null do nothing
          returning id, facility_id, name, publication_state, price_minor, discount_kind, discount_value
        )
        select * from inserted
        union all
        select p.id, p.facility_id, p.name, p.publication_state, p.price_minor, p.discount_kind, p.discount_value
        from v2_products p
        where p.facility_id = ${input.facilityId}::uuid and p.idempotency_key = ${input.idempotencyKey}
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new SellerCataloguePolicyError('FORBIDDEN_OR_SLOT_REQUIRED');
      if (String(row.discount_kind) !== 'percentage' || Number(row.discount_value) !== input.pourcentageReduction || String(row.name ?? input.name) !== input.name.trim()) throw new SellerCataloguePolicyError('IDEMPOTENCY_CONFLICT');
      return { productId: String(row.id), facilityId: String(row.facility_id), publicationState: 'draft', prixReduit: input.prixOriginal - discount };
    },

    /**
     * La nature EXISTANTE d'une offre (propriétaire seulement). Sert à lire la caractéristique que
     * l'appelant n'a pas fournie — sans cette lecture, l'invariant de pièce unique serait
     * contournable par un simple PATCH, et l'édition écraserait la nature de l'offre.
     */
    async readProductUniquenessKindForOwner(input: { authUserId: string; productId: string }): Promise<string | null> {
      return readProductUniquenessKind(sql, input.authUserId, input.productId);
    },

    async updateSellerProductDraft(input: {
      authUserId: string;
      productId: string;
      name: string;
      description: string | null;
      unit: string;
      prixOriginal: number;
      currency: string;
      pourcentageReduction: number;
      stockLoueOmni: number;
      positionKind?: string | null;
      uniquenessKind?: string | null;
      handoverKind?: string | null;
      priceKind?: string | null;
      conditionKind?: string | null;
    }): Promise<{ productId: string; publicationState: 'draft' | 'published'; prixReduit: number }> {
      if (!input.name.trim() || input.name.trim().length > 180 || !Number.isInteger(input.prixOriginal) || input.prixOriginal <= 0 || !Number.isInteger(input.pourcentageReduction) || input.pourcentageReduction < 1 || input.pourcentageReduction > 100 || !Number.isInteger(input.stockLoueOmni) || input.stockLoueOmni < 0) throw new SellerCataloguePolicyError('INVALID_INPUT');
      const carac = normalizeOfferCharacteristics(input);
      // PRÉSERVER PAR DÉFAUT : l'édition d'une offre ne doit pas la rendre muette. Un appel qui
      // omet une caractéristique la GARDE (coalesce sur la valeur existante) ; un appel qui la
      // fournit la pose. Les transactions passées conservent déjà leur snapshot figé : éditer
      // une offre publiée préserve donc son état publié (la dépublication est une action explicite).
      const effectiveUniqueness = carac.uniquenessKind ?? (await readProductUniquenessKind(sql, input.authUserId, input.productId));
      const rejectStock = uniquenessStockRejection(input.stockLoueOmni, effectiveUniqueness);
      if (rejectStock) throw new SellerCataloguePolicyError('UNIQUENESS_INCOHERENT_STOCK');
      const stockLoueOmni = normalizeStockForUniqueness(input.stockLoueOmni, effectiveUniqueness);
      const discount = Math.floor(input.prixOriginal * input.pourcentageReduction / 100);
      const rows = await retryDatabase(() => sql`
        update v2_products p
        set name = ${input.name.trim()}, description = ${input.description?.trim() || null}, unit = ${input.unit.trim() || 'unit'}, price_minor = ${input.prixOriginal}, currency = ${input.currency.toUpperCase()}, discount_kind = 'percentage', discount_value = ${input.pourcentageReduction}, quantity_allocated_omni = ${stockLoueOmni},
            position_kind = ${carac.positionKind ?? sql`p.position_kind`}, uniqueness_kind = ${carac.uniquenessKind ?? sql`p.uniqueness_kind`}, handover_kind = ${carac.handoverKind ?? sql`p.handover_kind`}, price_kind = ${carac.priceKind ?? sql`p.price_kind`}, condition_kind = ${carac.conditionKind ?? sql`p.condition_kind`},
            updated_at = now()
        from v2_facilities f join v2_accounts a on a.id = f.account_id
        where p.id = ${input.productId}::uuid and p.facility_id = f.id
          and a.auth_user_id = ${input.authUserId} and a.suspended_at is null and a.onboarding_state = 'seller_ready'
          and p.publication_state in ('draft', 'published')
        returning p.id, p.publication_state
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new SellerCataloguePolicyError('FORBIDDEN_OR_NOT_EDITABLE');
      const state = String(row.publication_state) === 'published' ? 'published' : 'draft';
      return { productId: String(row.id), publicationState: state, prixReduit: input.prixOriginal - discount };
    },

    async updateSellerEntityProfile(input: {
      authUserId: string;
      entityId: string;
      displayName?: string;
      archetype?: string | null;
      category?: string | null;
      bio?: string | null;
      logoUrl?: string | null;
      coverUrl?: string | null;
      media?: unknown;
      socialLinks?: unknown;
      openingHours?: unknown;
      parentEntityId?: string | null;
    }): Promise<SellerEntityProfile> {
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(input.entityId)) throw new SellerCataloguePolicyError('INVALID_INPUT');
      const cleanName = typeof input.displayName === 'string' ? input.displayName.trim().slice(0, 140) : null;
      if (input.displayName !== undefined && !cleanName) throw new SellerCataloguePolicyError('INVALID_INPUT');
      const cleanArchetype = input.archetype === undefined ? undefined : normalizeEntityArchetype(input.archetype);
      const cleanCategory = input.category === undefined ? undefined : (typeof input.category === 'string' && input.category.trim() ? input.category.trim().slice(0, 80) : null);
      const cleanBio = input.bio === undefined ? undefined : (typeof input.bio === 'string' && input.bio.trim() ? input.bio.trim().slice(0, 600) : null);
      const cleanLogoUrl = input.logoUrl === undefined ? undefined : sanitizeExternalUrl(input.logoUrl);
      const cleanCoverUrl = input.coverUrl === undefined ? undefined : sanitizeExternalUrl(input.coverUrl);
      const cleanMedia = input.media === undefined ? undefined : normalizeEntityMedia(input.media);
      const cleanSocial = input.socialLinks === undefined ? undefined : normalizeSocialLinks(input.socialLinks);
      const cleanHours = input.openingHours === undefined ? undefined : normalizeOpeningHours(input.openingHours);
      const cleanParentId = input.parentEntityId === undefined
        ? undefined
        : (typeof input.parentEntityId === 'string' && uuidPattern.test(input.parentEntityId) && input.parentEntityId !== input.entityId ? input.parentEntityId : null);

      let rows: unknown[];
      try {
        rows = await retryDatabase(() => sql`
          update v2_entities e
          set
            display_name = coalesce(${cleanName}, e.display_name),
            archetype = ${cleanArchetype === undefined ? sql`e.archetype` : cleanArchetype},
            category = ${cleanCategory === undefined ? sql`e.category` : cleanCategory},
            bio = ${cleanBio === undefined ? sql`e.bio` : cleanBio},
            logo_url = ${cleanLogoUrl === undefined ? sql`e.logo_url` : cleanLogoUrl},
            cover_url = ${cleanCoverUrl === undefined ? sql`e.cover_url` : cleanCoverUrl},
            media = ${cleanMedia === undefined ? sql`e.media` : sql`${JSON.stringify(cleanMedia)}::jsonb`},
            social_links = ${cleanSocial === undefined ? sql`e.social_links` : sql`${JSON.stringify(cleanSocial)}::jsonb`},
            opening_hours = ${cleanHours === undefined ? sql`e.opening_hours` : (cleanHours === null ? null : sql`${JSON.stringify(cleanHours)}::jsonb`)},
            parent_entity_id = ${cleanParentId === undefined ? sql`e.parent_entity_id` : (cleanParentId === null ? null : sql`${cleanParentId}::uuid`)},
            updated_at = now()
          from v2_accounts a
          where e.id = ${input.entityId}::uuid
            and a.id = e.account_id
            and a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
            and (
              ${cleanParentId ?? null}::uuid is null
              or exists (
                select 1 from v2_entities pe
                where pe.id = ${cleanParentId ?? null}::uuid
                  and pe.account_id = a.id
              )
            )
          returning e.id, e.display_name, e.kind, e.archetype, e.category, e.bio, e.logo_url, e.cover_url, e.media, e.social_links, e.opening_hours, e.parent_entity_id, e.trust_state, e.qualifying_sales,
            (coalesce(e.commercial_plan, 'free') = 'pro_active' or exists (
              select 1 from v2_facility_entitlements fe
              where fe.entitlement_kind = 'facility_pro' and fe.state = 'active' and fe.ends_at > now()
                and fe.entity_id = e.id
            )) as is_pro
        `) as unknown[];
      } catch (err) {
        if (err && typeof err === 'object' && ((err as { code?: unknown }).code === '42703' || /column .* does not exist/i.test(String((err as { message?: unknown }).message ?? '')))) {
          throw new SellerCataloguePolicyError('SCHEMA_UPGRADE_REQUIRED');
        }
        throw err;
      }
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new SellerCataloguePolicyError('FORBIDDEN_OR_NOT_FOUND');
      return {
        id: String(row.id),
        displayName: String(row.display_name),
        kind: String(row.kind) === 'individu' ? 'individu' : 'organisation',
        archetype: normalizeEntityArchetype(row.archetype),
        category: row.category === null || row.category === undefined ? null : String(row.category),
        bio: row.bio === null || row.bio === undefined ? null : String(row.bio),
        logoUrl: sanitizeExternalUrl(row.logo_url),
        coverUrl: sanitizeExternalUrl(row.cover_url),
        media: normalizeEntityMedia(row.media),
        socialLinks: normalizeSocialLinks(row.social_links),
        openingHours: normalizeOpeningHours(row.opening_hours),
        parentEntityId: row.parent_entity_id === null || row.parent_entity_id === undefined ? null : String(row.parent_entity_id),
        trustState: String(row.trust_state ?? 'unconfirmed'),
        qualifyingSales: Number(row.qualifying_sales ?? 0),
        isPro: row.is_pro === true,
      };
    },

    async transitionSellerProduct(input: { authUserId: string; productId: string; to: 'published' | 'draft' | 'archived'; correlationId: string }): Promise<{ productId: string; publicationState: 'published' | 'draft' | 'archived' }> {
      // NR-10 — le motif de correspondance des alertes est EXACTEMENT celui de la recherche.
      // On le dérive des RECHERCHES SAUVEGARDÉES (leur requête est l'entrée, le nom de l'offre
      // est la meule), jamais l'inverse : `pattern(query) ~ name` n'est pas symétrique, et
      // l'inverser ferait manquer toute recherche de plus d'un mot. Une requête sans jeton
      // exploitable (que des chiffres/ponctuation) ne produit pas d'alerte, comme elle ne
      // produit pas de résultat en recherche.
      const alertRows = input.to === 'published'
        ? (await retryDatabase(() => sql`
            select id, account_id, query from v2_saved_searches where active
          `)) as Record<string, unknown>[]
        : [];
      const alertTargets = alertRows
        .map((r) => ({ id: String(r.id), accountId: String(r.account_id), query: String(r.query), pattern: buildWordBoundaryPattern(String(r.query)) }))
        .filter((t): t is { id: string; accountId: string; query: string; pattern: string } => t.pattern !== null);
      const alertJson = JSON.stringify(alertTargets.map((t) => ({ search_id: t.id, account_id: t.accountId, query: t.query, pattern: t.pattern })));
      const rows = await retryDatabase(() => sql`
        with owned as (
          select p.id, p.facility_id, p.publication_state,
            -- E-03 / E-04 : les deux faits qui bloquent une PREMIERE publication. Lus ici
            -- pour que le refus soit prononce par la meme instruction que la transition.
            (case when jsonb_typeof(p.media) = 'array' then jsonb_array_length(p.media) else 0 end) as media_count,
            coalesce(p.discount_value, 0) as discount,
            -- RH-02 « on exige » : les quatre caracteristiques qui font d'une offre une offre.
            -- Lues ici pour que le refus soit prononce par la MEME instruction que la transition
            -- (une lecture separee pourrait voir un etat different de celui qui publie).
            p.uniqueness_kind, p.handover_kind, p.price_kind, p.condition_kind,
            -- R-I handover : position_kind n'est PAS exige (D-RH-8) mais la branche
            -- HANDOVER_INCOHERENT le LIT ; il doit donc figurer ici. Sans cette colonne,
            -- Postgres rejette l'instruction ENTIERE (column "position_kind" does not exist)
            -- et AUCUN vendeur ne peut publier/archiver. Trouve par le harnais read-paths sur
            -- Postgres reel ; invisible a la suite a SQL stubbe (aucun SQL n'est compile).
            p.position_kind,
            p.description,
            -- R-4b / D-04 : la capacite Pro se juge sur l'ENTITLEMENT VIVANT (ce qui encode la fenetre
            -- payee), jamais sur la colonne commercial_plan — jamais remise a 'free', aucun balayage.
            -- Avant, cette porte lisait e.commercial_plan SEUL, colonne que rien n'alimentait :
            -- un vendeur Pro PAYANT ne pouvait jamais depasser le plafond gratuit (bug de revenu).
            exists (
              select 1 from v2_facility_entitlements fe
              where fe.entitlement_kind = 'facility_pro' and fe.state = 'active' and fe.ends_at > now()
                and (fe.facility_id = p.facility_id
                     or (fe.entity_id is not null and fe.entity_id = coalesce(p.entity_id, f.entity_id)))
            ) as is_pro
          from v2_products p
          left join v2_facilities f on f.id = p.facility_id
          join v2_entities e on e.id = coalesce(p.entity_id, f.entity_id)
          join v2_accounts a on a.id = e.account_id
          where p.id = ${input.productId}::uuid and a.auth_user_id = ${input.authUserId} and a.suspended_at is null and a.onboarding_state = 'seller_ready'
        ), publication_block as (
          -- Le refus nomme sa raison (S-32 lecon) : un 'non' sans motif est incroyable.
          -- Ordre : visuel d'abord (le plus actionnable), avantage ensuite, puis les quatre
          -- caracteristiques qui font d'une offre une offre (S-01/S-02 : « tout est offre, le
          -- type est une caracteristique »). Ne s'applique QU'A la transition draft -> published :
          -- une offre deja publiee n'est jamais retrogradee en masse (D-RH-5/D-RH-7), c'est un
          -- acte vendeur qui la remet en conformite.
          --
          -- D-RH-8 : position_kind n'est PAS exige. Il est satisfait partout (13/13) et derive
          -- par le formulaire ; l'exiger n'ajouterait aucune garantie.
          select case
            -- NULL-check first: when the owned CTE is EMPTY (a non-owner, or an unknown product)
            -- every scalar subquery returns NULL. The equality checks then evaluate to NULL and
            -- fall through — but a null-check is TRUE on NULL, so the characteristic branches
            -- fired and a STRANGER was told which fact is missing on someone else's offer. Found
            -- by the real-SQL proof (T8), invisible to the stubbed suite. An unauthorized caller
            -- must learn nothing about the offer, only that it is not theirs.
            when (select publication_state from owned) is null then null
            when (select publication_state from owned) <> 'draft' or ${input.to} <> 'published' then null
            when (select media_count from owned) = 0 then 'MEDIA_REQUIRED'
            when (select discount from owned) <= 0 then 'ADVANTAGE_REQUIRED'
            when (select uniqueness_kind from owned) is null then 'UNIQUENESS_REQUIRED'
            when (select handover_kind from owned) is null then 'HANDOVER_REQUIRED'
            when (select price_kind from owned) is null then 'PRICE_KIND_REQUIRED'
            when (select condition_kind from owned) is null then 'CONDITION_REQUIRED'
            -- R-I : on ne vend pas de l'occasion sans dire son etat. Apres CONDITION_REQUIRED
            -- (la caracteristique doit etre declaree pour que cette branche voie une valeur) ;
            -- l'egalite tombe sur NULL pour un etranger (cf. T8 RH-02), jamais de fuite.
            when (select condition_kind from owned) = 'occasion'
              and char_length(btrim(coalesce((select description from owned), ''))) < 10 then 'OCCASION_DETAIL_REQUIRED'
            -- R-I handover : on ne retire pas sur place ce qui n'a pas de lieu (regle partagee
            -- offer-handover.ts). Apres les REQUIRED (les deux caracteristiques doivent etre
            -- declarees pour que cette branche voie des valeurs) ; l'egalite tombe sur NULL
            -- pour un etranger (cf. T8 RH-02), jamais de fuite.
            when (select position_kind from owned) = 'immaterielle'
              and (select handover_kind from owned) = 'retrait' then 'HANDOVER_INCOHERENT'
            else null
          end as reason
        ), published_count as (
          -- Le décompte se fait par entite (S-25). Si le produit n'a PAS d'entite — cas d'une
          -- facilite creee apres R-1, jamais liee — null = null vaut NULL en SQL, donc le
          -- decompte valait 0 et le plafond etait contourne. Repli explicite sur le lieu :
          -- sans entite, le lieu EST le perimetre (comportement historique, sur).
          select count(*)::int as count
          from v2_products p
          left join v2_facilities f on f.id = p.facility_id
          where (
              coalesce(p.entity_id, f.entity_id) = (select coalesce(p2.entity_id, f2.entity_id) from v2_products p2 left join v2_facilities f2 on f2.id = p2.facility_id where p2.id = (select id from owned))
            or (
              (select coalesce(p2.entity_id, f2.entity_id) from v2_products p2 left join v2_facilities f2 on f2.id = p2.facility_id where p2.id = (select id from owned)) is null
              and p.facility_id = (select facility_id from owned)
            )
          )
            and p.publication_state = 'published'
        ), changed as (
          -- Parentheses obligatoires : sans elles, le OR de la branche 'archived' s'affranchit
          -- du filtre p.id = (select id from owned) (AND lie plus fort que OR) et archiver UNE
          -- offre les archiverait TOUTES. Le bug etait present avant E-03/E-04 ; c'est la classe
          -- exacte que la suite a sql stubbe ne peut pas voir (aucun SQL n'est compile).
          update v2_products p set publication_state = ${input.to}, updated_at = now()
          where p.id = (select id from owned)
            and (select reason from publication_block) is null
            and (
              ((select publication_state from owned) = 'draft' and ${input.to} = 'published' and ((select is_pro from owned) or (select count from published_count) < ${FREE_OFFER_LIMIT}))
              or ((select publication_state from owned) = 'published' and ${input.to} in ('draft', 'archived'))
            )
          returning p.id, p.publication_state
        ),
        -- NR-10 — l'ALERTE acheteur. La sheet « Recherches enregistrées » promet « être alerté »,
        -- mais rien n'écrivait jamais d'événement : on ne pouvait être alerté de RIEN.
        --
        -- Le moment honnête est la PREMIÈRE publication d'une offre : c'est là qu'une offre
        -- devient visible sur la carte (la disponibilité est un fait séparé, D-02/D-03, et
        -- alerter sur une dispo non confirmée serait le mensonge que le produit refuse).
        --
        -- changed_offer ne retient QUE la transition draft -> published (jamais une
        -- re-publication d'une offre déjà publiée, jamais un archivage) : une alerte par
        -- publication réelle, pas une par clic.
        --
        -- Le prédicat de correspondance est EXACTEMENT celui de la recherche (buildWordBoundaryPattern
        -- + translate(lower(…), fold)) — deux copies divergeraient, et l'alerte annoncerait une
        -- offre que la recherche ne retrouve pas. Le mot entier est exigé (jamais %pain% vers
        -- painter), donc une alerte ne se déclenche pas sur une sous-chaîne trompeuse.
        changed_offer as (
          select (select id from owned) as product_id,
                 translate(lower(coalesce((select name from v2_products where id = (select id from owned)), '')), ${ACCENT_FOLD_FROM}, ${ACCENT_FOLD_TO}) as folded_name
          where ${input.to} = 'published'
            and exists (select 1 from changed)
        ), alert_targets as (
          select item.search_id, item.account_id::uuid as account_id, item.query, item.pattern
          from jsonb_to_recordset(${alertJson}::jsonb) as item(search_id text, account_id text, query text, pattern text)
        ), alerted as (
          insert into v2_notification_events (recipient_account_id, event_type, entity_type, entity_id, dedupe_key, payload, correlation_id)
          select at.account_id, 'saved_search_match', 'saved_search', at.query,
                 co.product_id::text || ':saved_search_match:' || at.search_id,
                 jsonb_build_object('kind', 'saved_search_match', 'query', at.query, 'productId', co.product_id::text),
                 ${input.correlationId}
          from changed_offer co
          cross join alert_targets at
          where co.folded_name ~ at.pattern
          on conflict (recipient_account_id, dedupe_key) do nothing
          returning id, recipient_account_id
        ), alert_deliveries as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select id, 'in_app', 'queued' from alerted
          on conflict (event_id, channel) do nothing
          returning id
        ), alert_push_deliveries as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select n.id, 'web_push', 'queued'
          from alerted n
          join v2_web_push_subscriptions s on s.account_id = n.recipient_account_id
          where s.permission_state = 'granted' and s.revoked_at is null
          on conflict (event_id, channel) do nothing
          returning id
        ) select
          (select id from changed) as changed_id,
          (select publication_state from changed) as changed_state,
          (select reason from publication_block) as block_reason,
          (select count(*)::int from alerted) as alerted_count
      `);
      const row = (rows as Record<string, unknown>[])[0];
      // Distinguish the honest failures: blocked by E-03/E-04 (actionable, named reason) versus
      // not owned / free limit reached. A generic "no" told the seller nothing.
      if (row?.block_reason) throw new SellerCataloguePolicyError(String(row.block_reason));
      if (!row || row.changed_id === null || row.changed_id === undefined) throw new SellerCataloguePolicyError('FORBIDDEN_OR_LIMIT_REACHED');
      return { productId: String(row.changed_id), publicationState: String(row.changed_state) as 'published' | 'draft' | 'archived' };
    },

    /**
     * S-20 / E-03 — ownership check used to authorize an offer-visual upload token, before the
     * object exists. Mirrors `canUploadClaimEvidence`: the caller must own the offer.
     */
    async canManageSellerProduct(input: { authUserId: string; productId: string }): Promise<boolean> {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.productId)) return false;
      // Canonical ownership path, same as transitionSellerProduct/setProductAvailability: the
      // offer's entity (falling back to its facility's entity) owns the account. Reading
      // facility.account_id directly would be a second, divergent notion of "owner".
      const rows = await retryDatabase(() => sql`
        select 1 as ok
        from v2_products p
        left join v2_facilities f on f.id = p.facility_id
        join v2_entities e on e.id = coalesce(p.entity_id, f.entity_id)
        join v2_accounts a on a.id = e.account_id
        where p.id = ${input.productId}::uuid and a.auth_user_id = ${input.authUserId} and a.suspended_at is null
        limit 1
      `);
      return (rows as Record<string, unknown>[]).length > 0;
    },

    /**
     * S-20 / E-03 — attach the offer's public visual(s). Owner-bound: the same join as every
     * other seller operation. The caller (route) re-verifies each URL against the Blob store
     * before this runs, so a client cannot record an arbitrary URL.
     * Editing a PUBLISHED offer is allowed and leaves it published — E-03 is about the
     * FIRST publication (D-RH-5 grandfathers what is already live).
     */
    async setSellerProductMedia(input: { authUserId: string; productId: string; media: unknown }): Promise<{ productId: string; media: ProductMediaItem[] }> {
      const media = normalizeProductMedia(input.media);
      if (media.length < 1 || media.length > 4) throw new SellerCataloguePolicyError('INVALID_INPUT');
      const rows = await retryDatabase(() => sql`
        update v2_products p
        set media = ${JSON.stringify(media)}::jsonb, updated_at = now()
        where p.id = ${input.productId}::uuid
          and exists (
            select 1
            from v2_entities e
            left join v2_facilities f on f.id = p.facility_id
            join v2_accounts a on a.id = e.account_id
            where e.id = coalesce(p.entity_id, f.entity_id)
              and a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          )
        returning p.id, p.media
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new SellerCataloguePolicyError('FORBIDDEN_OR_NOT_EDITABLE');
      return { productId: String(row.id), media: normalizeProductMedia(row.media) };
    },

    async setProductAvailability(input: { authUserId: string; productId: string; to: 'en_stock' | 'verifie' | 'a_valider' | 'bientot'; expiresInHours: number | null }): Promise<{ productId: string; availabilityState: string; previousState: string | null }> {
      if (!['en_stock', 'verifie', 'a_valider', 'bientot'].includes(input.to)) throw new SellerCataloguePolicyError('INVALID_INPUT');
      if (input.expiresInHours !== null && (!Number.isInteger(input.expiresInHours) || input.expiresInHours < 1 || input.expiresInHours > 720)) throw new SellerCataloguePolicyError('INVALID_INPUT');
      const rows = await retryDatabase(() => sql`
        with owned as (
          select p.id, p.availability_state as from_state, a.id as account_id
          from v2_products p
          left join v2_facilities f on f.id = p.facility_id
          join v2_entities e on e.id = coalesce(p.entity_id, f.entity_id)
          join v2_accounts a on a.id = e.account_id
          where p.id = ${input.productId}::uuid
            and a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
            and a.onboarding_state in ('seller_ready', 'complete')
            and p.publication_state in ('draft', 'published')
            -- D-04 : la capacite Pro se juge sur l'ENTITLEMENT VIVANT, pas sur la colonne
            -- commercial_plan (qui n'est jamais remise a 'free' et n'a aucun balayage d'expiration).
            -- Lire la colonne ici accorderait un Pro a vie.
            and exists (
              select 1 from v2_facility_entitlements fe
              where f.id is not null and fe.entitlement_kind = 'facility_pro'
                and fe.state = 'active' and fe.ends_at > now()
                and (fe.facility_id = f.id or (fe.entity_id is not null and fe.entity_id = e.id))
            )
        ), changed as (
          update v2_products p
          set availability_state = ${input.to},
              availability_updated_at = now(),
              availability_expires_at = case when ${input.expiresInHours}::int is null then null else now() + make_interval(hours => ${input.expiresInHours}::int) end
          from owned
          where p.id = owned.id
          returning p.id, owned.from_state, owned.account_id
        ), logged as (
          insert into v2_product_stock_events (product_id, from_state, to_state, source, actor_account_id, reason)
          select id, from_state, ${input.to}, 'manual', account_id, null from changed
          returning product_id
        )
        select id, from_state from changed
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new SellerCataloguePolicyError('FORBIDDEN_OR_PRO_REQUIRED');
      return { productId: String(row.id), availabilityState: input.to, previousState: row.from_state === null ? null : String(row.from_state) };
    },

    // TRUNK-X2 : bascule Pro de la disponibilité automatique. Décision fondateur 2026-10-07
    // (« construire »). La dispo auto DÉRIVE le badge du stock alloué ; activer réconcilie
    // immédiatement. Le garde Pro se juge sur l'entitlement VIVANT (lieu OU entité, R-4b),
    // jamais sur la colonne commercial_plan.
    async setProductAutoAvailability(input: { authUserId: string; productId: string; enabled: boolean }): Promise<{ productId: string; autoAvailability: boolean; availabilityState: string | null }> {
      const rows = await retryDatabase(() => sql`
        with owned as (
          select p.id, a.id as account_id
          from v2_products p
          left join v2_facilities f on f.id = p.facility_id
          join v2_entities e on e.id = coalesce(p.entity_id, f.entity_id)
          join v2_accounts a on a.id = e.account_id
          where p.id = ${input.productId}::uuid
            and a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
            and a.onboarding_state in ('seller_ready', 'complete')
            and p.publication_state in ('draft', 'published')
            and exists (
              select 1 from v2_facility_entitlements fe
              where f.id is not null and fe.entitlement_kind = 'facility_pro'
                and fe.state = 'active' and fe.ends_at > now()
                and (fe.facility_id = f.id or (fe.entity_id is not null and fe.entity_id = e.id))
            )
        ), updated as (
          update v2_products p
          set auto_availability = ${input.enabled}
          from owned
          where p.id = owned.id
          returning p.id, p.availability_state
        )
        select id, availability_state from updated
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new SellerCataloguePolicyError('FORBIDDEN_OR_PRO_REQUIRED');
      if (input.enabled) await retryDatabase(() => sql`select v2_reconcile_auto_availability()`).catch(() => [] as unknown[]);
      const refreshed = await retryDatabase(() => sql`select availability_state from v2_products where id = ${input.productId}::uuid limit 1`);
      const state = (refreshed as Record<string, unknown>[])[0]?.availability_state;
      return { productId: input.productId, autoAvailability: input.enabled, availabilityState: state === undefined || state === null ? null : String(state) };
    },

    // TRUNK-X2 : « mettre à jour maintenant » — réconcilie le badge de stock (Pro + auto).
    async refreshProductAvailability(input: { authUserId: string; productId: string }): Promise<{ productId: string; availabilityState: string | null; changed: boolean }> {
      const before = await retryDatabase(() => sql`
        select p.id
        from v2_products p
        left join v2_facilities f on f.id = p.facility_id
        join v2_entities e on e.id = coalesce(p.entity_id, f.entity_id)
        join v2_accounts a on a.id = e.account_id
        where p.id = ${input.productId}::uuid
          and a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
          and p.publication_state in ('draft', 'published')
          and p.auto_availability = true
          and exists (
            select 1 from v2_facility_entitlements fe
            where f.id is not null and fe.entitlement_kind = 'facility_pro'
              and fe.state = 'active' and fe.ends_at > now()
              and (fe.facility_id = f.id or (fe.entity_id is not null and fe.entity_id = e.id))
          )
        limit 1
      `);
      if (!(before as Record<string, unknown>[])[0]) throw new SellerCataloguePolicyError('FORBIDDEN_OR_PRO_REQUIRED');
      const stateRows = await retryDatabase(() => sql`select availability_state from v2_products where id = ${input.productId}::uuid limit 1`);
      const prev = (stateRows as Record<string, unknown>[])[0]?.availability_state;
      const changedCount = await retryDatabase(() => sql`select v2_reconcile_auto_availability()`).catch(() => [{ count: 0 }] as unknown[]);
      const after = await retryDatabase(() => sql`select availability_state from v2_products where id = ${input.productId}::uuid limit 1`);
      const now = (after as Record<string, unknown>[])[0]?.availability_state;
      return {
        productId: input.productId,
        availabilityState: now === undefined || now === null ? null : String(now),
        changed: String(prev ?? '') !== String(now ?? '') || Number((changedCount as Record<string, unknown>[])[0]?.v2_reconcile_auto_availability ?? 0) > 0,
      };
    },

    async listProductStockEvents(input: { authUserId: string; productId: string }): Promise<{ authorized: boolean; events: Array<{ id: string; fromState: string | null; toState: string; source: 'auto' | 'manual'; reason: string | null; createdAt: string }> }> {
      const rows = await retryDatabase(() => sql`
        select e2.id, e2.from_state, e2.to_state, e2.source, e2.reason, e2.created_at
        from v2_product_stock_events e2
        join v2_products p on p.id = e2.product_id
        left join v2_facilities f on f.id = p.facility_id
        join v2_entities en on en.id = coalesce(p.entity_id, f.entity_id)
        join v2_accounts a on a.id = en.account_id
        where e2.product_id = ${input.productId}::uuid
          and a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        order by e2.created_at desc, e2.id desc
        limit 50
      `);
      return {
        authorized: true,
        events: (rows as Record<string, unknown>[]).map((row) => ({
          id: String(row.id),
          fromState: row.from_state === null ? null : String(row.from_state),
          toState: String(row.to_state),
          source: (String(row.source) === 'auto' ? 'auto' : 'manual') as 'auto' | 'manual',
          reason: row.reason === null ? null : String(row.reason),
          createdAt: new Date(String(row.created_at)).toISOString(),
        })),
      };
    },

    async listSavedSearches(input: { authUserId: string }): Promise<{ searches: Array<{ id: string; query: string; constraints: Record<string, unknown>; active: boolean; createdAt: string }> }> {
      const rows = await retryDatabase(() => sql`
        select s.id, s.query, s.constraints, s.active, s.created_at
        from v2_saved_searches s
        join v2_accounts a on a.id = s.account_id
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
          and s.active = true
        order by s.created_at desc, s.id desc
        limit 50
      `);
      return {
        searches: (rows as Record<string, unknown>[]).map((row) => ({
          id: String(row.id),
          query: String(row.query),
          constraints: (typeof row.constraints === 'object' && row.constraints !== null ? row.constraints : {}) as Record<string, unknown>,
          active: row.active === true,
          createdAt: new Date(String(row.created_at)).toISOString(),
        })),
      };
    },

    async createSavedSearch(input: { authUserId: string; query: string; constraints: Record<string, unknown> }): Promise<{ id: string; query: string; createdAt: string }> {
      const query = input.query.trim();
      if (!query || query.length > 200) throw new BuyerSearchPolicyError('INVALID_INPUT');
      const rows = await retryDatabase(() => sql`
        insert into v2_saved_searches (account_id, query, constraints)
        select a.id, ${query}, ${JSON.stringify(input.constraints ?? {})}::jsonb
        from v2_accounts a
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        returning id, query, created_at
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new BuyerSearchPolicyError('ACCOUNT_UNAVAILABLE');
      return { id: String(row.id), query: String(row.query), createdAt: new Date(String(row.created_at)).toISOString() };
    },

    async deleteSavedSearch(input: { authUserId: string; searchId: string }): Promise<{ deleted: true }> {
      const rows = await retryDatabase(() => sql`
        update v2_saved_searches s
        set active = false, updated_at = now()
        from v2_accounts a
        where s.id = ${input.searchId}::uuid
          and a.id = s.account_id
          and a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
          and s.active = true
        returning s.id
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new BuyerSearchPolicyError('NOT_FOUND');
      return { deleted: true };
    },

    async getSellerAvailabilityQueue(input: { authUserId: string }): Promise<{ authorized: boolean; requests: Array<{
      id: string;
      facilityId: string;
      facilityName: string;
      facilityCategory: string;
      productId: string;
      productName: string;
      requestedQuantity: number;
      /** NOTIF-REPLY-2 — stock réellement offertable (alloué − réservé), pour ne pas proposer
       *  une quantité que le serveur refusera. Dérivé au read, jamais stocké. */
      availableStock: number;
      /** Prix affiché de l'offre, pour pré-remplir la réponse (le vendeur ne re-tape pas). */
      listedPriceMinor: number | null;
      budgetMode: 'unlimited' | 'maximum';
      budgetMinor: number | null;
      proposedPriceMinor: number | null;
      likelierPriceKind: string | null;
      requestStatus: AvailabilityResponsesResult['requestStatus'];
      createdAt: string;
      expiresAt: string;
      responseStatus: AvailabilityResponseStatus | null;
      responseObservedAt: string | null;
      freshness: 'fresh' | 'stale' | 'expired';
    }> }> {
      const sellerRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        where a.auth_user_id = ${input.authUserId}
          and a.onboarding_state in ('seller_ready', 'complete')
          and a.suspended_at is null
        limit 1
      `);
      const seller = (sellerRows as Record<string, unknown>[])[0];
      if (!seller) return { authorized: false, requests: [] };
      const sellerAccountId = String(seller.id);
      const rows = await retryDatabase(() => sql`
        select
          r.id,
          f.id as facility_id,
          f.name as facility_name,
          f.category as facility_category,
          coalesce(e.trust_state, f.trust_state) as facility_trust,
          -- R-4b : colonne = indice, entitlement vivant = verite (la colonne ne se remet jamais a 'free').
          case
            when (coalesce(e.commercial_plan, 'free') = 'pro_active' or coalesce(f.commercial_plan, 'free') = 'pro_active')
                 and exists (
                   select 1 from v2_facility_entitlements fe
                   where fe.facility_id = f.id and fe.entitlement_kind = 'facility_pro'
                     and fe.state = 'active' and fe.ends_at > now()
                 ) then 'pro_active'
            when coalesce(e.commercial_plan, 'free') <> 'free' or coalesce(f.commercial_plan, 'free') <> 'free' then 'pro_expired'
            else 'free'
          end as facility_plan,
          p.id as product_id,
          p.name as product_name,
          p.price_minor as product_price_minor,
          greatest(p.quantity_allocated_omni - p.quantity_reserved_omni, 0) as available_stock,
          r.requested_quantity,
          r.budget_mode,
          r.budget_minor,
          r.proposed_price_minor,
          p.price_kind as offer_price_kind,
          r.delivery_mode,
          r.request_note,
          r.status as request_status,
          r.created_at,
          r.expires_at,
          ar.status as response_status,
          ar.observed_at as response_observed_at,
          case
            when r.expires_at <= now() then 'expired'
            when ar.id is null then 'fresh'
            when ar.observed_at < now() - interval '10 minutes' then 'stale'
            else 'fresh'
          end as freshness
        from v2_availability_requests r
        join v2_facilities f on f.id = any(r.facility_scope) and f.account_id = ${sellerAccountId}::uuid
        left join v2_entities e on e.id = f.entity_id
        join v2_products p on p.id = r.product_id and p.facility_id = f.id and p.publication_state = 'published'
        left join v2_availability_responses ar
          on ar.request_id = r.id
         and ar.facility_id = f.id
         and ar.responder_account_id = ${sellerAccountId}::uuid
        where r.status <> 'cancelled' and (r.expires_at > now() or ar.id is not null)
        order by r.created_at desc, r.id desc
        limit 100
      `);
      return {
        authorized: true,
        requests: (rows as Record<string, unknown>[]).map((row) => ({
          id: String(row.id),
          facilityId: String(row.facility_id),
          facilityName: String(row.facility_name),
          facilityCategory: String(row.facility_category ?? 'Local supply'),
          facilityTrust: row.facility_trust as PublicFacility['trust'],
          facilityPlan: row.facility_plan as PublicFacility['plan'],
          productId: String(row.product_id),
          productName: String(row.product_name),
          availableStock: Number(row.available_stock),
          listedPriceMinor: row.product_price_minor === null || row.product_price_minor === undefined ? null : Number(row.product_price_minor),
          requestedQuantity: Number(row.requested_quantity),
          budgetMode: row.budget_mode as 'unlimited' | 'maximum',
          budgetMinor: row.budget_minor === null ? null : Number(row.budget_minor),
          proposedPriceMinor: row.proposed_price_minor === null || row.proposed_price_minor === undefined ? null : Number(row.proposed_price_minor),
          likelierPriceKind: row.offer_price_kind === null || row.offer_price_kind === undefined ? null : String(row.offer_price_kind),
          deliveryMode: row.delivery_mode as 'retrait' | 'livraison',
          requestNote: row.request_note === null ? null : String(row.request_note),
          requestStatus: row.request_status as AvailabilityResponsesResult['requestStatus'],
          createdAt: new Date(String(row.created_at)).toISOString(),
          expiresAt: new Date(String(row.expires_at)).toISOString(),
          responseStatus: row.response_status === null || row.response_status === undefined ? null : row.response_status as AvailabilityResponseStatus,
          responseObservedAt: row.response_observed_at === null || row.response_observed_at === undefined ? null : new Date(String(row.response_observed_at)).toISOString(),
          freshness: row.freshness as 'fresh' | 'stale' | 'expired',
        })),
      };
    },

    async getBuyerAvailabilityRequests(input: { authUserId: string }): Promise<{ requests: Array<{
      id: string;
      facilityId: string;
      facilityName: string;
      facilityCategory: string;
      productId: string;
      productName: string;
      requestedQuantity: number;
      budgetMode: 'unlimited' | 'maximum';
      budgetMinor: number | null;
      deliveryMode: 'retrait' | 'livraison';
      note: string | null;
      requestStatus: AvailabilityResponsesResult['requestStatus'];
      createdAt: string;
      expiresAt: string;
      responseCount: number;
      latitude: number;
      longitude: number;
    }> }> {
      const rows = await retryDatabase(() => sql`
        select
          r.id,
          f.id as facility_id,
          f.name as facility_name,
          f.category as facility_category,
          f.latitude as facility_latitude,
          f.longitude as facility_longitude,
          p.id as product_id,
          p.name as product_name,
          r.requested_quantity,
          r.budget_mode,
          r.budget_minor,
          r.delivery_mode,
          r.request_note,
          r.created_at,
          r.expires_at,
          count(ar.id)::int as response_count,
          case
            when r.status = 'cancelled' then 'cancelled'
            when r.expires_at <= now() then 'expired'
            when count(ar.id) > 0 then 'responses'
            when r.status = 'responding' then 'responding'
            else 'submitted'
          end as request_status
        from v2_availability_requests r
        join v2_accounts a on a.id = r.buyer_account_id
        join v2_facilities f on f.id = r.facility_scope[1]
        join v2_products p on p.id = r.product_id and p.facility_id = f.id
        left join v2_availability_responses ar on ar.request_id = r.id
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        group by r.id, f.id, f.name, f.category, p.id, p.name
        order by r.created_at desc, r.id desc
        limit 50
      `);
      return {
        requests: (rows as Record<string, unknown>[]).map((row) => ({
          id: String(row.id),
          facilityId: String(row.facility_id),
          facilityName: String(row.facility_name),
          facilityCategory: String(row.facility_category ?? 'Local supply'),
          productId: String(row.product_id),
          productName: String(row.product_name),
          requestedQuantity: Number(row.requested_quantity),
          budgetMode: row.budget_mode as 'unlimited' | 'maximum',
          budgetMinor: row.budget_minor === null ? null : Number(row.budget_minor),
          deliveryMode: row.delivery_mode as 'retrait' | 'livraison',
          note: row.request_note === null ? null : String(row.request_note),
          requestStatus: row.request_status as AvailabilityResponsesResult['requestStatus'],
          createdAt: new Date(String(row.created_at)).toISOString(),
          expiresAt: new Date(String(row.expires_at)).toISOString(),
          responseCount: Number(row.response_count),
          latitude: Number(row.facility_latitude),
          longitude: Number(row.facility_longitude),
        })),
      };
    },

    // FF-4 — l'acheteur annule sa PROPRE demande de dispo tant que rien n'est engagé.
    // Phase A uniquement : refusé si une intention d'achat existe (le verrou est pris),
    // si la demande est déjà annulée/expirée, ou si elle n'appartient pas à l'appelant.
    // Aucun effet monétaire : la vérification manuelle est gratuite.
    async cancelAvailabilityRequest(input: { authUserId: string; requestId: string }): Promise<CancelAvailabilityRequestResult> {
      const rows = await retryDatabase(() => sql`
        with owned as (
          select r.id, r.status, r.expires_at
          from v2_availability_requests r
          join v2_accounts a on a.id = r.buyer_account_id
          where r.id = ${input.requestId}::uuid
            and a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ),
        locked as (
          select 1
          from v2_purchase_intents pi
          join v2_availability_responses ar on ar.id = pi.response_id
          join owned o on o.id = ar.request_id
          limit 1
        ),
        cancelled as (
          update v2_availability_requests r
            set status = 'cancelled'
          where r.id = (select id from owned)
            and r.status in ('draft', 'submitted', 'responding')
            and r.expires_at > now()
            and not exists (select 1 from locked)
          returning r.id, r.status
        )
        select id, status from cancelled
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) {
        throw new AvailabilityPolicyError("Cette demande ne peut pas être annulée : elle est déjà engagée, expirée ou introuvable.");
      }
      return { requestId: String(row.id), status: 'cancelled', cancelled: true };
    },

    async getAvailabilityResponses(input: { authUserId: string; requestId: string }): Promise<AvailabilityResponsesResult> {
      const rows = await retryDatabase(() => sql`
        with buyer_request as (
          select r.id, r.product_id, r.facility_scope[1] as facility_id, r.expires_at, r.status, r.delivery_mode, r.request_note
          from v2_availability_requests r
          join v2_accounts a on a.id = r.buyer_account_id
          where r.id = ${input.requestId}::uuid
            and a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
          limit 1
        )
        select
          br.id as request_id,
          br.product_id,
          br.facility_id,
          br.expires_at,
          br.status as request_status,
          br.delivery_mode,
          br.request_note,
          ar.id as response_id,
          ar.facility_id as response_facility_id,
          f.name as facility_name,
          f.category as facility_category,
          p.name as product_name,
          ar.status as response_status,
          ar.quantity_available,
          ar.price_minor,
          coalesce(ar.offer_snapshot ->> 'currency', 'XOF') as currency,
          ar.seller_message,
          ar.observed_at,
          -- Root §6.3 : l'origine de la réponse est un FAIT (« seller/automation actor »).
          -- NR-9 (migration 072) l'a rendu LISIBLE : actor_kind est DÉCLARÉE par le producteur,
          -- jamais déduite de l'absence de compte — un compte vendeur supprimé (on delete set
          -- null) reste seller, il ne devient pas une machine. Le repli sur la nullité ne sert
          -- qu'aux lignes antérieures à 072, où l'absence de compte EST l'acteur automatique.
          case
            when ar.id is null then null
            when ar.actor_kind = 'automation' then 'automation'
            when ar.actor_kind = 'seller' then 'seller'
            when ar.responder_account_id is null then 'automation'
            else 'seller'
          end as responder_kind,
          case
            when ar.id is null then null
            when ar.observed_at >= br.expires_at then 'expired'
            when ar.observed_at < now() - interval '10 minutes' then 'stale'
            else 'fresh'
          end as freshness
        from buyer_request br
        left join v2_availability_responses ar on ar.request_id = br.id
        left join v2_facilities f on f.id = ar.facility_id
        left join v2_products p on p.id = br.product_id
        order by ar.observed_at desc nulls last, ar.id desc nulls last
      `);
      const typedRows = rows as Record<string, unknown>[];
      const first = typedRows[0];
      if (!first) throw new AvailabilityPolicyError('Availability request was not found or is not owned by this account.');
      const expiresAt = new Date(String(first.expires_at)).toISOString();
      const now = Date.now();
      const responses = typedRows
        .filter((row) => row.response_id !== null && row.response_id !== undefined)
        .map((row) => ({
          id: String(row.response_id),
          requestId: String(row.request_id),
          facilityId: String(row.response_facility_id),
          facilityName: String(row.facility_name ?? 'Facility'),
          facilityCategory: String(row.facility_category ?? 'Local supply'),
          productId: String(row.product_id),
          productName: String(row.product_name ?? 'Catalogue offer'),
          status: String(row.response_status) as BuyerAvailabilityResponseStatus,
          quantityAvailable: row.quantity_available === null ? null : Number(row.quantity_available),
          priceMinor: row.price_minor === null ? null : Number(row.price_minor),
          currency: String(row.currency ?? 'XOF'),
          sellerMessage: row.seller_message === null ? null : String(row.seller_message),
          observedAt: new Date(String(row.observed_at)).toISOString(),
          freshness: String(row.freshness) as AvailabilityResponsesResult['responses'][number]['freshness'],
          responderKind: (row.responder_kind === 'automation' ? 'automation' : 'seller') as 'seller' | 'automation',
        }));
      const requestStatus: AvailabilityResponsesResult['requestStatus'] = String(first.request_status) === 'cancelled'
        ? 'cancelled'
        : responses.length > 0
          ? 'responses'
          : new Date(expiresAt).getTime() <= now
            ? 'expired'
            : String(first.request_status) === 'responding'
              ? 'responding'
              : 'submitted';
      return {
        requestId: String(first.request_id),
        productId: String(first.product_id),
        facilityId: String(first.facility_id),
        deliveryMode: String(first.delivery_mode) as 'retrait' | 'livraison',
        note: first.request_note === null ? null : String(first.request_note),
        requestStatus,
        expiresAt,
        responses,
      };
    },

    async confirmExternalPayment(input: {
      authUserId: string;
      transactionId: string;
      correlationId: string;
      now: string;
    }): Promise<ExternalPaymentConfirmationPersistenceResult> {
      const rows = await retryDatabase(() => sql`
        with actor as (
          select a.id as actor_account_id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ),
        locked as (
          select s.transaction_id, m.account_id as seller_account_id, a.actor_account_id,
            coalesce((
              select e.state
              from v2_transaction_events e
              where e.transaction_id = s.transaction_id
              order by e.created_at desc, e.state_rank desc
              limit 1
            ), 'intent_created') as current_state
          from v2_transaction_snapshots s
          join v2_transaction_members m on m.transaction_id = s.transaction_id
          join actor a on a.actor_account_id = m.account_id
          where s.transaction_id = ${input.transactionId}::uuid
            and m.role = 'seller'
          for update of s
        ),
        eligible as (
          select l.transaction_id, l.seller_account_id, l.actor_account_id, d.id as declaration_id, d.buyer_account_id
          from locked l
          join v2_external_payment_declarations d on d.transaction_id = l.transaction_id
          where l.current_state = 'payment_declared'
            and d.seller_acknowledged_at is null
        ),
        acknowledged as (
          update v2_external_payment_declarations d
          set seller_acknowledged_at = ${input.now}::timestamptz
          from eligible e
          where d.id = e.declaration_id
          returning d.id as declaration_id, d.transaction_id, d.buyer_account_id
        ),
        event as (
          insert into v2_transaction_events
            (transaction_id, actor_account_id, state, metadata, created_at)
          select a.transaction_id, e.actor_account_id, 'payment_confirmed', '{}'::jsonb, ${input.now}::timestamptz
          from acknowledged a
          join eligible e on e.transaction_id = a.transaction_id
          on conflict (transaction_id, state) do nothing
          returning transaction_id
        ),
        audit as (
          insert into v2_audit_events
            (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason, created_at)
          select e.actor_account_id, 'external_payment_confirmed', 'transaction', a.transaction_id::text, ${input.correlationId}, 'seller_acknowledged', ${input.now}::timestamptz
          from acknowledged a
          join eligible e on e.transaction_id = a.transaction_id
          on conflict (correlation_id, event_type, entity_type, entity_id) do nothing
          returning entity_id
        ),
        replayed as (
          select d.id as declaration_id, l.transaction_id, d.buyer_account_id, l.seller_account_id
          from locked l
          join v2_external_payment_declarations d on d.transaction_id = l.transaction_id
          where l.current_state = 'payment_confirmed'
            and d.seller_acknowledged_at is not null
        )
        select a.declaration_id, a.transaction_id, a.buyer_account_id, e.seller_account_id
        from acknowledged a
        join eligible e on e.transaction_id = a.transaction_id
        union all
        select declaration_id, transaction_id, buyer_account_id, seller_account_id from replayed
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new TransactionPolicyError('Payment confirmation requires a seller member and a buyer declaration in payment-declared state.');
      return {
        declarationId: String(row.declaration_id),
        transactionId: String(row.transaction_id),
        buyerAccountId: String(row.buyer_account_id),
        sellerAccountId: String(row.seller_account_id),
        state: 'payment_confirmed',
      };
    },

    async declareExternalPayment(input: {
      authUserId: string;
      transactionId: string;
      method: ExternalPaymentMethod;
      correlationId: string;
      now: string;
    }): Promise<ExternalPaymentDeclarationPersistenceResult> {
      if (!['cash', 'mobile_money'].includes(input.method)) {
        throw new TransactionPolicyError('External payment method is not supported.');
      }
      const rows = await retryDatabase(() => sql`
        with actor as (
          select a.id as actor_account_id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ),
        locked as (
          select s.transaction_id, m.account_id as buyer_account_id, a.actor_account_id,
            coalesce((
              select e.state
              from v2_transaction_events e
              where e.transaction_id = s.transaction_id
              order by e.created_at desc, e.state_rank desc
              limit 1
            ), 'intent_created') as current_state
          from v2_transaction_snapshots s
          join v2_transaction_members m on m.transaction_id = s.transaction_id
          join actor a on a.actor_account_id = m.account_id
          where s.transaction_id = ${input.transactionId}::uuid
            and m.role = 'buyer'
          for update of s
        ),
        eligible as (
          select * from locked
          where current_state in ('qr_verified', 'payment_declared')
        ),
        declaration as (
          insert into v2_external_payment_declarations
            (transaction_id, buyer_account_id, method, declared_at)
          select e.transaction_id, e.buyer_account_id, ${input.method}, ${input.now}::timestamptz
          from eligible e
          where e.current_state = 'qr_verified'
          on conflict (transaction_id) do update
            set transaction_id = v2_external_payment_declarations.transaction_id
          returning id, transaction_id, buyer_account_id, method
        ),
        event as (
          insert into v2_transaction_events
            (transaction_id, actor_account_id, state, metadata, created_at)
          select d.transaction_id, e.actor_account_id, 'payment_declared', jsonb_build_object('method', d.method), ${input.now}::timestamptz
          from declaration d
          join eligible e on e.transaction_id = d.transaction_id
          on conflict (transaction_id, state) do nothing
          returning transaction_id
        ),
        audit as (
          insert into v2_audit_events
            (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason, created_at)
          select e.actor_account_id, 'external_payment_declared', 'transaction', d.transaction_id::text, ${input.correlationId}, d.method, ${input.now}::timestamptz
          from declaration d
          join eligible e on e.transaction_id = d.transaction_id
          on conflict (correlation_id, event_type, entity_type, entity_id) do nothing
          returning entity_id
        ),
        existing as (
          select d.id, d.transaction_id, d.buyer_account_id, d.method
          from v2_external_payment_declarations d
          join eligible e on e.transaction_id = d.transaction_id
        )
        select id, transaction_id, buyer_account_id, method from declaration
        union all
        select id, transaction_id, buyer_account_id, method from existing
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new TransactionPolicyError('Payment declaration requires a buyer member after QR verification.');
      if (String(row.method) !== input.method) {
        throw new TransactionPolicyError('A different external payment method was already declared for this transaction.');
      }
      return {
        declarationId: String(row.id),
        transactionId: String(row.transaction_id),
        method: row.method as ExternalPaymentMethod,
        buyerAccountId: String(row.buyer_account_id),
      };
    },

    async submitTransactionRating(input: {
      authUserId: string;
      transactionId: string;
      score: number;
      note: string | null;
      correlationId: string;
      now: string;
    }): Promise<TransactionRatingPersistenceResult> {
      // D-H/UM-6 : le bonus est défini UNE fois en USD ($20) et converti en devise locale
      // ici. Le ledger est en XOF (0 décimale) — jamais un littéral « 10000 » écrit à deux
      // endroits qui finissent par diverger de 5× (voir le seed historique).
      const sellerBonusLocalMinor = convertUsdMinorToLocal(SELLER_BONUS_USD_MINOR, OMNI_DEFAULT_LOCAL_CURRENCY);
      const note = input.note?.trim() || null;
      if (!Number.isInteger(input.score) || input.score < 1 || input.score > 5) {
        throw new TransactionPolicyError('A rating score between 1 and 5 is required.');
      }
      if (note && note.length > 500) throw new TransactionPolicyError('The rating note must be 500 characters or fewer.');
      const rows = await retryDatabase(() => sql`
        with actor as (
          select a.id as actor_account_id
          from v2_accounts a
          join v2_transaction_members m on m.account_id = a.id and m.role = 'buyer'
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
            and m.transaction_id = ${input.transactionId}::uuid
        ), locked as (
          select s.transaction_id, a.actor_account_id,
            coalesce((select e.state from v2_transaction_events e where e.transaction_id = s.transaction_id order by e.created_at desc, e.state_rank desc limit 1), 'intent_created') as current_state
          from v2_transaction_snapshots s
          join actor a on true
          where s.transaction_id = ${input.transactionId}::uuid
          for update of s
        ), eligible as (
          select * from locked where current_state in ('received', 'rated')
        ), inserted_rating as (
          insert into v2_ratings (transaction_id, buyer_account_id, score, note, created_at)
          select e.transaction_id, e.actor_account_id, ${input.score}, ${note}, ${input.now}::timestamptz
          from eligible e
          where e.current_state = 'received'
          on conflict (transaction_id) do nothing
          returning id, transaction_id, score, note
        ),
        -- La notation insérée n'est pas visible par un simple re-scan de
        -- v2_ratings dans la même instruction (sémantique de snapshot Postgres).
        -- On reprend donc la ligne via le RETURNING, sinon le premier appel
        -- échouerait tout en ayant persisté la notation.
        rating_present as (
          select id, transaction_id, score, note from inserted_rating
          union all
          select r.id, r.transaction_id, r.score, r.note
          from v2_ratings r
          join eligible e on e.transaction_id = r.transaction_id
          where not exists (select 1 from inserted_rating)
        ),
        rated_event as (
          insert into v2_transaction_events (transaction_id, actor_account_id, state, metadata, created_at)
          select e.transaction_id, e.actor_account_id, 'rated', jsonb_build_object('score', r.score), ${input.now}::timestamptz
          from eligible e
          join rating_present r on r.transaction_id = e.transaction_id
          where e.current_state = 'received'
          on conflict (transaction_id, state) do nothing
          returning transaction_id
        ),
        closed_event as (
          insert into v2_transaction_events (transaction_id, actor_account_id, state, metadata, created_at)
          select e.transaction_id, e.actor_account_id, 'closed', jsonb_build_object('reason', 'buyer_rating_completed'), ${input.now}::timestamptz
          from eligible e
          join rating_present r on r.transaction_id = e.transaction_id
          where e.current_state in ('received', 'rated')
          on conflict (transaction_id, state) do nothing
          returning transaction_id
        ),
        unlock_progress as (
          insert into v2_seller_unlock_progress (facility_id, buyer_account_id, first_sale_at)
          select s.facility_id, e.actor_account_id, ${input.now}::timestamptz
          from v2_transaction_snapshots s
          join closed_event c on c.transaction_id = s.transaction_id
          join locked e on e.transaction_id = c.transaction_id
          on conflict (facility_id, buyer_account_id) do nothing
          returning facility_id, buyer_account_id
        ),
        -- Sémantique de snapshot Postgres : unlock_progress ne voit PAS la ligne qu'il vient
        -- d'insérer. Compter v2_seller_unlock_progress ici renverrait donc le total d'AVANT
        -- cette vente — le compteur resterait en retard d'une vente, et un particulier ne serait
        -- jamais confirmé par sa première vente. On part de la TABLE (les ventes antérieures,
        -- visibles) et on ajoute la vente courante depuis le RETURNING. Un acheteur déjà présent
        -- EST visible dans la table, donc le not exists vaut false et n'ajoute rien.
        unlock_counts as (
          select up.facility_id,
                 max((select count(*)::int from v2_seller_unlock_progress p where p.facility_id = up.facility_id)
                   + case when not exists (
                       select 1 from v2_seller_unlock_progress p2
                       where p2.facility_id = up.facility_id and p2.buyer_account_id = up.buyer_account_id
                     ) then 1 else 0 end) as distinct_buyers
          from unlock_progress up
          group by up.facility_id
        ),
        -- D-C6 / S-14 : le seuil vient du VOLUME de l'offreur. Un particulier (entité 'individu')
        -- est confirmé par 1 acheteur distinct ; un commerce en demande 3. Seuil inconnu => 3.
        unlock_thresholds as (
          select uc.facility_id, uc.distinct_buyers,
                 case when e.kind = 'individu' then ${INDIVIDUAL_CONFIRMED_SALES_THRESHOLD}::int else ${CONFIRMED_SALES_THRESHOLD}::int end as threshold
          from unlock_counts uc
          join v2_facilities f on f.id = uc.facility_id
          left join v2_entities e on e.id = f.entity_id
        ),
        qualified_facility as (
          update v2_facilities f
          set qualifying_sales = least(ut.threshold, ut.distinct_buyers),
              trust_state = case when ut.distinct_buyers >= ut.threshold then 'confirmed' else f.trust_state end,
              bonus_unlocked_at = case when ut.distinct_buyers >= ut.threshold then ${input.now}::timestamptz else f.bonus_unlocked_at end,
              updated_at = ${input.now}::timestamptz
          from unlock_thresholds ut
          where f.id = ut.facility_id
          returning f.id as facility_id, f.account_id, f.qualifying_sales, f.entity_id, f.trust_state
        ),
        entity_qualified as (
          -- R-3b : la confiance et le compteur montent AUSSI sur l'entite (S-30).
          update v2_entities e
          set qualifying_sales = q.qualifying_sales, trust_state = q.trust_state, updated_at = ${input.now}::timestamptz
          from qualified_facility q
          where e.id = q.entity_id
          returning e.id
        ),
        bonus_wallet as (
          select q.facility_id, q.account_id, w.id as wallet_id
          from qualified_facility q
          join unlock_thresholds ut on ut.facility_id = q.facility_id
          join v2_wallets w on w.account_id = q.account_id
          where ut.distinct_buyers >= ut.threshold
        ),
        bonus_grant as (
          insert into v2_wallet_ledger_entries
            (wallet_id, kind, amount_minor, status, reference, facility_id, created_at, confirmed_at)
          select bw.wallet_id, 'bonus_grant', ${sellerBonusLocalMinor}, 'confirmed', 'facility-bonus:' || bw.facility_id::text, bw.facility_id, ${input.now}::timestamptz, ${input.now}::timestamptz
          from bonus_wallet bw
          on conflict (wallet_id, kind, reference) do nothing
          returning id, facility_id
        ),
        unlock_object as (
          insert into v2_seller_unlocks (facility_id, unlock_type, distinct_buyer_count, required_count, status, updated_at)
          select ut.facility_id, 'pro_test_credit_20_usd', ut.distinct_buyers, ut.threshold,
                 case when exists (select 1 from bonus_grant bg where bg.facility_id = ut.facility_id) then 'granted'
                      when ut.distinct_buyers >= ut.threshold then 'eligible'
                      else 'locked' end,
                 ${input.now}::timestamptz
          from unlock_thresholds ut
          on conflict (facility_id, unlock_type) do update
            set distinct_buyer_count = excluded.distinct_buyer_count,
                required_count = excluded.required_count,
                status = case when v2_seller_unlocks.status = 'granted' then 'granted'
                              when excluded.distinct_buyer_count >= (
                                select case when e.kind = 'individu' then ${INDIVIDUAL_CONFIRMED_SALES_THRESHOLD}::int else ${CONFIRMED_SALES_THRESHOLD}::int end
                                from v2_facilities f
                                left join v2_entities e on e.id = f.entity_id
                                where f.id = excluded.facility_id
                              ) then 'eligible'
                              else 'locked' end,
                granted_at = case when v2_seller_unlocks.status <> 'granted'
                                   and exists (select 1 from bonus_grant bg where bg.facility_id = excluded.facility_id)
                                   then ${input.now}::timestamptz
                                   else v2_seller_unlocks.granted_at end,
                updated_at = excluded.updated_at
          returning facility_id
        ),
        audited as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason, created_at)
          select e.actor_account_id, 'transaction_rated', 'transaction', e.transaction_id::text, ${input.correlationId}, 'buyer_submitted_rating', ${input.now}::timestamptz
          from eligible e
          where e.current_state in ('received', 'rated')
          on conflict (correlation_id, event_type, entity_type, entity_id) do nothing
          returning entity_id
        ),
        intent_completed as (
          update v2_purchase_intents pi
          set state = 'completed'
          from closed_event c
          join v2_transaction_snapshots s on s.transaction_id = c.transaction_id
          where pi.id = s.intent_id
            and pi.state <> 'completed'
          returning pi.id
        ),
        -- FF-8 : décrément du stock à la clôture. Ancré sur closed_event, qui est
        -- « on conflict do nothing returning » : sur un replay de notation la CTE
        -- est vide, donc le stock n'est décrémenté qu'une fois par transaction.
        stock_settle as (
          update v2_products p
          set quantity_allocated_omni = greatest(p.quantity_allocated_omni - s.quantity, 0),
              quantity_reserved_omni = greatest(p.quantity_reserved_omni - s.quantity, 0)
          from closed_event c
          join v2_transaction_snapshots s on s.transaction_id = c.transaction_id
          where p.id = s.product_id
          returning p.id
        )
        select r.id, r.transaction_id, r.score, r.note
        from rating_present r
        join eligible e on e.transaction_id = r.transaction_id
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new TransactionPolicyError('Rating is available only after the Buyer confirms receipt.');
      return { ratingId: String(row.id), transactionId: String(row.transaction_id), score: Number(row.score), note: row.note === null || row.note === undefined ? null : String(row.note), state: 'rated' };
    },

    async transitionTransaction(input: {
      authUserId: string;
      transactionId: string;
      from: TransactionState;
      to: TransactionState;
      actorRole: 'buyer' | 'seller';
      correlationId: string;
      now: string;
    }): Promise<TransactionTransitionPersistenceResult> {
      const rows = await retryDatabase(() => sql`
        with actor as (
          select a.id as actor_account_id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ),
        locked as (
          select
            s.transaction_id,
            a.actor_account_id,
            coalesce((
              select e.state
              from v2_transaction_events e
              where e.transaction_id = s.transaction_id
              order by e.created_at desc, e.state_rank desc
              limit 1
            ), 'intent_created') as current_state
          from v2_transaction_snapshots s
          join v2_transaction_members m on m.transaction_id = s.transaction_id
          join actor a on a.actor_account_id = m.account_id
          where s.transaction_id = ${input.transactionId}::uuid
            and m.role = ${input.actorRole}::text
          for update of s
        ),
        eligible as (
          select * from locked
          where current_state = ${input.to}
             or (
               current_state = ${input.from}
               and (
                 (${input.actorRole}::text = 'seller' and current_state = 'qr_ready' and ${input.to}::text = 'qr_verified')
                 or (${input.actorRole}::text = 'buyer' and current_state = 'qr_verified' and ${input.to}::text = 'payment_declared')
                 or (${input.actorRole}::text = 'seller' and current_state = 'payment_declared' and ${input.to}::text = 'payment_confirmed')
                 or (${input.actorRole}::text = 'seller' and current_state = 'payment_confirmed' and ${input.to}::text = 'fulfilment_pending')
                 or (${input.actorRole}::text = 'seller' and current_state = 'fulfilment_pending' and ${input.to}::text = 'fulfilled')
                 or (${input.actorRole}::text = 'buyer' and current_state = 'fulfilled' and ${input.to}::text = 'received')
                 or (${input.actorRole}::text = 'buyer' and current_state = 'received' and ${input.to}::text = 'rated')
               )
             )
        ),
        inserted as (
          insert into v2_transaction_events (transaction_id, actor_account_id, state, metadata, created_at)
          select e.transaction_id, e.actor_account_id, ${input.to}::text, jsonb_build_object('from', e.current_state, 'actor_role', ${input.actorRole}::text), ${input.now}::timestamptz
          from eligible e
          where e.current_state <> ${input.to}
          on conflict (transaction_id, state) do nothing
          returning transaction_id, state
        ),
        replayed as (
          select e.transaction_id, e.current_state, e.current_state as event_state, e.actor_account_id
          from eligible e
          where e.current_state = ${input.to}
        ),
        result as (
          select i.transaction_id, ${input.from}::text as current_state, i.state as event_state, e.actor_account_id
          from inserted i
          join eligible e on e.transaction_id = i.transaction_id
          union all
          select transaction_id, current_state, event_state, actor_account_id from replayed
        ),
        audited as (
          insert into v2_audit_events
            (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason, created_at)
          select r.actor_account_id, 'transaction_state_transition', 'transaction', r.transaction_id::text, ${input.correlationId}, ${input.from}::text || '->' || ${input.to}::text, ${input.now}::timestamptz
          from result r
          on conflict (correlation_id, event_type, entity_type, entity_id) do nothing
          returning entity_id
        ),
        -- FF-7 — notifie la contrepartie (« à vous d'agir ») à chaque transition acceptée.
        counterparty as (
          select distinct r.transaction_id, m.account_id as recipient_account_id
          from result r
          join v2_transaction_members m on m.transaction_id = r.transaction_id
          where m.role <> ${input.actorRole}::text
        ),
        notified as (
          insert into v2_notification_events (recipient_account_id, event_type, entity_type, entity_id, dedupe_key, payload, correlation_id)
          select c.recipient_account_id, 'transaction_turn', 'transaction', c.transaction_id::text,
                 c.transaction_id::text || ':' || ${input.to}::text || ':turn',
                 jsonb_build_object('state', ${input.to}::text, 'from', ${input.from}::text, 'actorRole', ${input.actorRole}::text),
                 ${input.correlationId}
          from counterparty c
          on conflict (recipient_account_id, dedupe_key) do nothing
          returning id, recipient_account_id
        ),
        deliveries as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select id, 'in_app', 'queued' from notified
          on conflict (event_id, channel) do nothing
          returning id
        ),
        -- Push web seulement si le destinataire a un abonnement actif (canal existant).
        push_deliveries as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select n.id, 'web_push', 'queued'
          from notified n
          join v2_web_push_subscriptions s on s.account_id = n.recipient_account_id
          where s.permission_state = 'granted' and s.revoked_at is null
          on conflict (event_id, channel) do nothing
          returning id
        )
        select transaction_id, current_state, event_state, actor_account_id from result
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new TransactionPolicyError('Transaction state is stale, membership is invalid, or the actor transition is not allowed.');
      return {
        accepted: true,
        transactionId: String(row.transaction_id),
        from: input.from,
        to: input.to,
        actorRole: input.actorRole,
      };
    },

    async getWalletOverview(input: { authUserId: string }): Promise<WalletOverviewResult | null> {
      const walletRows = await retryDatabase(() => sql`
        insert into v2_wallets (account_id)
        select a.id
        from v2_accounts a
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        on conflict (account_id) do update set currency = v2_wallets.currency
        returning id, account_id, currency
      `);
      const wallet = (walletRows as Record<string, unknown>[])[0];
      if (!wallet) return null;
      const walletId = String(wallet.id);
      const [balanceRows, entryRows, facilityRows] = await Promise.all([
        retryDatabase(() => sql`
          select coalesce(sum(case when e.kind in ('recharge', 'bonus_grant', 'reversal', 'coupon_credit') then e.amount_minor else -e.amount_minor end), 0)::int as balance_minor
          from v2_wallet_ledger_entries e
          where e.wallet_id = ${walletId}::uuid and e.status = 'confirmed'
        `),
        retryDatabase(() => sql`
          select id, kind, amount_minor, status, reference, facility_id, created_at, confirmed_at
          from v2_wallet_ledger_entries
          where wallet_id = ${walletId}::uuid
          order by created_at desc, id desc
          limit 20
        `),
        retryDatabase(() => sql`
          select f.id as facility_id, f.name as facility_name,
                 -- R-4b : repli sans entitlement — lire l'ENTITE d'abord, sinon le lieu.
                 coalesce(e.commercial_plan, f.commercial_plan) as commercial_plan,
                 coalesce(last_entitlement.price_minor, ${convertUsdMinorToLocal(OMNI_PLAN_PRICES_USD_MINOR.sellerPro, OMNI_DEFAULT_LOCAL_CURRENCY)})::int as pro_price_minor,
                 coalesce(last_entitlement.billing_currency, ${OMNI_DEFAULT_LOCAL_CURRENCY}) as billing_currency,
                 last_entitlement.id as entitlement_id,
                 last_entitlement.starts_at,
                 last_entitlement.ends_at,
                 last_entitlement.state as entitlement_state,
                 coalesce(last_entitlement.renewal_opt_in, false) as renewal_opt_in,
                 ${OMNI_PLAN_PRICES_USD_MINOR.sellerPro}::int as base_pro_price_usd_minor,
                 ${OMNI_BASE_CURRENCY} as base_billing_currency
          from v2_facilities f
          left join v2_entities e on e.id = f.entity_id
          join v2_accounts a on a.id = f.account_id
          join v2_facility_slots fs on fs.facility_id = f.id and fs.account_id = a.id and fs.status = 'assigned'
          left join lateral (
            select ent.price_minor, ent.billing_currency, ent.renewal_opt_in, ent.starts_at, ent.ends_at, ent.state, ent.id
            from v2_facility_entitlements ent
            where ent.facility_id = f.id and ent.entitlement_kind = 'facility_pro'
            order by ent.created_at desc, ent.id desc
            limit 1
          ) last_entitlement on true
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
          order by f.name asc, f.id asc
        `),
      ]);
      const balance = (balanceRows as Record<string, unknown>[])[0];
      return {
        walletId,
        currency: String(wallet.currency ?? 'XOF'),
        balanceMinor: Number(balance?.balance_minor ?? 0),
        entries: (entryRows as Record<string, unknown>[]).map((row) => ({
          id: String(row.id),
          kind: String(row.kind) as WalletOverviewResult['entries'][number]['kind'],
          amountMinor: Number(row.amount_minor),
          status: String(row.status) as WalletOverviewResult['entries'][number]['status'],
          reference: String(row.reference),
          facilityId: row.facility_id === null || row.facility_id === undefined ? null : String(row.facility_id),
          createdAt: new Date(String(row.created_at)).toISOString(),
          confirmedAt: row.confirmed_at === null || row.confirmed_at === undefined ? null : new Date(String(row.confirmed_at)).toISOString(),
        })),
        facilities: (facilityRows as Record<string, unknown>[]).map((row) => {
          const nowMs = Date.now();
          const endsAtMs = row.ends_at ? new Date(String(row.ends_at)).getTime() : null;
          const activeNow = String(row.entitlement_state) === 'active' && (endsAtMs === null || endsAtMs > nowMs);
          const daysLeft = endsAtMs !== null ? Math.max(0, Math.ceil((endsAtMs - nowMs) / 86400000)) : 0;
          const plan = activeNow ? 'pro_active' : row.entitlement_id ? 'pro_expired' : String(row.commercial_plan) === 'pro_active' ? 'pro_active' : String(row.commercial_plan) === 'pro_expired' ? 'pro_expired' : 'free';
          return {
            facilityId: String(row.facility_id),
            facilityName: String(row.facility_name),
            plan,
            slotState: 'active' as const,
            proPriceMinor: Number(row.pro_price_minor),
            billingCurrency: String(row.billing_currency),
            baseProPriceUsdMinor: Number(row.base_pro_price_usd_minor),
            baseBillingCurrency: String(row.base_billing_currency),
            proEndsAt: row.ends_at ? new Date(String(row.ends_at)).toISOString() : null,
            renewalOptIn: Boolean(row.renewal_opt_in),
            daysLeft,
          };
        }),
      };
    },

    async unlockFacilityBonus(input: {
      authUserId: string;
      facilityId: string;
      now: string;
    }): Promise<FacilityBonusPersistenceResult> {
      const reference = `facility-bonus:${input.facilityId}`;
      // D-H/UM-6 : même source unique que `submitTransactionRating` (le grant « une fois »
      // et le déblocage explicite doivent créditer le MÊME montant).
      const sellerBonusLocalMinor = convertUsdMinorToLocal(SELLER_BONUS_USD_MINOR, OMNI_DEFAULT_LOCAL_CURRENCY);
      const rows = await retryDatabase(() => sql`
        with facility as (
          -- C-6/S-14 : le seuil suit le volume. Un particulier (individu) prouve par 1 vente,
          -- un commerce par 3. Un seuil de 3 en dur bloquait le particulier pourtant eligible.
          select f.id as facility_id, f.account_id
          from v2_facilities f
          left join v2_entities e on e.id = f.entity_id
          join v2_accounts a on a.id = f.account_id
          where f.id = ${input.facilityId}::uuid
            and a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
            and coalesce(e.trust_state, f.trust_state) = 'confirmed'
            and coalesce(e.qualifying_sales, f.qualifying_sales) >= case when e.kind = 'individu' then ${INDIVIDUAL_CONFIRMED_SALES_THRESHOLD}::int else ${CONFIRMED_SALES_THRESHOLD}::int end
          for update of f
        ),
        wallet as (
          select w.id as wallet_id
          from v2_wallets w
          join facility f on f.account_id = w.account_id
          for update of w
        ),
        existing as (
          select e.id, e.wallet_id, e.facility_id
          from v2_wallet_ledger_entries e
          join wallet w on w.wallet_id = e.wallet_id
          where e.kind = 'bonus_grant'
            and e.reference = ${reference}
        ),
        unlocked as (
          update v2_facilities f
          set bonus_unlocked_at = ${input.now}::timestamptz,
              updated_at = ${input.now}::timestamptz
          from facility eligible
          where f.id = eligible.facility_id
            and f.bonus_unlocked_at is null
          returning f.id as facility_id
        ),
        grant as (
          insert into v2_wallet_ledger_entries
            (wallet_id, kind, amount_minor, status, reference, facility_id, created_at, confirmed_at)
          select w.wallet_id, 'bonus_grant', ${sellerBonusLocalMinor}, 'confirmed', ${reference}, u.facility_id, ${input.now}::timestamptz, ${input.now}::timestamptz
          from wallet w
          join unlocked u on true
          on conflict (wallet_id, kind, reference) do nothing
          returning id, wallet_id, facility_id
        ),
        unlock_marking as (
          update v2_seller_unlocks su
          set status = 'granted',
              granted_at = ${input.now}::timestamptz,
              updated_at = ${input.now}::timestamptz
          from grant g
          where su.facility_id = g.facility_id
            and su.unlock_type = 'pro_test_credit_20_usd'
          returning su.facility_id
        )
        select g.id, g.wallet_id, g.facility_id from grant g
        union all
        select e.id, e.wallet_id, e.facility_id from existing e
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new WalletPolicyError('Facility bonus requires confirmed trust, three qualifying sales and an owned wallet.');
      return {
        ledgerEntryId: String(row.id),
        walletId: String(row.wallet_id),
        kind: 'bonus_grant',
        amountMinor: sellerBonusLocalMinor,
        status: 'confirmed',
        facilityId: String(row.facility_id),
      };
    },

    async getFacilityBonusStatus(input: { authUserId: string; facilityId: string }): Promise<FacilityBonusStatus> {
      const sellerBonusLocalMinor = convertUsdMinorToLocal(SELLER_BONUS_USD_MINOR, OMNI_DEFAULT_LOCAL_CURRENCY);
      const rows = await retryDatabase(() => sql`
        select
          f.id as facility_id,
          u.unlock_type,
          u.distinct_buyer_count,
          u.required_count,
          u.status,
          u.amount_minor,
          coalesce(e.trust_state, f.trust_state) as trust_state,
          coalesce(e.qualifying_sales, f.qualifying_sales) as qualifying_sales,
          f.bonus_unlocked_at,
          case when e.kind = 'individu' then ${INDIVIDUAL_CONFIRMED_SALES_THRESHOLD}::int else ${CONFIRMED_SALES_THRESHOLD}::int end as kind_required_count
        from v2_facilities f
        left join v2_entities e on e.id = f.entity_id
        join v2_accounts a on a.id = f.account_id
        left join v2_seller_unlocks u on u.facility_id = f.id and u.unlock_type = 'pro_test_credit_20_usd'
        where f.id = ${input.facilityId}::uuid
          and a.auth_user_id = ${input.authUserId}
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) {
        return {
          facilityId: input.facilityId,
          unlockType: 'pro_test_credit_20_usd',
          distinctBuyerCount: 0,
          requiredCount: 3,
          status: 'locked',
          amountMinor: sellerBonusLocalMinor,
          trustState: 'unconfirmed',
          qualifyingSales: 0,
          bonusUnlockedAt: null,
        };
      }
      // R-4c : le seuil affiche suit le VOLUME (particulier 1 / commerce 3), comme le chemin d'ecriture.
      // Avant, une entite 'individu' sans vente affichait '0/3' alors que la porte en exigeait 1.
      if (row.unlock_type === null || row.unlock_type === undefined) {
        return {
          facilityId: String(row.facility_id),
          unlockType: 'pro_test_credit_20_usd',
          distinctBuyerCount: 0,
          requiredCount: Number(row.kind_required_count),
          status: 'locked',
          amountMinor: sellerBonusLocalMinor,
          trustState: String(row.trust_state) as 'unclaimed' | 'verification_draft' | 'verification_submitted' | 'admin_review' | 'certified' | 'unconfirmed' | 'confirmed' | 'rejected' | 'suspended',
          qualifyingSales: Number(row.qualifying_sales ?? 0),
          bonusUnlockedAt: null,
        };
      }
      return {
        facilityId: String(row.facility_id),
        unlockType: String(row.unlock_type) as 'pro_test_credit_20_usd',
        distinctBuyerCount: Number(row.distinct_buyer_count),
        // R-4c : la ligne stockee peut avoir ete ecrite avant le correctif (required_count = DEFAULT 3).
        // Le seuil affiche suit donc le VOLUME calcule, pas la valeur stockee.
        requiredCount: Number(row.kind_required_count),
        status: String(row.status) as 'locked' | 'eligible' | 'granted',
        amountMinor: Number(row.amount_minor),
        trustState: String(row.trust_state) as 'unclaimed' | 'verification_draft' | 'verification_submitted' | 'admin_review' | 'certified' | 'unconfirmed' | 'confirmed' | 'rejected' | 'suspended',
        qualifyingSales: Number(row.qualifying_sales),
        bonusUnlockedAt: row.bonus_unlocked_at === null || row.bonus_unlocked_at === undefined ? null : new Date(String(row.bonus_unlocked_at)).toISOString(),
      };
    },

    async createWalletRecharge(input: {
      authUserId: string;
      amountMinor: number;
      currency: string;
      idempotencyKey: string;
      callbackUrl: string;
      customer: { email: string | null; firstName?: string | null; lastName?: string | null };
      purpose?: 'wallet' | 'pack';
      packCredits?: number | null;
    }): Promise<WalletRechargePersistenceResult> {
      if (!Number.isInteger(input.amountMinor) || input.amountMinor < 100 || input.amountMinor > 100000000) {
        throw new WalletPolicyError('Recharge amount must be between 100 and 100,000,000 minor units.');
      }
      const currency = input.currency.trim().toUpperCase();
      if (currency !== 'XOF' || !input.idempotencyKey.trim() || input.idempotencyKey.length > 180) {
        throw new WalletPolicyError('Recharge currency or idempotency key is invalid.');
      }
      if (!isFedaPayConfigured()) {
        throw new WalletPolicyError('FedaPay recharge is not configured for this environment.');
      }
      const purpose = input.purpose === 'pack' ? 'pack' : 'wallet';
      const packCredits = purpose === 'pack' && Number.isInteger(input.packCredits) && Number(input.packCredits) > 0 ? Number(input.packCredits) : null;
      if (purpose === 'pack' && (packCredits === null || input.amountMinor < 100)) {
        throw new WalletPolicyError('A bulk pack recharge requires a positive pack size and a valid amount.');
      }
      const existingRows = await retryDatabase(() => sql`
        select r.id, r.account_id, r.amount_minor, r.currency, r.status, r.provider_transaction_id, r.checkout_url, r.purpose, r.pack_credits
        from v2_wallet_recharge_intents r
        join v2_accounts a on a.id = r.account_id
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
          and r.idempotency_key = ${input.idempotencyKey}
        limit 1
      `);
      const existing = (existingRows as Record<string, unknown>[])[0];
      if (existing) {
        if (Number(existing.amount_minor) !== input.amountMinor || String(existing.currency) !== currency) {
          throw new WalletPolicyError('The recharge idempotency key is already used with different terms.');
        }
        if (!existing.provider_transaction_id || !existing.checkout_url || String(existing.status) !== 'pending') {
          throw new WalletPolicyError('The existing recharge cannot be resumed automatically.');
        }
        return { rechargeId: String(existing.id), accountId: String(existing.account_id), amountMinor: Number(existing.amount_minor), currency, status: 'pending', providerTransactionId: String(existing.provider_transaction_id), checkoutUrl: String(existing.checkout_url), purpose: String(existing.purpose) === 'pack' ? 'pack' : 'wallet', packCredits: existing.pack_credits === null || existing.pack_credits === undefined ? null : Number(existing.pack_credits) };
      }
      const intentRows = await retryDatabase(() => sql`
        insert into v2_wallet_recharge_intents (account_id, wallet_id, amount_minor, currency, idempotency_key, purpose, pack_credits)
        select a.id, w.id, ${input.amountMinor}, ${currency}, ${input.idempotencyKey}, ${purpose}, ${packCredits}
        from v2_accounts a
        join v2_wallets w on w.account_id = a.id
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        returning id, account_id
      `);
      const intent = (intentRows as Record<string, unknown>[])[0];
      if (!intent) throw new WalletPolicyError('An active account Wallet is required for recharge.');
      const checkout = await createFedaPayCheckout({
        rechargeId: String(intent.id),
        amountMinor: input.amountMinor,
        currency,
        description: purpose === 'pack' ? `Pack crédits bulk ${packCredits ?? ''}` : 'Recharge Omni Wallet',
        callbackUrl: input.callbackUrl,
        customer: input.customer,
      });
      const updatedRows = await retryDatabase(() => sql`
        update v2_wallet_recharge_intents
        set provider_transaction_id = ${checkout.transactionId}, checkout_url = ${checkout.checkoutUrl}, updated_at = now()
        where id = ${String(intent.id)}::uuid and status = 'pending'
        returning id, account_id, amount_minor, currency, status, provider_transaction_id, checkout_url, purpose, pack_credits
      `);
      const updated = (updatedRows as Record<string, unknown>[])[0];
      if (!updated) throw new WalletPolicyError('Recharge state changed while creating the provider checkout.');
      return { rechargeId: String(updated.id), accountId: String(updated.account_id), amountMinor: Number(updated.amount_minor), currency: String(updated.currency), status: 'pending', providerTransactionId: String(updated.provider_transaction_id), checkoutUrl: String(updated.checkout_url), purpose: String(updated.purpose) === 'pack' ? 'pack' : 'wallet', packCredits: updated.pack_credits === null || updated.pack_credits === undefined ? null : Number(updated.pack_credits) };
    },

    async getBulkPacks(): Promise<BulkPackCatalogItem[]> {
      return BULK_PACKS.map((p) => ({ id: p.id, credits: p.credits, priceMinor: p.priceMinor, billingCurrency: p.billingCurrency }));
    },

    async createBulkPackRecharge(input: {
      authUserId: string;
      packId: string;
      idempotencyKey: string;
      callbackUrl: string;
      customer: { email: string | null; firstName?: string | null; lastName?: string | null };
    }): Promise<WalletRechargePersistenceResult> {
      const pack = bulkPackById(input.packId.trim());
      if (!pack) throw new WalletPolicyError('The requested bulk pack does not exist.');
      return this.createWalletRecharge({
        authUserId: input.authUserId,
        amountMinor: pack.priceMinor,
        currency: pack.billingCurrency,
        idempotencyKey: input.idempotencyKey,
        callbackUrl: input.callbackUrl,
        customer: input.customer,
        purpose: 'pack',
        packCredits: pack.credits,
      });
    },

    async reconcileWalletRecharge(input: {
      providerTransactionId: string;
      providerEventId: string;
      status: 'pending' | 'approved' | 'declined' | 'canceled';
      amountMinor: number;
      currency: string;
      omniRechargeId: string | null;
      now: string;
    }): Promise<{ status: 'pending' | 'confirmed' | 'failed' | 'canceled' | 'ignored'; rechargeId?: string; ledgerEntryId?: string; packCreditsGranted?: number | null }> {
      const providerTransactionId = input.providerTransactionId.trim();
      const providerEventId = input.providerEventId.trim();
      if (!providerTransactionId || !providerEventId || !Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
        throw new WalletPolicyError('FedaPay webhook payload is invalid.');
      }
      const currency = input.currency.trim().toUpperCase();
      if (currency !== 'XOF') throw new WalletPolicyError('FedaPay webhook currency is not supported.');
      const existingEventRows = await retryDatabase(() => sql`
        select id from v2_wallet_recharge_intents where provider_event_id = ${providerEventId} limit 1
      `);
      if ((existingEventRows as Record<string, unknown>[])[0]) return { status: 'ignored' };
      const intentRows = await retryDatabase(() => sql`
        select r.id, r.account_id, r.wallet_id, r.amount_minor, r.currency, r.status, r.provider_transaction_id
        from v2_wallet_recharge_intents r
        where r.provider_transaction_id = ${providerTransactionId}
        limit 1
      `);
      const intent = (intentRows as Record<string, unknown>[])[0];
      if (!intent) throw new WalletPolicyError('FedaPay webhook does not match a pending Omni recharge.');
      if (input.omniRechargeId && String(intent.id) !== input.omniRechargeId) throw new WalletPolicyError('FedaPay webhook reference does not match the Omni recharge.');
      if (Number(intent.amount_minor) !== input.amountMinor || String(intent.currency).toUpperCase() !== currency) throw new WalletPolicyError('FedaPay webhook amount or currency does not match the Omni recharge.');
      if (String(intent.status) !== 'pending') return { status: String(intent.status) === 'confirmed' ? 'confirmed' : String(intent.status) === 'failed' ? 'failed' : 'canceled', rechargeId: String(intent.id) };
      const nextStatus = input.status === 'approved' ? 'confirmed' : input.status === 'canceled' ? 'canceled' : input.status === 'declined' ? 'failed' : 'pending';
      if (nextStatus === 'pending') return { status: 'pending', rechargeId: String(intent.id) };
      const rows = await retryDatabase(() => sql`
        with locked as (
          select r.id, r.wallet_id, r.account_id, r.amount_minor, r.currency, r.purpose, r.pack_credits
          from v2_wallet_recharge_intents r
          join v2_accounts a on a.id = r.account_id
          where r.id = ${String(intent.id)}::uuid and r.status = 'pending' and a.suspended_at is null
          for update of r
        ), ledger as (
          insert into v2_wallet_ledger_entries (wallet_id, kind, amount_minor, status, reference, created_at, confirmed_at)
          select l.wallet_id, 'recharge', l.amount_minor, 'confirmed', ${`fedapay:${providerTransactionId}`}, ${input.now}::timestamptz, ${input.now}::timestamptz
          from locked l
          where ${nextStatus} = 'confirmed'
          on conflict (wallet_id, kind, reference) do nothing
          returning id
        ), updated as (
          update v2_wallet_recharge_intents r
          set status = ${nextStatus}, provider_event_id = ${providerEventId}, confirmed_at = case when ${nextStatus} = 'confirmed' then ${input.now}::timestamptz else null end, updated_at = ${input.now}::timestamptz
          from locked l
          where r.id = l.id
          returning r.id
        ), pack_credit as (
          insert into v2_availability_credit_ledger (buyer_account_id, kind, amount, reason, recharge_intent_id)
          select l.account_id, 'pack_credit', l.pack_credits, ${`bulk pack recharge ${providerTransactionId}`}, l.id
          from locked l
          where ${nextStatus} = 'confirmed' and l.purpose = 'pack'
          on conflict (recharge_intent_id) do nothing
          returning id, recharge_intent_id
        ), grant_extra as (
          insert into v2_buyer_credit_accounts (buyer_account_id, plan, monthly_quota, period_month, extra_credits)
          select l.account_id, 'free', 3, to_char(now(), 'YYYY-MM'), l.pack_credits
          from pack_credit pc
          join locked l on l.id = pc.recharge_intent_id
          where l.purpose = 'pack' and ${nextStatus} = 'confirmed'
          on conflict (buyer_account_id) do update set
            extra_credits = v2_buyer_credit_accounts.extra_credits + excluded.extra_credits,
            updated_at = now()
          returning buyer_account_id
        )
        select u.id as recharge_id, (select id from ledger limit 1) as ledger_entry_id, (select id from pack_credit limit 1) as pack_credit_id, (select l.pack_credits from pack_credit pc join locked l on l.id = pc.recharge_intent_id limit 1) as pack_credits_granted from updated u
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) return { status: 'ignored' };
      return { status: nextStatus, rechargeId: String(row.recharge_id), ledgerEntryId: row.ledger_entry_id ? String(row.ledger_entry_id) : undefined, packCreditsGranted: row.pack_credits_granted === null || row.pack_credits_granted === undefined ? undefined : Number(row.pack_credits_granted) };
    },

    async reconcilePendingRecharges(input: { authUserId: string; now: string }): Promise<{
      authorized: boolean;
      rechecked: number;
      credited: number;
      unchanged: number;
      skipped: { providerTransactionId: string; providerStatus: string | null; reason: string }[];
      errors: { providerTransactionId: string; message: string }[];
    }> {
      const actorRows = await retryDatabase(() => sql`
        with admin as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role = 'admin' AND ar.status = 'active'
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
          limit 1
        )
        select 1
        from admin
      `);
      const pendingRows = (await retryDatabase(() => sql`
        select r.id, r.provider_transaction_id, r.wallet_id, r.account_id, r.amount_minor, r.currency
        from v2_wallet_recharge_intents r
        where r.status = 'pending'
          and r.provider_transaction_id is not null
        order by r.created_at
      `)) as unknown as Record<string, unknown>[];
      const errors: { providerTransactionId: string; message: string }[] = [];
      const skipped: { providerTransactionId: string; providerStatus: string | null; reason: string }[] = [];
      let credited = 0;
      for (const pending of pendingRows as Record<string, unknown>[]) {
        const providerTransactionId = String(pending.provider_transaction_id).trim();
        try {
          const snapshot = await fetchFedaPayTransaction(providerTransactionId);
          if (snapshot.status !== 'approved') {
            skipped.push({ providerTransactionId, providerStatus: snapshot.status, reason: 'not_approved' });
            continue;
          }
          if (!snapshot.omniRechargeId) {
            skipped.push({ providerTransactionId, providerStatus: snapshot.status, reason: 'missing_reference' });
            continue;
          }
          const outcome = await this.reconcileWalletRecharge({
            providerTransactionId,
            providerEventId: `fedapay:${providerTransactionId}:admin-reconcile`,
            status: 'approved',
            amountMinor: snapshot.amountMinor,
            currency: snapshot.currency ?? 'XOF',
            omniRechargeId: snapshot.omniRechargeId,
            now: input.now,
          });
          if (outcome.status === 'confirmed') credited += 1;
        } catch (caught) {
          errors.push({ providerTransactionId, message: caught instanceof Error ? caught.message : String(caught) });
        }
      }
      return {
        authorized: true,
        rechecked: pendingRows.length,
        credited,
        unchanged: skipped.length,
        skipped,
        errors,
      };
    },

    async spendWallet(input: {
      authUserId: string;
      facilityId: string;
      kind: WalletSpendKind;
      amountMinor: number;
      reference: string;
      now: string;
    }): Promise<WalletSpendPersistenceResult> {
      if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0 || !input.reference.trim()) {
        throw new WalletPolicyError('Wallet spend amount and reference are invalid.');
      }
      const rows = await retryDatabase(() => sql`
        with wallet as (
          select w.id as wallet_id, a.id as account_id
          from v2_wallets w
          join v2_accounts a on a.id = w.account_id
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
            and exists (
              select 1 from v2_facilities f
              where f.id = ${input.facilityId}::uuid
                and f.account_id = a.id
            )
          for update of w
        ),
        existing as (
          select e.id, e.wallet_id, e.kind, e.amount_minor, e.status, e.facility_id
          from v2_wallet_ledger_entries e
          join wallet w on w.wallet_id = e.wallet_id
          where e.kind = ${input.kind}
            and e.reference = ${input.reference}
        ),
        balance as (
          select coalesce(sum(
            case when e.kind in ('recharge', 'bonus_grant', 'reversal', 'coupon_credit')
              then e.amount_minor else -e.amount_minor end
          ), 0)::int as balance_minor
          from v2_wallet_ledger_entries e
          join wallet w on w.wallet_id = e.wallet_id
          where e.status = 'confirmed'
        ),
        inserted as (
          insert into v2_wallet_ledger_entries
            (wallet_id, kind, amount_minor, status, reference, facility_id, created_at, confirmed_at)
          select w.wallet_id, ${input.kind}, ${input.amountMinor}, 'confirmed', ${input.reference}, ${input.facilityId}::uuid, ${input.now}::timestamptz, ${input.now}::timestamptz
          from wallet w
          cross join balance b
          where b.balance_minor >= ${input.amountMinor}
            and not exists (select 1 from existing)
          on conflict (wallet_id, kind, reference) do nothing
          returning id, wallet_id, kind, amount_minor, status, facility_id
        )
        select id, wallet_id, kind, amount_minor, status, facility_id from inserted
        union all
        select id, wallet_id, kind, amount_minor, status, facility_id from existing
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new WalletPolicyError('Wallet is unavailable, facility ownership is invalid, or confirmed funds are insufficient.');
      if (
        String(row.kind) !== input.kind
        || Number(row.amount_minor) !== input.amountMinor
        || String(row.facility_id) !== input.facilityId
      ) {
        throw new WalletPolicyError('The wallet reference is already used for a different spend.');
      }
      return {
        ledgerEntryId: String(row.id),
        walletId: String(row.wallet_id),
        kind: row.kind as WalletSpendKind,
        amountMinor: Number(row.amount_minor),
        status: 'confirmed',
        facilityId: String(row.facility_id),
      };
    },

    async activateFacilityPro(input: {
      authUserId: string;
      facilityId: string;
      reference: string;
      now: string;
    }): Promise<FacilityProActivationPersistenceResult> {
      if (!input.reference.trim() || input.reference.length > 180) throw new WalletPolicyError('Pro activation reference is invalid.');
      const rows = await retryDatabase(() => sql`
        with seller as (
          select a.id as account_id, w.id as wallet_id
          from v2_accounts a
          join v2_wallets w on w.account_id = a.id
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
            and a.onboarding_state in ('seller_ready', 'complete')
        ), facility as (
          select f.id as facility_id, f.account_id, f.entity_id,
                 coalesce(last_entitlement.price_minor, ${convertUsdMinorToLocal(OMNI_PLAN_PRICES_USD_MINOR.sellerPro, OMNI_DEFAULT_LOCAL_CURRENCY)})::int as price_minor,
                 coalesce(last_entitlement.billing_currency, ${OMNI_DEFAULT_LOCAL_CURRENCY}) as billing_currency
          from v2_facilities f
          join seller s on s.account_id = f.account_id
          join v2_facility_slots fs on fs.facility_id = f.id and fs.account_id = f.account_id and fs.status = 'assigned'
          left join lateral (
            select e.price_minor, e.billing_currency
            from v2_facility_entitlements e
            -- R-4b : entitlement de l'ENTITE d'abord (facility_id = lieu d'application).
            where e.entitlement_kind = 'facility_pro'
              and (e.facility_id = f.id or (e.entity_id is not null and e.entity_id = f.entity_id))
            order by e.created_at desc, e.id desc
            limit 1
          ) last_entitlement on true
          where f.id = ${input.facilityId}::uuid
          for update of f
        ), active_entitlement as (
          select e.id, e.ends_at
          from v2_facility_entitlements e
          join facility f on f.facility_id = e.facility_id
          where e.entitlement_kind = 'facility_pro' and e.state = 'active' and e.ends_at > ${input.now}::timestamptz
          order by e.ends_at desc
          limit 1
        ), existing_spend as (
          select e.id, e.wallet_id, e.amount_minor, e.facility_id
          from v2_wallet_ledger_entries e
          join seller s on s.wallet_id = e.wallet_id
          where e.kind = 'facility_pro_spend' and e.reference = ${input.reference}
          limit 1
        ), balance as (
          select coalesce(sum(case when e.kind in ('recharge', 'bonus_grant', 'reversal', 'coupon_credit') then e.amount_minor else -e.amount_minor end), 0)::int as balance_minor
          from v2_wallet_ledger_entries e
          join seller s on s.wallet_id = e.wallet_id
          where e.status = 'confirmed'
        ), spend as (
          insert into v2_wallet_ledger_entries (wallet_id, kind, amount_minor, status, reference, facility_id, created_at, confirmed_at)
          select s.wallet_id, 'facility_pro_spend', f.price_minor, 'confirmed', ${input.reference}, f.facility_id, ${input.now}::timestamptz, ${input.now}::timestamptz
          from seller s cross join facility f cross join balance b
          where b.balance_minor >= f.price_minor and not exists (select 1 from active_entitlement) and not exists (select 1 from existing_spend)
          on conflict (wallet_id, kind, reference) do nothing
          returning id, wallet_id, amount_minor, facility_id
        ), effective_spend as (
          select id, wallet_id, amount_minor, facility_id from spend
          union all
          select id, wallet_id, amount_minor, facility_id from existing_spend
          limit 1
        ), entitlement as (
          insert into v2_facility_entitlements (facility_id, entity_id, entitlement_kind, state, starts_at, ends_at, source, price_minor, billing_currency, renewal_opt_in)
          select f.facility_id, f.entity_id, 'facility_pro', 'active', ${input.now}::timestamptz, ${input.now}::timestamptz + interval '30 days', 'wallet', f.price_minor, f.billing_currency, false
          from facility f join effective_spend s on s.facility_id = f.facility_id
          where not exists (select 1 from active_entitlement)
          returning id, facility_id, ends_at
        ), updated as (
          update v2_facilities f
          set commercial_plan = 'pro_active', updated_at = ${input.now}::timestamptz
          from entitlement e
          where f.id = e.facility_id
          returning f.id
        ), updated_entity as (
          -- R-4b : Pro vit sur l'ENTITE (Seed §eco). Sans ce miroir, la porte de publication
          -- (qui lit e.commercial_plan) resterait 'free' pour un vendeur qui a paye.
          update v2_entities e
          set commercial_plan = 'pro_active', updated_at = ${input.now}::timestamptz
          from updated u
          join v2_facilities f on f.id = u.id
          where e.id = f.entity_id
          returning e.id
        )
        select e.id as entitlement_id, e.facility_id, e.ends_at, s.id as spend_ledger_entry_id
        from entitlement e join effective_spend s on s.facility_id = e.facility_id
        union all
        select ae.id as entitlement_id, f.facility_id, ae.ends_at, es.id as spend_ledger_entry_id
        from active_entitlement ae cross join facility f left join existing_spend es on true
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new WalletPolicyError('Pro activation requires an assigned facility slot and sufficient confirmed Wallet funds.');
      return { facilityId: String(row.facility_id), entitlementId: String(row.entitlement_id), endsAt: new Date(String(row.ends_at)).toISOString(), spendLedgerEntryId: String(row.spend_ledger_entry_id ?? '') };
    },

    async getFacilityRenewalStatus(input: { authUserId: string; facilityId: string }): Promise<FacilityRenewalStatus> {
      const rows = await retryDatabase(() => sql`
        with facility as (
          select f.id as facility_id, f.name as facility_name, f.account_id,
                 coalesce(last_entitlement.price_minor, ${convertUsdMinorToLocal(OMNI_PLAN_PRICES_USD_MINOR.sellerPro, OMNI_DEFAULT_LOCAL_CURRENCY)})::int as pro_price_minor,
                 coalesce(last_entitlement.billing_currency, ${OMNI_DEFAULT_LOCAL_CURRENCY}) as billing_currency,
                 coalesce(last_entitlement.renewal_opt_in, false) as renewal_opt_in,
                 last_entitlement.id as entitlement_id,
                 last_entitlement.starts_at,
                 last_entitlement.ends_at,
                 last_entitlement.state as entitlement_state
          from v2_facilities f
          join v2_accounts a on a.id = f.account_id
          left join lateral (
            select e.id, e.state, e.starts_at, e.ends_at, e.price_minor, e.billing_currency, e.renewal_opt_in
            from v2_facility_entitlements e
            -- R-4b : entitlement de l'ENTITE d'abord (facility_id = lieu d'application).
            where e.entitlement_kind = 'facility_pro'
              and (e.facility_id = f.id or (e.entity_id is not null and e.entity_id = f.entity_id))
            order by e.created_at desc, e.id desc
            limit 1
          ) last_entitlement on true
          where f.id = ${input.facilityId}::uuid
            and a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ), wallet as (
          select w.id as wallet_id
          from v2_wallets w
          join facility f on f.account_id = w.account_id
        ), balance as (
          select coalesce(sum(case when e.kind in ('recharge', 'bonus_grant', 'reversal', 'coupon_credit') then e.amount_minor else -e.amount_minor end), 0)::int as balance_minor
          from v2_wallet_ledger_entries e
          join wallet w on w.wallet_id = e.wallet_id
          where e.status = 'confirmed'
        )
        select
          f.facility_id, f.facility_name, f.pro_price_minor, f.billing_currency,
          f.renewal_opt_in, f.entitlement_id, f.starts_at, f.ends_at, f.entitlement_state,
          ${OMNI_PLAN_PRICES_USD_MINOR.sellerPro}::int as base_pro_price_usd_minor,
          ${OMNI_BASE_CURRENCY} as base_billing_currency,
          b.balance_minor
        from facility f cross join balance b
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new SellerAuthorizationPolicyError('Facility not found or not owned by the current user.');
      const nowMs = Date.now();
      const endsAtMs = row.ends_at ? new Date(String(row.ends_at)).getTime() : null;
      const daysLeft = endsAtMs !== null ? Math.max(0, Math.ceil((endsAtMs - nowMs) / 86400000)) : 0;
      const activeNow = String(row.entitlement_state) === 'active' && (endsAtMs === null || endsAtMs > nowMs);
      const plan = activeNow ? 'pro_active' : row.entitlement_id || String(row.entitlement_state) === 'active' || String(row.entitlement_state) === 'expired' ? 'pro_expired' : 'free';
      const price = Number(row.pro_price_minor);
      const balanceMinor = Number(row.balance_minor ?? 0);
      return {
        facilityId: String(row.facility_id),
        facilityName: String(row.facility_name),
        plan,
        entitlementId: row.entitlement_id ? String(row.entitlement_id) : null,
        startsAt: row.starts_at ? new Date(String(row.starts_at)).toISOString() : null,
        endsAt: row.ends_at ? new Date(String(row.ends_at)).toISOString() : null,
        renewalOptIn: Boolean(row.renewal_opt_in),
        daysLeft,
        proPriceMinor: price,
        billingCurrency: String(row.billing_currency),
        baseProPriceUsdMinor: Number(row.base_pro_price_usd_minor),
        baseBillingCurrency: String(row.base_billing_currency),
        walletBalanceMinor: balanceMinor,
        sufficientFunds: balanceMinor >= price,
      };
    },

    async getFacilityAnalytics(input: { authUserId: string; facilityId: string }): Promise<SellerFacilityAnalytics> {
      const rows = await retryDatabase(() => sql`
        with facility as (
          select f.id as facility_id, f.name as facility_name, f.account_id
          from v2_facilities f
          join v2_accounts a on a.id = f.account_id
          where f.id = ${input.facilityId}::uuid
            and a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ),
        requests as (
          select r.id
          from v2_availability_requests r
          join facility f on f.facility_id = any(r.facility_scope)
        ),
        responses as (
          select ar.id
          from v2_availability_responses ar
          join facility f on f.facility_id = ar.facility_id
        ),
        transactions as (
          select s.transaction_id, s.buyer_account_id, s.net_amount_minor, s.unit_price_minor, s.created_at
          from v2_transaction_snapshots s
          join facility f on f.facility_id = s.facility_id
        ),
        qr_scans as (
          select q.transaction_id, q.verified_at, s.created_at
          from v2_qr_tokens q
          join transactions s on s.transaction_id = q.transaction_id
          where q.verified_at is not null
        ),
        closed_tx as (
          select e.transaction_id
          from v2_transaction_events e
          join transactions s on s.transaction_id = e.transaction_id
          where e.state = 'closed'
        )
        select
          f.facility_id,
          f.facility_name,
          (select count(*)::int from requests) as requests,
          (select count(*)::int from responses) as responses_available,
          (select count(*)::int from transactions) as transactions_started,
          (select count(*)::int from qr_scans) as qr_scans_verified,
          (select count(*)::int from closed_tx) as transactions_closed,
          (select coalesce(sum(s.net_amount_minor), 0)::int from transactions s join closed_tx c on c.transaction_id = s.transaction_id) as gross_revenue_minor,
          (select
             case when count(*) = 0 then null
             else round(avg(extract(epoch from (qr.verified_at - qr.created_at)) * 1000))::bigint end
           from qr_scans qr
          ) as scan_to_verify_avg_ms
        from facility f
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new SellerAuthorizationPolicyError('Facility not found or not owned by the current user.');
      return {
        facilityId: String(row.facility_id),
        facilityName: String(row.facility_name),
        requests: Number(row.requests),
        responsesAvailable: Number(row.responses_available),
        transactionsStarted: Number(row.transactions_started),
        qrScansVerified: Number(row.qr_scans_verified),
        transactionsClosed: Number(row.transactions_closed),
        grossRevenueMinor: Number(row.gross_revenue_minor),
        billingCurrency: OMNI_DEFAULT_LOCAL_CURRENCY,
        scanToVerifyAvgMs: row.scan_to_verify_avg_ms === null || row.scan_to_verify_avg_ms === undefined ? null : Number(row.scan_to_verify_avg_ms),
      };
    },

    async createAdCampaign(input: { authUserId: string; facilityId: string; name: string; budgetMinor: number; startsAt: string; endsAt: string }): Promise<AdCampaignCreateResult> {
      if (input.budgetMinor <= 0 || input.startsAt >= input.endsAt) {
        throw new WalletPolicyError('Ad campaign requires a positive budget and a window where the start is before the end.');
      }
      const rows = await retryDatabase(() => sql`
        with facility as (
          select f.id as facility_id, f.name as facility_name, f.account_id,
                 -- R-4b / D-04 : capacite Pro = ENTITLEMENT VIVANT, jamais la colonne commercial_plan
                 -- (jamais remise a 'free') — sinon un Pro echou resterait 'pro' a vie ici.
                 exists (
                   select 1 from v2_facility_entitlements fe
                   where fe.entitlement_kind = 'facility_pro'
                     and fe.state = 'active' and fe.ends_at > now()
                     and (fe.facility_id = f.id or (fe.entity_id is not null and fe.entity_id = e.id))
                 ) as is_pro,
                 f.trust_state, f.operational_state
          from v2_facilities f
          left join v2_entities e on e.id = f.entity_id
          join v2_accounts a on a.id = f.account_id
          where f.id = ${input.facilityId}::uuid
            and a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
          for update of f
        ),
        plan_check as (
          select case
            when not exists (select 1 from facility) then null
            when exists (select 1 from facility where is_pro = false) then 'pro_only'
            else null end as failure
        ),
        wallet as (
          select w.id as wallet_id
          from v2_wallets w
          join facility f on f.account_id = w.account_id
          for update of w
        ),
        balance as (
          select coalesce(sum(case when e.kind in ('recharge', 'bonus_grant', 'reversal', 'coupon_credit') then e.amount_minor else -e.amount_minor end), 0)::int as balance_minor
          from v2_wallet_ledger_entries e
          join wallet w on w.wallet_id = e.wallet_id
          where e.status = 'confirmed'
        ),
        existing as (
          select e.id, e.wallet_id, e.amount_minor
          from v2_wallet_ledger_entries e
          join wallet w on w.wallet_id = e.wallet_id
          where e.kind = 'ad_spend' and e.reference = ${`ad-budget:${input.facilityId}:${input.startsAt}`}
          limit 1
        ),
        spend as (
          insert into v2_wallet_ledger_entries (wallet_id, kind, amount_minor, status, reference, facility_id, created_at, confirmed_at)
          select w.wallet_id, 'ad_spend', ${input.budgetMinor}, 'confirmed', ${`ad-budget:${input.facilityId}:${input.startsAt}`}, f.facility_id, now(), now()
          from facility f join wallet w on true
          join (select * from balance) b on true
          join (select * from plan_check) pc on true
          where pc.failure is null
            and b.balance_minor >= ${input.budgetMinor}
            and not exists (select 1 from existing)
          on conflict (wallet_id, kind, reference) do nothing
          returning id, wallet_id, amount_minor
        ),
        campaign_insert as (
          insert into v2_ad_campaigns (facility_id, name, budget_minor, spent_minor, status, starts_at, ends_at)
          select f.facility_id, ${input.name}, ${input.budgetMinor}, 0,
                 case when ${input.startsAt}::timestamptz <= now() then 'active' else 'planifiee' end,
                 ${input.startsAt}::timestamptz, ${input.endsAt}::timestamptz
          from facility f
          where exists (select 1 from spend)
            and not exists (select 1 from plan_check pc where pc.failure is not null)
          returning id, facility_id, name, budget_minor, spent_minor, status, starts_at, ends_at, created_at
        )
        select c.id as campaign_id, c.facility_id, c.name, c.budget_minor, c.spent_minor,
               c.status, c.starts_at, c.ends_at, c.created_at,
               s.id as spend_ledger_entry_id,
               (select b.balance_minor from balance b) - ${input.budgetMinor} as budget_remaining_minor
        from campaign_insert c join spend s on true
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) {
        const [probe] = await retryDatabase(() => sql`
          select f.commercial_plan
          from v2_facilities f
          join v2_accounts a on a.id = f.account_id
          where f.id = ${input.facilityId}::uuid
            and a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
          limit 1
        `) as Record<string, unknown>[];
        if (!probe) throw new SellerAuthorizationPolicyError('Facility not found or not owned by the current user.');
        if (probe.commercial_plan !== 'pro_active') throw new WalletPolicyError('Sponsored ad campaigns require an active Pro plan on the facility.');
        throw new WalletPolicyError('Insufficient wallet balance to reserve the campaign budget.');
      }
      return {
        campaign: {
          id: String(row.campaign_id),
          facilityId: String(row.facility_id),
          name: String(row.name),
          budgetMinor: Number(row.budget_minor),
          spentMinor: Number(row.spent_minor),
          status: String(row.status) as SellerAdCampaign['status'],
          startsAt: String(row.starts_at),
          endsAt: String(row.ends_at),
          createdAt: String(row.created_at),
        },
        spendLedgerEntryId: String(row.spend_ledger_entry_id),
        budgetRemainingMinor: Number(row.budget_remaining_minor),
        billingCurrency: OMNI_DEFAULT_LOCAL_CURRENCY,
      };
    },

    async listFacilityAdCampaigns(input: { authUserId: string; facilityId: string }): Promise<AdCampaignListResult> {
      const rows = await retryDatabase(() => sql`
        with facility as (
          select f.id as facility_id, f.account_id
          from v2_facilities f
          join v2_accounts a on a.id = f.account_id
          where f.id = ${input.facilityId}::uuid
            and a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ),
        wallet as (
          select w.id as wallet_id
          from v2_wallets w
          join facility f on f.account_id = w.account_id
        ),
        balance as (
          select coalesce(sum(case when e.kind in ('recharge', 'bonus_grant', 'reversal', 'coupon_credit') then e.amount_minor else -e.amount_minor end), 0)::int as balance_minor
          from v2_wallet_ledger_entries e
          join wallet w on w.wallet_id = e.wallet_id
          where e.status = 'confirmed'
        )
        select
          coalesce(json_agg(json_build_object(
            'id', c.id, 'facilityId', c.facility_id, 'name', c.name,
            'budgetMinor', c.budget_minor, 'spentMinor', c.spent_minor,
            'status', c.status, 'startsAt', c.starts_at, 'endsAt', c.ends_at, 'createdAt', c.created_at
          ) order by c.created_at desc) filter (where c.id is not null), '[]'::json) as campaigns,
          (select b.balance_minor from balance b) as budget_remaining_minor
        from facility f
        left join v2_ad_campaigns c on c.facility_id = f.facility_id
        group by f.facility_id
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new SellerAuthorizationPolicyError('Facility not found or not owned by the current user.');
      const campaigns = (row.campaigns as unknown as (Record<string, unknown>)[] ?? []).map((c) => ({
        id: String(c.id),
        facilityId: String(c.facilityId),
        name: String(c.name),
        budgetMinor: Number(c.budgetMinor),
        spentMinor: Number(c.spentMinor),
        status: String(c.status) as SellerAdCampaign['status'],
        startsAt: String(c.startsAt),
        endsAt: String(c.endsAt),
        createdAt: String(c.createdAt),
      }));
      return {
        campaigns,
        budgetRemainingMinor: Number(row.budget_remaining_minor),
        billingCurrency: OMNI_DEFAULT_LOCAL_CURRENCY,
      };
    },

    async setFacilityRenewalOptIn(input: { authUserId: string; facilityId: string; optIn: boolean }): Promise<FacilityRenewalOptInResult> {
      const rows = await retryDatabase(() => sql`
        with facility as (
          select f.id as facility_id, f.account_id
          from v2_facilities f
          join v2_accounts a on a.id = f.account_id
          where f.id = ${input.facilityId}::uuid
            and a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
          for update of f
        ), latest as (
          select e.id, e.facility_id
          from v2_facility_entitlements e
          join facility f on f.facility_id = e.facility_id
          where e.entitlement_kind = 'facility_pro'
          order by e.created_at desc, e.id desc
          limit 1
        ), updated as (
          update v2_facility_entitlements e
          set renewal_opt_in = ${input.optIn}
          from latest l
          where e.id = l.id
          returning e.facility_id, e.renewal_opt_in
        )
        select facility_id, renewal_opt_in from updated
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) {
        throw new WalletPolicyError('Activate Omni Pro once before choosing auto-renewal.');
      }
      return { facilityId: String(row.facility_id), renewalOptIn: Boolean(row.renewal_opt_in) };
    },

    async renewFacilityPro(input: { authUserId: string; facilityId: string; now: string }): Promise<FacilityRenewalResult> {
      const periodKey = new Date(input.now).toISOString().slice(0, 7);
      const reference = `facility-pro-renew:${input.facilityId}:${periodKey}`;
      const rows = await retryDatabase(() => sql`
        with facility as (
          select f.id as facility_id, f.name as facility_name, f.account_id, f.entity_id,
                 coalesce(last_entitlement.price_minor, ${convertUsdMinorToLocal(OMNI_PLAN_PRICES_USD_MINOR.sellerPro, OMNI_DEFAULT_LOCAL_CURRENCY)})::int as price_minor,
                 coalesce(last_entitlement.billing_currency, ${OMNI_DEFAULT_LOCAL_CURRENCY}) as billing_currency,
                 last_entitlement.id as entitlement_id,
                 last_entitlement.ends_at as prior_ends_at,
                 coalesce(last_entitlement.renewal_opt_in, false) as renewal_opt_in
          from v2_facilities f
          join v2_accounts a on a.id = f.account_id
          join v2_facility_slots fs on fs.facility_id = f.id and fs.account_id = f.account_id and fs.status = 'assigned'
          left join lateral (
            select e.id, e.ends_at, e.price_minor, e.billing_currency, e.renewal_opt_in
            from v2_facility_entitlements e
            -- R-4b : entitlement de l'ENTITE d'abord (facility_id = lieu d'application).
            where e.entitlement_kind = 'facility_pro'
              and (e.facility_id = f.id or (e.entity_id is not null and e.entity_id = f.entity_id))
            order by e.created_at desc, e.id desc
            limit 1
          ) last_entitlement on true
          where f.id = ${input.facilityId}::uuid
            and a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
          for update of f
        ), active_entitlement as (
          select e.id, e.ends_at
          from v2_facility_entitlements e
          join facility f on f.facility_id = e.facility_id
          where e.entitlement_kind = 'facility_pro' and e.state = 'active' and e.ends_at > ${input.now}::timestamptz
          order by e.ends_at desc
          limit 1
        ), wallet as (
          select w.id as wallet_id
          from v2_wallets w
          join facility f on f.account_id = w.account_id
          for update of w
        ), balance as (
          select coalesce(sum(case when e.kind in ('recharge', 'bonus_grant', 'reversal', 'coupon_credit') then e.amount_minor else -e.amount_minor end), 0)::int as balance_minor
          from v2_wallet_ledger_entries e
          join wallet w on w.wallet_id = e.wallet_id
          where e.status = 'confirmed'
        ), existing_spend as (
          select e.id, e.wallet_id, e.amount_minor, e.facility_id
          from v2_wallet_ledger_entries e
          join wallet w on w.wallet_id = e.wallet_id
          where e.kind = 'facility_pro_spend' and e.reference = ${reference}
          limit 1
        ), spend as (
          insert into v2_wallet_ledger_entries (wallet_id, kind, amount_minor, status, reference, facility_id, created_at, confirmed_at)
          select w.wallet_id, 'facility_pro_spend', f.price_minor, 'confirmed', ${reference}, f.facility_id, ${input.now}::timestamptz, ${input.now}::timestamptz
          from wallet w cross join facility f cross join balance b
          where b.balance_minor >= f.price_minor
            and not exists (select 1 from active_entitlement)
            and f.renewal_opt_in = true
            and not exists (select 1 from existing_spend)
          on conflict (wallet_id, kind, reference) do nothing
          returning id, wallet_id, amount_minor, facility_id
        ), effective_spend as (
          select id, wallet_id, amount_minor, facility_id from spend
          union all
          select id, wallet_id, amount_minor, facility_id from existing_spend
          limit 1
        ), new_entitlement as (
          insert into v2_facility_entitlements (facility_id, entity_id, entitlement_kind, state, starts_at, ends_at, source, price_minor, billing_currency, renewal_opt_in)
          select f.facility_id, f.entity_id, 'facility_pro', 'active', ${input.now}::timestamptz, ${input.now}::timestamptz + interval '30 days', 'wallet', f.price_minor, f.billing_currency, true
          from facility f join effective_spend s on s.facility_id = f.facility_id
          where not exists (select 1 from active_entitlement)
          returning id, facility_id, ends_at
        ), updated as (
          update v2_facilities f
          set commercial_plan = 'pro_active', updated_at = ${input.now}::timestamptz
          from new_entitlement e
          where f.id = e.facility_id
          returning f.id
        ), updated_entity as (
          -- R-4b : meme miroir que l'activation — le renouvellement maintient l'entite Pro.
          update v2_entities e
          set commercial_plan = 'pro_active', updated_at = ${input.now}::timestamptz
          from updated u
          join v2_facilities f on f.id = u.id
          where e.id = f.entity_id
          returning e.id
        ), renewal_run as (
          insert into v2_facility_renewal_runs (facility_id, prior_entitlement_id, new_entitlement_id, spend_ledger_entry_id, run_at, status, note)
          select f.facility_id, f.entitlement_id, ne.id, s.id, ${input.now}::timestamptz, 'succeeded', 'auto-renew 30d via wallet (opt-in)'
          from facility f join new_entitlement ne on ne.facility_id = f.facility_id join effective_spend s on s.facility_id = f.facility_id
          returning id
        )
        select ne.facility_id, ne.id as new_entitlement_id, ne.ends_at, s.id as spend_ledger_entry_id
        from new_entitlement ne join effective_spend s on s.facility_id = ne.facility_id
      `);
      const renewedRow = (rows as Record<string, unknown>[])[0];
      if (renewedRow) {
        return {
          facilityId: String(renewedRow.facility_id),
          renewed: true,
          reason: 'renewed',
          newEntitlementId: String(renewedRow.new_entitlement_id),
          endsAt: new Date(String(renewedRow.ends_at)).toISOString(),
          spendLedgerEntryId: String(renewedRow.spend_ledger_entry_id ?? ''),
          status: 'succeeded',
        };
      }
      const staleRows = await retryDatabase(() => sql`
        with facility as (
          select f.id as facility_id, f.account_id,
                 coalesce(last_entitlement.renewal_opt_in, false) as renewal_opt_in,
                 last_entitlement.id as entitlement_id
          from v2_facilities f
          join v2_accounts a on a.id = f.account_id
          left join lateral (
            select e.id, e.renewal_opt_in
            from v2_facility_entitlements e
            -- R-4b : entitlement de l'ENTITE d'abord (facility_id = lieu d'application).
            where e.entitlement_kind = 'facility_pro'
              and (e.facility_id = f.id or (e.entity_id is not null and e.entity_id = f.entity_id))
            order by e.created_at desc, e.id desc
            limit 1
          ) last_entitlement on true
          where f.id = ${input.facilityId}::uuid
            and a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ), active_entitlement as (
          select e.id
          from v2_facility_entitlements e
          join facility f on f.facility_id = e.facility_id
          where e.entitlement_kind = 'facility_pro' and e.state = 'active' and e.ends_at > ${input.now}::timestamptz
          limit 1
        ), spent_this_period as (
          select e.id
          from v2_wallet_ledger_entries e
          join v2_wallets w on w.id = e.wallet_id
          join facility f on f.account_id = w.account_id
          where e.kind = 'facility_pro_spend' and e.reference = ${reference}
          limit 1
        )
        insert into v2_facility_renewal_runs (facility_id, prior_entitlement_id, run_at, status, note)
        select f.facility_id, f.entitlement_id, ${input.now}::timestamptz,
               case
                 when exists (select 1 from active_entitlement) then 'skipped'
                 when exists (select 1 from spent_this_period) then 'skipped'
                 when f.renewal_opt_in = false then 'skipped'
                 else 'insufficient_funds'
               end,
               case
                 when exists (select 1 from active_entitlement) then 'Pro still active; nothing to renew.'
                 when exists (select 1 from spent_this_period) then 'Already renewed for this period; nothing to renew.'
                 when f.renewal_opt_in = false then 'No renewal opt-in; facility stays pro_expired.'
                 else 'Opt-in set but wallet balance is below the Pro price.'
               end
        from facility f
        returning facility_id, status, note
      `);
      const staleRow = (staleRows as Record<string, unknown>[])[0];
      const fallbackStatus = staleRow ? String(staleRow.status) : 'skipped';
      return {
        facilityId: input.facilityId,
        renewed: false,
        reason: fallbackStatus === 'insufficient_funds' ? 'insufficient_funds' : 'not_due_or_no_opt_in',
        newEntitlementId: null,
        endsAt: null,
        spendLedgerEntryId: null,
        status: fallbackStatus,
      };
    },

// ── Buyer Pro (NW-13h, D-K). Favorites + compare quota + account Pro plan. ──────────

    async listFavorites(input: { authUserId: string }): Promise<FavoritesResult> {
      const rows = await retryDatabase(() => sql`
        select f.id as favorite_id, f.facility_id, fac.name as facility_name, fac.category as facility_category, f.created_at
        from v2_account_favorites f
        join v2_accounts a on a.id = f.account_id
        join v2_facilities fac on fac.id = f.facility_id
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        order by f.created_at desc, f.id desc
        limit 100
      `);
      return {
        favorites: (rows as Record<string, unknown>[]).map((row) => ({
          id: String(row.favorite_id),
          facilityId: String(row.facility_id),
          facilityName: String(row.facility_name),
          facilityCategory: String(row.facility_category ?? 'Local supply'),
          createdAt: new Date(String(row.created_at)).toISOString(),
        })),
      };
    },

    async addFavorite(input: { authUserId: string; facilityId: string }): Promise<{ favoriteId: string; facilityId: string }> {
      const rows = await retryDatabase(() => sql`
        insert into v2_account_favorites (account_id, facility_id)
        select a.id, ${input.facilityId}::uuid
        from v2_accounts a
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        on conflict (account_id, facility_id) do nothing
        returning id, facility_id
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new BuyerSearchPolicyError('ACCOUNT_UNAVAILABLE');
      return { favoriteId: String(row.id), facilityId: String(row.facility_id) };
    },

    async removeFavorite(input: { authUserId: string; facilityId: string }): Promise<{ removed: true }> {
      const rows = await retryDatabase(() => sql`
        delete from v2_account_favorites f
        using v2_accounts a
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
          and f.facility_id = ${input.facilityId}::uuid
          and f.account_id = a.id
        returning f.id
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new BuyerSearchPolicyError('NOT_FOUND');
      return { removed: true };
    },

    async getBuyerProStatus(input: { authUserId: string }): Promise<BuyerProStatus | null> {
      const rows = await retryDatabase(() => sql`
        with account as (
          select a.id as account_id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ), entitlement as (
          select e.id, e.state, e.starts_at, e.ends_at, e.price_minor, e.billing_currency, e.renewal_opt_in
          from v2_buyer_pro_entitlements e
          join account a on a.account_id = e.account_id
          order by e.created_at desc, e.id desc
          limit 1
        ), wallet as (
          select w.id as wallet_id
          from v2_wallets w
          join account a on a.account_id = w.account_id
        ), balance as (
          select coalesce(sum(case when e.kind in ('recharge', 'bonus_grant', 'reversal', 'coupon_credit') then e.amount_minor else -e.amount_minor end), 0)::int as balance_minor
          from v2_wallet_ledger_entries e
          join wallet w on w.wallet_id = e.wallet_id
          where e.status = 'confirmed'
        ), credits as (
          select coalesce(plan, 'free') as plan, monthly_quota
          from v2_buyer_credit_accounts c
          join account a on a.account_id = c.buyer_account_id
        )
        select
          a.account_id,
          e.id as entitlement_id, e.state as entitlement_state, e.starts_at, e.ends_at,
          coalesce(e.renewal_opt_in, false) as renewal_opt_in,
          coalesce(e.price_minor, ${convertUsdMinorToLocal(OMNI_PLAN_PRICES_USD_MINOR.buyerPro, OMNI_DEFAULT_LOCAL_CURRENCY)})::int as pro_price_minor,
          coalesce(e.billing_currency, ${OMNI_DEFAULT_LOCAL_CURRENCY}) as billing_currency,
          ${OMNI_PLAN_PRICES_USD_MINOR.buyerPro}::int as base_pro_price_usd_minor,
          ${OMNI_BASE_CURRENCY} as base_billing_currency,
          b.balance_minor,
          coalesce(c.plan, 'free') as credit_plan
        from account a
        left join lateral (select * from entitlement) e on true
        left join lateral (select * from balance) b on true
        left join lateral (select * from credits) c on true
      `);
      const row = (rows as Record<string, unknown>[])[0];
      // A missing row means the authenticated identity has no account yet — a
      // provisioning precondition, not a policy violation. Returning null lets
      // the HTTP layer answer 403 ACCOUNT_UNAVAILABLE like /api/v2/account/context
      // instead of surfacing 409 POLICY_REJECTED.
      if (!row) return null;
      const nowMs = Date.now();
      const endsAtMs = row.ends_at ? new Date(String(row.ends_at)).getTime() : null;
      const daysLeft = endsAtMs !== null ? Math.max(0, Math.ceil((endsAtMs - nowMs) / 86400000)) : 0;
      const activeNow = String(row.entitlement_state) === 'active' && (endsAtMs === null || endsAtMs > nowMs);
      const plan: BuyerProStatus['plan'] = activeNow ? 'pro_active' : row.entitlement_id ? 'pro_expired' : 'free';
      const price = Number(row.pro_price_minor);
      const balanceMinor = Number(row.balance_minor ?? 0);
      return {
        accountId: String(row.account_id),
        plan,
        entitlementId: row.entitlement_id ? String(row.entitlement_id) : null,
        startsAt: row.starts_at ? new Date(String(row.starts_at)).toISOString() : null,
        endsAt: row.ends_at ? new Date(String(row.ends_at)).toISOString() : null,
        renewalOptIn: Boolean(row.renewal_opt_in),
        daysLeft,
        proPriceMinor: price,
        billingCurrency: String(row.billing_currency),
        baseProPriceUsdMinor: Number(row.base_pro_price_usd_minor),
        baseBillingCurrency: String(row.base_billing_currency),
        walletBalanceMinor: balanceMinor,
        sufficientFunds: balanceMinor >= price,
        compareQuota: plan === 'pro_active' ? 5 : 1,
      };
    },

    async activateBuyerPro(input: { authUserId: string; now: string }): Promise<BuyerProActivationResult> {
      const reference = `buyer-pro:${input.authUserId}:${input.now.slice(0, 7)}`;
      // Canonical USD base ($5) converted to the local billing currency.
      const buyerProUsdMinor = OMNI_PLAN_PRICES_USD_MINOR.buyerPro;
      const buyerProLocalMinor = convertUsdMinorToLocal(buyerProUsdMinor, OMNI_DEFAULT_LOCAL_CURRENCY);
      const billingCurrency = OMNI_DEFAULT_LOCAL_CURRENCY;
      const rows = await retryDatabase(() => sql`
        with account as (
          select a.id as account_id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
          for update of a
        ), existing_active as (
          select e.id, e.ends_at
          from v2_buyer_pro_entitlements e
          join account a on a.account_id = e.account_id
          where e.state = 'active' and e.ends_at > ${input.now}::timestamptz
          limit 1
        ), wallet as (
          select w.id as wallet_id
          from v2_wallets w
          join account a on a.account_id = w.account_id
          for update of w
        ), balance as (
          select coalesce(sum(case when e.kind in ('recharge', 'bonus_grant', 'reversal', 'coupon_credit') then e.amount_minor else -e.amount_minor end), 0)::int as balance_minor
          from v2_wallet_ledger_entries e
          join wallet w on w.wallet_id = e.wallet_id
          where e.status = 'confirmed'
        ), existing_spend as (
          select e.id, e.wallet_id, e.amount_minor
          from v2_wallet_ledger_entries e
          join wallet w on w.wallet_id = e.wallet_id
          where e.kind = 'buyer_pro_spend' and e.reference = ${reference}
          limit 1
        ), spend as (
          insert into v2_wallet_ledger_entries (wallet_id, kind, amount_minor, status, reference, created_at, confirmed_at)
          select w.wallet_id, 'buyer_pro_spend', ${buyerProLocalMinor}, 'confirmed', ${reference}, ${input.now}::timestamptz, ${input.now}::timestamptz
          from wallet w cross join balance b
          where not exists (select 1 from existing_active)
            and b.balance_minor >= ${buyerProLocalMinor}
            and not exists (select 1 from existing_spend)
          on conflict (wallet_id, kind, reference) do nothing
          returning id, wallet_id, amount_minor
        ), effective_spend as (
          select id from spend
          union all
          select id from existing_spend
          limit 1
        ), entitlement as (
          insert into v2_buyer_pro_entitlements (account_id, state, starts_at, ends_at, source, price_minor, billing_currency, renewal_opt_in)
          select a.account_id, 'active', ${input.now}::timestamptz, ${input.now}::timestamptz + interval '30 days', 'wallet', ${buyerProLocalMinor}, ${billingCurrency}, false
          from account a cross join effective_spend s
          where not exists (select 1 from existing_active)
          returning id, account_id, ends_at
        ), upgraded_plan as (
          insert into v2_buyer_credit_accounts (buyer_account_id, plan, monthly_quota, period_month)
          select a.account_id, 'pro', 100, to_char(${input.now}::timestamptz, 'YYYY-MM')
          from account a cross join effective_spend s
          on conflict (buyer_account_id) do update set
            plan = 'pro', monthly_quota = 100, updated_at = ${input.now}::timestamptz
          returning buyer_account_id, plan
        )
        select e.id, e.account_id, e.ends_at, s.id as spend_ledger_entry_id
        from entitlement e cross join effective_spend s
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new WalletPolicyError('Insufficient wallet balance to activate Buyer Pro.');
      return {
        accountId: String(row.account_id),
        entitlementId: String(row.id),
        plan: 'pro_active',
        endsAt: new Date(String(row.ends_at)).toISOString(),
        spendLedgerEntryId: String(row.spend_ledger_entry_id),
      };
    },

    async setBuyerProRenewalOptIn(input: { authUserId: string; optIn: boolean }): Promise<BuyerProOptInResult> {
      const rows = await retryDatabase(() => sql`
        with account as (
          select a.id as account_id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ), latest as (
          select e.id
          from v2_buyer_pro_entitlements e
          join account a on a.account_id = e.account_id
          order by e.created_at desc, e.id desc
          limit 1
        ), updated as (
          update v2_buyer_pro_entitlements e
          set renewal_opt_in = ${input.optIn}
          from latest l
          where e.id = l.id
          returning e.account_id, e.renewal_opt_in
        )
        select account_id, renewal_opt_in from updated
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new WalletPolicyError('Activate Buyer Pro once before choosing auto-renewal.');
      return { accountId: String(row.account_id), renewalOptIn: Boolean(row.renewal_opt_in) };
    },

    async renewBuyerPro(input: { authUserId: string; now: string }): Promise<BuyerProRenewalResult> {
      const periodKey = new Date(input.now).toISOString().slice(0, 7);
      const reference = `buyer-pro-renew:${input.authUserId}:${periodKey}`;
      // Canonical USD base ($5) converted to the local billing currency.
      const buyerProUsdMinor = OMNI_PLAN_PRICES_USD_MINOR.buyerPro;
      const buyerProLocalMinor = convertUsdMinorToLocal(buyerProUsdMinor, OMNI_DEFAULT_LOCAL_CURRENCY);
      const billingCurrency = OMNI_DEFAULT_LOCAL_CURRENCY;
      const rows = await retryDatabase(() => sql`
        with account as (
          select a.id as account_id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
          for update of a
        ), existing_active as (
          select e.id
          from v2_buyer_pro_entitlements e
          join account a on a.account_id = e.account_id
          where e.state = 'active' and e.ends_at > ${input.now}::timestamptz
          limit 1
        ), wallet as (
          select w.id as wallet_id
          from v2_wallets w
          join account a on a.account_id = w.account_id
          for update of w
        ), balance as (
          select coalesce(sum(case when e.kind in ('recharge', 'bonus_grant', 'reversal', 'coupon_credit') then e.amount_minor else -e.amount_minor end), 0)::int as balance_minor
          from v2_wallet_ledger_entries e
          join wallet w on w.wallet_id = e.wallet_id
          where e.status = 'confirmed'
        ), existing_spend as (
          select e.id
          from v2_wallet_ledger_entries e
          join wallet w on w.wallet_id = e.wallet_id
          where e.kind = 'buyer_pro_spend' and e.reference = ${reference}
          limit 1
        ), spend as (
          insert into v2_wallet_ledger_entries (wallet_id, kind, amount_minor, status, reference, created_at, confirmed_at)
          select w.wallet_id, 'buyer_pro_spend', ${buyerProLocalMinor}, 'confirmed', ${reference}, ${input.now}::timestamptz, ${input.now}::timestamptz
          from wallet w cross join balance b
          where not exists (select 1 from existing_active)
            and b.balance_minor >= ${buyerProLocalMinor}
            and not exists (select 1 from existing_spend)
          on conflict (wallet_id, kind, reference) do nothing
          returning id
        ), effective_spend as (
          select id from spend
          union all
          select id from existing_spend
          limit 1
        ), entitlement as (
          insert into v2_buyer_pro_entitlements (account_id, state, starts_at, ends_at, source, price_minor, billing_currency, renewal_opt_in)
          select a.account_id, 'active', ${input.now}::timestamptz, ${input.now}::timestamptz + interval '30 days', 'wallet', ${buyerProLocalMinor}, ${billingCurrency}, true
          from account a cross join effective_spend s
          where not exists (select 1 from existing_active)
          returning id, account_id, ends_at
        )
        select e.id as entitlement_id, e.account_id, e.ends_at, s.id as spend_ledger_entry_id
        from entitlement e cross join effective_spend s
      `);
      const renewedRow = (rows as Record<string, unknown>[])[0];
      if (renewedRow) {
        return {
          accountId: String(renewedRow.account_id),
          renewed: true,
          reason: 'renewed',
          newEntitlementId: String(renewedRow.entitlement_id),
          endsAt: new Date(String(renewedRow.ends_at)).toISOString(),
          spendLedgerEntryId: String(renewedRow.spend_ledger_entry_id ?? ''),
          status: 'succeeded',
        };
      }
      const staleRows = await retryDatabase(() => sql`
        with account as (
          select a.id as account_id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ), latest as (
          select e.id as entitlement_id, coalesce(e.renewal_opt_in, false) as renewal_opt_in
          from v2_buyer_pro_entitlements e
          join account a on a.account_id = e.account_id
          order by e.created_at desc, e.id desc
          limit 1
        ), active_entitlement as (
          select e.id
          from v2_buyer_pro_entitlements e
          join account a on a.account_id = e.account_id
          where e.state = 'active' and e.ends_at > ${input.now}::timestamptz
          limit 1
        ), spent_this_period as (
          select e.id
          from v2_wallet_ledger_entries e
          join v2_wallets w on w.id = e.wallet_id
          join account a on a.account_id = w.account_id
          where e.kind = 'buyer_pro_spend' and e.reference = ${reference}
          limit 1
        )
        insert into v2_buyer_pro_renewal_runs (account_id, prior_entitlement_id, run_at, status, note)
        select a.account_id, l.entitlement_id, ${input.now}::timestamptz,
               case
                 when exists (select 1 from active_entitlement) then 'skipped'
                 when exists (select 1 from spent_this_period) then 'skipped'
                 when coalesce(l.renewal_opt_in, false) = false then 'skipped'
                 else 'insufficient_funds'
               end,
               case
                 when exists (select 1 from active_entitlement) then 'Buyer Pro still active; nothing to renew.'
                 when exists (select 1 from spent_this_period) then 'Already renewed for this period; nothing to renew.'
                 when coalesce(l.renewal_opt_in, false) = false then 'No renewal opt-in; buyer stays pro_expired.'
                 else 'Opt-in set but wallet balance is below the Buyer Pro price.'
               end
        from account a left join lateral (select * from latest) l on true
        returning account_id, status
      `);
      const staleRow = (staleRows as Record<string, unknown>[])[0];
      return {
        accountId: staleRow ? String(staleRow.account_id) : input.authUserId,
        renewed: false,
        reason: staleRow && String(staleRow.status) === 'insufficient_funds' ? 'insufficient_funds' : 'not_due_or_no_opt_in',
        newEntitlementId: null,
        endsAt: null,
        spendLedgerEntryId: null,
        status: staleRow ? String(staleRow.status) : 'skipped',
      };
    },
    async respondAvailability(input: {
      authUserId: string;
      requestId: string;
      facilityId: string;
      productId: string;
      status: AvailabilityResponseStatus;
      quantityAvailable: number | null;
      priceMinor: number | null;
      sellerMessage: string | null;
      idempotencyKey: string;
      correlationId: string;
    }): Promise<AvailabilityResponsePersistenceResult> {
      if (!['available', 'partial', 'unavailable'].includes(input.status)) {
        throw new AvailabilityResponsePolicyError('Choose an allowed availability response status.');
      }
      if (input.status === 'unavailable') {
        if (input.quantityAvailable !== 0 || input.priceMinor !== null) {
          throw new AvailabilityResponsePolicyError('An unavailable response must have zero quantity and no price.');
        }
      } else if (!Number.isInteger(input.quantityAvailable) || Number(input.quantityAvailable) < 1 || !Number.isInteger(input.priceMinor) || Number(input.priceMinor) < 0) {
        throw new AvailabilityResponsePolicyError('An available or partial response requires a positive quantity and non-negative price.');
      }
      if (input.sellerMessage && input.sellerMessage.length > 1000) {
        throw new AvailabilityResponsePolicyError('The seller message is too long.');
      }
      const rows = await retryDatabase(() => sql`
        with seller as (
          select a.id as seller_account_id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.onboarding_state in ('seller_ready', 'complete')
            and a.suspended_at is null
        ),
        existing as (
          select ar.id, ar.request_id, ar.facility_id, ar.status,
                 ar.quantity_available, ar.price_minor, ar.observed_at,
                 ar.responder_account_id
          from v2_availability_responses ar
          join seller s on s.seller_account_id = ar.responder_account_id
          where ar.idempotency_key = ${input.idempotencyKey}
        ),
        eligible as (
          select r.id as request_id, f.id as facility_id, p.id as product_id,
                 s.seller_account_id,
                 ${input.quantityAvailable}::int as quantity_available,
                 ${input.priceMinor}::int as price_minor
          from v2_availability_requests r
          join v2_facilities f on f.id = ${input.facilityId}::uuid
          join v2_products p on p.id = ${input.productId}::uuid and p.facility_id = f.id
          join seller s on s.seller_account_id = f.account_id
          where r.id = ${input.requestId}::uuid
            and f.id = any(r.facility_scope)
            and p.publication_state = 'published'
            and r.product_id = p.id
            and ${input.quantityAvailable} <= greatest(p.quantity_allocated_omni - p.quantity_reserved_omni, 0)
        ),
        inserted as (
          insert into v2_availability_responses
            (request_id, facility_id, responder_account_id, status, quantity_available, price_minor, offer_snapshot, seller_message, idempotency_key)
          select e.request_id, e.facility_id, e.seller_account_id, ${input.status}, e.quantity_available, e.price_minor,
                 jsonb_build_object('unit_price_minor', e.price_minor, 'currency', 'XOF'), ${input.sellerMessage}, ${input.idempotencyKey}
          from eligible e
          where not exists (select 1 from existing)
          on conflict (responder_account_id, idempotency_key) where idempotency_key is not null do nothing
          returning id, request_id, facility_id, status, quantity_available, price_minor, observed_at, responder_account_id
        ),
        result as (
          select i.id, i.request_id, i.facility_id, r.product_id, i.status, i.quantity_available, i.price_minor, i.observed_at, i.responder_account_id
          from inserted i
          join v2_availability_requests r on r.id = i.request_id
          union all
          select e.id, e.request_id, e.facility_id, r.product_id, e.status, e.quantity_available, e.price_minor, e.observed_at, e.responder_account_id
          from existing e
          join v2_availability_requests r on r.id = e.request_id
        ),
        audit as (
          insert into v2_audit_events
            (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason, created_at)
          select r.responder_account_id, 'availability_response_created', 'availability_response', r.id::text, ${input.correlationId}, r.status, now()
          from result r
          where exists (select 1 from inserted i where i.id = r.id)
          on conflict (correlation_id, event_type, entity_type, entity_id) do nothing
          returning entity_id
        ),
        -- BRANCHES-NOTIF-1 : l'acheteur attend HORS ÉCRAN (il poll 4 s tant qu'il est là).
        -- Sans cet événement, la réponse du vendeur n'a nulle part où surgir. On ne notifie
        -- QUE sur une réponse réellement insérée (rejeu idempotent ⇒ pas de double avis).
        -- On joint la demande pour le destinataire ; la livraison in_app est toujours créée,
        -- le push web seulement si l'acheteur a déjà un abonnement actif.
        notified as (
          insert into v2_notification_events (recipient_account_id, event_type, entity_type, entity_id, dedupe_key, payload, correlation_id)
          select rq.buyer_account_id, 'availability_response_created', 'availability_request', i.request_id::text,
                 i.id::text || ':response_created',
                 jsonb_build_object('kind', 'availability_response_created', 'status', i.status, 'productId', rq.product_id::text, 'responseId', i.id::text),
                 ${input.correlationId}
          from inserted i
          join v2_availability_requests rq on rq.id = i.request_id
          on conflict (recipient_account_id, dedupe_key) do nothing
          returning id, recipient_account_id
        ),
        deliveries as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select id, 'in_app', 'queued' from notified
          on conflict (event_id, channel) do nothing
          returning id
        ),
        push_deliveries as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select n.id, 'web_push', 'queued'
          from notified n
          join v2_web_push_subscriptions s on s.account_id = n.recipient_account_id
          where s.permission_state = 'granted' and s.revoked_at is null
          on conflict (event_id, channel) do nothing
          returning id
        )
        select id, request_id, facility_id, product_id, status, quantity_available, price_minor, observed_at
        from result
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) {
        // NOTIF-REPLY-2 — distinguer le VRAI motif du refus. Avant, tout échec de `eligible`
        // (mauvaise autorisation OU quantité au-dessus du stock) produisait le même message
        // « not authorized ». Un vendeur légitime qui dépassait son stock s'entendait donc
        // accuser d'autorisation. Diagnostic lu UNIQUEMENT sur le chemin d'échec.
        const diagnosis = await retryDatabase(() => sql`
          select
            exists (
              select 1
              from v2_availability_requests r
              join v2_facilities f on f.id = ${input.facilityId}::uuid and f.id = any(r.facility_scope)
              join v2_products p on p.id = ${input.productId}::uuid and p.facility_id = f.id
              join v2_accounts a on a.auth_user_id = ${input.authUserId}
                and a.id = f.account_id
                and a.onboarding_state in ('seller_ready', 'complete')
                and a.suspended_at is null
              where r.id = ${input.requestId}::uuid
                and p.publication_state = 'published'
                and r.product_id = p.id
            ) as context_ok,
            coalesce((
              select greatest(p.quantity_allocated_omni - p.quantity_reserved_omni, 0)
              from v2_availability_requests r
              join v2_facilities f on f.id = ${input.facilityId}::uuid and f.id = any(r.facility_scope)
              join v2_products p on p.id = ${input.productId}::uuid and p.facility_id = f.id
              join v2_accounts a on a.auth_user_id = ${input.authUserId}
                and a.id = f.account_id
                and a.onboarding_state in ('seller_ready', 'complete')
                and a.suspended_at is null
              where r.id = ${input.requestId}::uuid
                and p.publication_state = 'published'
                and r.product_id = p.id
              limit 1
            ), -1) as available_stock
        `);
        const diag = (diagnosis as Record<string, unknown>[])[0];
        if (diag && diag.context_ok === true && input.quantityAvailable !== null && Number(diag.available_stock) < input.quantityAvailable) {
          throw new AvailabilityResponsePolicyError(`The offered quantity exceeds the available stock (${Number(diag.available_stock)}). Reduce the quantity or reply partial.`);
        }
        throw new AvailabilityResponsePolicyError('The seller is not authorized for this request, facility or product.');
      }
      const responseShapeMatches = String(row.request_id) === input.requestId
        && String(row.facility_id) === input.facilityId
        && String(row.product_id) === input.productId
        && String(row.status) === input.status
        && (row.quantity_available === null ? null : Number(row.quantity_available)) === input.quantityAvailable
        && (row.price_minor === null ? null : Number(row.price_minor)) === input.priceMinor;
      if (!responseShapeMatches) {
        throw new AvailabilityResponsePolicyError('The idempotency key is already used for a different availability response.');
      }
      return {
        responseId: String(row.id),
        requestId: String(row.request_id),
        facilityId: String(row.facility_id),
        productId: String(row.product_id),
        status: row.status as AvailabilityResponseStatus,
        quantityAvailable: row.quantity_available === null ? null : Number(row.quantity_available),
        priceMinor: row.price_minor === null ? null : Number(row.price_minor),
        observedAt: new Date(String(row.observed_at)).toISOString(),
      };
    },

    async issueBuyerQrToken(input: {
      authUserId: string;
      transactionId: string;
      correlationId: string;
      now?: string;
      /** FF-5 — TTL paramétrable de la fenêtre QR (minutes). Défaut 10. */
      ttlMinutes?: number;
    }): Promise<QrTokenIssuePersistenceResult> {
      const token = randomBytes(32).toString('base64url');
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const issuedAt = input.now ?? new Date().toISOString();
      const ttlMinutes = resolveQrTtlMinutes(input.ttlMinutes);
      const expiresAt = qrExpiryFrom(issuedAt, ttlMinutes);
      const rows = await retryDatabase(() => sql`
        with buyer as (
          select a.id as buyer_account_id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ),
        eligible as (
          select s.transaction_id, m.account_id as buyer_account_id
          from v2_transaction_snapshots s
          join v2_transaction_members m on m.transaction_id = s.transaction_id and m.role = 'buyer'
          join buyer b on b.buyer_account_id = m.account_id
          where s.transaction_id = ${input.transactionId}::uuid
            and coalesce((select e.state from v2_transaction_events e where e.transaction_id = s.transaction_id order by e.created_at desc, e.state_rank desc limit 1), 'intent_created') in ('intent_created', 'qr_ready')
        ),
        inserted as (
          insert into v2_qr_tokens (transaction_id, token_hash, expires_at, verified_at, replay_count)
          select e.transaction_id, ${tokenHash}, ${expiresAt}::timestamptz, null, 0
          from eligible e
          on conflict (transaction_id) do update
            set token_hash = excluded.token_hash,
                expires_at = excluded.expires_at,
                verified_at = null,
                replay_count = 0
          returning transaction_id, expires_at
        ),
        event as (
          insert into v2_transaction_events (transaction_id, actor_account_id, state, metadata, created_at)
          select i.transaction_id, e.buyer_account_id, 'qr_ready', jsonb_build_object('issuer', 'buyer'), now()
          from inserted i
          join eligible e on e.transaction_id = i.transaction_id
          on conflict (transaction_id, state) do nothing
          returning transaction_id
        ),
        audit as (
          insert into v2_audit_events
            (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason, created_at)
          select e.buyer_account_id, 'qr_issued', 'transaction', i.transaction_id::text, ${input.correlationId}, 'buyer_issued', now()
          from inserted i
          join eligible e on e.transaction_id = i.transaction_id
          on conflict (correlation_id, event_type, entity_type, entity_id) do nothing
          returning entity_id
        )
        select transaction_id, expires_at from inserted
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new TransactionPolicyError('Buyer QR issuance requires an authorized buyer transaction in intent-created state.');
      return {
        transactionId: String(row.transaction_id),
        token,
        expiresAt: new Date(String(row.expires_at)).toISOString(),
      };
    },

    async issueQrToken(input: {
      authUserId: string;
      transactionId: string;
      correlationId: string;
    }): Promise<QrTokenIssuePersistenceResult> {
      const token = randomBytes(32).toString('base64url');
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      const rows = await retryDatabase(() => sql`
        with seller as (
          select a.id as seller_account_id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.onboarding_state in ('seller_ready', 'complete')
            and a.suspended_at is null
        ),
        eligible as (
          select s.transaction_id, m.account_id as seller_account_id
          from v2_transaction_snapshots s
          join v2_transaction_members m on m.transaction_id = s.transaction_id and m.role = 'seller'
          join seller a on a.seller_account_id = m.account_id
          where s.transaction_id = ${input.transactionId}::uuid
            and coalesce((select e.state from v2_transaction_events e where e.transaction_id = s.transaction_id order by e.created_at desc, e.state_rank desc limit 1), 'intent_created') = 'intent_created'
        ),
        inserted as (
          insert into v2_qr_tokens (transaction_id, token_hash, expires_at)
          select e.transaction_id, ${tokenHash}, ${expiresAt}::timestamptz
          from eligible e
          on conflict (transaction_id) do nothing
          returning transaction_id, expires_at
        ),
        event as (
          insert into v2_transaction_events (transaction_id, actor_account_id, state, metadata, created_at)
          select i.transaction_id, e.seller_account_id, 'qr_ready', '{}'::jsonb, now()
          from inserted i
          join eligible e on e.transaction_id = i.transaction_id
          on conflict (transaction_id, state) do nothing
          returning transaction_id
        ),
        audit as (
          insert into v2_audit_events
            (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason, created_at)
          select e.seller_account_id, 'qr_issued', 'transaction', i.transaction_id::text, ${input.correlationId}, 'seller_issued', now()
          from inserted i
          join eligible e on e.transaction_id = i.transaction_id
          on conflict (correlation_id, event_type, entity_type, entity_id) do nothing
          returning entity_id
        )
        select transaction_id, expires_at from inserted
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new TransactionPolicyError('QR issuance requires an authorized seller transaction in intent-created state.');
      return {
        transactionId: String(row.transaction_id),
        token,
        expiresAt: new Date(String(row.expires_at)).toISOString(),
      };
    },

    // FF-5 — révocation d'un QR non encore vérifié. Le vendeur (ou un opérateur)
    // peut invalider un lien QR émis par erreur avant tout scan ; l'acheteur peut
    // alors ré-émettre. Sans effet après vérification (verrou).
    async revokeQrToken(input: {
      authUserId: string;
      transactionId: string;
      correlationId: string;
      now?: string;
    }): Promise<{ transactionId: string; revoked: boolean }> {
      const now = input.now ?? new Date().toISOString();
      const rows = await retryDatabase(() => sql`
        with actor as (
          select a.id as actor_account_id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ),
        eligible as (
          select q.transaction_id, act.actor_account_id
          from v2_qr_tokens q
          join v2_transaction_members m on m.transaction_id = q.transaction_id
          join v2_accounts a2 on a2.id = m.account_id
          join actor act on true
          where q.transaction_id = ${input.transactionId}::uuid
            and a2.auth_user_id = ${input.authUserId}
            and q.verified_at is null
            and q.replay_count = 0
            and q.expires_at > ${now}::timestamptz
          for update of q
        ),
        revoked as (
          update v2_qr_tokens q
          set expires_at = ${now}::timestamptz
          from eligible e
          where q.transaction_id = e.transaction_id
          returning q.transaction_id
        ),
        audit as (
          insert into v2_audit_events
            (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason, created_at)
          select e.actor_account_id, 'qr_revoked', 'transaction', e.transaction_id::text, ${input.correlationId}, 'revoked_before_scan', ${now}::timestamptz
          from eligible e
          join revoked r on r.transaction_id = e.transaction_id
          on conflict (correlation_id, event_type, entity_type, entity_id) do nothing
          returning entity_id
        )
        select transaction_id from revoked limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new TransactionPolicyError('QR revocation requires an authorized unverified transaction QR.');
      return { transactionId: String(row.transaction_id), revoked: true };
    },

    async createPurchaseIntent(input: {
      authUserId: string;
      responseId: string;
      idempotencyKey: string;
      correlationId: string;
    }): Promise<PurchaseIntentPersistenceResult> {
      const token = randomBytes(32).toString('base64url');
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      const rows = await retryDatabase(() => sql`
        with buyer as (
          select a.id as buyer_account_id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ),
        existing as (
          select pi.id, pi.response_id, pi.transaction_id, pi.buyer_account_id, pi.state
          from v2_purchase_intents pi
          join buyer b on b.buyer_account_id = pi.buyer_account_id
          where pi.idempotency_key = ${input.idempotencyKey}
        ),
        eligible as (
          select
            ar.id as response_id,
            r.id as request_id,
            r.buyer_account_id,
            f.account_id as seller_account_id,
            ar.facility_id,
            r.product_id,
            least(r.requested_quantity, ar.quantity_available) as quantity,
            -- D-TXN-PRICE (option B fondateur, 2026-10-16) : la remise Omni est ANNONCÉE
            -- avant (fiche, file, flux) et CIMENTÉE par la validation du vendeur via Omni
            -- (scan en retrait, clic dashboard en livraison). On fige donc l'ORIGINE et la
            -- REMISE réellement appliquée, pour que la Room affiche les DEUX prix — jamais
            -- un montant nu. La base est le prix demandé par le vendeur ; la remise de
            -- l'OFFRE (S-19) s'y applique. Recalculée au moment de l'intention : si le
            -- vendeur change sa remise plus tard, cette transaction garde la sienne (S-26).
            ar.price_minor as base_price_minor,
            case
              when p.discount_kind = 'percentage' then least(floor(ar.price_minor * coalesce(p.discount_value, 0) / 100), ar.price_minor)
              when p.discount_kind = 'fixed' then least(coalesce(p.discount_value, 0), ar.price_minor)
              else 0
            end as discount_per_unit,
            nullif(ar.offer_snapshot ->> 'coupon_code', '') as coupon_code,
            ar.observed_at
          from v2_availability_responses ar
          join v2_availability_requests r on r.id = ar.request_id
          join v2_facilities f on f.id = ar.facility_id
          join v2_products p on p.id = r.product_id
          join buyer b on b.buyer_account_id = r.buyer_account_id
          where ar.id = ${input.responseId}::uuid
            and ar.status in ('available', 'partial', 'corrected')
            and ar.quantity_available is not null
            and ar.quantity_available > 0
            and ar.price_minor is not null
            and ar.price_minor >= 0
            and ar.facility_id = any(r.facility_scope)
            and f.account_id is not null
        ),
        -- FF-8 : pas de survente au verrou. Le stock disponible est le stock déclaré
        -- moins les réservations vivantes ; une intention déjà existante (replay
        -- idempotent) ne déréserve pas et ne revérifie donc pas la garde.
        reserved as (
          select p.id as product_id,
                 greatest(p.quantity_allocated_omni - p.quantity_reserved_omni, 0) as available
          from v2_products p
          join eligible e on e.product_id = p.id
        ),
        stock_ok as (
          select e.*
          from eligible e
          join reserved rs on rs.product_id = e.product_id
          where rs.available >= e.quantity
             or exists (select 1 from existing)
        ),
        intent_upsert as (
          insert into v2_purchase_intents
            (buyer_account_id, response_id, transaction_id, idempotency_key, state)
          select b.buyer_account_id, e.response_id, gen_random_uuid(), ${input.idempotencyKey}, 'active'
          from buyer b
          cross join stock_ok e
          where not exists (select 1 from existing)
          on conflict (buyer_account_id, idempotency_key)
          do update set idempotency_key = excluded.idempotency_key
          returning id, response_id, transaction_id, buyer_account_id, state
        ),
        -- FF-8 : seule une intention réellement créée réserve du stock ; un replay
        -- idempotent retrouve la ligne existante et ne réserve pas deux fois.
        fresh_intent as (
          select i.* from intent_upsert i
          where not exists (select 1 from existing x where x.id = i.id)
        ),
        product_reserve as (
          update v2_products p
          set quantity_reserved_omni = p.quantity_reserved_omni + fi.quantity
          from (
            select e.product_id, e.quantity
            from fresh_intent i
            join stock_ok e on e.response_id = i.response_id
          ) fi
          where p.id = fi.product_id
          returning p.id
        ),
        intent_result as (
          select id, response_id, transaction_id, buyer_account_id, state from intent_upsert
          union all
          select id, response_id, transaction_id, buyer_account_id, state from existing
        ),
        snapshot_insert as (
          insert into v2_transaction_snapshots
            (transaction_id, intent_id, buyer_account_id, facility_id, product_id, quantity, unit_price_minor, list_price_minor, discount_minor, coupon_code, net_amount_minor, response_observed_at)
          select
            i.transaction_id, i.id, e.buyer_account_id, e.facility_id, e.product_id, e.quantity,
            -- Prix RÉELLEMENT DÛ (après remise) — le sens de unit_price_minor est préservé.
            greatest(e.base_price_minor - e.discount_per_unit, 0),
            -- Prix affiché PAR UNITÉ (avant remise) — même base que unit_price_minor,
            -- pour que la garde discount_minor <= list_price_minor ait un sens.
            e.base_price_minor,
            -- Remise appliquée PAR UNITÉ (la Room multiplie par la quantité pour l'afficher).
            least(e.discount_per_unit, e.base_price_minor),
            e.coupon_code,
            -- Total dû = prix remisé × quantité (jamais un total sur le prix plein).
            greatest(e.base_price_minor - e.discount_per_unit, 0) * e.quantity,
            e.observed_at
          from intent_upsert i
          join eligible e on e.response_id = i.response_id
          on conflict (transaction_id) do nothing
          returning transaction_id
        ),
        member_insert as (
          insert into v2_transaction_members (transaction_id, account_id, role)
          select i.transaction_id, e.buyer_account_id, 'buyer'
          from intent_upsert i
          join eligible e on e.response_id = i.response_id
          union all
          select i.transaction_id, e.seller_account_id, 'seller'
          from intent_upsert i
          join eligible e on e.response_id = i.response_id
          on conflict (transaction_id, account_id, role) do nothing
          returning transaction_id
        ),
        event_insert as (
          insert into v2_transaction_events (transaction_id, actor_account_id, state, metadata)
          select i.transaction_id, null, 'intent_created', jsonb_build_object('response_id', e.response_id)
          from intent_upsert i
          join eligible e on e.response_id = i.response_id
          on conflict (transaction_id, state) do nothing
          returning transaction_id
        ),
        -- L'éligibilité QR consomme le RETURNING de intent_upsert : les lignes
        -- insérées (snapshot/members) ne sont pas visibles par un re-scan dans la
        -- même instruction (snapshot Postgres), ce qui laissait le QR mort.
        qr_eligible as (
          select i.transaction_id, i.buyer_account_id
          from intent_upsert i
        ),
        qr_token_insert as (
          insert into v2_qr_tokens (transaction_id, token_hash, expires_at, verified_at, replay_count)
          select e.transaction_id, ${tokenHash}, ${expiresAt}::timestamptz, null, 0
          from qr_eligible e
          on conflict (transaction_id) do update
            set token_hash = excluded.token_hash,
                expires_at = excluded.expires_at,
                verified_at = null,
                replay_count = 0
          returning transaction_id, expires_at
        ),
        qr_event_insert as (
          insert into v2_transaction_events (transaction_id, actor_account_id, state, metadata, created_at)
          select i.transaction_id, e.buyer_account_id, 'qr_ready', jsonb_build_object('issuer', 'buyer'), now()
          from qr_token_insert i
          join qr_eligible e on e.transaction_id = i.transaction_id
          on conflict (transaction_id, state) do nothing
          returning transaction_id
        ),
        qr_audit_insert as (
          insert into v2_audit_events
            (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason, created_at)
          select e.buyer_account_id, 'qr_issued', 'transaction', i.transaction_id::text, ${input.correlationId}, 'auto_at_intent', now()
          from qr_token_insert i
          join qr_eligible e on e.transaction_id = i.transaction_id
          on conflict (correlation_id, event_type, entity_type, entity_id) do nothing
          returning entity_id
        ),
        -- NR-4 / S-27 — l'intention d'achat NOTIFIE le VENDEUR. Sans ce producteur,
        -- la dispo « devenue une intention » restait invisible : le vendeur ne savait
        -- rien avant le scan, alors que S-27 lui demande d'ouvrir le chat de cette
        -- demande depuis son dashboard. On notifie le compte vendeur porté par la
        -- réponse (eligible.seller_account_id), et SEULEMENT sur une intention
        -- réellement créée : fresh_intent exclut le rejeu idempotent (sinon un
        -- double envoi re-notifierait). La cible est la transaction, pas la demande.
        seller_targets as (
          select fi.transaction_id, e.seller_account_id, e.product_id, e.facility_id
          from fresh_intent fi
          join eligible e on e.response_id = fi.response_id
          where e.seller_account_id is not null
        ),
        intent_notified as (
          insert into v2_notification_events (recipient_account_id, event_type, entity_type, entity_id, dedupe_key, payload, correlation_id)
          select st.seller_account_id, 'transaction_intent_created', 'transaction', st.transaction_id::text,
                 st.transaction_id::text || ':intent_created',
                 jsonb_build_object('kind', 'transaction_intent_created', 'productId', st.product_id::text, 'facilityId', st.facility_id::text, 'transactionId', st.transaction_id::text),
                 ${input.correlationId}
          from seller_targets st
          on conflict (recipient_account_id, dedupe_key) do nothing
          returning id, recipient_account_id
        ),
        intent_deliveries as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select id, 'in_app', 'queued' from intent_notified
          on conflict (event_id, channel) do nothing
          returning id
        ),
        intent_push_deliveries as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select n.id, 'web_push', 'queued'
          from intent_notified n
          join v2_web_push_subscriptions s on s.account_id = n.recipient_account_id
          where s.permission_state = 'granted' and s.revoked_at is null
          on conflict (event_id, channel) do nothing
          returning id
        )
        select i.id, i.response_id, i.transaction_id, i.buyer_account_id, i.state, q.expires_at,
               (select count(*)::int from eligible) as eligible_count,
               (select count(*)::int from stock_ok) as stock_ok_count
        from intent_result i
        left join qr_token_insert q on q.transaction_id = i.transaction_id
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) {
        // Distingue « stock épuisé entre la réponse et l'intention » (état d'usage)
        // de « réponse jamais éligible » (erreur de sélection), pour un message
        // d'erreur honnête côté acheteur.
        const diagnostic = (await retryDatabase(() => sql`
          select
            (select count(*)::int from v2_availability_responses ar
             join v2_availability_requests r on r.id = ar.request_id
             join v2_facilities f on f.id = ar.facility_id
             join v2_accounts b on b.id = r.buyer_account_id
             where ar.id = ${input.responseId}::uuid
               and ar.status in ('available', 'partial', 'corrected')
               and b.auth_user_id = ${input.authUserId}
               and b.suspended_at is null) as eligible_count,
            (select greatest(p.quantity_allocated_omni - p.quantity_reserved_omni, 0)
             from v2_products p
             join v2_availability_responses ar on ar.id = ${input.responseId}::uuid
             join v2_availability_requests r on r.id = ar.request_id
             where p.id = r.product_id) as available
        `)) as Record<string, unknown>[];
        const eligibleCount = Number(diagnostic[0]?.eligible_count ?? 0);
        const available = diagnostic[0]?.available === null || diagnostic[0]?.available === undefined ? null : Number(diagnostic[0].available);
        if (eligibleCount > 0 && available !== null) {
          throw new PurchaseIntentPolicyError('This offer is no longer available: the remaining stock has been reserved by another transaction.');
        }
        throw new PurchaseIntentPolicyError('No eligible availability response belongs to the authenticated buyer.');
      }
      if (String(row.response_id) !== input.responseId) {
        throw new PurchaseIntentPolicyError('The idempotency key is already used for a different purchase intent.');
      }
      return {
        intentId: String(row.id),
        responseId: String(row.response_id),
        transactionId: String(row.transaction_id),
        buyerAccountId: String(row.buyer_account_id),
        state: String(row.state),
        qrToken: row.expires_at ? token : null,
        qrExpiresAt: row.expires_at ? new Date(String(row.expires_at)).toISOString() : null,
      };
    },

    /**
     * RT-D2 — un acheteur détient-il une intention d'achat vivante ?
     *
     * Sert au verrouillage d'itinéraire : le fondateur a décidé (2026-09-24) que
     * l'itinéraire réel et son guidage sont accessibles **uniquement après une
     * intention réelle d'achat**.
     *
     * Le critère est `pi.state = 'active'`, et rien d'autre. C'est exactement la
     * durée de vie de l'intention : `createPurchaseIntent` la pose à `active`, le
     * balayage d'expiration la passe à `expired` après inactivité (60 min), et la
     * clôture la passe à `completed`. Une intention dont le QR a été vérifié
     * n'expire JAMAIS : elle reste `active` jusqu'à la clôture — donc l'itinéraire
     * reste ouvert pendant toute la remise, ce qui est le seul moment où on en a
     * besoin.
     *
     * CE QUI ÉTAIT FAUX AVANT : on exigeait en plus un jeton QR **vivant**
     * (`q.expires_at > now()`), dont le TTL est de 10 minutes. Un acheteur qui
     * avait choisi, payé et scanné se voyait donc refuser l'itinéraire dès que le
     * QR avait dix minutes — c'est-à-dire presque toujours, puisque l'itinéraire
     * sert justement à se rendre sur place APRÈS le scan. Mesure en base au moment
     * du diagnostic : 12 jetons QR, 0 vivant.
     *
     * L'intention est une **décision d'achat** ; le QR est un **geste de
     * vérification**. Les confondre fermait la fonction au moment où elle devient
     * utile. On penche volontairement du côté de l'acheteur : mieux vaut servir un
     * itinéraire à une intention légèrement périmée que d'en refuser un à un
     * acheteur engagé (même philosophie que « une panne de base ne doit pas fermer
     * un itinéraire »).
     */
    async hasLivePurchaseIntent(input: { authUserId: string }): Promise<boolean> {
      const rows = await retryDatabase(() => sql`
        select 1
        from v2_purchase_intents pi
        join v2_accounts a on a.id = pi.buyer_account_id
        where a.auth_user_id = ${input.authUserId}
          and pi.state = 'active'
        limit 1
      `);
      return (rows as unknown[]).length > 0;
    },

    async verifyQrToken(input: {
      authUserId: string;
      transactionId: string;
      tokenHash: string;
      now: string;
    }): Promise<QrVerificationPersistenceResult> {
      const rows = await retryDatabase(() => sql`
        with eligible as (
          select q.transaction_id, q.token_hash, a.id as actor_account_id,
            s.facility_id, s.product_id, p.name as product_name, s.quantity, s.unit_price_minor, s.coupon_code, s.net_amount_minor,
            coalesce((
              select e.state
              from v2_transaction_events e
              where e.transaction_id = q.transaction_id
              order by e.created_at desc, e.state_rank desc
              limit 1
            ), 'intent_created') as current_state
          from v2_qr_tokens q
          join v2_transaction_snapshots s on s.transaction_id = q.transaction_id
          join v2_products p on p.id = s.product_id
          join v2_transaction_members m on m.transaction_id = q.transaction_id and m.role = 'seller'
          join v2_accounts a on a.id = m.account_id
          where q.transaction_id = ${input.transactionId}::uuid
            and q.token_hash = ${input.tokenHash}
            and a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
            and q.verified_at is null
            and q.replay_count = 0
            and q.expires_at > ${input.now}::timestamptz
            and coalesce((
              select e.state
              from v2_transaction_events e
              where e.transaction_id = q.transaction_id
              order by e.created_at desc, e.state_rank desc
              limit 1
            ), 'intent_created') = 'qr_ready'
          for update of q
        ),
        updated as (
          update v2_qr_tokens q
          set verified_at = ${input.now}::timestamptz,
              replay_count = q.replay_count + 1
          from eligible e
          where q.transaction_id = e.transaction_id
            and q.token_hash = e.token_hash
          returning q.transaction_id, q.verified_at, q.replay_count, e.actor_account_id
        ),
        event as (
          insert into v2_transaction_events (transaction_id, actor_account_id, state, metadata, created_at)
          select transaction_id, actor_account_id, 'qr_verified', '{}'::jsonb, ${input.now}::timestamptz
          from updated
          on conflict (transaction_id, state) do nothing
          returning transaction_id
        ),
        audit as (
          insert into v2_audit_events
            (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason, created_at)
          select actor_account_id, 'qr_verified', 'transaction', transaction_id::text, ${input.transactionId}, 'seller_verified', ${input.now}::timestamptz
          from updated
          on conflict (correlation_id, event_type, entity_type, entity_id) do nothing
          returning entity_id
        )
        select u.transaction_id, u.verified_at, u.replay_count,
          s.facility_id, s.product_id, p.name as product_name, s.quantity, s.unit_price_minor, s.coupon_code, s.net_amount_minor
        from updated u
        join v2_transaction_snapshots s on s.transaction_id = u.transaction_id
        join v2_products p on p.id = s.product_id
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) return { accepted: false, transactionId: input.transactionId, reason: 'NOT_VERIFIED' };
      return {
        accepted: true,
        transactionId: String(row.transaction_id),
        verifiedAt: new Date(String(row.verified_at)).toISOString(),
        nextReplayCount: Number(row.replay_count),
        facilityId: String(row.facility_id),
        productId: String(row.product_id),
        productName: String(row.product_name ?? 'Offre catalogue'),
        quantity: Number(row.quantity),
        unitPriceMinor: Number(row.unit_price_minor),
        couponCode: row.coupon_code === null || row.coupon_code === undefined ? null : String(row.coupon_code),
        netAmountMinor: Number(row.net_amount_minor),
      };
    },

    async listTransactionMessages(input: { authUserId: string; transactionId: string }): Promise<{ transactionId: string; messages: TransactionMessage[] } | null> {
      const rows = await retryDatabase(() => sql`
        select m.id, m.transaction_id, m.sender_account_id, m.body, m.created_at, m.seen_at,
               tm.role as sender_role
        from v2_transaction_messages m
        join v2_transaction_members viewer on viewer.transaction_id = m.transaction_id
        join v2_transaction_members tm on tm.transaction_id = m.transaction_id and tm.account_id = m.sender_account_id
        join v2_accounts a on a.id = viewer.account_id
        where m.transaction_id = ${input.transactionId}::uuid
          and a.auth_user_id = ${input.authUserId}
          and viewer.role in ('buyer', 'seller')
        order by m.created_at asc, m.id asc
      `);
      const mapped = (rows as Record<string, unknown>[]).map((row) => ({
        id: String(row.id),
        transactionId: String(row.transaction_id),
        senderRole: String(row.sender_role) as TransactionMessage['senderRole'],
        body: String(row.body),
        createdAt: new Date(String(row.created_at)).toISOString(),
        seenAt: row.seen_at ? new Date(String(row.seen_at)).toISOString() : null,
      }));
      return { transactionId: input.transactionId, messages: mapped };
    },
    async createTransactionMessage(input: { authUserId: string; transactionId: string; body: string }): Promise<TransactionMessage> {
      const body = input.body.trim();
      if (!body || body.length > 2000) throw new TransactionPolicyError('MESSAGE_INVALID');
      const rows = await retryDatabase(() => sql`
        with sender as (
          select m.account_id, m.role
          from v2_transaction_members m
          join v2_accounts a on a.id = m.account_id
          where m.transaction_id = ${input.transactionId}::uuid
            and a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
          limit 1
        ), inserted as (
          insert into v2_transaction_messages (transaction_id, sender_account_id, body)
          select ${input.transactionId}::uuid, account_id, ${body}
          from sender
          returning id, transaction_id, sender_account_id, body, created_at, seen_at
        )
        select i.id, i.transaction_id, i.sender_account_id, i.body, i.created_at, i.seen_at, s.role as sender_role
        from inserted i join sender s on s.account_id = i.sender_account_id
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new TransactionPolicyError('FORBIDDEN');
      return {
        id: String(row.id),
        transactionId: String(row.transaction_id),
        senderRole: String(row.sender_role) as TransactionMessage['senderRole'],
        body: String(row.body),
        createdAt: new Date(String(row.created_at)).toISOString(),
        seenAt: row.seen_at ? new Date(String(row.seen_at)).toISOString() : null,
      };
    },

    // MV1 X04 — ce que Lomé cherche sans trouver : les recherches sauvegardées
    // marquées `no_match` (vide constaté), agrégées par demande normalisée. ZÉRO
    // migration : le marqueur vit dans le jsonb `constraints` des sauvegardes (jamais
    // relu par la recherche — le replay ne rejoue que le texte). Garde staff
    // (reviewer/admin/operator) comme les files : c'est de l'intel marché, pas du public.
    async listDemandSignals(input: { authUserId: string }): Promise<{ authorized: boolean; signals: Array<{ query: string; seekers: number; lastSeenAt: string }> }> {
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        join v2_account_roles ar on ar.account_id = a.id and ar.role in ('reviewer', 'admin', 'operator') and ar.status = 'active'
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        limit 1
      `);
      if (!(authorizationRows as Record<string, unknown>[])[0]) return { authorized: false, signals: [] };
      const rows = await retryDatabase(() => sql`
        select lower(trim(s.query)) as query, count(distinct s.account_id)::int as seekers, max(s.created_at) as last_seen_at
        from v2_saved_searches s
        where s.active and (s.constraints->>'no_match') = 'true'
        group by lower(trim(s.query))
        order by seekers desc, last_seen_at desc
        limit 50
      `);
      return {
        authorized: true,
        signals: (rows as Record<string, unknown>[]).map((row) => ({
          query: String(row.query),
          seekers: Number(row.seekers ?? 0),
          lastSeenAt: new Date(String(row.last_seen_at)).toISOString(),
        })),
      };
    },

    // TF-5 — signaler une offre (maquette `signal`). UNE instruction : le re-clic
    // du même acheteur sur la même offre renvoie la ligne existante (`duplicate`),
    // jamais une erreur — un no-op honnête (D-SIG-3). Le vendeur visé n'apparaît
    // nulle part (D-SIG-5) ; aucun effet sur S-32 ici (D-SIG-2, flag séparé à venir).
    async createOfferReport(input: { authUserId: string; productId: string; motif: string; detail?: string | null; correlationId: string }): Promise<{ report: { id: string; productId: string; motif: string; detail: string | null; state: string; createdAt: string }; duplicate: boolean }> {
      const motif = input.motif;
      if (motif !== 'prix_trompeur' && motif !== 'visuel_non_conforme' && motif !== 'indisponible') {
        throw new FieldPilotPolicyError('MOTIF_REQUIRED');
      }
      const detail = (input.detail ?? '').trim();
      if (detail.length > 500) throw new FieldPilotPolicyError('DETAIL_TOO_LONG');
      const rows = await retryDatabase(() => sql`
        with reporter as (
          select a.id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), target as (
          select p.id
          from v2_products p
          where p.id = ${input.productId}::uuid and p.publication_state = 'published'
          limit 1
        ), existing as (
          select r.id, r.product_id, r.motif, r.detail, r.state, r.created_at
          from v2_offer_reports r
          join reporter on reporter.id = r.reporter_account_id
          where r.product_id = ${input.productId}::uuid and r.state = 'nouveau'
          limit 1
        ), inserted as (
          insert into v2_offer_reports (product_id, reporter_account_id, motif, detail)
          select target.id, reporter.id, ${motif}, ${detail === '' ? null : detail}
          from reporter cross join target
          where not exists (select 1 from existing)
          returning id, product_id, motif, detail, state, created_at
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select reporter.id, 'offer_report_created', 'offer_report', inserted.id::text, ${input.correlationId}, ${motif}
          from inserted cross join reporter
          returning entity_id
        )
        select id, product_id, motif, detail, state, created_at, false as duplicate from inserted
        union all
        select id, product_id, motif, detail, state, created_at, true as duplicate from existing
        where not exists (select 1 from inserted)
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('This offer cannot receive a report right now.');
      return {
        report: {
          id: String(row.id),
          productId: String(row.product_id),
          motif: String(row.motif),
          detail: row.detail === null || row.detail === undefined ? null : String(row.detail),
          state: String(row.state),
          createdAt: new Date(String(row.created_at)).toISOString(),
        },
        duplicate: Boolean(row.duplicate),
      };
    },

    async listOfferReports(input: { authUserId: string }): Promise<{ authorized: boolean; reports: Array<{ id: string; productId: string; productName: string; motif: string; detail: string | null; state: string; createdAt: string }> }> {
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        join v2_account_roles ar on ar.account_id = a.id and ar.role in ('reviewer', 'admin', 'operator') and ar.status = 'active'
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        limit 1
      `);
      if (!(authorizationRows as Record<string, unknown>[])[0]) return { authorized: false, reports: [] };
      const rows = await retryDatabase(() => sql`
        select r.id, r.product_id, p.name as product_name, r.motif, r.detail, r.state, r.created_at
        from v2_offer_reports r
        join v2_products p on p.id = r.product_id
        order by (r.state = 'nouveau') desc, r.created_at desc, r.id
        limit 100
      `);
      return {
        authorized: true,
        reports: (rows as Record<string, unknown>[]).map((row) => ({
          id: String(row.id),
          productId: String(row.product_id),
          productName: String(row.product_name ?? ''),
          motif: String(row.motif),
          detail: row.detail === null || row.detail === undefined ? null : String(row.detail),
          state: String(row.state),
          createdAt: new Date(String(row.created_at)).toISOString(),
        })),
      };
    },

    // TF-5 / D-SIG-1 — trancher après constat. L'opérateur constate
    // (`constate_*`, depuis `nouveau` seulement) ; reviewer/admin constate OU clôt
    // (`traite`, depuis `nouveau` ou constaté). Motif obligatoire : une décision
    // sans raison est incroyable. Une seule erreur générique (état, droit, inconnu).
    async decideOfferReport(input: { authUserId: string; reportId: string; outcome: string; reason: string; correlationId: string }): Promise<{ id: string; state: string }> {
      const outcome = input.outcome;
      if (outcome !== 'constate_infirme' && outcome !== 'constate_confirme' && outcome !== 'traite') {
        throw new FieldPilotPolicyError('OUTCOME_REQUIRED');
      }
      const reason = input.reason.trim();
      if (reason.length < 3 || reason.length > 1000) throw new FieldPilotPolicyError('REASON_REQUIRED');
      const rows = await retryDatabase(() => sql`
        with staff as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role in ('operator', 'reviewer', 'admin') and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), decider as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role in ('reviewer', 'admin') and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), updated as (
          update v2_offer_reports r
          set state = ${outcome}, decided_by_account_id = staff.id, decided_at = now(), decision_note = ${reason}
          from staff
          where r.id = ${input.reportId}::uuid
            and r.state in ('nouveau', 'constate_infirme', 'constate_confirme')
            and ((${outcome} = 'constate_infirme' or ${outcome} = 'constate_confirme') and r.state = 'nouveau'
              or ${outcome} = 'traite')
            and (${outcome} <> 'traite' or exists (select 1 from decider))
          returning r.id, r.state
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select staff.id, 'offer_report_decided', 'offer_report', updated.id::text, ${input.correlationId}, ${outcome + ': ' + reason}
          from updated cross join staff
          returning entity_id
        )
        select updated.id, updated.state from updated
        where exists (select 1 from audit where audit.entity_id = updated.id::text)
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('This report cannot be decided in its current state.');
      return { id: String(row.id), state: String(row.state) };
    },

    // TF-5 / D-SIG-4 — objectifs d'acquisition : de vrais objets suivis, nourris
    // par la demande TF-2. Même pattern no-op honnête : un objectif ouvert identique
    // existe déjà → renvoyé (`duplicate`), pas dupliqué.
    async createAcquisitionObjective(input: { authUserId: string; query: string; zone?: string | null; seekersSnapshot?: number; correlationId: string }): Promise<{ objective: { id: string; query: string; zone: string | null; seekersSnapshot: number; state: string; createdAt: string }; duplicate: boolean }> {
      const query = input.query.trim();
      if (query.length < 1 || query.length > 120) throw new FieldPilotPolicyError('QUERY_REQUIRED');
      const zone = (input.zone ?? '').trim() === '' ? null : (input.zone ?? '').trim();
      const seekersSnapshot = Number.isInteger(input.seekersSnapshot) && (input.seekersSnapshot as number) >= 0 ? (input.seekersSnapshot as number) : 0;
      const rows = await retryDatabase(() => sql`
        with staff as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role in ('reviewer', 'admin', 'operator') and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), existing as (
          select o.id, o.query, o.zone, o.seekers_snapshot, o.state, o.created_at
          from v2_acquisition_objectives o
          where lower(trim(o.query)) = lower(trim(${query}))
            and coalesce(o.zone, '') = coalesce(${zone}, '')
            and o.state in ('ouvert', 'recrute')
          limit 1
        ), inserted as (
          insert into v2_acquisition_objectives (query, zone, seekers_snapshot, created_by_account_id)
          select ${query}, ${zone}, ${seekersSnapshot}, staff.id
          from staff
          where not exists (select 1 from existing)
          returning id, query, zone, seekers_snapshot, state, created_at
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select staff.id, 'acquisition_objective_created', 'acquisition_objective', inserted.id::text, ${input.correlationId}, ${query}
          from inserted cross join staff
          returning entity_id
        )
        select id, query, zone, seekers_snapshot, state, created_at, false as duplicate from inserted
        union all
        select id, query, zone, seekers_snapshot, state, created_at, true as duplicate from existing
        where not exists (select 1 from inserted)
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('This acquisition objective cannot be created right now.');
      return {
        objective: {
          id: String(row.id),
          query: String(row.query),
          zone: row.zone === null || row.zone === undefined ? null : String(row.zone),
          seekersSnapshot: Number(row.seekers_snapshot ?? 0),
          state: String(row.state),
          createdAt: new Date(String(row.created_at)).toISOString(),
        },
        duplicate: Boolean(row.duplicate),
      };
    },

    async listAcquisitionObjectives(input: { authUserId: string }): Promise<{ authorized: boolean; objectives: Array<{ id: string; query: string; zone: string | null; seekersSnapshot: number; state: string; createdAt: string }> }> {
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        join v2_account_roles ar on ar.account_id = a.id and ar.role in ('reviewer', 'admin', 'operator') and ar.status = 'active'
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        limit 1
      `);
      if (!(authorizationRows as Record<string, unknown>[])[0]) return { authorized: false, objectives: [] };
      const rows = await retryDatabase(() => sql`
        select o.id, o.query, o.zone, o.seekers_snapshot, o.state, o.created_at
        from v2_acquisition_objectives o
        order by (o.state = 'clos') asc, o.created_at desc, o.id
        limit 100
      `);
      return {
        authorized: true,
        objectives: (rows as Record<string, unknown>[]).map((row) => ({
          id: String(row.id),
          query: String(row.query),
          zone: row.zone === null || row.zone === undefined ? null : String(row.zone),
          seekersSnapshot: Number(row.seekers_snapshot ?? 0),
          state: String(row.state),
          createdAt: new Date(String(row.created_at)).toISOString(),
        })),
      };
    },

    async setAcquisitionObjectiveState(input: { authUserId: string; objectiveId: string; state: string; correlationId: string }): Promise<{ id: string; state: string }> {
      const state = input.state;
      if (state !== 'ouvert' && state !== 'recrute' && state !== 'clos') {
        throw new FieldPilotPolicyError('STATE_REQUIRED');
      }
      const rows = await retryDatabase(() => sql`
        with staff as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role in ('reviewer', 'admin', 'operator') and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), updated as (
          update v2_acquisition_objectives o
          set state = ${state}
          from staff
          where o.id = ${input.objectiveId}::uuid
          returning o.id, o.state
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select staff.id, 'acquisition_objective_state', 'acquisition_objective', updated.id::text, ${input.correlationId}, ${state}
          from updated cross join staff
          returning entity_id
        )
        select updated.id, updated.state from updated
        where exists (select 1 from audit where audit.entity_id = updated.id::text)
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('This acquisition objective cannot be updated right now.');
      return { id: String(row.id), state: String(row.state) };
    },

    // TF-6 — mettre un dossier en tournée (admin). La décision badge reste aux
    // files existantes (D-OPS-3) : la visite ne fait que constater. Un dossier =
    // une tournée active (garde DB + pré-contrôle honnête).
    async createFieldVisit(input: { authUserId: string; subjectType: string; subjectId: string; zone?: string | null; correlationId: string }): Promise<{ id: string; subjectType: string; subjectId: string; zone: string | null; state: string }> {
      const subjectType = input.subjectType;
      if (subjectType !== 'verification' && subjectType !== 'claim' && subjectType !== 'offer_report') {
        throw new FieldPilotPolicyError('SUBJECT_REQUIRED');
      }
      const zone = (input.zone ?? '').trim() === '' ? null : (input.zone ?? '').trim();
      if (zone !== null && zone.length > 120) throw new FieldPilotPolicyError('ZONE_TOO_LONG');
      const rows = await retryDatabase(() => sql`
        with admin as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role = 'admin' and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), target as (
          select f.id, f.zone from v2_facilities f
          where f.id = ${input.subjectId}::uuid and ${subjectType} in ('verification', 'claim')
          union
          select p.id, pf.zone from v2_products p
          left join v2_facilities pf on pf.id = p.facility_id
          where p.id = ${input.subjectId}::uuid and p.publication_state = 'published' and ${subjectType} = 'offer_report'
          limit 1
        ), existing as (
          select v.id from v2_field_visits v
          where v.subject_type = ${subjectType} and v.subject_id = ${input.subjectId}::uuid
            and v.state in ('a_visiter', 'en_cours')
          limit 1
        ), inserted as (
          insert into v2_field_visits (subject_type, subject_id, zone)
          select ${subjectType}, target.id, coalesce(${zone}, target.zone)
          from admin cross join target
          where not exists (select 1 from existing)
          returning id, subject_type, subject_id, zone, state
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select admin.id, 'field_visit_created', 'field_visit', inserted.id::text, ${input.correlationId}, ${subjectType}
          from inserted cross join admin
          returning entity_id
        )
        select inserted.id, inserted.subject_type, inserted.subject_id, inserted.zone, inserted.state from inserted
        where exists (select 1 from audit where audit.entity_id = inserted.id::text)
      `);
      const visitRow = (rows as Record<string, unknown>[])[0];
      if (!visitRow) throw new FieldPilotPolicyError('This dossier cannot join the tour right now.');
      return {
        id: String(visitRow.id),
        subjectType: String(visitRow.subject_type),
        subjectId: String(visitRow.subject_id),
        zone: visitRow.zone === null || visitRow.zone === undefined ? null : String(visitRow.zone),
        state: String(visitRow.state),
      };
    },

    // TF-6 — tournée du jour (maquette `op-queue`). Même garde et même scope
    // zone que les files (P2-C) : sans équipe zonée, tout est visible ; sinon,
    // la zone de mission filtre. Les non-assignées portent `mine: false`.
    async listVisitQueue(input: { authUserId: string }): Promise<{ authorized: boolean; visits: Array<{ id: string; subjectType: string; subjectId: string; subjectName: string; zone: string | null; state: string; mine: boolean; latitude: number | null; longitude: number | null; createdAt: string }> }> {
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        join v2_account_roles ar on ar.account_id = a.id and ar.role in ('reviewer', 'admin', 'operator') and ar.status = 'active'
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        limit 1
      `);
      if (!(authorizationRows as Record<string, unknown>[])[0]) return { authorized: false, visits: [] };
      const rows = await retryDatabase(() => sql`
        with staff as (
          select a.id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), scoped as (
          select 1 from v2_team_members tmz
          join v2_teams tz on tz.id = tmz.team_id and tz.zone is not null
          join staff on staff.id = tmz.account_id
          where tmz.status = 'active'
          limit 1
        )
        select v.id, v.subject_type, v.subject_id, v.zone, v.state, v.created_at,
          coalesce(f.name, p.name, '') as subject_name,
          (v.assignee_account_id = staff.id) as mine,
          coalesce(f.latitude, pf.latitude) as latitude,
          coalesce(f.longitude, pf.longitude) as longitude
        from v2_field_visits v
        cross join staff
        left join v2_facilities f on f.id = v.subject_id and v.subject_type in ('verification', 'claim')
        left join v2_products p on p.id = v.subject_id and v.subject_type = 'offer_report'
        left join v2_facilities pf on pf.id = p.facility_id
        where (
          not exists (select 1 from scoped)
          or exists (
            select 1 from v2_team_members tm
            join v2_teams t on t.id = tm.team_id and t.zone is not null and t.zone = v.zone
            join staff s2 on s2.id = tm.account_id
            where tm.status = 'active'
          )
        )
        order by case v.state when 'a_visiter' then 0 when 'en_cours' then 1 when 'reprogramme' then 2 else 3 end,
          v.created_at desc, v.id
        limit 100
      `);
      return {
        authorized: true,
        visits: (rows as Record<string, unknown>[]).map((row) => ({
          id: String(row.id),
          subjectType: String(row.subject_type),
          subjectId: String(row.subject_id),
          subjectName: String(row.subject_name ?? ''),
          zone: row.zone === null || row.zone === undefined ? null : String(row.zone),
          state: String(row.state),
          mine: Boolean(row.mine),
          latitude: row.latitude === null || row.latitude === undefined ? null : Number(row.latitude),
          longitude: row.longitude === null || row.longitude === undefined ? null : Number(row.longitude),
          createdAt: new Date(String(row.created_at)).toISOString(),
        })),
      };
    },

    // TF-6 — prise d'un dossier (D-OPS-1 : file premier-preneur). Re-prise par le
    // même opérateur = no-op honnête (`alreadyMine`), jamais une erreur.
    async claimVisit(input: { authUserId: string; visitId: string; correlationId: string }): Promise<{ id: string; state: string; alreadyMine: boolean }> {
      const rows = await retryDatabase(() => sql`
        with staff as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role in ('operator', 'reviewer', 'admin') and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), updated as (
          update v2_field_visits v
          set state = 'en_cours', assignee_account_id = staff.id
          from staff
          where v.id = ${input.visitId}::uuid and v.state = 'a_visiter'
          returning v.id, v.state
        ), mine as (
          select v.id, v.state
          from v2_field_visits v
          join staff on staff.id = v.assignee_account_id
          where v.id = ${input.visitId}::uuid and v.state = 'en_cours'
            and not exists (select 1 from updated)
          limit 1
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select staff.id, 'field_visit_claimed', 'field_visit', updated.id::text, ${input.correlationId}, 'prise de dossier'
          from updated cross join staff
          returning entity_id
        )
        select id, state, false as already_mine from updated
        union all
        select id, state, true as already_mine from mine
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('This dossier cannot be taken right now.');
      return { id: String(row.id), state: String(row.state), alreadyMine: Boolean(row.already_mine) };
    },

    // TF-6 — transmettre le constat (maquette `op-report`). Preuves BLOQUANTES
    // (D-OPS-2) : photos scope `visit` + position relevée, contrôlées ici, pas
    // seulement côté client. Le constaté ne touche aucun badge (D-OPS-3).
    async submitVisitReport(input: { authUserId: string; visitId: string; lieuOk: boolean; activite: string; contactOk: boolean; reserve?: string | null; photoRefs: string[]; latitude: number; longitude: number; correlationId: string }): Promise<{ visitId: string; state: string }> {
      if (typeof input.lieuOk !== 'boolean' || typeof input.contactOk !== 'boolean') {
        throw new FieldPilotPolicyError('FINDINGS_REQUIRED');
      }
      const activite = input.activite.trim();
      if (activite.length < 1 || activite.length > 500) throw new FieldPilotPolicyError('ACTIVITE_REQUIRED');
      const reserve = (input.reserve ?? '').trim();
      if (reserve.length > 500) throw new FieldPilotPolicyError('RESERVE_TOO_LONG');
      const prefix = `visits/${input.visitId}/photo/`;
      const photoRefs = Array.isArray(input.photoRefs) ? input.photoRefs : [];
      if (photoRefs.length < 1 || photoRefs.length > 4) throw new FieldPilotPolicyError('PHOTOS_REQUIRED');
      for (const ref of photoRefs) {
        if (typeof ref !== 'string' || !ref.startsWith(prefix)) throw new FieldPilotPolicyError('PHOTO_NOT_BOUND');
        const tail = ref.slice(prefix.length);
        if (!tail || tail.includes('/') || tail.includes('..') || tail.includes('\\') || /\s/.test(tail) || tail.length > 200) {
          throw new FieldPilotPolicyError('PHOTO_NOT_BOUND');
        }
      }
      if (!Number.isFinite(input.latitude) || !Number.isFinite(input.longitude)) {
        throw new FieldPilotPolicyError('POSITION_REQUIRED');
      }
      const rows = await retryDatabase(() => sql`
        with staff as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role in ('operator', 'reviewer', 'admin') and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), mine as (
          select v.id
          from v2_field_visits v
          join staff on staff.id = v.assignee_account_id
          where v.id = ${input.visitId}::uuid and v.state = 'en_cours'
          limit 1
        ), inserted as (
          insert into v2_visit_reports (visit_id, lieu_ok, activite, contact_ok, reserve, photo_refs, latitude, longitude, reporter_account_id)
          select mine.id, ${input.lieuOk}, ${activite}, ${input.contactOk}, ${reserve === '' ? null : reserve}, ${JSON.stringify(photoRefs)}::jsonb, ${input.latitude}, ${input.longitude}, staff.id
          from mine cross join staff
          returning visit_id
        ), updated as (
          update v2_field_visits v
          set state = 'transmis', transmitted_at = now()
          from inserted
          where v.id = inserted.visit_id
          returning v.id, v.state
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select staff.id, 'field_visit_transmitted', 'field_visit', updated.id::text, ${input.correlationId}, ${activite}
          from updated cross join staff
          returning entity_id
        )
        select updated.id, updated.state from updated
        where exists (select 1 from audit where audit.entity_id = updated.id::text)
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('This constat cannot be transmitted right now.');
      return { visitId: String(row.id), state: String(row.state) };
    },

    // TF-6 — reprogrammer : sortie honnête sans preuves (D-OPS-2), motif obligatoire.
    async reprogramVisit(input: { authUserId: string; visitId: string; reason: string; correlationId: string }): Promise<{ id: string; state: string }> {
      const reason = input.reason.trim();
      if (reason.length < 3 || reason.length > 1000) throw new FieldPilotPolicyError('REASON_REQUIRED');
      const rows = await retryDatabase(() => sql`
        with staff as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role in ('operator', 'reviewer', 'admin') and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), updated as (
          update v2_field_visits v
          set state = 'reprogramme'
          from staff
          where v.id = ${input.visitId}::uuid and v.state = 'en_cours'
            and v.assignee_account_id = staff.id
          returning v.id, v.state
        ), audit as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason)
          select staff.id, 'field_visit_reprogrammed', 'field_visit', updated.id::text, ${input.correlationId}, ${reason}
          from updated cross join staff
          returning entity_id
        )
        select updated.id, updated.state from updated
        where exists (select 1 from audit where audit.entity_id = updated.id::text)
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new FieldPilotPolicyError('This visit cannot be reprogrammed right now.');
      return { id: String(row.id), state: String(row.state) };
    },

    // TF-6 / D-OPS-6 — l'upload photo visite est réservé au preneur (ou
    // reviewer/admin) d'une visite en cours. Miroir de `canUploadClaimEvidence`.
    async canUploadVisitEvidence(input: { authUserId: string; visitId: string }): Promise<boolean> {
      const rows = await retryDatabase(() => sql`
        with staff as (
          select a.id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        )
        select 1 as allowed
        from v2_field_visits v
        join staff on 1 = 1
        where v.id = ${input.visitId}::uuid and v.state = 'en_cours'
          and (
            v.assignee_account_id = staff.id
            or exists (
              select 1 from v2_account_roles ar
              where ar.account_id = staff.id and ar.role in ('reviewer', 'admin') and ar.status = 'active'
            )
          )
        limit 1
      `);
      return Boolean((rows as Record<string, unknown>[])[0]);
    },

    // TF-6 — lecture staff d'une preuve de visite (privée, no-store côté HTTP).
    async getVisitEvidenceForViewer(input: { authUserId: string; visitId: string; index: number }): Promise<{ objectKey: string } | null> {
      if (!Number.isInteger(input.index) || input.index < 0 || input.index > 11) return null;
      const rows = await retryDatabase(() => sql`
        with staff as (
          select a.id
          from v2_accounts a
          join v2_account_roles ar on ar.account_id = a.id and ar.role in ('operator', 'reviewer', 'admin') and ar.status = 'active'
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        )
        select r.photo_refs->>${input.index} as object_key
        from v2_visit_reports r
        join v2_field_visits v on v.id = r.visit_id
        cross join staff
        where v.id = ${input.visitId}::uuid
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      const key = row === undefined ? null : (row.object_key as unknown);
      if (typeof key !== 'string' || key === '') return null;
      return { objectKey: key };
    },

    // TF-6 — op-side (maquette `op-side`) : aperçu LECTURE SEULE de ce que voit une
    // entité, pour comprendre un dossier. Même garde + même scope zone que la tournée
    // (P2-C). Aucune écriture, aucune décision (D-OPS-3) : l'opérateur regarde, il ne
    // modifie jamais à la place de l'entité. `visitId` = le dossier ouvert.
    async getOperatorEntitySide(input: { authUserId: string; visitId: string }): Promise<{ authorized: boolean; side: {
      subjectType: string;
      facilityId: string | null;
      entityId: string | null;
      entityName: string | null;
      entityKind: string | null;
      trustState: string;
      qualifyingSales: number;
      publishedOfferCount: number;
      pendingRequestCount: number;
    } | null }> {
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        join v2_account_roles ar on ar.account_id = a.id and ar.role in ('reviewer', 'admin', 'operator') and ar.status = 'active'
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        limit 1
      `);
      if (!(authorizationRows as Record<string, unknown>[])[0]) return { authorized: false, side: null };
      const rows = await retryDatabase(() => sql`
        with staff as (
          select a.id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        ), scoped as (
          select 1 from v2_team_members tmz
          join v2_teams tz on tz.id = tmz.team_id and tz.zone is not null
          join staff on staff.id = tmz.account_id
          where tmz.status = 'active'
          limit 1
        ), visit as (
          select v.subject_type, v.subject_id
          from v2_field_visits v
          cross join staff
          where v.id = ${input.visitId}::uuid
            and (
              not exists (select 1 from scoped)
              or exists (
                select 1 from v2_team_members tm
                join v2_teams t on t.id = tm.team_id and t.zone is not null and t.zone = v.zone
                join staff s2 on s2.id = tm.account_id
                where tm.status = 'active'
              )
            )
          limit 1
        ), resolved as (
          select
            vt.subject_type,
            case when vt.subject_type in ('claim', 'verification') then vt.subject_id
                 else (select p.facility_id from v2_products p where p.id = vt.subject_id) end as facility_id,
            case when vt.subject_type in ('claim', 'verification') then (select f.entity_id from v2_facilities f where f.id = vt.subject_id)
                 else (select p.entity_id from v2_products p where p.id = vt.subject_id) end as entity_id
          from visit vt
        )
        select
          r.subject_type,
          r.facility_id,
          coalesce(r.entity_id, f.entity_id) as entity_id,
          e.display_name as entity_name,
          e.kind as entity_kind,
          coalesce(e.trust_state, f.trust_state, 'unclaimed') as trust_state,
          coalesce(e.qualifying_sales, f.qualifying_sales, 0)::int as qualifying_sales,
          (select count(*)::int from v2_products p2 where p2.facility_id = r.facility_id and p2.publication_state = 'published') as published_offer_count,
          (select count(*)::int from v2_availability_requests ar
             where r.facility_id is not null and r.facility_id = any(ar.facility_scope)
               and ar.status <> 'cancelled'
               and ar.expires_at > now()
               and not exists (select 1 from v2_availability_responses rr where rr.request_id = ar.id and rr.facility_id = r.facility_id)) as pending_request_count
        from resolved r
        left join v2_facilities f on f.id = r.facility_id
        left join v2_entities e on e.id = coalesce(r.entity_id, f.entity_id)
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) return { authorized: true, side: null };
      return { authorized: true, side: {
        subjectType: String(row.subject_type),
        facilityId: row.facility_id === null || row.facility_id === undefined ? null : String(row.facility_id),
        entityId: row.entity_id === null || row.entity_id === undefined ? null : String(row.entity_id),
        entityName: row.entity_name === null || row.entity_name === undefined ? null : String(row.entity_name),
        entityKind: row.entity_kind === null || row.entity_kind === undefined ? null : String(row.entity_kind),
        trustState: String(row.trust_state),
        qualifyingSales: Number(row.qualifying_sales ?? 0),
        publishedOfferCount: Number(row.published_offer_count ?? 0),
        pendingRequestCount: Number(row.pending_request_count ?? 0),
      } };
    },
    // DS-14 — `seller-verif` (maquette « État de votre vérification ») : la surface
    // côté VENDEUR de l'état de vérification de son entité. LECTURE SEULE (D-OPS-5) :
    // badge, étape, ventes qualifiantes, zone/date de visite — jamais un contact
    // acheteur, jamais un message, jamais une écriture de badge.
    async getSellerVerification(input: { authUserId: string; facilityId: string }): Promise<{
      facilityId: string;
      facilityName: string;
      subjectType: string;
      trustState: string;
      qualifyingSales: number;
      requiredCount: number;
      requestState: string | null;
      visitState: string | null;
      visitZone: string | null;
      visitDate: string | null;
    }> {
      const rows = await retryDatabase(() => sql`
        with owned as (
          select f.id, f.name, coalesce(e.trust_state, f.trust_state) as trust_state,
            coalesce(e.qualifying_sales, f.qualifying_sales, 0) as qualifying_sales,
            coalesce(e.kind, 'organisation') as kind
          from v2_facilities f
          left join v2_entities e on e.id = f.entity_id
          join v2_accounts a on a.id = f.account_id
          where f.id = ${input.facilityId}::uuid
            and a.auth_user_id = ${input.authUserId}
          limit 1
        ), request as (
          select vr.state
          from v2_verification_requests vr
          where vr.facility_id = (select id from owned)
            and vr.state in ('draft', 'submitted', 'admin_review', 'needs_more_evidence')
          order by case vr.state when 'admin_review' then 0 when 'submitted' then 1 when 'needs_more_evidence' then 2 else 3 end,
            vr.created_at desc
          limit 1
        ), visit as (
          select v.state, v.zone, v.created_at
          from v2_field_visits v
          where v.subject_type = 'verification'
            and v.subject_id = (select id from owned)
            and v.state in ('a_visiter', 'en_cours')
          order by v.created_at desc
          limit 1
        )
        select
          o.id as facility_id,
          o.name as facility_name,
          o.trust_state,
          o.qualifying_sales::int as qualifying_sales,
          case when o.kind = 'individu' then ${INDIVIDUAL_CONFIRMED_SALES_THRESHOLD}::int else ${CONFIRMED_SALES_THRESHOLD}::int end as required_count,
          (select state from request) as request_state,
          (select state from visit) as visit_state,
          (select zone from visit) as visit_zone,
          (select created_at from visit) as visit_date
        from owned o
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) throw new SellerAuthorizationPolicyError('Facility not found or not owned by the current user.');
      return {
        facilityId: String(row.facility_id),
        facilityName: String(row.facility_name ?? ''),
        subjectType: 'verification',
        trustState: String(row.trust_state ?? 'unclaimed'),
        qualifyingSales: Number(row.qualifying_sales ?? 0),
        requiredCount: Number(row.required_count ?? CONFIRMED_SALES_THRESHOLD),
        requestState: row.request_state === null || row.request_state === undefined ? null : String(row.request_state),
        visitState: row.visit_state === null || row.visit_state === undefined ? null : String(row.visit_state),
        visitZone: row.visit_zone === null || row.visit_zone === undefined ? null : String(row.visit_zone),
        visitDate: row.visit_date === null || row.visit_date === undefined ? null : new Date(String(row.visit_date)).toISOString(),
      };
    },
    async getTransaction(input: { authUserId: string; transactionId: string }): Promise<TransactionSnapshotResult | null> {
      const rows = await retryDatabase(() => sql`
        select
          s.transaction_id,
          s.product_id,
          s.facility_id,
          s.quantity,
          s.unit_price_minor,
          s.list_price_minor,
          s.discount_minor,
          s.coupon_code,
          s.net_amount_minor,
          p.name as product_name,
          f.name as seller_facility_name,
          f.accepted_payment_methods as seller_payment_methods,
          f.contact_phone as seller_contact_phone,
          f.contact_whatsapp as seller_contact_whatsapp,
          f.latitude as seller_facility_latitude,
          f.longitude as seller_facility_longitude,
          -- TXN-G4 (GAP-4) : la Room ne peut PAS rehydrater l'image QR — le token en
          -- clair n'est jamais stocké (seul token_hash l'est, par conception : stocker
          -- le clair serait une régression de sécurité). Ce qu'on expose est donc l'ÉTAT
          -- honnête du QR : émis et encore valable, ou absent/expiré. La Room dit alors
          -- la vérité (QR déjà émis, ré-émettre le remplace) au lieu de prétendre
          -- que rien n'a existé.
          (
            select jsonb_build_object(
              'issued', true,
              'active', (q.verified_at is null and q.expires_at > now()),
              'expiresAt', q.expires_at
            )
            from v2_qr_tokens q
            where q.transaction_id = s.transaction_id
              and q.verified_at is null
              and q.replay_count = 0
            order by q.created_at desc
            limit 1
          ) as qr_state,
          m.role as actor_role,
          -- TRUNK-X1 : le verrou scanné (qr_verified) rend l'état de l'intention non
          -- pertinent ; sinon un pi.state='expired' DOIT primer sur le défaut retombé
          -- 'intent_created' (zombies écrits avant la migration 067).
          case
            when exists (
              select 1 from v2_transaction_events e2
              where e2.transaction_id = s.transaction_id and e2.state = 'qr_verified'
            ) then null
            else coalesce(pi.state, null)
          end as intent_state,
          coalesce((
            select e.state
            from v2_transaction_events e
            where e.transaction_id = s.transaction_id
            order by e.created_at desc, e.state_rank desc
            limit 1
          ), 'intent_created') as current_state
        from v2_transaction_snapshots s
        join v2_transaction_members m on m.transaction_id = s.transaction_id
        join v2_accounts a on a.id = m.account_id
        left join v2_purchase_intents pi on pi.id = s.intent_id
        left join v2_facilities f on f.id = s.facility_id
        left join v2_products p on p.id = s.product_id
        where s.transaction_id = ${input.transactionId}::uuid
          and a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) return null;
      // L'expiration avant verrou prime. `intent_state` vaut null UNIQUEMENT si un
      // verrou (qr_verified) existe : donc un `intent_state = 'expired'` implique
      // « pas encore verrouillé » et la transaction est expirée, QUELLE QUE SOIT la
      // forme d'événement retombée. Le cas mesuré qui l'exige : un zombie pré-migration
      // porte encore l'événement `qr_ready` alors que son intention est expirée — le
      // restreindre à `current_state = 'intent_created'` faisait dire « QR à scanner »
      // à la Room pendant que l'historique disait « Expirée » (deux surfaces, deux
      // réponses pour la même transaction).
      const currentState = row.intent_state === 'expired'
        ? 'expired'
        : String(row.current_state);
      return {
        transactionId: String(row.transaction_id),
        state: currentState as TransactionSnapshotResult['state'],
        actorRole: String(row.actor_role) as TransactionSnapshotResult['actorRole'],
        productId: String(row.product_id),
        facilityId: String(row.facility_id),
        productName: row.product_name === null || row.product_name === undefined ? null : String(row.product_name),
        quantity: Number(row.quantity),
        unitPriceMinor: Number(row.unit_price_minor),
        listPriceMinor: row.list_price_minor === null || row.list_price_minor === undefined ? null : Number(row.list_price_minor),
        discountMinor: Number(row.discount_minor ?? 0),
        couponCode: row.coupon_code === null || row.coupon_code === undefined ? null : String(row.coupon_code),
        netAmountMinor: Number(row.net_amount_minor),
        // Le « ciment » (option B fondateur) est DÉRIVÉ de l'événement `qr_verified`, jamais
        // d'une colonne : le snapshot est append-only, une colonne ne pourrait pas être écrite.
        cemented: currentState !== 'intent_created' && currentState !== 'qr_ready' && currentState !== 'expired',
        sellerPaymentMethods: Array.isArray(row.seller_payment_methods)
          ? (row.seller_payment_methods as unknown[]).map((m) => String(m))
          : null,
        sellerFacilityName: row.seller_facility_name === null || row.seller_facility_name === undefined ? null : String(row.seller_facility_name),
        sellerContactPhone: row.seller_contact_phone === null || row.seller_contact_phone === undefined ? null : String(row.seller_contact_phone),
        sellerContactWhatsapp: row.seller_contact_whatsapp === null || row.seller_contact_whatsapp === undefined ? null : String(row.seller_contact_whatsapp),
        sellerFacilityLatitude: row.seller_facility_latitude === null || row.seller_facility_latitude === undefined ? null : Number(row.seller_facility_latitude),
        sellerFacilityLongitude: row.seller_facility_longitude === null || row.seller_facility_longitude === undefined ? null : Number(row.seller_facility_longitude),
        qrState: row.qr_state === null || row.qr_state === undefined
          ? null
          : {
            issued: true,
            active: Boolean((row.qr_state as Record<string, unknown>).active),
            expiresAt: new Date(String((row.qr_state as Record<string, unknown>).expiresAt)).toISOString(),
          },
      };
    },

    // FF-2 — transactions non terminales de l'appelant (acheteur ou vendeur), pour
    // permettre de REPRENDRE une transaction en cours après avoir quitté l'écran.
    // Lecture seule : aucune mutation, aucune annulation possible ici.
    async listOpenTransactions(input: { authUserId: string }): Promise<{ transactions: Array<{
      transactionId: string;
      state: string;
      actorRole: 'buyer' | 'seller';
      productId: string;
      productName: string | null;
      facilityId: string;
      facilityName: string | null;
      quantity: number;
      netAmountMinor: number;
      lastEventAt: string;
      createdAt: string;
    }> }> {
      const rows = await retryDatabase(() => sql`
        with actor as (
          select a.id as account_id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ),
        mine as (
          select
            s.transaction_id,
            s.product_id,
            s.facility_id,
            s.quantity,
            s.net_amount_minor,
            s.created_at,
            m.role as actor_role,
            coalesce((
              select e.state
              from v2_transaction_events e
              where e.transaction_id = s.transaction_id
              order by e.created_at desc, e.state_rank desc
              limit 1
            ), 'intent_created') as current_state,
            coalesce((
              select e.created_at
              from v2_transaction_events e
              where e.transaction_id = s.transaction_id
              order by e.created_at desc, e.state_rank desc
              limit 1
            ), s.created_at) as last_event_at
          from v2_transaction_snapshots s
          join v2_transaction_members m on m.transaction_id = s.transaction_id
          join actor a on a.account_id = m.account_id
        )
        select
          mi.transaction_id,
          mi.current_state,
          mi.actor_role,
          mi.product_id,
          p.name as product_name,
          mi.facility_id,
          f.name as facility_name,
          mi.quantity,
          mi.net_amount_minor,
          mi.last_event_at,
          mi.created_at
        from mine mi
        left join v2_products p on p.id = mi.product_id
        left join v2_facilities f on f.id = mi.facility_id
        -- TRUNK-X1 : une intention non verrouillée expirée n'est PAS « en cours ». Le
        -- sweep écrit désormais l'événement 'expired' (fix principal) ; cette exclusion
        -- couvre les zombies DÉJÀ écrits avant la migration (aucun événement, donc état
        -- lu 'intent_created') en lisant l'état réel de l'intention. Le verrou (qr_verified)
        -- fait que pi.state n'est jamais 'expired' après verrou : on n'exclut rien d'engagé.
        where mi.current_state <> 'closed'
          and not exists (
            select 1 from v2_transaction_snapshots s2
            join v2_purchase_intents pi2 on pi2.id = s2.intent_id
            where s2.transaction_id = mi.transaction_id
              and pi2.state = 'expired'
          )
        order by mi.last_event_at desc
        limit 50
      `);
      return {
        transactions: (rows as Record<string, unknown>[]).map((row) => ({
          transactionId: String(row.transaction_id),
          state: String(row.current_state),
          actorRole: String(row.actor_role) as 'buyer' | 'seller',
          productId: String(row.product_id),
          productName: row.product_name === null || row.product_name === undefined ? null : String(row.product_name),
          facilityId: String(row.facility_id),
          facilityName: row.facility_name === null || row.facility_name === undefined ? null : String(row.facility_name),
          quantity: Number(row.quantity),
          netAmountMinor: Number(row.net_amount_minor),
          lastEventAt: new Date(String(row.last_event_at)).toISOString(),
          createdAt: new Date(String(row.created_at)).toISOString(),
        })),
      };
    },

    // S-26 (MV1 B18 + maquette `recu`) : chaque transaction clôturée est une VERSION
    // gelée (prix + coupon au moment T) portée par le snapshot. Miroir exact de
    // listOpenTransactions, filtre inversé : l'historique ne montre QUE du `closed`.
    // Lecture membre-scopée, même garde : on ne lit que ses propres transactions.
    async listClosedTransactions(input: { authUserId: string }): Promise<{ transactions: Array<{
      transactionId: string;
      state: string;
      actorRole: 'buyer' | 'seller';
      productId: string;
      productName: string | null;
      facilityId: string;
      facilityName: string | null;
      sellerName: string | null;
      quantity: number;
      netAmountMinor: number;
      lastEventAt: string;
      createdAt: string;
    }> }> {
      const rows = await retryDatabase(() => sql`
        with actor as (
          select a.id as account_id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
        ),
        mine as (
          select
            s.transaction_id,
            s.product_id,
            s.facility_id,
            s.quantity,
            s.net_amount_minor,
            s.created_at,
            m.role as actor_role,
            coalesce((
              select e.state
              from v2_transaction_events e
              where e.transaction_id = s.transaction_id
              order by e.created_at desc, e.state_rank desc
              limit 1
            ), 'intent_created') as current_state,
            coalesce((
              select e.created_at
              from v2_transaction_events e
              where e.transaction_id = s.transaction_id
              order by e.created_at desc, e.state_rank desc
              limit 1
            ), s.created_at) as last_event_at
          from v2_transaction_snapshots s
          join v2_transaction_members m on m.transaction_id = s.transaction_id
          join actor a on a.account_id = m.account_id
        )
        select
          mi.transaction_id,
          -- GAP-1 (TXN-G1) : une intention expirée est TERMINALE. Elle n'a plus rien
          -- à faire dans « en cours » (exclue là-bas), mais elle ne doit pas
          -- DISPARAÎTRE : l'historique la porte, étiquetée « Expirée ». Deux formes
          -- existent — l'événement 'expired' (sweep moderne) et l'intention
          -- 'expired' sans événement (zombie pré-migration, lu 'intent_created') ;
          -- les deux se projettent ici sur le même état honnête.
          case
            when mi.current_state = 'closed' then 'closed'
            else 'expired'
          end as current_state,
          mi.actor_role,
          mi.product_id,
          p.name as product_name,
          mi.facility_id,
          f.name as facility_name,
          e.display_name as seller_name,
          mi.quantity,
          mi.net_amount_minor,
          mi.last_event_at,
          mi.created_at
        from mine mi
        left join v2_products p on p.id = mi.product_id
        left join v2_facilities f on f.id = mi.facility_id
        left join v2_entities e on e.id = f.entity_id
        where mi.current_state in ('closed', 'expired')
           or exists (
             select 1 from v2_transaction_snapshots s2
             join v2_purchase_intents pi2 on pi2.id = s2.intent_id
             where s2.transaction_id = mi.transaction_id
               and pi2.state = 'expired'
           )
        order by mi.last_event_at desc
        limit 50
      `);
      return {
        transactions: (rows as Record<string, unknown>[]).map((row) => ({
          transactionId: String(row.transaction_id),
          state: String(row.current_state),
          actorRole: String(row.actor_role) as 'buyer' | 'seller',
          productId: String(row.product_id),
          productName: row.product_name === null || row.product_name === undefined ? null : String(row.product_name),
          facilityId: String(row.facility_id),
          facilityName: row.facility_name === null || row.facility_name === undefined ? null : String(row.facility_name),
          sellerName: row.seller_name === null || row.seller_name === undefined ? null : String(row.seller_name),
          quantity: Number(row.quantity),
          netAmountMinor: Number(row.net_amount_minor),
          lastEventAt: new Date(String(row.last_event_at)).toISOString(),
          createdAt: new Date(String(row.created_at)).toISOString(),
        })),
      };
    },

    // FF-3 — planificateur d'expiration (serveur). Une intention parquée non verrouillée
    // (aucun événement 'qr_verified') qui dépasse sa fenêtre est expirée ; la demande de
    // dispo associée passe 'expired'. Après le verrou, le temps ne libère jamais : il ne
    // fait que relancer/notifier (D-TXN-8). Idempotent : la clause where n'attrape que
    // les états vivants.
    async sweepExpiredIntents(input: { now: string; correlationId: string; windowMinutes?: number }): Promise<{ expired: number; requestIds: string[] }> {
      const windowMinutes = Number.isInteger(input.windowMinutes) && (input.windowMinutes as number) > 0 ? (input.windowMinutes as number) : 60;
      const rows = await retryDatabase(() => sql`
        with stale as (
          select s.intent_id, s.transaction_id, pi.buyer_account_id, r.id as request_id
          from v2_purchase_intents pi
          join v2_transaction_snapshots s on s.intent_id = pi.id
          join v2_availability_responses ar on ar.id = pi.response_id
          join v2_availability_requests r on r.id = ar.request_id
          where pi.state = 'active'
            and s.created_at < ${input.now}::timestamptz - (${windowMinutes} * interval '1 minute')
            and not exists (
              select 1 from v2_transaction_events e
              where e.transaction_id = s.transaction_id
                and e.state = 'qr_verified'
            )
        ),
        intent_expired as (
          update v2_purchase_intents pi
          set state = 'expired'
          from stale st
          where pi.id = st.intent_id
            and pi.state = 'active'
          returning pi.id
        ),
        request_expired as (
          update v2_availability_requests r
          set status = 'expired'
          from stale st
          join intent_expired ie on ie.id = st.intent_id
          where r.id = st.request_id
            and r.status in ('draft', 'submitted', 'responding')
          returning r.id
        ),
        -- FF-8 : libération du stock à l'expiration. Ancré sur intent_expired
        -- (update … returning) : idempotent, une intention déjà expirée ne libère
        -- pas deux fois. Le stock déclaré est intact, seule la réservation tombe.
        stock_release as (
          update v2_products p
          set quantity_reserved_omni = greatest(p.quantity_reserved_omni - s.quantity, 0)
          from intent_expired ie
          join v2_transaction_snapshots s on s.intent_id = ie.id
          where p.id = s.product_id
          returning p.id
        ),
        -- TRUNK-X1 : l'expiration est un ÉTAT canonique de la timeline, pas seulement un
        -- statut de demande. Sans cet événement, une intention jamais scannée n'a AUCUN
        -- événement → son état retombait sur 'intent_created' et restait « en cours » pour
        -- toujours (zombie). La timeline devient la vérité unique de l'état.
        event_expired as (
          insert into v2_transaction_events (transaction_id, actor_account_id, state, metadata, created_at)
          select st.transaction_id, st.buyer_account_id, 'expired',
                 jsonb_build_object('reason', 'stalled_before_lock'), ${input.now}::timestamptz
          from stale st
          join intent_expired ie on ie.id = st.intent_id
          on conflict (transaction_id, state) do nothing
          returning transaction_id
        ),
        audited as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason, created_at)
          select st.buyer_account_id, 'intent_expired', 'transaction', st.transaction_id::text, ${input.correlationId}, 'stalled_before_lock', ${input.now}::timestamptz
          from stale st
          join intent_expired ie on ie.id = st.intent_id
          on conflict (correlation_id, event_type, entity_type, entity_id) do nothing
          returning entity_id
        ),
        -- TXN-G7 (GAP-7) : l'expiration était SILENCIEUSE. L'acheteur croyait sa demande
        -- vivante et son stock réservé ; il ne l'apprenait qu'en rouvrant l'app. On notifie
        -- les DEUX parties, chacune sur sa surface : l'acheteur sur le suivi de sa demande,
        -- le vendeur (uniquement s'il avait répondu) sur sa file. Ancré sur intent_expired
        -- (update … returning) : un rejeu ne re-notifie pas, et dedupe_key verrouille le
        -- reste. Le push web n'est créé que si un abonnement actif existe (même règle que
        -- BRANCHES-NOTIF-1) : on ne promet pas une alerte qui ne peut pas arriver.
        expiry_targets as (
          select st.buyer_account_id as recipient_account_id,
                 'availability_request_expired' as event_type,
                 st.request_id, null::uuid as response_id
          from stale st
          join intent_expired ie on ie.id = st.intent_id
          union all
          select ar.responder_account_id, 'availability_response_lapsed', st.request_id, ar.id
          from stale st
          join intent_expired ie on ie.id = st.intent_id
          join v2_availability_responses ar on ar.request_id = st.request_id
          where ar.responder_account_id is not null
        ),
        expiry_notified as (
          insert into v2_notification_events (recipient_account_id, event_type, entity_type, entity_id, dedupe_key, payload, correlation_id)
          select t.recipient_account_id, t.event_type, 'availability_request', t.request_id::text,
                 t.request_id::text || ':' || t.event_type,
                 jsonb_build_object('kind', t.event_type, 'requestId', t.request_id::text),
                 ${input.correlationId}
          from expiry_targets t
          on conflict (recipient_account_id, dedupe_key) do nothing
          returning id, recipient_account_id
        ),
        expiry_in_app as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select id, 'in_app', 'queued' from expiry_notified
          on conflict (event_id, channel) do nothing
          returning id
        ),
        expiry_push as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select n.id, 'web_push', 'queued'
          from expiry_notified n
          join v2_web_push_subscriptions s on s.account_id = n.recipient_account_id
          where s.permission_state = 'granted' and s.revoked_at is null
          on conflict (event_id, channel) do nothing
          returning id
        )
        select st.transaction_id, st.request_id from stale st
        join intent_expired ie on ie.id = st.intent_id
      `);
      const typed = rows as Record<string, unknown>[];
      return {
        expired: typed.length,
        requestIds: typed.map((row) => String(row.request_id)),
      };
    },

    // T-G2 / D-TXN-3b (B3, décision fondateur 2026-10-15) — expiration d'une transaction
    // VERROUILLÉE mais jamais engagée. Le sweep pré-verrou (`sweepExpiredIntents`) EXCLUT
    // explicitement le verrouillé (`not exists … qr_verified`) : après le verrou, le stock
    // n'était plus jamais libéré que par la clôture. Mesuré : 5 transactions d'août/septembre
    // jamais clôturées, dont une `qr_ready` tenant 1 unité réservée sur un produit alloué à 1
    // — le vendeur ne pouvait plus vendre son unité, pour toujours.
    //
    // Règle : expire UNIQUEMENT si l'état courant est EXACTEMENT `qr_verified` — c'est-à-dire
    // que la transaction n'a JAMAIS avancé (pas de paiement déclaré, pas de remise). Dès
    // qu'une étape ultérieure existe (`payment_declared`+), de l'argent réel ou une remise
    // est en jeu : on ne touche pas, on escalade ailleurs (litige = D-TXN-5, hors V1). C'est
    // la version resserrée de B3 : le critère n'est pas « aucun paiement » mais « aucune
    // avancée », qui est le fait exact du cas abandonné et ne peut pas tuer un engagement.
    async sweepStalledLockedTransactions(input: { now: string; correlationId: string; windowMinutes?: number }): Promise<{ expired: number; transactionIds: string[] }> {
      const windowMinutes = Number.isInteger(input.windowMinutes) && (input.windowMinutes as number) > 0 ? (input.windowMinutes as number) : 72 * 60;
      const rows = await retryDatabase(() => sql`
        with locked as (
          -- Dernier événement par transaction = état courant (D-TXN-11).
          select transaction_id,
                 (array_agg(state order by created_at desc, state_rank desc))[1] as current_state,
                 max(created_at) as last_at
          from v2_transaction_events
          group by transaction_id
        ),
        stalled as (
          select l.transaction_id, s.buyer_account_id, s.intent_id, ar.request_id
          from locked l
          join v2_transaction_snapshots s on s.transaction_id = l.transaction_id
          join v2_purchase_intents pi on pi.id = s.intent_id
          join v2_availability_responses ar on ar.id = pi.response_id
          where l.current_state = 'qr_verified'
            and l.last_at < ${input.now}::timestamptz - (${windowMinutes} * interval '1 minute')
        ),
        intent_expired as (
          update v2_purchase_intents pi
          set state = 'expired'
          from stalled st
          where pi.id = st.intent_id and pi.state = 'active'
          returning pi.id
        ),
        request_expired as (
          update v2_availability_requests r
          set status = 'expired'
          from stalled st
          join intent_expired ie on ie.id = st.intent_id
          where r.id = st.request_id and r.status not in ('expired', 'cancelled')
          returning r.id
        ),
        -- Libération du stock, ancrée sur intent_expired (idempotent).
        stock_release as (
          update v2_products p
          set quantity_reserved_omni = greatest(p.quantity_reserved_omni - s.quantity, 0)
          from intent_expired ie
          join v2_transaction_snapshots s on s.intent_id = ie.id
          where p.id = s.product_id
          returning p.id
        ),
        event_expired as (
          insert into v2_transaction_events (transaction_id, actor_account_id, state, metadata, created_at)
          select st.transaction_id, st.buyer_account_id, 'expired',
                 jsonb_build_object('reason', 'stalled_after_lock'), ${input.now}::timestamptz
          from stalled st
          join intent_expired ie on ie.id = st.intent_id
          on conflict (transaction_id, state) do nothing
          returning transaction_id
        ),
        audited as (
          insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason, created_at)
          select st.buyer_account_id, 'locked_transaction_expired', 'transaction', st.transaction_id::text, ${input.correlationId}, 'stalled_after_lock', ${input.now}::timestamptz
          from stalled st
          join intent_expired ie on ie.id = st.intent_id
          on conflict (correlation_id, event_type, entity_type, entity_id) do nothing
          returning entity_id
        ),
        -- Mêmes libellés que TXN-G7 (l'expiration d'une demande se dit pareil, avant ou
        -- après le verrou) ; dedupe_key distinct (suffixe locked) pour ne jamais confondre
        -- les deux natures. Push seulement si un abonnement actif existe.
        locked_targets as (
          select st.buyer_account_id as recipient_account_id,
                 'availability_request_expired' as event_type,
                 st.request_id, null::uuid as response_id
          from stalled st
          join intent_expired ie on ie.id = st.intent_id
          union all
          select ar.responder_account_id, 'availability_response_lapsed', st.request_id, ar.id
          from stalled st
          join intent_expired ie on ie.id = st.intent_id
          join v2_availability_responses ar on ar.request_id = st.request_id
          where ar.responder_account_id is not null
        ),
        locked_notified as (
          insert into v2_notification_events (recipient_account_id, event_type, entity_type, entity_id, dedupe_key, payload, correlation_id)
          select t.recipient_account_id, t.event_type, 'availability_request', t.request_id::text,
                 t.request_id::text || ':locked:' || t.event_type,
                 jsonb_build_object('kind', t.event_type, 'requestId', t.request_id::text),
                 ${input.correlationId}
          from locked_targets t
          on conflict (recipient_account_id, dedupe_key) do nothing
          returning id, recipient_account_id
        ),
        locked_in_app as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select id, 'in_app', 'queued' from locked_notified
          on conflict (event_id, channel) do nothing
          returning id
        ),
        locked_push as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select n.id, 'web_push', 'queued'
          from locked_notified n
          join v2_web_push_subscriptions s on s.account_id = n.recipient_account_id
          where s.permission_state = 'granted' and s.revoked_at is null
          on conflict (event_id, channel) do nothing
          returning id
        )
        select st.transaction_id, st.request_id from stalled st
        join intent_expired ie on ie.id = st.intent_id
      `);
      const typed = rows as Record<string, unknown>[];
      return {
        expired: typed.length,
        transactionIds: typed.map((row) => String(row.transaction_id)),
      };
    },

    async getOrCreateCreditStanding(input: { authUserId: string }): Promise<BuyerCreditSummary | null> {
      const rows = await retryDatabase(() => sql`
        with account as (
          insert into v2_accounts (auth_user_id, onboarding_state)
          select ${input.authUserId}, 'buyer_ready'
          on conflict (auth_user_id) do update set updated_at = now()
          returning id
        ),
        standing as (
          insert into v2_buyer_credit_accounts (buyer_account_id, plan, monthly_quota, period_month)
          select a.id, 'free', 3, to_char(now(), 'YYYY-MM')
          from account a
          on conflict (buyer_account_id) do update set
            period_month = case
              when v2_buyer_credit_accounts.period_month <> to_char(now(), 'YYYY-MM') then to_char(now(), 'YYYY-MM')
              else v2_buyer_credit_accounts.period_month
            end,
            credits_used = case
              when v2_buyer_credit_accounts.period_month <> to_char(now(), 'YYYY-MM') then 0
              else v2_buyer_credit_accounts.credits_used
            end,
            updated_at = now()
          returning buyer_account_id, plan, monthly_quota, credits_used, extra_credits, period_month
        )
        select * from standing
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) return null;
      return {
        accountId: String(row.buyer_account_id),
        plan: String(row.plan) as 'free' | 'pro',
        monthlyQuota: Number(row.monthly_quota),
        creditsUsed: Number(row.credits_used),
        extraCredits: Number(row.extra_credits),
        creditsRemaining: Number(row.monthly_quota) + Number(row.extra_credits) - Number(row.credits_used),
        periodMonth: String(row.period_month),
      };
    },

    async getBuyerCreditSummary(input: { authUserId: string }): Promise<BuyerCreditSummary | null> {
      const rows = await retryDatabase(() => sql`
        select c.buyer_account_id, c.plan, c.monthly_quota, c.credits_used, c.extra_credits, c.period_month
        from v2_buyer_credit_accounts c
        join v2_accounts a on a.id = c.buyer_account_id and a.auth_user_id = ${input.authUserId}
        limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) return null;
      return {
        accountId: String(row.buyer_account_id),
        plan: String(row.plan) as 'free' | 'pro',
        monthlyQuota: Number(row.monthly_quota),
        creditsUsed: Number(row.credits_used),
        extraCredits: Number(row.extra_credits),
        creditsRemaining: Number(row.monthly_quota) + Number(row.extra_credits) - Number(row.credits_used),
        periodMonth: String(row.period_month),
      };
    },

    async createAvailabilityRequest(input: {
      authUserId: string;
      productId: string;
      facilityId: string;
      quantity: number;
      budgetMode: 'unlimited' | 'maximum';
      budgetMinor: number | null;
      proposedPriceMinor: number | null;
      deliveryMode: 'retrait' | 'livraison';
      note: string | null;
      idempotencyKey: string;
      correlationId: string;
    }): Promise<AvailabilityResult> {
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      // R-H — la caractéristique DÉCIDE, elle ne décore pas. Une proposition de prix n'est
      // recevable que sur une offre négociable, et « négocier » veut dire chercher moins cher.
      // On lit la nature de l'offre AVANT d'écrire pour prononcer un refus lisible ; la même règle
      // est rejouée dans la requête (garde en profondeur, cf. `price_rule`).
      if (input.proposedPriceMinor !== null) {
        const nature = await retryDatabase(() => sql`
          select p.price_kind, p.discount_kind, p.discount_value, p.price_minor
          from v2_products p
          where p.id = ${input.productId}::uuid
          limit 1
        `);
        const natureRow = (nature as Record<string, unknown>[])[0];
        if (!natureRow) throw new AvailabilityPolicyError('The selected product is not published at the requested facility.');
        const listed = listedPriceMinor(natureRow);
        const rejection = proposedPriceRejection({
          priceKind: natureRow.price_kind === null || natureRow.price_kind === undefined ? null : String(natureRow.price_kind),
          listedMinor: listed,
          proposedMinor: input.proposedPriceMinor,
        });
        if (rejection) throw new AvailabilityPolicyError(rejection);
      }
      const rows = await retryDatabase(() => sql`
        with valid_selection as (
          select p.id as product_id, f.id as facility_id
          from v2_products p
          join v2_facilities f on f.id = ${input.facilityId}::uuid and p.facility_id = f.id
          left join v2_entities e on e.id = coalesce(p.entity_id, f.entity_id)
          where p.id = ${input.productId}::uuid
            and p.publication_state = 'published'
            and coalesce(e.trust_state, f.trust_state) in ('certified', 'unconfirmed', 'confirmed')
        ),
        -- Garde en profondeur : la MÊME règle que ci-dessus, en SQL. Un appel direct à la base ou
        -- un futur chemin de code ne peut pas insérer une proposition incohérente. price_kind non
        -- déclaré (offre héritée) n'ouvre PAS la négociation : on ne présume pas un droit que le
        -- vendeur n'a jamais accordé.
        price_rule as (
          select 1 as ok
          from v2_products p
          where p.id = ${input.productId}::uuid
            and (
              ${input.proposedPriceMinor}::int is null
              or (
                p.price_kind = 'negociable'
                and ${input.proposedPriceMinor}::int >= 0
                and ${input.proposedPriceMinor}::int <=
                  case
                    when p.discount_kind = 'percentage' then p.price_minor - floor(p.price_minor * coalesce(p.discount_value, 0) / 100.0)::int
                    when p.discount_kind = 'fixed' then greatest(p.price_minor - coalesce(p.discount_value, 0), 0)
                    else p.price_minor
                  end
              )
            )
        ),
        account as (
          insert into v2_accounts (auth_user_id, onboarding_state)
          select ${input.authUserId}, 'buyer_ready'
          where exists (select 1 from valid_selection)
          on conflict (auth_user_id) do update set updated_at = now()
          returning id
        ),
        wallet as (
          insert into v2_wallets (account_id)
          select id from account
          on conflict (account_id) do update set account_id = excluded.account_id
          returning account_id
        ),
        request_insert as (
          insert into v2_availability_requests
            (buyer_account_id, product_id, facility_scope, requested_quantity, budget_mode, budget_minor, proposed_price_minor, delivery_mode, request_note, status, idempotency_key, expires_at)
          select a.id, s.product_id, array[s.facility_id], ${input.quantity}, ${input.budgetMode}, ${input.budgetMinor}, ${input.proposedPriceMinor}, ${input.deliveryMode}, ${input.note}, 'submitted', ${input.idempotencyKey}, ${expiresAt}::timestamptz
          from account a
          cross join valid_selection s
          cross join price_rule pr
          join wallet w on w.account_id = a.id
          on conflict (buyer_account_id, idempotency_key) do nothing
          returning id, product_id, facility_scope[1] as facility_id, requested_quantity, budget_mode, budget_minor, proposed_price_minor, delivery_mode, request_note, status, expires_at
        ),
        request_result as (
          select id, product_id, facility_id, requested_quantity, budget_mode, budget_minor, proposed_price_minor, delivery_mode, request_note, status, expires_at
          from request_insert
          union all
          select r.id, r.product_id, r.facility_scope[1] as facility_id, r.requested_quantity, r.budget_mode, r.budget_minor, r.proposed_price_minor, r.delivery_mode, r.request_note, r.status, r.expires_at
          from v2_availability_requests r
          where r.buyer_account_id = (select id from account)
            and r.idempotency_key = ${input.idempotencyKey}
        ),
        -- BRANCHES-NOTIF-1 : le VENDEUR est prévenu qu'une demande l'attend. Sans ce
        -- producteur, inviter un vendeur à activer les notifications serait un mensonge :
        -- il n'aurait aucun événement à recevoir. On notifie le propriétaire de la facilité
        -- visée, seulement à la création réelle (le rejeu idempotent ne re-notifie pas).
        seller_targets as (
          select distinct f.account_id as seller_account_id, ri.id as request_id, ri.product_id
          from request_insert ri
          join v2_facilities f on f.id = ri.facility_id
          where f.account_id is not null
        ),
        seller_notified as (
          insert into v2_notification_events (recipient_account_id, event_type, entity_type, entity_id, dedupe_key, payload, correlation_id)
          select st.seller_account_id, 'availability_request_created', 'availability_request', st.request_id::text,
                 st.request_id::text || ':request_created',
                 jsonb_build_object('kind', 'availability_request_created', 'productId', st.product_id::text, 'requestId', st.request_id::text),
                 ${input.correlationId}
          from seller_targets st
          on conflict (recipient_account_id, dedupe_key) do nothing
          returning id, recipient_account_id
        ),
        seller_deliveries as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select id, 'in_app', 'queued' from seller_notified
          on conflict (event_id, channel) do nothing
          returning id
        ),
        seller_push_deliveries as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select n.id, 'web_push', 'queued'
          from seller_notified n
          join v2_web_push_subscriptions s on s.account_id = n.recipient_account_id
          where s.permission_state = 'granted' and s.revoked_at is null
          on conflict (event_id, channel) do nothing
          returning id
        )
        select * from request_result limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) {
        throw new AvailabilityPolicyError('The selected product is not published at the requested facility.');
      }
      if (
        String(row.product_id) !== input.productId
        || String(row.facility_id) !== input.facilityId
        || Number(row.requested_quantity) !== input.quantity
        || String(row.budget_mode) !== input.budgetMode
        || (row.budget_minor === null ? null : Number(row.budget_minor)) !== input.budgetMinor
        || String(row.delivery_mode) !== input.deliveryMode
        || (row.request_note === null ? null : String(row.request_note)) !== input.note
      ) {
        throw new AvailabilityPolicyError('The idempotency key is already used for a different availability request.');
      }
      // Source of truth for remaining credit balance at this moment (no debit: manual check is free).
      const standing = await this.getOrCreateCreditStanding({ authUserId: input.authUserId });
      return {
        requestId: String(row.id),
        productId: String(row.product_id),
        facilityId: String(row.facility_id),
        status: String(row.status) as AvailabilityResult['status'],
        expiresAt: new Date(String(row.expires_at)).toISOString(),
        deliveryMode: String(row.delivery_mode) as 'retrait' | 'livraison',
        note: row.request_note === null ? null : String(row.request_note),
        message: 'Request sent. The facility can now confirm the live availability.',
        creditCost: 0,
        creditsRemaining: standing ? standing.creditsRemaining : 0,
        monthlyQuota: standing ? standing.monthlyQuota : 0,
        plan: standing ? standing.plan : 'free',
      };
    },
    /**
     * NR-9 — l'automate répond AU NOM DE L'ENTITÉ (Species §95, Root §6.3/§7 : « Authorized
     * seller **or approved automation** »). Même table, même lecture, même notification que le
     * chemin vendeur : la seule différence est `actor_kind='automation'` et l'absence de compte
     * répondant. Une surface qui lit `responder_kind` n'a donc rien à changer.
     *
     * La décision est prise par le module PUR `decideAutoResponse` (C1–C10), et la même garde est
     * rejouée en SQL — un appel direct à la base ne peut pas produire une réponse incohérente.
     *
     * Ne lève JAMAIS : l'automate est une commodité. S'il s'abstient (réglage éteint, Pro absent,
     * stock périmé, quantité insuffisante, négociation ouverte), la demande reste simplement
     * « en attente » — c'est-à-dire exactement ce qu'elle était avant NR-9.
     */
    async respondAvailabilityAutomatically(input: {
      requestId: string;
      correlationId: string;
    }): Promise<{ responded: boolean; reason?: string }> {
      // Les faits, lus en UNE fois : offre + nature + stock réel + Pro vivant + proposition.
      const factsRows = await retryDatabase(() => sql`
        select
          r.requested_quantity,
          r.proposed_price_minor,
          p.auto_availability,
          p.price_minor,
          p.discount_kind,
          p.discount_value,
          p.uniqueness_kind,
          p.availability_state,
          p.availability_expires_at,
          p.quantity_allocated_omni,
          p.quantity_reserved_omni,
          f.id as facility_id,
          coalesce(p.entity_id, f.entity_id) as entity_id,
          exists (
            select 1 from v2_facility_entitlements fe
            where fe.entitlement_kind = 'facility_pro'
              and fe.state = 'active'
              and fe.ends_at > now()
              and (fe.facility_id = f.id or (fe.entity_id is not null and fe.entity_id = coalesce(p.entity_id, f.entity_id)))
          ) as pro_alive
        from v2_availability_requests r
        join v2_products p on p.id = r.product_id
        join v2_facilities f on f.id = r.facility_scope[1]
        where r.id = ${input.requestId}::uuid
          and r.status = 'submitted'
        limit 1
      `);
      const factsRow = (factsRows as Record<string, unknown>[])[0];
      if (!factsRow) return { responded: false, reason: 'not-open' };

      const allocated = Number(factsRow.quantity_allocated_omni ?? 0);
      const reserved = Number(factsRow.quantity_reserved_omni ?? 0);
      // FF-8 / R-G : la capacité réelle. Une pièce unique est une PRÉSENCE, pas un décompte.
      const availableStock = factsRow.uniqueness_kind === 'piece_unique'
        ? (allocated >= 1 && reserved < 1 ? 1 : 0)
        : Math.max(0, allocated - reserved);

      const decision = decideAutoResponse({
        autoEnabled: factsRow.auto_availability === true,
        proAlive: factsRow.pro_alive === true,
        availabilityState: factsRow.availability_state === null || factsRow.availability_state === undefined ? null : String(factsRow.availability_state),
        availabilityExpiresAt: factsRow.availability_expires_at === null || factsRow.availability_expires_at === undefined ? null : String(factsRow.availability_expires_at),
        availableStock,
        requestedQuantity: Number(factsRow.requested_quantity),
        listedPriceMinor: listedPriceMinor(factsRow),
        proposedPriceMinor: factsRow.proposed_price_minor === null || factsRow.proposed_price_minor === undefined ? null : Number(factsRow.proposed_price_minor),
        now: Date.now(),
      });
      if (decision.kind === 'defer') return { responded: false, reason: decision.reason };

      const facilityId = String(factsRow.facility_id);
      // Écriture gardée : les mêmes conditions sont rejouées ici. `on conflict` sur l'index
      // partiel (une seule réponse auto par demande) rend le rejeu inoffensif.
      const rows = await retryDatabase(() => sql`
        with target as (
          select r.id as request_id, r.buyer_account_id, r.product_id, f.id as facility_id
          from v2_availability_requests r
          -- L'ordre compte : f doit être joint AVANT p, car le ON de p lit f.id.
          -- Un JOIN ne voit que les tables déjà jointes (Postgres « missing FROM-clause entry »).
          join v2_facilities f on f.id = ${facilityId}::uuid and f.id = any(r.facility_scope)
          join v2_products p on p.id = r.product_id and p.facility_id = f.id
          where r.id = ${input.requestId}::uuid
            and r.status = 'submitted'
            and r.proposed_price_minor is null
            and p.auto_availability = true
            and p.publication_state = 'published'
            and p.availability_state in ('en_stock', 'verifie')
            and p.availability_expires_at is not null
            and p.availability_expires_at > now() + interval '4 hours'
            and ${decision.quantityAvailable}::int <= greatest(p.quantity_allocated_omni - p.quantity_reserved_omni, 0)
            and exists (
              select 1 from v2_facility_entitlements fe
              where fe.entitlement_kind = 'facility_pro'
                and fe.state = 'active'
                and fe.ends_at > now()
                and (fe.facility_id = f.id or (fe.entity_id is not null and fe.entity_id = coalesce(p.entity_id, f.entity_id)))
            )
        ),
        inserted as (
          insert into v2_availability_responses
            (request_id, facility_id, responder_account_id, actor_kind, status, quantity_available, price_minor, offer_snapshot, seller_message, idempotency_key)
          select t.request_id, t.facility_id, null, 'automation', 'available',
                 ${decision.quantityAvailable}::int, ${decision.priceMinor}::int,
                 jsonb_build_object('unit_price_minor', ${decision.priceMinor}::int, 'currency', 'XOF', 'source', 'auto_stock_omni'),
                 null, 'auto:' || t.request_id::text
          from target t
          on conflict (request_id) where actor_kind = 'automation' do nothing
          returning id, request_id, facility_id, status, quantity_available, price_minor, observed_at
        ),
        -- L'acheteur attend hors écran : la réponse automatique doit surgir comme une réponse
        -- humaine. Même producteur, même cible (le suivi de la demande).
        notified as (
          insert into v2_notification_events (recipient_account_id, event_type, entity_type, entity_id, dedupe_key, payload, correlation_id)
          select rq.buyer_account_id, 'availability_response_created', 'availability_request', i.request_id::text,
                 i.id::text || ':response_created',
                 jsonb_build_object('kind', 'availability_response_created', 'status', i.status, 'productId', rq.product_id::text, 'responseId', i.id::text, 'actorKind', 'automation'),
                 ${input.correlationId}
          from inserted i
          join v2_availability_requests rq on rq.id = i.request_id
          on conflict (recipient_account_id, dedupe_key) do nothing
          returning id, recipient_account_id
        ),
        deliveries as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select id, 'in_app', 'queued' from notified
          on conflict (event_id, channel) do nothing
          returning id
        ),
        push_deliveries as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select n.id, 'web_push', 'queued'
          from notified n
          join v2_web_push_subscriptions s on s.account_id = n.recipient_account_id
          where s.permission_state = 'granted' and s.revoked_at is null
          on conflict (event_id, channel) do nothing
          returning id
        )
        select id from inserted limit 1
      `);
      const wrote = (rows as Record<string, unknown>[])[0];
      if (!wrote) return { responded: false, reason: 'race-or-guard' };

      // L'automate a parlé : l'audit le trace comme acteur, distinct d'un vendeur (C9).
      await retryDatabase(() => sql`
        insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason, created_at)
        values (null, 'availability_response_created', 'availability_response', ${String(wrote.id)}, ${input.correlationId}, 'automation', now())
        on conflict (correlation_id, event_type, entity_type, entity_id) do nothing
      `);
      return { responded: true };
    },
    async createBulkAvailabilityRequest(input: {
      authUserId: string;
      productId: string;
      facilityIds: string[];
      quantity: number;
      budgetMode: 'unlimited' | 'maximum';
      budgetMinor: number | null;
      deliveryMode: 'retrait' | 'livraison';
      note: string | null;
      idempotencyKey: string;
      correlationId: string;
    }): Promise<BulkAvailabilityResult> {
      if (input.facilityIds.length < 2) {
        throw new AvailabilityPolicyError('A bulk request must target at least 2 facilities. Use single availability request for one facility.');
      }
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      const standing = await this.getOrCreateCreditStanding({ authUserId: input.authUserId });
      // D-C5 (Seed §Modèle éco « 1 besoin = 1 bulk ») : le coût ne dépend PAS du nombre de
      // fournisseurs. Un besoin — « ce produit, chez qui ? » — vaut 1 crédit, que la réponse
      // vienne de 2 ou de 500 fournisseurs. La formule précédente `ceil(N/100)` facturait des
      // LIEUX : elle punissait exactement le comportement qu'Omni existe pour rendre possible
      // (« contacter 30 vendeurs un par un n'est pas une solution »).
      const creditCost = 1;
      const uniqueIdList = Array.from(new Set(input.facilityIds.map((id) => id.trim())));
      if (uniqueIdList.length !== input.facilityIds.length) {
        throw new AvailabilityPolicyError('Duplicate facilityIds are not allowed in a bulk request.');
      }
      if (standing && standing.creditsRemaining < creditCost) {
        throw new InsufficientCreditsError(`This bulk need costs 1 bulk credit (it does not grow with the number of suppliers). You have ${standing.creditsRemaining}. Missing ${creditCost - standing.creditsRemaining}. Recharge with packs to send.`);
      }
      const rows = await retryDatabase(() => sql`
        with valid_selection as (
          select p.id as product_id, f.id as facility_id
          from v2_products p
          join v2_facilities f on f.id = any((${uniqueIdList})::text[]::uuid[])
            and p.facility_id = f.id
          left join v2_entities e on e.id = coalesce(p.entity_id, f.entity_id)
          where p.id = ${input.productId}::uuid
            and p.publication_state = 'published'
            and coalesce(e.trust_state, f.trust_state) in ('certified', 'unconfirmed', 'confirmed')
        ),
        account as (
          insert into v2_accounts (auth_user_id, onboarding_state)
          select ${input.authUserId}, 'buyer_ready'
          where exists (select 1 from valid_selection)
          on conflict (auth_user_id) do update set updated_at = now()
          returning id
        ),
        wallet as (
          insert into v2_wallets (account_id)
          select id from account
          on conflict (account_id) do update set account_id = excluded.account_id
          returning account_id
        ),
        request_insert as (
          insert into v2_availability_requests
            (buyer_account_id, product_id, facility_scope, requested_quantity, budget_mode, budget_minor, delivery_mode, request_note, status, idempotency_key, expires_at)
          select a.id, s.product_id, (${uniqueIdList})::text[]::uuid[], ${input.quantity}, ${input.budgetMode}, ${input.budgetMinor}, ${input.deliveryMode}, ${input.note}, 'submitted', ${input.idempotencyKey}, ${expiresAt}::timestamptz
          from account a
          cross join (select distinct product_id from valid_selection) s
          join wallet w on w.account_id = a.id
          on conflict (buyer_account_id, idempotency_key) do nothing
          returning id, product_id, facility_scope, requested_quantity, budget_mode, budget_minor, delivery_mode, request_note, status, expires_at
        ),
        credit_spend as (
          update v2_buyer_credit_accounts c
          set credits_used = c.credits_used + ${creditCost}
          where c.buyer_account_id = (select id from account)
            and exists (select 1 from request_insert)
            and c.monthly_quota + c.extra_credits - c.credits_used >= ${creditCost}
          returning c.credits_used, c.monthly_quota, c.extra_credits
        ),
        credit_ledger_insert as (
          insert into v2_availability_credit_ledger (buyer_account_id, kind, amount, reason, request_id)
          select a.id, 'bulk_debit', - (${creditCost}::int), 'bulk need over ' || (select cardinality(facility_scope) from request_insert) || ' facilities (1 credit per need)', r.id
          from request_insert r
          cross join account a
          returning id
        ),
        request_result as (
          select id, product_id, facility_scope, requested_quantity, budget_mode, budget_minor, delivery_mode, request_note, status, expires_at
          from request_insert
          union all
          select r.id, r.product_id, r.facility_scope, r.requested_quantity, r.budget_mode, r.budget_minor, r.delivery_mode, r.request_note, r.status, r.expires_at
          from v2_availability_requests r
          where r.buyer_account_id = (select id from account)
            and r.idempotency_key = ${input.idempotencyKey}
        ),
        -- BRANCHES-NOTIF-1 : chaque VENDEUR visé par un besoin groupé est prévenu. On
        -- déplie le périmètre (facility_scope) pour joindre le propriétaire de chaque lieu.
        seller_targets as (
          select distinct f.account_id as seller_account_id, ri.id as request_id, ri.product_id
          from request_insert ri
          join lateral unnest(ri.facility_scope) as scope(facility_id) on true
          join v2_facilities f on f.id = scope.facility_id
          where f.account_id is not null
        ),
        seller_notified as (
          insert into v2_notification_events (recipient_account_id, event_type, entity_type, entity_id, dedupe_key, payload, correlation_id)
          select st.seller_account_id, 'availability_request_created', 'availability_request', st.request_id::text,
                 st.request_id::text || ':request_created',
                 jsonb_build_object('kind', 'availability_request_created', 'productId', st.product_id::text, 'requestId', st.request_id::text),
                 ${input.correlationId}
          from seller_targets st
          on conflict (recipient_account_id, dedupe_key) do nothing
          returning id, recipient_account_id
        ),
        seller_deliveries as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select id, 'in_app', 'queued' from seller_notified
          on conflict (event_id, channel) do nothing
          returning id
        ),
        seller_push_deliveries as (
          insert into v2_notification_deliveries (event_id, channel, state)
          select n.id, 'web_push', 'queued'
          from seller_notified n
          join v2_web_push_subscriptions s on s.account_id = n.recipient_account_id
          where s.permission_state = 'granted' and s.revoked_at is null
          on conflict (event_id, channel) do nothing
          returning id
        ),
        final as (
          select rr.id, rr.product_id, rr.facility_scope, rr.requested_quantity, rr.budget_mode, rr.budget_minor, rr.delivery_mode, rr.request_note, rr.status, rr.expires_at,
                 coalesce(cs.credits_used, c.credits_used) as credits_used_result,
                 c.monthly_quota, c.extra_credits, c.plan,
                 case when exists (select 1 from request_insert) then 1 else 0 end as is_new,
                 case when cs.credits_used is null then 0 else 1 end as debited
          from request_result rr
          join v2_buyer_credit_accounts c on c.buyer_account_id = (select id from account)
          left join credit_spend cs on true
        )
        select * from final limit 1
      `);
      const row = (rows as Record<string, unknown>[])[0];
      if (!row) {
        throw new AvailabilityPolicyError('The selected product is not published at all requested facilities.');
      }
      if (Number(row.is_new) === 1 && Number(row.debited) === 0) {
        const availableAfterRace = Number(row.monthly_quota) + Number(row.extra_credits) - Number(row.credits_used_result);
        throw new InsufficientCreditsError(`This bulk need costs 1 bulk credit (it does not grow with the number of suppliers). You have ${availableAfterRace}. Missing ${Math.max(0, creditCost - availableAfterRace)}. Recharge with packs to send.`);
      }
      const scopes = (row.facility_scope as unknown[]).map((v) => String(v));
      if (
        String(row.product_id) !== input.productId
        || scopes.length !== input.facilityIds.length
        || input.facilityIds.some((id) => !scopes.includes(id))
        || Number(row.requested_quantity) !== input.quantity
        || String(row.budget_mode) !== input.budgetMode
        || (row.budget_minor === null ? null : Number(row.budget_minor)) !== input.budgetMinor
        || String(row.delivery_mode) !== input.deliveryMode
        || (row.request_note === null ? null : String(row.request_note)) !== input.note
      ) {
        throw new AvailabilityPolicyError('The idempotency key is already used for a different availability request.');
      }
      return {
        requestId: String(row.id),
        productId: String(row.product_id),
        facilityIds: scopes,
        facilityCount: scopes.length,
        status: String(row.status) as AvailabilityResult['status'],
        expiresAt: new Date(String(row.expires_at)).toISOString(),
        deliveryMode: String(row.delivery_mode) as 'retrait' | 'livraison',
        note: row.request_note === null ? null : String(row.request_note),
        message: `Bulk request sent to ${scopes.length} facility(ies). Each facility can now confirm live availability.`,
        creditCost,
        creditsRemaining: Number(row.monthly_quota) + Number(row.extra_credits) - Number(row.credits_used_result),
        monthlyQuota: Number(row.monthly_quota),
        plan: String(row.plan) as 'free' | 'pro',
      };
    },
  };
}

export function createTrunkRepository(sql?: ReturnType<typeof neon>): ReturnType<typeof createLiveTrunkRepository> {
  if (!sql && !(process.env.V2_DATABASE_URL ?? process.env.DATABASE_URL)) {
    return createOfflineDemoRepository() as unknown as ReturnType<typeof createLiveTrunkRepository>;
  }
  return createLiveTrunkRepository(sql ?? database());
}
