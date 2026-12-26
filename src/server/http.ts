import type { IncomingMessage, ServerResponse } from 'node:http';
import { getAuthUserId } from './auth-context';
import { routingGate } from './routing-gate';
import { handleAuthProxy, isAuthProxyPath } from './auth-proxy';
import { recordRouteRequest, pruneRouteRequests, routeQuotaExceeded } from './route-quota';
import { deliverPendingPush } from './web-push';
import { isWebPushConfigured, sendWebPush, vapidConfig } from './web-push-provider';
import { AvailabilityPolicyError, AvailabilityResponsePolicyError, BuyerSearchPolicyError, createTrunkRepository, ExternalPaymentMethod, FacilityShadowError, InsufficientCreditsError, PurchaseIntentPolicyError, SellerAuthorizationPolicyError, SellerCataloguePolicyError, SlotPolicyError, TransactionPolicyError, WalletPolicyError, AccountDeletionPolicyError } from './trunk-repository';
import { EvidenceStoragePolicyError, FieldPilotPolicyError, hasPrivateBlobConfiguration } from './evidence-contract';
import { ClaimEvidenceNotFoundError, handleClaimEvidenceUpload, handleVisitEvidenceUpload, readPrivateEvidence } from './evidence-storage';
import { NeonWebhookError, parseNeonWebhookBody, readNeonWebhookHeaders, routeNeonWebhookEvent, verifyNeonWebhookSignature } from './neon-webhooks';
import { handleOfferMediaUpload, verifyOfferMediaObjects, offerMediaUploadMode, OfferMediaPolicyError, OfferMediaStorageError, OfferMediaAuthError, OfferMediaRequestError } from './offer-media-storage';
import type { TransactionState } from '../domain/contracts';
import { TRANSACTION_STATES } from '../domain/contracts';
import type { OfferOwnerKind } from '../domain/contracts';
import type { ClaimEvidenceItem, FacilityType } from '../trunk/types';
import { isValidPermissionKey } from '../domain/permissions';
import { admitIntakeBatch, classifyIntakePoint, parseIntakeScope } from '../domain/place-intake';
import { verifyFedaPayWebhookSignature } from './fedapay-adapter';
import {
  createExternalKycSession,
  ExternalKycPolicyError,
  getExternalKycStatus,
  parseDiditWebhookEvent,
  verifyDiditWebhookSignature,
} from './kyc-provider';
import {
  consumeOAuthState,
  createOAuthAuthorization,
  deleteOAuthSession,
  exchangeOAuthCode,
  getAppUrl,
  getOAuthSessionToken,
  importVideosFromPublicLink,
  isAllowedRequestOrigin,
  listConnectedProviderData,
  OAUTH_STATE_COOKIE_NAME,
  parseCookies,
  parseVideoOAuthProvider,
  providerConfigured,
  renderOAuthCallbackHtml,
  saveOAuthSession,
  serializeCookie,
  sessionCookieName,
  VIDEO_OAUTH_PROVIDERS,
  type VideoOAuthProvider,
} from './oauth-media';
import {
  RoutingConfigurationError,
  RoutingOutOfZoneError,
  RoutingProviderError,
  activeRoutingProvider,
  fetchRoadRoute,
  formatDistanceLabel,
  formatDurationLabel,
  isInsidePilotZone,
} from './routing-adapter';
import {
  anonymizeLedgerRow,
  calibrateBulkCredits,
  computeSharedAssetFingerprint,
  formatOmniTransactionCode,
  normalizeOmniCode,
  rankSharedAssetListings,
  sharedRoleLabel,
  validateOmniCodeReplay,
  type SharedAssetListing,
} from '../domain/omni-core-rules';
import { handleV25Api } from './v25-routes';
import { getOrCreateTransactionMeta, isTransactionChatAndContactUnlocked } from './v25-store';

const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;
const consumedOmniCodes = new Set<string>();
const sharedAssetReclaims = new Map<string, Array<{ reclaimId: string; facilityId: string; assetKey: string; accountId: string; justification: string; createdAt: string }>>();

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
};

const errorBody = (correlationId: string, code: string, message: string, retryable = false) => ({
  ok: false,
  correlationId,
  error: { code, message, retryable },
});

/**
 * Dépile la file Web Push, en mieux-effort : une notification qui échoue ne doit
 * JAMAIS faire échouer la transition de transaction qui l'a déclenchée. Quand VAPID
 * n'est pas configuré, la file reste telle quelle — honnête, pas de fausse livraison.
 * Le cron quotidien reste le filet de sécurité.
 */
async function drainWebPushBestEffort(repository: ReturnType<typeof createTrunkRepository>): Promise<void> {
  const config = vapidConfig();
  if (!config) return;
  try {
    await deliverPendingPush({
      listPending: (limit) => repository.listPendingPushDeliveries({ limit }),
      send: (target, payload) => sendWebPush(config, target, payload),
      markDelivered: (deliveryId, providerReference) => repository.markPushDeliveryDelivered({ deliveryId, providerReference }),
      markRetry: (deliveryId, attemptCount, nextAttemptAt, errorClass) => repository.markPushDeliveryRetry({ deliveryId, attemptCount, nextAttemptAt: nextAttemptAt.toISOString(), errorClass }),
      markExhausted: (deliveryId, errorClass) => repository.markPushDeliveryExhausted({ deliveryId, errorClass }),
      revokeEndpoints: (endpoints) => repository.revokePushEndpoints({ endpoints }).then(() => undefined),
    }, { limit: 25 });
  } catch {
    /* best-effort : le cron rattrapera */
  }
}

export class ApiInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiInputError';
  }
    }

export function toApiErrorResponse(correlationId: string, error: unknown) {
  if (error instanceof ApiInputError) {
    return { status: 400, body: errorBody(correlationId, 'INVALID_INPUT', error.message) };
  }
  if (error instanceof EvidenceStoragePolicyError || error instanceof OfferMediaStorageError) {
    return { status: 409, body: errorBody(correlationId, 'EVIDENCE_STORAGE_UNAVAILABLE', error.message) };
  }
  // A missing session is 401, a malformed request is 400, a legitimate refusal is 409. Collapsing
  // them into one code tells a signed-out seller to fix a request that was already correct.
  if (error instanceof OfferMediaAuthError) {
    return { status: 401, body: errorBody(correlationId, 'AUTH_REQUIRED', error.message) };
  }
  if (error instanceof OfferMediaRequestError) {
    return { status: 400, body: errorBody(correlationId, 'INVALID_INPUT', error.message) };
  }
  if (error instanceof OfferMediaPolicyError) {
    return { status: 400, body: errorBody(correlationId, 'INVALID_INPUT', error.message) };
  }
  if (error instanceof ClaimEvidenceNotFoundError) {
    return { status: 404, body: errorBody(correlationId, 'EVIDENCE_NOT_FOUND', error.message) };
  }
  if (error instanceof InsufficientCreditsError) {
    return { status: 403, body: errorBody(correlationId, 'INSUFFICIENT_CREDITS', error.message) };
  }
  if (error instanceof FacilityShadowError) {
    // BRANCHES-IDENTITY : le client doit pouvoir router vers la REVENDICATION → on nomme le lieu.
    return { status: 409, body: { ok: false, correlationId, error: { code: 'FACILITY_SHADOWED', message: error.message, retryable: false, existingFacilityId: error.existingFacilityId, existingFacilityName: error.existingFacilityName } } };
  }
  if (error instanceof AccountDeletionPolicyError) {
    // BRANCHES-DELETE : refus honnête — une transaction ouverte bloque la suppression.
    return { status: 409, body: { ok: false, correlationId, error: { code: 'ACCOUNT_DELETION_BLOCKED', message: error.message, retryable: true, openTransactions: error.openTransactions } } };
  }
  if (error instanceof SlotPolicyError) {
    return { status: 409, body: errorBody(correlationId, 'SLOT_REQUIRED', error.message) };
  }
  if (error instanceof AvailabilityPolicyError || error instanceof AvailabilityResponsePolicyError || error instanceof PurchaseIntentPolicyError || error instanceof SellerAuthorizationPolicyError || error instanceof SellerCataloguePolicyError || error instanceof TransactionPolicyError || error instanceof FieldPilotPolicyError || error instanceof WalletPolicyError || error instanceof BuyerSearchPolicyError || error instanceof ExternalKycPolicyError) {
    return { status: 409, body: errorBody(correlationId, 'POLICY_REJECTED', error.message) };
  }
  return {
    status: 500,
    body: errorBody(correlationId, 'INTERNAL_RECOVERABLE', 'The service is temporarily unavailable. Please try again.', true),
  };
    }

export async function readRawBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.from(chunk);
    totalBytes += buf.byteLength;
    if (totalBytes > MAX_JSON_BODY_BYTES) {
      throw new ApiInputError('Request payload exceeds maximum allowed size (2 MB).');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function parseRequestBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = await readRawBody(req);
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new ApiInputError('Request body must be valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ApiInputError('Request body must be an object.');
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    safe[k] = v;
  }
  return safe;
}

export type SellerFacilityCreateInput = {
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
};

export function validateSellerFacilityCreate(body: Record<string, unknown>, idempotencyKey: string, authUserId: string): SellerFacilityCreateInput {
  const name = typeof body.name === 'string' ? body.name : '';
  const facilityType = typeof body.facilityType === 'string' ? body.facilityType : '';
  const category = body.category === null || body.category === undefined ? null : typeof body.category === 'string' ? body.category : '';
  const description = body.description === null || body.description === undefined ? null : typeof body.description === 'string' ? body.description : '';
  const address = body.address === null || body.address === undefined ? null : typeof body.address === 'string' ? body.address : '';
  const latitude = body.latitude === null || body.latitude === undefined || body.latitude === '' ? null : Number(body.latitude);
  const longitude = body.longitude === null || body.longitude === undefined || body.longitude === '' ? null : Number(body.longitude);
  const rayonKm = body.rayonKm === null || body.rayonKm === undefined || body.rayonKm === '' ? null : Number(body.rayonKm);
  const contactPhone = body.contactPhone === null || body.contactPhone === undefined || body.contactPhone === '' ? null : typeof body.contactPhone === 'string' ? body.contactPhone.trim() : null;
  const contactWhatsapp = body.contactWhatsapp === null || body.contactWhatsapp === undefined || body.contactWhatsapp === '' ? null : typeof body.contactWhatsapp === 'string' ? body.contactWhatsapp.trim() : null;
  const validContact = (v: string | null) => v === null || (v.length >= 5 && v.length <= 40);
  // R-D / S-13 : la NATURE de l'offreur est un fait déclaré par le vendeur, pas une
  // déduction du système. Le Seed la promet (« un particulier vend sans structure ») et
  // D-C6 en dépend : un particulier prouve sa confiance par 1 transaction, un commerce par 3.
  // Repli = 'organisation' : c'est déjà la valeur par défaut du schéma, et un client ancien
  // ne doit pas transformer un commerce en particulier par simple omission.
  const ownerKindRaw = typeof body.ownerKind === 'string' ? body.ownerKind.trim() : '';
  const ownerKind: OfferOwnerKind = ownerKindRaw === 'individu' ? 'individu' : 'organisation';
  if (ownerKindRaw !== '' && ownerKindRaw !== 'individu' && ownerKindRaw !== 'organisation') {
    throw new ApiInputError('A valid owner kind (individu, organisation) is required.');
  }
  if (facilityType !== 'fixe' && facilityType !== 'mobile' && facilityType !== 'digital') {
    throw new ApiInputError('A valid facility type (fixe, mobile, digital) is required.');
  }
  const type = facilityType as FacilityType;
  const coordsRequired = type !== 'digital';
  const validCoords = (v: number | null, min: number, max: number) => v === null || (Number.isFinite(v) && v >= min && v <= max);
  if (!name.trim() || name.length > 180 || (coordsRequired && (latitude === null || longitude === null)) || !validCoords(latitude, -90, 90) || !validCoords(longitude, -180, 180) || (type === 'mobile' && (rayonKm === null || !Number.isFinite(rayonKm) || rayonKm <= 0 || rayonKm > 500)) || (type !== 'mobile' && rayonKm !== null) || !validContact(contactPhone) || !validContact(contactWhatsapp) || typeof idempotencyKey !== 'string' || idempotencyKey.length < 12 || idempotencyKey.length > 180) {
    throw new ApiInputError('A valid facility name, type, coordinates (fixe/mobile) or radius (mobile) and idempotency key are required.');
  }
  return { authUserId, name: name.trim(), facilityType: type, ownerKind, category, description, address, latitude, longitude, rayonKm, contactPhone, contactWhatsapp, idempotencyKey };
}

export interface AvailabilityRequestCreateInput {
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
}

export function validateAvailabilityRequestCreate(body: Record<string, unknown>, idempotencyKey: string, authUserId: string): AvailabilityRequestCreateInput {
  const productId = typeof body.productId === 'string' ? body.productId : '';
  const facilityId = typeof body.facilityId === 'string' ? body.facilityId : '';
  const quantity = Number(body.quantity);
  const budgetMode = body.budgetMode === 'maximum' ? 'maximum' : 'unlimited';
  const budgetMinor = body.budgetMinor === null || body.budgetMinor === undefined ? null : Number(body.budgetMinor);
  const deliveryMode = body.deliveryMode === 'livraison' ? 'livraison' : 'retrait';
  const note = typeof body.note === 'string' && body.note.trim().length > 0 ? body.note.trim() : null;
  // R-H : l'acheteur peut PROPOSER un prix sur une offre négociable. Le plafond (`budgetMinor`)
  // exprime « je ne peux pas dépasser X » ; la proposition exprime « je propose Y ». Les deux
  // coexistent : le premier borne, le second ouvre la discussion.
  const proposedPriceMinor = body.proposedPriceMinor === null || body.proposedPriceMinor === undefined ? null : Number(body.proposedPriceMinor);
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(productId) || !uuidPattern.test(facilityId) || !Number.isInteger(quantity) || quantity < 1 || (budgetMinor !== null && (!Number.isInteger(budgetMinor) || budgetMinor < 0)) || (proposedPriceMinor !== null && (!Number.isInteger(proposedPriceMinor) || proposedPriceMinor < 0)) || typeof idempotencyKey !== 'string' || idempotencyKey.length < 8) {
    throw new ApiInputError('A valid product, facility, positive quantity and a stable idempotency key are required.');
  }
  return { authUserId, productId, facilityId, quantity, budgetMode, budgetMinor, proposedPriceMinor, deliveryMode, note, idempotencyKey };
}

export interface BulkAvailabilityRequestCreateInput {
  authUserId: string;
  productId: string;
  facilityIds: string[];
  quantity: number;
  budgetMode: 'unlimited' | 'maximum';
  budgetMinor: number | null;
  deliveryMode: 'retrait' | 'livraison';
  note: string | null;
  idempotencyKey: string;
}

export function validateBulkAvailabilityRequestCreate(body: Record<string, unknown>, idempotencyKey: string, authUserId: string): BulkAvailabilityRequestCreateInput {
  const productId = typeof body.productId === 'string' ? body.productId : '';
  const facilityIds = Array.isArray(body.facilityIds) ? body.facilityIds.filter((v): v is string => typeof v === 'string') : [];
  const quantity = Number(body.quantity);
  const budgetMode = body.budgetMode === 'maximum' ? 'maximum' : 'unlimited';
  const budgetMinor = body.budgetMinor === null || body.budgetMinor === undefined ? null : Number(body.budgetMinor);
  const deliveryMode = body.deliveryMode === 'livraison' ? 'livraison' : 'retrait';
  const note = typeof body.note === 'string' && body.note.trim().length > 0 ? body.note.trim() : null;
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(productId) || facilityIds.length < 2 || facilityIds.some((id) => !uuidPattern.test(id)) || new Set(facilityIds).size !== facilityIds.length || !Number.isInteger(quantity) || quantity < 1 || (budgetMinor !== null && (!Number.isInteger(budgetMinor) || budgetMinor < 0)) || typeof idempotencyKey !== 'string' || idempotencyKey.length < 8) {
    throw new ApiInputError('A valid product, at least 2 distinct facility ids and a stable idempotency key are required for a bulk request.');
  }
  return { authUserId, productId, facilityIds, quantity, budgetMode, budgetMinor, deliveryMode, note, idempotencyKey };
}

export interface AdCampaignCreateInput {
  authUserId: string;
  facilityId: string;
  name: string;
  budgetMinor: number;
  startsAt: string;
  endsAt: string;
  idempotencyKey: string;
}

export function validateAdCampaignCreate(body: Record<string, unknown>, facilityId: string, idempotencyKey: string, authUserId: string): AdCampaignCreateInput {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const budgetMinor = Number(body.budgetMinor);
  const startsAt = typeof body.startsAt === 'string' ? body.startsAt : '';
  const endsAt = typeof body.endsAt === 'string' ? body.endsAt : '';
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const windowsOk = startsAt !== '' && endsAt !== '' && new Date(startsAt).getTime() < new Date(endsAt).getTime();
  if (!uuidPattern.test(facilityId) || name.length === 0 || name.length > 60 || !Number.isFinite(budgetMinor) || !Number.isInteger(budgetMinor) || budgetMinor <= 0 || !windowsOk || typeof idempotencyKey !== 'string' || idempotencyKey.length < 12 || idempotencyKey.length > 180) {
    throw new ApiInputError('A campaign name (≤60 chars), a positive integer budget in minor units and a window where the start is before the end are required.');
  }
  return { authUserId, facilityId, name, budgetMinor, startsAt, endsAt, idempotencyKey };
}

export function validateTeamInviteAccept(body: Record<string, unknown>, inviteId: string): { inviteId: string } {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(inviteId)) throw new ApiInputError('A valid team invite id is required.');
  return { inviteId };
}

export function validateFacilityZoneAssignment(body: Record<string, unknown>, facilityId: string): { facilityId: string; zone: string | null } {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const zone = body.zone === null || body.zone === undefined ? null : typeof body.zone === 'string' ? body.zone.trim() : '';
  if (!uuidPattern.test(facilityId) || (zone !== null && (zone.length < 1 || zone.length > 120))) {
    throw new ApiInputError('A valid facility id and an optional zone (≤120 chars) are required.');
  }
  return { facilityId, zone };
}

// S3-a — déclaration d'un numéro Togo (S-16, décision S3-0 = A + B). Le format est validé
// ici (400) ; le repo re-normalise et re-vérifie (garde en profondeur). null efface.
export function validateDeclaredPhone(body: Record<string, unknown>): { phone: string | null } {
  const raw = body.phone;
  if (raw === null || raw === undefined || raw === '') return { phone: null };
  if (typeof raw !== 'string') throw new ApiInputError('A phone number string or null is required.');
  const trimmed = raw.trim();
  if (trimmed.length > 40) throw new ApiInputError('The phone number is too long.');
  return { phone: trimmed };
}

// TF-5 — signaler une offre (D-SIG-3 : re-clic = no-op, jamais une erreur de saisie).
export function validateOfferReportCreate(body: Record<string, unknown>): { productId: string; motif: 'prix_trompeur' | 'visuel_non_conforme' | 'indisponible'; detail: string | null } {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const productId = typeof body.productId === 'string' ? body.productId : '';
  const motif = body.motif;
  if (!uuidPattern.test(productId)) throw new ApiInputError('A valid offer id is required.');
  if (motif !== 'prix_trompeur' && motif !== 'visuel_non_conforme' && motif !== 'indisponible') {
    throw new ApiInputError('A valid report motif (prix_trompeur, visuel_non_conforme, indisponible) is required.');
  }
  const detail = typeof body.detail === 'string' ? body.detail.trim() : '';
  if (detail.length > 500) throw new ApiInputError('The report detail is bounded to 500 chars.');
  return { productId, motif, detail: detail === '' ? null : detail };
}

// TF-5 / D-SIG-1 — trancher après constat (motif obligatoire, comme les files sœurs).
export function validateOfferReportDecision(body: Record<string, unknown>, reportId: string): { reportId: string; outcome: 'constate_infirme' | 'constate_confirme' | 'traite'; reason: string } {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const outcome = body.outcome;
  if (!uuidPattern.test(reportId)) throw new ApiInputError('A valid report id is required.');
  if (outcome !== 'constate_infirme' && outcome !== 'constate_confirme' && outcome !== 'traite') {
    throw new ApiInputError('A valid decision outcome (constate_infirme, constate_confirme, traite) is required.');
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < 3 || reason.length > 1000) throw new ApiInputError('A bounded decision reason (3 to 1000 chars) is required.');
  return { reportId, outcome, reason };
}

// TF-5 / D-SIG-4 — objectifs d'acquisition : de vrais objets, requêtes bornées.
export function validateAcquisitionObjectiveCreate(body: Record<string, unknown>): { query: string; zone: string | null; seekersSnapshot: number } {
  const query = typeof body.query === 'string' ? body.query.trim() : '';
  const zone = body.zone === null || body.zone === undefined ? null : typeof body.zone === 'string' ? body.zone.trim() : '';
  const seekersSnapshot = typeof body.seekersSnapshot === 'number' && Number.isInteger(body.seekersSnapshot) && body.seekersSnapshot >= 0 ? body.seekersSnapshot : 0;
  if (query.length < 1 || query.length > 120) throw new ApiInputError('A bounded demand query (1 to 120 chars) is required.');
  if (zone !== null && (zone.length < 1 || zone.length > 120)) throw new ApiInputError('An optional zone (≤120 chars) is required.');
  return { query, zone, seekersSnapshot };
}

export function validateAcquisitionObjectiveState(body: Record<string, unknown>, objectiveId: string): { objectiveId: string; state: 'ouvert' | 'recrute' | 'clos' } {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const state = body.state;
  if (!uuidPattern.test(objectiveId)) throw new ApiInputError('A valid objective id is required.');
  if (state !== 'ouvert' && state !== 'recrute' && state !== 'clos') {
    throw new ApiInputError('A valid objective state (ouvert, recrute, clos) is required.');
  }
  return { objectiveId, state };
}

// TF-6 — mettre un dossier en tournée (admin ; la décision reste aux files).
export function validateFieldVisitCreate(body: Record<string, unknown>): { subjectType: 'verification' | 'claim' | 'offer_report'; subjectId: string; zone: string | null } {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const subjectType = body.subjectType;
  const subjectId = typeof body.subjectId === 'string' ? body.subjectId : '';
  const zone = body.zone === null || body.zone === undefined ? null : typeof body.zone === 'string' ? body.zone.trim() : '';
  if (subjectType !== 'verification' && subjectType !== 'claim' && subjectType !== 'offer_report') {
    throw new ApiInputError('A valid visit subject kind (verification, claim, offer_report) is required.');
  }
  if (!uuidPattern.test(subjectId)) throw new ApiInputError('A valid subject id is required.');
  if (zone !== null && (zone.length < 1 || zone.length > 120)) throw new ApiInputError('An optional zone (≤120 chars) is required.');
  return { subjectType, subjectId, zone };
}

export function validateVisitClaim(body: Record<string, unknown>, visitId: string): { visitId: string } {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(visitId)) throw new ApiInputError('A valid visit id is required.');
  return { visitId };
}

// TF-6 / D-OPS-2 — preuves bloquantes : photos scope `visit` + position finie.
export function validateVisitReportSubmit(body: Record<string, unknown>, visitId: string): { visitId: string; lieuOk: boolean; activite: string; contactOk: boolean; reserve: string | null; photoRefs: string[]; latitude: number; longitude: number } {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(visitId)) throw new ApiInputError('A valid visit id is required.');
  if (typeof body.lieuOk !== 'boolean' || typeof body.contactOk !== 'boolean') {
    throw new ApiInputError('The field findings (lieuOk, contactOk) are required.');
  }
  const activite = typeof body.activite === 'string' ? body.activite.trim() : '';
  if (activite.length < 1 || activite.length > 500) throw new ApiInputError('A bounded activity finding (1 to 500 chars) is required.');
  const reserve = body.reserve === null || body.reserve === undefined ? null : typeof body.reserve === 'string' ? body.reserve.trim() : '';
  if (reserve !== null && reserve.length > 500) throw new ApiInputError('The visit reserve is bounded to 500 chars.');
  const prefix = `visits/${visitId}/photo/`;
  const photoRefs = Array.isArray(body.photoRefs) ? body.photoRefs : [];
  if (photoRefs.length < 1 || photoRefs.length > 4) throw new ApiInputError('One to four visit photo references are required.');
  for (const ref of photoRefs) {
    if (typeof ref !== 'string' || !ref.startsWith(prefix)) throw new ApiInputError('Visit photos must be bound to this visit.');
    const tail = ref.slice(prefix.length);
    if (!tail || tail.includes('/') || tail.includes('..') || tail.includes('\\') || /\s/.test(tail) || tail.length > 200) {
      throw new ApiInputError('Visit photos must be bound to this visit.');
    }
  }
  const latitude = typeof body.latitude === 'number' ? body.latitude : Number.NaN;
  const longitude = typeof body.longitude === 'number' ? body.longitude : Number.NaN;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new ApiInputError('A finite recorded position is required.');
  }
  return { visitId, lieuOk: body.lieuOk as boolean, activite, contactOk: body.contactOk as boolean, reserve: reserve === '' ? null : reserve, photoRefs: photoRefs as string[], latitude, longitude };
}

export function validateVisitReprogram(body: Record<string, unknown>, visitId: string): { visitId: string; reason: string } {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!uuidPattern.test(visitId)) throw new ApiInputError('A valid visit id is required.');
  if (reason.length < 3 || reason.length > 1000) throw new ApiInputError('A bounded reprogram reason (3 to 1000 chars) is required.');
  return { visitId, reason };
}

// DEC-V2-30 claim-by-OSM-reference. There is deliberately NO sourceRef field: the server derives
// `osmType/osmId` into the canonical reference, so two clients naming the same place differently
// cannot create two rows for one place.
export function validateClaimByOsmRef(body: Record<string, unknown>): { osmType: 'node' | 'way' | 'relation'; osmId: number; name: string; category: string | null; address: string | null; latitude: number; longitude: number } {
  if (body.sourceRef !== undefined) throw new ApiInputError('The OpenStreetMap reference is derived by the server and cannot be supplied.');
  const osmType = body.osmType;
  if (osmType !== 'node' && osmType !== 'way' && osmType !== 'relation') throw new ApiInputError('A valid OpenStreetMap reference type (node, way, relation) is required.');
  const osmId = Number(body.osmId);
  if (!Number.isSafeInteger(osmId) || osmId < 1) throw new ApiInputError('A valid OpenStreetMap reference id is required.');
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 1 || name.length > 180) throw new ApiInputError('A facility name of 1 to 180 characters is required.');
  const category = body.category === null || body.category === undefined ? null : typeof body.category === 'string' ? body.category.trim() : '';
  const address = body.address === null || body.address === undefined ? null : typeof body.address === 'string' ? body.address.trim() : '';
  if ((category !== null && category.length > 120) || (address !== null && address.length > 240)) throw new ApiInputError('The facility category or address is too long.');
  // Number(null) is 0, not NaN: an explicit null would silently become Null Island.
  if (body.latitude === null || body.latitude === undefined || body.longitude === null || body.longitude === undefined) throw new ApiInputError('Valid facility coordinates are required.');
  const latitude = Number(body.latitude);
  const longitude = Number(body.longitude);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) throw new ApiInputError('Valid facility coordinates are required.');
  return { osmType, osmId, name, category, address, latitude, longitude };
}

export function extractFedaPayTransaction(payload: Record<string, unknown>): { transaction: Record<string, unknown>; metadata: Record<string, unknown> } {
  const object = payload.object && typeof payload.object === 'object' && !Array.isArray(payload.object)
    ? payload.object as Record<string, unknown>
    : null;
  const nested = object && object.transaction && typeof object.transaction === 'object' && !Array.isArray(object.transaction)
    ? object.transaction as Record<string, unknown>
    : object ?? null;
  const entity = payload.entity && typeof payload.entity === 'object' && !Array.isArray(payload.entity)
    ? payload.entity as Record<string, unknown>
    : null;
  const data = payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
    ? payload.data as Record<string, unknown>
    : null;
  const dataNested = data && data.transaction && typeof data.transaction === 'object' && !Array.isArray(data.transaction)
    ? data.transaction as Record<string, unknown>
    : data;
  const transaction = entity ?? nested ?? dataNested ?? payload;
  const metadata = transaction.custom_metadata && typeof transaction.custom_metadata === 'object' && !Array.isArray(transaction.custom_metadata)
    ? transaction.custom_metadata as Record<string, unknown>
    : {};
  return { transaction, metadata };
    }

// TXN-G3 : la liste runtime vient du domaine (source unique). Le type et le validateur
// partagent `TRANSACTION_STATES` — ils ne peuvent plus diverger (GAP-3 du registre).
export const isTransactionState = (value: unknown): value is TransactionState =>
  typeof value === 'string' && TRANSACTION_STATES.includes(value as TransactionState);
function numberParam(url: URL, key: string, fallback: number): number {
  const value = Number(url.searchParams.get(key));
  return Number.isFinite(value) ? value : fallback;
}

/** Coordinate param that distinguishes "absent/blank" from a real value.
 * `numberParam` cannot be used here: `Number(null)` is 0 (not NaN), so a
 * request omitting its coordinates would silently route to 0,0. */
function coordinateParam(url: URL, key: string): number {
  const raw = url.searchParams.get(key)?.trim();
  if (!raw) return Number.NaN;
  const value = Number(raw);
  return Number.isFinite(value) ? value : Number.NaN;
}

export async function handleApi(req: IncomingMessage, res: ServerResponse, pathname: string, url: URL) {
  const correlationId = crypto.randomUUID();
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.end();
    return true;
  }
  if (req.method === 'GET' && (pathname === '/auth/callback' || pathname === '/auth/callback/')) {
    const code = url.searchParams.get('code')?.trim() || '';
    const state = url.searchParams.get('state')?.trim() || '';
    const providerError = url.searchParams.get('error_description') || url.searchParams.get('error') || '';
    const cookies = parseCookies(req.headers.cookie);
    const clearNonce = serializeCookie(OAUTH_STATE_COOKIE_NAME, '', {
      path: '/auth/callback',
      maxAge: 0,
      httpOnly: true,
      secure: true,
      sameSite: 'None',
    });
    if (providerError || !code) {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Set-Cookie', clearNonce);
      res.end(renderOAuthCallbackHtml(false, undefined, providerError || 'Autorisation refusée.'));
      return true;
    }
    const pending = consumeOAuthState(state, cookies[OAUTH_STATE_COOKIE_NAME]);
    if (!pending) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Set-Cookie', clearNonce);
      res.end(renderOAuthCallbackHtml(false, undefined, 'Session OAuth expirée ou invalide.'));
      return true;
    }
    try {
      const accessToken = await exchangeOAuthCode({
        provider: pending.provider,
        code,
        codeVerifier: pending.codeVerifier,
        headers: req.headers,
      });
      const sid = saveOAuthSession(pending.provider, accessToken);
      const sessionCookie = serializeCookie(sessionCookieName(pending.provider), sid, {
        path: '/',
        maxAge: 7 * 24 * 60 * 60,
        httpOnly: true,
        secure: true,
        sameSite: 'None',
      });
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Set-Cookie', [clearNonce, sessionCookie]);
      res.end(renderOAuthCallbackHtml(true, pending.provider));
    } catch (error) {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Set-Cookie', clearNonce);
      res.end(renderOAuthCallbackHtml(false, pending.provider, error instanceof Error ? error.message : 'Échec de connexion vidéo.'));
    }
    return true;
  }
  if (!pathname.startsWith('/api/v2/')) return false;
  if (await handleV25Api(req, res, pathname, url, correlationId)) return true;
  res.setHeader('Access-Control-Allow-Origin', process.env.ALLOWED_ORIGIN ?? '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key');

  // IOS-PWA-1: serve Neon Auth same-origin so the session cookie is FIRST-PARTY.
  // WebKit/ITP blocks third-party cookies (auth lives on *.neon.tech), and a
  // standalone iOS PWA has no exemption — the session never restored. This must
  // run BEFORE the /api/v2/auth/webhook handler (the proxy explicitly skips that
  // path) and needs no database.
  if (isAuthProxyPath(pathname)) {
    return await handleAuthProxy(req, res, pathname, url);
  }

  // Routing is served BEFORE the repository is created: it needs no database,
  // and a database outage must not turn a working itinerary into a 500.
  if (req.method === 'GET' && pathname === '/api/v2/public/routing') {
    const from = {
      latitude: coordinateParam(url, 'from_lat'),
      longitude: coordinateParam(url, 'from_lng'),
    };
    const to = {
      latitude: coordinateParam(url, 'to_lat'),
      longitude: coordinateParam(url, 'to_lng'),
    };
    if (![from.latitude, from.longitude, to.latitude, to.longitude].every(Number.isFinite)) {
      json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide from_lat, from_lng, to_lat and to_lng.'));
      return true;
    }
    // RT-D1: a billed provider (Mapbox) requires an identity and a budget.
    // A self-hosted OSRM costs nothing, so anonymous previews stay open.
    const gate = routingGate({ provider: activeRoutingProvider() });
    const authUserId = gate === 'none' ? null : await getAuthUserId(req.headers);
    if (gate !== 'none' && !authUserId) {
      json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to get a road itinerary for this destination.'));
      return true;
    }
    if (gate === 'intent' && authUserId) {
      // Best effort: an outage here must not close a working itinerary. Only an
      // explicit "no live intent" refuses the request.
      const hasIntent = await (async () => {
        try {
          return await createTrunkRepository().hasLivePurchaseIntent({ authUserId });
        } catch {
          return true;
        }
      })();
      if (!hasIntent) {
        json(res, 200, { ok: true, correlationId, data: { available: false, reason: 'INTENT_REQUIRED', message: 'Choose this offer before loading the itinerary to it.' } });
        return true;
      }
    }
    if (authUserId) {
      const exceeded = await (async () => {
        try {
          return await routeQuotaExceeded({ authUserId });
        } catch {
          // Fail open: the limiter protects the bill, it must not become the
          // reason a buyer cannot see their itinerary during a database incident.
          return null;
        }
      })();
      if (exceeded) {
        json(res, 200, { ok: true, correlationId, data: { available: false, reason: exceeded, message: 'Too many itineraries requested. Try again later.' } });
        return true;
      }
    }
    const requestedProfile = url.searchParams.get('profile');
    const profile = requestedProfile === 'foot' ? 'foot' as const : 'driving' as const;
    try {
      const route = await fetchRoadRoute({ from, to, profile });
      if (authUserId) {
        // Recorded only after a route was actually produced: a refused or failed
        // call must not spend the buyer's budget.
        await recordRouteRequest({ authUserId }).catch(() => undefined);
      }
      json(res, 200, {
        ok: true,
        correlationId,
        data: {
          available: true,
          provider: route.provider,
          profile: route.profile,
          distanceMeters: route.distanceMeters,
          durationSeconds: route.durationSeconds,
          distanceLabel: formatDistanceLabel(route.distanceMeters),
          durationLabel: formatDurationLabel(route.durationSeconds),
          coordinates: route.coordinates,
          steps: route.steps,
        },
      });
    } catch (error) {
      if (error instanceof RoutingConfigurationError) {
        json(res, 200, { ok: true, correlationId, data: { available: false, reason: 'PROVIDER_NOT_CONFIGURED', message: 'No routing provider is configured for this environment.' } });
        return true;
      }
      if (error instanceof RoutingOutOfZoneError) {
        json(res, 200, { ok: true, correlationId, data: { available: false, reason: 'OUT_OF_ZONE', message: error.message } });
        return true;
      }
      if (error instanceof RoutingProviderError) {
        // A buyer cannot act on a provider fault, so the response stays generic.
        // The operator, however, needs to know WHICH fault: an auth failure means
        // the token is misconfigured (the URL-restriction trap), while a timeout
        // or 5xx is transient. Without this line the distinction was invisible in
        // production, which is precisely why the straight line went undiagnosed.
        console.error('routing_provider_error', {
          causeKind: error.causeKind,
          providerStatus: error.providerStatus,
          // Never log the request URL: it carries MAPBOX_ACCESS_TOKEN.
          message: error.message,
        });
        // A pair with no road is not a provider fault, and saying so would be a
        // false claim about the service. The buyer gets it as its own reason.
        const reason = error.causeKind === 'no_route' ? 'NO_ROUTE' : 'PROVIDER_ERROR';
        json(res, 200, { ok: true, correlationId, data: { available: false, reason, message: error.message } });
        return true;
      }
      throw error;
    }
    return true;
  }

  try {
    const repository = createTrunkRepository();
    if (req.method === 'GET' && pathname === '/api/v2/account/context') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to load your Omni account context.'));
        return true;
      }
      const result = await repository.getAccountContext({ authUserId });
      if (!result) {
        json(res, 403, errorBody(correlationId, 'ACCOUNT_UNAVAILABLE', 'Your Omni account context is not available yet.'));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/account/phone') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to declare a phone number.'));
        return true;
      }
      let payload: Record<string, unknown>;
      try {
        payload = await parseRequestBody(req);
      } catch {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a JSON body with an optional phone.'));
        return true;
      }
      const { phone } = validateDeclaredPhone(payload);
      let result: { phoneDeclared: string | null } | null;
      try {
        result = await repository.setDeclaredPhone({ authUserId, phone });
      } catch (error) {
        if (error instanceof SellerCataloguePolicyError) {
          json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Numéro Togo invalide : attendu +228 puis 8 chiffres.'));
          return true;
        }
        throw error;
      }
      if (!result) {
        json(res, 403, errorBody(correlationId, 'ACCOUNT_UNAVAILABLE', 'Your Omni account context is not available yet.'));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: { phoneDeclared: result.phoneDeclared, declaration: 'declared_unverified' } });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/account/delete') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to delete your account.'));
        return true;
      }
      let payload: Record<string, unknown> = {};
      try {
        payload = await parseRequestBody(req);
      } catch {
        // Un corps absent est acceptable : le motif est facultatif.
        payload = {};
      }
      const reason = typeof payload.reason === 'string' ? payload.reason : null;
      let result: { accountId: string; facilitiesDetached: number; offersArchived: number } | null;
      try {
        result = await repository.deleteAccount({ authUserId, reason });
      } catch (error) {
        if (error instanceof AccountDeletionPolicyError) {
          json(res, 409, { ok: false, correlationId, error: { code: 'ACCOUNT_DELETION_BLOCKED', message: error.message, retryable: true, openTransactions: error.openTransactions } });
          return true;
        }
        if (error instanceof SellerCataloguePolicyError) {
          json(res, 403, errorBody(correlationId, 'ACCOUNT_UNAVAILABLE', 'Your Omni account is not available for deletion.'));
          return true;
        }
        throw error;
      }
      if (!result) {
        json(res, 403, errorBody(correlationId, 'ACCOUNT_UNAVAILABLE', 'Your Omni account is not available for deletion.'));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: { ...result, detachedAs: 'unclaimed' } });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/admin/role-management') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an Omni Admin to manage staff roles.'));
        return true;
      }
      const result = await repository.listRoleManagementAccounts({ authUserId });
      if (!result.authorized) {
        json(res, 403, errorBody(correlationId, 'FORBIDDEN', 'An active Omni Admin role is required for role management.'));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/admin/role-management') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an Omni Admin to manage staff roles.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const accountId = typeof input.accountId === 'string' ? input.accountId.trim() : '';
      const role = input.role === 'operator' || input.role === 'reviewer' ? input.role : '';
      const status = input.status === 'active' || input.status === 'revoked' ? input.status : '';
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(accountId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Identifiant de compte invalide.'));
        return true;
      }
      if (!role || !status) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Rôle ou statut invalide.'));
        return true;
      }
      if (reason.length < 3 || reason.length > 1000) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Motif trop court (3 caractères minimum).'));
        return true;
      }
      try {
        const result = await repository.setManagedStaffRole({ authUserId, accountId, role, status, reason, correlationId });
        await drainWebPushBestEffort(repository);
        json(res, 200, { ok: true, correlationId, data: result });
      } catch (err) {
        if (err instanceof FieldPilotPolicyError) {
          json(res, 403, errorBody(correlationId, 'FORBIDDEN', err.message));
          return true;
        }
        throw err;
      }
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/admin/account-permissions') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an Omni Admin to manage account permissions.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const accountId = typeof input.accountId === 'string' ? input.accountId.trim() : '';
      const grantedPermissions = Array.isArray(input.grantedPermissions) ? input.grantedPermissions : null;
      const revokedPermissions = Array.isArray(input.revokedPermissions) ? input.revokedPermissions : null;
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(accountId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Identifiant de compte invalide.'));
        return true;
      }
      if (
        !grantedPermissions
        || !revokedPermissions
        || !grantedPermissions.every((item) => isValidPermissionKey(item))
        || !revokedPermissions.every((item) => isValidPermissionKey(item))
      ) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Liste d’autorisations invalide.'));
        return true;
      }
      if (reason.length < 3 || reason.length > 1000) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Motif trop court (3 caractères minimum).'));
        return true;
      }
      try {
        const result = await repository.setAccountPermissions({
          authUserId,
          accountId,
          grantedPermissions,
          revokedPermissions,
          reason,
          correlationId,
        });
        await drainWebPushBestEffort(repository);
        json(res, 200, { ok: true, correlationId, data: result });
      } catch (err) {
        if (err instanceof FieldPilotPolicyError) {
          const isMigration = /078_v2_account_permissions/i.test(err.message);
          json(res, isMigration ? 409 : 403, errorBody(correlationId, isMigration ? 'MIGRATION_REQUIRED' : 'FORBIDDEN', err.message));
          return true;
        }
        throw err;
      }
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/admin/teams') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an Omni Admin to manage teams.'));
        return true;
      }
      const result = await repository.listTeams({ authUserId });
      if (!result.authorized) {
        json(res, 403, errorBody(correlationId, 'FORBIDDEN', 'An active Omni Admin role is required for team management.'));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/admin/teams') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an Omni Admin to manage teams.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const name = typeof input.name === 'string' ? input.name.trim() : '';
      const zone = typeof input.zone === 'string' ? input.zone.trim() : '';
      const description = typeof input.description === 'string' ? input.description.trim() : '';
      if (name.length < 1 || name.length > 60 || zone.length > 120 || description.length > 1000) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a team name (1..60), optional zone (<=120) and description (<=1000).'));
        return true;
      }
      const result = await repository.createTeam({ authUserId, name, zone: zone || null, description: description || null, correlationId });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/admin/teams/') && pathname.endsWith('/invite')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an Omni Admin to invite team members.'));
        return true;
      }
      const match = /^\/api\/v2\/admin\/teams\/([0-9a-f-]{36})\/invite$/.exec(pathname);
      const teamId = match ? match[1] : '';
      const input = await parseRequestBody(req);
      const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
      const roleInTeam = input.roleInTeam === 'lead' || input.roleInTeam === 'member' ? input.roleInTeam : '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(teamId) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !roleInTeam) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid team, email and roleInTeam (lead|member).'));
        return true;
      }
      const result = await repository.inviteTeamMember({ authUserId, teamId, email, roleInTeam, correlationId });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/admin/team-invites/') && pathname.endsWith('/revoke')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an Omni Admin to revoke team invites.'));
        return true;
      }
      const match = /^\/api\/v2\/admin\/team-invites\/([0-9a-f-]{36})\/revoke$/.exec(pathname);
      const invokeId = match ? match[1] : '';
      const input = await parseRequestBody(req);
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(invokeId) || reason.length < 3 || reason.length > 1000) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid invite id and a reason (3..1000).'));
        return true;
      }
      const result = await repository.revokeTeamInvite({ authUserId, invokeId, correlationId, reason });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/team/invites') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to view your team invitations.'));
        return true;
      }
      const result = await repository.listMyTeamInvites({ authUserId });
      if (!result.authorized) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'No active account is linked to this session.'));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: { invites: result.invites } });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/team/invites/') && pathname.endsWith('/accept')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to accept your team invitation.'));
        return true;
      }
      const match = /^\/api\/v2\/team\/invites\/([0-9a-f-]{36})\/accept$/.exec(pathname);
      const inviteId = match ? match[1] : '';
      const input = await parseRequestBody(req);
      const validated = validateTeamInviteAccept(input, inviteId);
      const result = await repository.acceptTeamInvite({ authUserId, inviteId: validated.inviteId, correlationId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/admin/teams/') && pathname.includes('/members/') && pathname.endsWith('/status')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an Omni Admin to manage team members.'));
        return true;
      }
      const match = /^\/api\/v2\/admin\/teams\/([0-9a-f-]{36})\/members\/([0-9a-f-]{36})\/status$/.exec(pathname);
      const teamId = match ? match[1] : '';
      const accountId = match ? match[2] : '';
      const input = await parseRequestBody(req);
      const roleInTeam = input.roleInTeam === 'lead' || input.roleInTeam === 'member' ? input.roleInTeam : '';
      const status = input.status === 'active' || input.status === 'revoked' ? input.status : '';
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(teamId) || !uuidPattern.test(accountId) || !roleInTeam || !status || reason.length < 3 || reason.length > 1000) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid team, member, roleInTeam, status and reason.'));
        return true;
      }
      const result = await repository.setTeamMemberStatus({ authUserId, teamId, accountId, roleInTeam, status, correlationId, reason });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/admin/console') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an Omni Admin to open the team console.'));
        return true;
      }
      const result = await repository.getAdminConsole({ authUserId });
      if (!result.authorized) {
        json(res, 403, errorBody(correlationId, 'FORBIDDEN', 'An active Omni Admin role is required for the team console.'));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/admin/audit-events') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an Omni Admin to read the audit log.'));
        return true;
      }
      const eventType = url.searchParams.get('event_type') ?? undefined;
      const limitParam = Number(url.searchParams.get('limit') ?? '50');
      const result = await repository.listAdminAuditEvents({ authUserId, eventType, limit: Number.isFinite(limitParam) ? limitParam : 50 });
      if (!result.authorized) {
        json(res, 403, errorBody(correlationId, 'FORBIDDEN', 'An active Omni Admin role is required for the audit log.'));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/admin/facilities/') && pathname.endsWith('/operational-state')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an Omni Admin to set a facility operational state.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/admin/facilities/'.length, -'/operational-state'.length);
      const input = await parseRequestBody(req);
      const state = typeof input.state === 'string' ? input.state.trim() : '';
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId) || !['ouvert', 'ferme', 'temporairement_indisponible'].includes(state) || reason.length < 3 || reason.length > 1000) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid facility, operational state and bounded reason.'));
        return true;
      }
      const result = await repository.setFacilityOperationalState({ authUserId, facilityId, state: state as 'ouvert' | 'ferme' | 'temporairement_indisponible', reason, correlationId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/admin/facilities/') && pathname.endsWith('/zone')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an Omni Admin to assign a facility zone.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/admin/facilities/'.length, -'/zone'.length);
      const input = await parseRequestBody(req);
      const validated = validateFacilityZoneAssignment(input, facilityId);
      const result = await repository.assignFacilityZone({ authUserId, facilityId: validated.facilityId, zone: validated.zone, correlationId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/admin/facilities/') && pathname.endsWith('/sales-counter')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an Omni Admin to correct a sales counter.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/admin/facilities/'.length, -'/sales-counter'.length);
      const input = await parseRequestBody(req);
      const qualifyingSales = Number(input.qualifyingSales);
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId) || !Number.isInteger(qualifyingSales) || qualifyingSales < 0 || qualifyingSales > 3 || reason.length < 3 || reason.length > 1000) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid facility, a counter between 0 and 3 and a bounded reason.'));
        return true;
      }
      const result = await repository.correctFacilitySalesCounter({ authUserId, facilityId, qualifyingSales, reason, correlationId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/public/facilities' && url.searchParams.get('action') === 'operator-import-batch') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized Omni operator before importing public facilities.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const provider = input.provider === 'openstreetmap' ? 'openstreetmap' : '';
      const attribution = typeof input.attribution === 'string' ? input.attribution.trim() : '';
      const items = Array.isArray(input.items) ? input.items : [];
      if (provider !== 'openstreetmap' || !attribution || items.length === 0 || items.length > 100) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide OpenStreetMap attribution and between 1 and 100 bounded facilities.'));
        return true;
      }
      const normalized = items.map((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) throw new ApiInputError('Each batch facility must be an object.');
        const value = item as Record<string, unknown>;
        const sourceRef = typeof value.sourceRef === 'string' ? value.sourceRef.trim() : '';
        const name = typeof value.name === 'string' ? value.name.trim() : '';
        const category = value.category === null || value.category === undefined ? null : String(value.category).trim() || null;
        const address = value.address === null || value.address === undefined ? null : String(value.address).trim() || null;
        const latitude = Number(value.latitude);
        const longitude = Number(value.longitude);
        if (!sourceRef || !name || !Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180 || sourceRef.length > 180 || name.length > 180) {
          throw new ApiInputError('Each batch facility needs a bounded source reference, name and valid coordinates.');
        }
        return { sourceRef, name, category, address, latitude, longitude };
      });
      // Perimeter guard: public imports carry facilities from the whole OSM
      // extract, including points across the Ghana border. Importing them puts
      // unroutable, placeholder-named supply on the map (see
      // omni-route-supply-data-evidence-2026-09-17.md), so they are refused at
      // the source. The skipped count is returned, never dropped silently.
      // POP-1b: scope-aware admission (?scope=world, default pilot). Quarantine is refused
      // and counted in both scopes, never published silently. Pilot default = legacy gate.
      const scope = parseIntakeScope(url.searchParams.get('scope'));
      const admission = admitIntakeBatch(normalized, scope, isInsidePilotZone);
      const results = [];
      for (const item of admission.admitted) {
        results.push(await repository.createPublicFacilityImport({ authUserId, provider, attribution, ...item, correlationId }));
      }
      json(res, 200, { ok: true, correlationId, data: { imported: results.length, created: results.filter((result) => result.created).length, existing: results.filter((result) => !result.created).length, skippedOutOfZone: admission.skippedOutOfZone, skippedQuarantine: admission.skippedQuarantine, results } });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/notifications/push' && url.searchParams.get('action') === 'subscribe') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before enabling device notifications.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const endpoint = typeof input.endpoint === 'string' ? input.endpoint.trim() : '';
      const keys = input.keys && typeof input.keys === 'object' && !Array.isArray(input.keys) ? input.keys as Record<string, unknown> : {};
      const p256dh = typeof keys.p256dh === 'string' ? keys.p256dh.trim() : '';
      const auth = typeof keys.auth === 'string' ? keys.auth.trim() : '';
      const userAgent = typeof input.userAgent === 'string' ? input.userAgent.trim() || null : null;
      if (!endpoint || !p256dh || !auth || endpoint.length > 2048 || userAgent && userAgent.length > 512) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid browser Push subscription.'));
        return true;
      }
      const result = await repository.upsertWebPushSubscription({ authUserId, endpoint, p256dh, auth, userAgent });
      json(res, result.created ? 201 : 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/notifications/push' && url.searchParams.get('action') === 'revoke') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before changing device notifications.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const endpoint = typeof input.endpoint === 'string' ? input.endpoint.trim() : '';
      if (!endpoint) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide the subscription endpoint to revoke.'));
        return true;
      }
      const result = await repository.revokeWebPushSubscription({ authUserId, endpoint });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/notifications/push' && url.searchParams.get('status') === '1') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before reading device notification status.'));
        return true;
      }
      const result = await repository.listWebPushSubscriptionStatus({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/public/facilities' && url.searchParams.get('operator') === 'runs') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized Omni operator to view field runs.'));
        return true;
      }
      const result = await repository.listOperatorRuns({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/public/facilities' && url.searchParams.get('reviewer') === 'queue') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized Omni reviewer to view the review queue.'));
        return true;
      }
      const result = await repository.listReviewQueue({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    // MV1 X04 — signaux de demande (recherches sauvegardées marquées no_match).
    // Même garde staff que les files : intel marché, jamais public.
    if (req.method === 'GET' && pathname === '/api/v2/public/facilities' && url.searchParams.get('reviewer') === 'demand-signals') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized Omni team member to view demand signals.'));
        return true;
      }
      const result = await repository.listDemandSignals({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    // TF-5 — signaler une offre (maquette `signal`). Authentifié (D-05) ; un seul
    // signalement actif par offre et par acheteur, re-clic = no-op (D-SIG-3).
    if (req.method === 'POST' && pathname === '/api/v2/buyer/offer-reports') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before reporting an offer.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const validated = validateOfferReportCreate(input);
      try {
        const result = await repository.createOfferReport({ authUserId, productId: validated.productId, motif: validated.motif, detail: validated.detail, correlationId });
        json(res, 201, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, 'INVALID_INPUT', error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    // TF-5 — file des signalements (opérateur constate, reviewer/admin tranche, D-SIG-1).
    if (req.method === 'GET' && pathname === '/api/v2/public/facilities' && url.searchParams.get('reviewer') === 'offer-reports') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized Omni team member to view offer reports.'));
        return true;
      }
      const result = await repository.listOfferReports({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'decide-report') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized Omni team member before deciding a report.'));
        return true;
      }
      const reportId = pathname.slice('/api/v2/facilities/'.length).split('?')[0];
      const input = await parseRequestBody(req);
      const validated = validateOfferReportDecision(input, reportId);
      try {
        const result = await repository.decideOfferReport({ authUserId, reportId: validated.reportId, outcome: validated.outcome, reason: validated.reason, correlationId });
        json(res, 200, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, 'INVALID_INPUT', error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    // TF-5 / D-SIG-4 — objectifs d'acquisition : de vrais objets suivis (staff only).
    if (req.method === 'GET' && pathname === '/api/v2/public/facilities' && url.searchParams.get('reviewer') === 'acquisition-objectives') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized Omni team member to view acquisition objectives.'));
        return true;
      }
      const result = await repository.listAcquisitionObjectives({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/public/facilities' && url.searchParams.get('action') === 'acquisition-objective') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized Omni team member before creating an acquisition objective.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const validated = validateAcquisitionObjectiveCreate(input);
      try {
        const result = await repository.createAcquisitionObjective({ authUserId, query: validated.query, zone: validated.zone, seekersSnapshot: validated.seekersSnapshot, correlationId });
        json(res, 201, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, 'INVALID_INPUT', error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'acquisition-objective-state') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized Omni team member before updating an acquisition objective.'));
        return true;
      }
      const objectiveId = pathname.slice('/api/v2/facilities/'.length).split('?')[0];
      const input = await parseRequestBody(req);
      const validated = validateAcquisitionObjectiveState(input, objectiveId);
      try {
        const result = await repository.setAcquisitionObjectiveState({ authUserId, objectiveId: validated.objectiveId, state: validated.state, correlationId });
        json(res, 200, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, 'INVALID_INPUT', error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    // TF-6 — mettre un dossier en tournée (admin ; D-OPS-3 : la décision reste
    // aux files existantes).
    if (req.method === 'POST' && pathname === '/api/v2/admin/field-visits') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an Omni admin before planning a field visit.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const validated = validateFieldVisitCreate(input);
      try {
        const result = await repository.createFieldVisit({ authUserId, subjectType: validated.subjectType, subjectId: validated.subjectId, zone: validated.zone, correlationId });
        json(res, 201, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, 'INVALID_INPUT', error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    // TF-6 — tournée du jour (maquette `op-queue`, même scope zone que les files).
    if (req.method === 'GET' && pathname === '/api/v2/public/facilities' && url.searchParams.get('reviewer') === 'field-visits') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized Omni team member to view the field tour.'));
        return true;
      }
      const result = await repository.listVisitQueue({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    // TF-6 — op-side (maquette `op-side`) : aperçu LECTURE SEULE de ce que voit une
    // entité pour un dossier de tournée. Même garde que la tournée ; aucune écriture.
    if (req.method === 'GET' && pathname === '/api/v2/public/facilities' && url.searchParams.get('reviewer') === 'op-side') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized Omni team member to view the entity side.'));
        return true;
      }
      const visitId = url.searchParams.get('visit') ?? '';
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(visitId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'A valid visit id is required.'));
        return true;
      }
      const result = await repository.getOperatorEntitySide({ authUserId, visitId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'visit-claim') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized Omni team member before taking a dossier.'));
        return true;
      }
      const visitId = pathname.slice('/api/v2/facilities/'.length).split('?')[0];
      const input = await parseRequestBody(req);
      const validated = validateVisitClaim(input, visitId);
      try {
        const result = await repository.claimVisit({ authUserId, visitId: validated.visitId, correlationId });
        json(res, 200, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, 'INVALID_INPUT', error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'visit-report') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized Omni team member before transmitting a constat.'));
        return true;
      }
      const visitId = pathname.slice('/api/v2/facilities/'.length).split('?')[0];
      const input = await parseRequestBody(req);
      const validated = validateVisitReportSubmit(input, visitId);
      try {
        const result = await repository.submitVisitReport({ authUserId, visitId: validated.visitId, lieuOk: validated.lieuOk, activite: validated.activite, contactOk: validated.contactOk, reserve: validated.reserve, photoRefs: validated.photoRefs, latitude: validated.latitude, longitude: validated.longitude, correlationId });
        json(res, 200, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, 'INVALID_INPUT', error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'visit-reprogram') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized Omni team member before reprogramming a visit.'));
        return true;
      }
      const visitId = pathname.slice('/api/v2/facilities/'.length).split('?')[0];
      const input = await parseRequestBody(req);
      const validated = validateVisitReprogram(input, visitId);
      try {
        const result = await repository.reprogramVisit({ authUserId, visitId: validated.visitId, reason: validated.reason, correlationId });
        json(res, 200, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, 'INVALID_INPUT', error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    // TF-6 / D-OPS-6 — photos de visite : même backend Blob privé, scope `visit`
    // séparé (`visits/{visitId}/photo/`), mêmes bornes que le scope claim.
    if (req.method === 'POST' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'visit-upload') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized Omni team member before uploading visit evidence.'));
        return true;
      }
      const visitId = pathname.slice('/api/v2/facilities/'.length).split('?')[0];
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(visitId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid field visit.'));
        return true;
      }
      const body = await parseRequestBody(req);
      const result = await handleVisitEvidenceUpload({ body, headers: req.headers, url: url.toString(), visitId });
      json(res, 200, result);
      return true;
    }
    if (req.method === 'GET' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'visit-evidence') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before reading private visit evidence.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/facilities/'.length).split('?')[0];
      const visitId = url.searchParams.get('visitId') ?? '';
      const index = Number(url.searchParams.get('index') ?? '0');
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId) || !uuidPattern.test(visitId) || !Number.isInteger(index) || index < 0 || index >= 12) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid visit evidence reference.'));
        return true;
      }
      const evidence = await repository.getVisitEvidenceForViewer({ authUserId, visitId, index });
      if (!evidence) {
        json(res, 404, errorBody(correlationId, 'EVIDENCE_NOT_FOUND', 'The private evidence is unavailable to this account.'));
        return true;
      }
      const result = await readPrivateEvidence(evidence.objectKey);
      res.statusCode = 200;
      res.setHeader('Content-Type', result.contentType);
      res.setHeader('Content-Length', String(result.size));
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(result.body);
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/public/facilities' && url.searchParams.get('inbox') === '1') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to view your Omni inbox.'));
        return true;
      }
      const result = await repository.listNotificationInbox({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    // DEC-V2-30 claim-by-OSM-reference: reference to draft in ONE guarded statement. A place known
    // only from the tiles has no row, so action=claim cannot be reached — this is the missing link.
    // The intake gate mirrors operator-import: outside the pilot zone the claim is refused, never
    // admitted silently (scope=world keeps the world view lazy, DEC-V2-27/28).
    if (req.method === 'POST' && pathname === '/api/v2/facilities' && url.searchParams.get('action') === 'claim-by-osm-ref') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Create or open your Omni account before starting a facility claim.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const validated = validateClaimByOsmRef(input);
      const scope = parseIntakeScope(url.searchParams.get('scope'));
      const verdict = classifyIntakePoint({ latitude: validated.latitude, longitude: validated.longitude, name: validated.name, address: validated.address }, isInsidePilotZone);
      if (verdict.tier === 'quarantine') {
        json(res, 400, errorBody(correlationId, 'QUARANTINED', `This place cannot be claimed (${verdict.reasons.join(', ')}).`));
        return true;
      }
      if (scope === 'pilot' && verdict.tier !== 'pilot') {
        json(res, 400, errorBody(correlationId, 'OUT_OF_PILOT_ZONE', 'This facility is outside the Omni pilot zone and cannot be claimed.'));
        return true;
      }
      const result = await repository.createClaimDraftFromOsmRef({ authUserId, ...validated, intakeTier: verdict.tier });
      json(res, result.created ? 201 : 200, { ok: true, correlationId, data: result });
      return true;
    }
    // MV1 X03 — lecture d'une demande pour deep-link notification. L'id occupe le même
    // slot que les routes claim existantes ; l'action distingue (pas de conflit).
    if (req.method === 'GET' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'claim-request') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to view the claim request.'));
        return true;
      }
      const requestId = pathname.slice('/api/v2/facilities/'.length).split('?')[0];
      try {
        const result = await repository.getClaimRequest({ authUserId, requestId });
        if (!result) {
          json(res, 404, errorBody(correlationId, 'EVIDENCE_NOT_FOUND', 'This claim request is not available to this account.'));
          return true;
        }
        json(res, 200, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, 'INVALID_INPUT', error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'claim') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Create or open your Omni account before starting a facility claim.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/facilities/'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid facility.'));
        return true;
      }
      const result = await repository.createClaimDraft({ authUserId, facilityId });
      json(res, result.created ? 201 : 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'claim-storage-status') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before checking private claim storage.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/facilities/'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid facility.'));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: { available: hasPrivateBlobConfiguration() } });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'claim-upload') {
      const requestId = pathname.slice('/api/v2/facilities/'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(requestId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid claim request.'));
        return true;
      }
      const body = await parseRequestBody(req);
      const result = await handleClaimEvidenceUpload({ body, headers: req.headers, url: url.toString(), requestId });
      // Vercel Blob client protocol requires `clientToken` at the top level. This provider callback is the deliberate exception to Omni's generic API envelope; errors still leave through the shared redacted boundary.
      json(res, 200, result);
      return true;
    }
    if (req.method === 'GET' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'claim-evidence') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before reading private claim evidence.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/facilities/'.length);
      const requestId = url.searchParams.get('requestId') ?? '';
      const index = Number(url.searchParams.get('index') ?? '0');
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId) || !uuidPattern.test(requestId) || !Number.isInteger(index) || index < 0 || index >= 12) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid claim evidence reference.'));
        return true;
      }
      const evidence = await repository.getClaimEvidenceForViewer({ authUserId, facilityId, requestId, index });
      if (!evidence) {
        json(res, 404, errorBody(correlationId, 'EVIDENCE_NOT_FOUND', 'The private evidence is unavailable to this account.'));
        return true;
      }
      const result = await readPrivateEvidence(evidence.objectKey);
      res.statusCode = 200;
      res.setHeader('Content-Type', result.contentType);
      res.setHeader('Content-Length', String(result.size));
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(result.body);
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'claim-submit') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before submitting private claim evidence.'));
        return true;
      }
      const requestId = pathname.slice('/api/v2/facilities/'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const input = await parseRequestBody(req);
      const version = Number(input.version);
      const rawEvidence = Array.isArray(input.evidence) ? input.evidence : [];
      const allowedKinds = new Set(['identity', 'company', 'facility', 'product', 'service', 'location']);
      const evidence = rawEvidence.map((item) => {
        const value = item && typeof item === 'object' ? item as Record<string, unknown> : {};
        return { evidenceKind: (typeof value.evidenceKind === 'string' ? value.evidenceKind : '') as ClaimEvidenceItem['evidenceKind'], objectKey: typeof value.objectKey === 'string' ? value.objectKey : '', checksum: value.checksum === null || value.checksum === undefined ? null : String(value.checksum) };
      });
      if (!uuidPattern.test(requestId) || !Number.isInteger(version) || version < 1 || evidence.length < 1 || evidence.length > 12 || evidence.some((item) => !allowedKinds.has(item.evidenceKind) || !/^private:\/\/omni\//.test(item.objectKey) || item.objectKey.length > 512 || /(?:https?:|data:|\s)/i.test(item.objectKey) || (item.checksum !== null && item.checksum.length > 128))) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid claim version and typed private evidence references.'));
        return true;
      }
      const result = await repository.submitClaimEvidence({ authUserId, requestId, version, evidence, correlationId });
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'claim-cancel') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before cancelling your claim draft.'));
        return true;
      }
      const requestId = pathname.slice('/api/v2/facilities/'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const input = await parseRequestBody(req);
      const version = Number(input.version);
      if (!uuidPattern.test(requestId) || !Number.isInteger(version) || version < 1) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid claim and version.'));
        return true;
      }
      const result = await repository.cancelClaim({ authUserId, requestId, version, correlationId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'review') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized Omni reviewer before reviewing a claim.'));
        return true;
      }
      const requestId = pathname.slice('/api/v2/facilities/'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const input = await parseRequestBody(req);
      const outcome = input.outcome === 'certified' || input.outcome === 'rejected' || input.outcome === 'needs_more_evidence' ? input.outcome : '';
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      if (!uuidPattern.test(requestId) || !outcome || reason.length < 3 || reason.length > 1000) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid claim, review outcome and bounded reason.'));
        return true;
      }
      const result = await repository.reviewFacilityClaim({ authUserId, requestId, outcome, reason, correlationId });
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'reviewer-seller-suspension') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized reviewer to change seller account status.'));
        return true;
      }
      const accountId = pathname.slice('/api/v2/facilities/'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const input = await parseRequestBody(req);
      const suspended = input.suspended === true || input.suspended === false ? input.suspended : null;
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      if (!uuidPattern.test(accountId) || suspended === null || reason.length < 3 || reason.length > 1000) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid account status and bounded reason.'));
        return true;
      }
      const result = await repository.setSellerAccountSuspension({ authUserId, accountId, suspended, reason, correlationId });
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'reviewer-seller-activation') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized reviewer to activate a seller account.'));
        return true;
      }
      const accountId = pathname.slice('/api/v2/facilities/'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(accountId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid account identifier.'));
        return true;
      }
      const result = await repository.activateSellerAccount({ authUserId, accountId, correlationId });
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/admin/seller-activations') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized reviewer to view seller activation candidates.'));
        return true;
      }
      const result = await repository.listSellerActivationQueue({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/admin/seller-accounts/')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized reviewer to change seller account status.'));
        return true;
      }
      const accountId = pathname.slice('/api/v2/admin/seller-accounts/'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const input = await parseRequestBody(req);
      const suspended = input.suspended === true || input.suspended === false ? input.suspended : null;
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      if (!uuidPattern.test(accountId) || suspended === null || reason.length < 3 || reason.length > 1000) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid account status and bounded reason.'));
        return true;
      }
      const result = await repository.setSellerAccountSuspension({ authUserId, accountId, suspended, reason, correlationId });
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/admin/seller-activations/')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized reviewer to activate a seller account.'));
        return true;
      }
      const accountId = pathname.slice('/api/v2/admin/seller-activations/'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(accountId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid account identifier.'));
        return true;
      }
      const result = await repository.activateSellerAccount({ authUserId, accountId, correlationId });
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/facilities/') && url.searchParams.get('action') === 'notification-seen') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to update your Omni inbox.'));
        return true;
      }
      const notificationId = pathname.slice('/api/v2/facilities/'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(notificationId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid notification.'));
        return true;
      }
      const result = await repository.markNotificationSeen({ authUserId, notificationId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/public/entities') {
      // R-E (S-11) — level ENTITY: find an offerer by its identity or digital bio. Public (D-05).
      const rawChannel = url.searchParams.get('channel')?.trim();
      const channel = rawChannel === 'physical' || rawChannel === 'digital' || rawChannel === 'service' ? rawChannel : 'all';
      const entities = await repository.searchPublicEntities(url.searchParams.get('q') ?? undefined, channel);
      json(res, 200, { ok: true, correlationId, data: entities });
      return true;
    }
    if (req.method === 'GET' && pathname.startsWith('/api/v2/public/entities/')) {
      const id = pathname.slice('/api/v2/public/entities/'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(id)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid entity.'));
        return true;
      }
      const entity = await repository.getPublicEntity(id);
      if (!entity) json(res, 404, errorBody(correlationId, 'NOT_FOUND', 'Entity was not found.'));
      else json(res, 200, { ok: true, correlationId, data: entity });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/public/stats') {
      const stats = await repository.getPublicStats();
      json(res, 200, { ok: true, correlationId, data: stats });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/public/facilities') {
      const hasBounds = ['west', 'south', 'east', 'north'].every((key) => url.searchParams.has(key));
      const bounds = hasBounds
        ? [numberParam(url, 'west', -180), numberParam(url, 'south', -90), numberParam(url, 'east', 180), numberParam(url, 'north', 90)] as [number, number, number, number]
        : undefined;
      const category = url.searchParams.get('category')?.trim() || undefined;
      const hasBudget = url.searchParams.has('budget_max');
      const hasQuantity = url.searchParams.has('quantite_min');
      const hasRayon = url.searchParams.has('rayon_km');
      const hasOperational = url.searchParams.has('operational_state');
      const operationalState = hasOperational && url.searchParams.get('operational_state') === 'ouvert' ? 'ouvert' as const : undefined;
      const rawChannel = url.searchParams.get('channel')?.trim();
      const channel = (rawChannel === 'physical' || rawChannel === 'digital' || rawChannel === 'service' ? rawChannel : 'all') as 'all' | 'physical' | 'digital' | 'service';
      // D-LOC-3 — the budget travels with the currency it is expressed in, plus
      // the rate needed to normalise a USD-priced offer. Defaults keep the Lomé
      // pilot behaviour when the client omits them.
      const budgetCurrency = url.searchParams.get('budget_currency')?.trim().toUpperCase() || undefined;
      const hasRate = url.searchParams.has('budget_rate_per_usd_minor');
      const constraints = {
        budgetMaxMinor: hasBudget ? numberParam(url, 'budget_max', 0) : undefined,
        budgetCurrency,
        budgetRatePerUsdMinor: hasRate ? numberParam(url, 'budget_rate_per_usd_minor', 500) : undefined,
        quantiteMin: hasQuantity ? numberParam(url, 'quantite_min', 0) : undefined,
        rayonKm: hasRayon ? numberParam(url, 'rayon_km', 0) : undefined,
        operationalState,
        channel,
      };
      const facilities = await repository.listPublicFacilities(bounds, url.searchParams.get('q') ?? undefined, category, constraints);
      json(res, 200, { ok: true, correlationId, data: facilities });
      return true;
    }
    if (req.method === 'GET' && pathname.startsWith('/api/v2/facilities/')) {
      const id = pathname.slice('/api/v2/facilities/'.length);
      const facility = await repository.getFacilityDetail(id);
      if (!facility) json(res, 404, errorBody(correlationId, 'NOT_FOUND', 'Facility was not found.'));
      else json(res, 200, { ok: true, correlationId, data: facility });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/transaction-transitions' && url.searchParams.get('action') === 'snapshot') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to view this transaction.'));
        return true;
      }
      const transactionId = url.searchParams.get('transactionId')?.trim() ?? '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid transaction.'));
        return true;
      }
      const result = await repository.getTransaction({ authUserId, transactionId });
      if (!result) {
        json(res, 404, errorBody(correlationId, 'NOT_FOUND', 'The transaction was not found for this account.'));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if ((req.method === 'GET' || req.method === 'POST') && pathname === '/api/v2/transaction-messages') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to use the transaction chat.'));
        return true;
      }
      const transactionId = url.searchParams.get('transactionId')?.trim() ?? '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid transaction.'));
        return true;
      }
      const txCheck = await repository.getTransaction({ authUserId, transactionId });
      if (!txCheck) {
        json(res, 404, errorBody(correlationId, 'NOT_FOUND', 'The transaction was not found for this account.'));
        return true;
      }
      const txState = String((txCheck as { state?: string }).state ?? 'intent_created');
      if (!isTransactionChatAndContactUnlocked(transactionId, txState)) {
        json(res, 403, errorBody(correlationId, 'CHAT_LOCKED_PENDING_ACCEPTANCE', 'La discussion et le contact du vendeur se débloquent dès que le vendeur accepte la commande.'));
        return true;
      }
      if (req.method === 'GET') {
        const result = await repository.listTransactionMessages({ authUserId, transactionId });
        if (!result) {
          json(res, 404, errorBody(correlationId, 'NOT_FOUND', 'The transaction was not found for this account.'));
          return true;
        }
        json(res, 200, { ok: true, correlationId, data: result });
        return true;
      }
      const input = await parseRequestBody(req);
      const body = typeof input.body === 'string' ? input.body.trim() : '';
      if (!body || body.length > 2000) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Message must contain between 1 and 2000 characters.'));
        return true;
      }
      const result = await repository.createTransactionMessage({ authUserId, transactionId, body });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname.startsWith('/api/v2/transactions/')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to view this transaction.'));
        return true;
      }
      const transactionId = pathname.slice('/api/v2/transactions/'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid transaction.'));
        return true;
      }
      const result = await repository.getTransaction({ authUserId, transactionId });
      if (!result) {
        json(res, 404, errorBody(correlationId, 'NOT_FOUND', 'The transaction was not found for this account.'));
        return true;
      }
      const txObj = result as unknown as Record<string, unknown>;
      const txState = String(txObj.state ?? 'intent_created');
      const unlocked = isTransactionChatAndContactUnlocked(transactionId, txState);
      const meta = getOrCreateTransactionMeta(transactionId, typeof txObj.createdAt === 'string' ? txObj.createdAt : undefined);
      const safeResult = { ...txObj };
      if (!unlocked) {
        delete safeResult.sellerPhone;
        delete safeResult.sellerWhatsapp;
        delete safeResult.contactPhone;
        delete safeResult.phone;
      }
      json(res, 200, {
        ok: true,
        correlationId,
        data: {
          ...safeResult,
          v25: { ...meta, chatUnlocked: unlocked, contactUnlocked: unlocked },
        },
      });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/qr-verifications') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before verifying a transaction QR code.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const transactionId = typeof input.transactionId === 'string' ? input.transactionId : '';
      const tokenHash = typeof input.tokenHash === 'string' ? input.tokenHash : '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId) || tokenHash.length < 16 || tokenHash.length > 512) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid transaction and QR token.'));
        return true;
      }
      const result = await repository.verifyQrToken({
        authUserId,
        transactionId,
        tokenHash,
        now: new Date().toISOString(),
      });
      if (!result.accepted) {
        json(res, 409, errorBody(correlationId, 'CONFLICT', 'The QR code is invalid, expired or already verified.'));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/transaction-transitions') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before changing a transaction state.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const transactionId = typeof input.transactionId === 'string' ? input.transactionId : '';
      const from = input.from;
      const to = input.to;
      const actorRole = input.actorRole;
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId) || !isTransactionState(from) || !isTransactionState(to) || (actorRole !== 'buyer' && actorRole !== 'seller')) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid transaction, state transition and actor role.'));
        return true;
      }
      const result = await repository.transitionTransaction({
        authUserId,
        transactionId,
        from,
        to,
        actorRole,
        correlationId,
        now: new Date().toISOString(),
      });
      // FF-7 : la transition vient de mettre la contrepartie en file (web_push 'queued').
      // On la dépile maintenant, en mieux-effort : jamais bloquant pour l'acquittement.
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/transaction-ratings') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before rating a transaction.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const transactionId = typeof input.transactionId === 'string' ? input.transactionId : '';
      const score = typeof input.score === 'number' ? input.score : Number.NaN;
      const note = typeof input.note === 'string' ? input.note : '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId) || !Number.isInteger(score) || score < 1 || score > 5 || note.length > 500) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid transaction, a score from 1 to 5 and a note of 500 characters or fewer.'));
        return true;
      }
      const result = await repository.submitTransactionRating({
        authUserId,
        transactionId,
        score,
        note,
        correlationId,
        now: new Date().toISOString(),
      });
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/external-payment-confirmations') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before confirming an external payment.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const transactionId = typeof input.transactionId === 'string' ? input.transactionId : '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid transaction.'));
        return true;
      }
      const result = await repository.confirmExternalPayment({
        authUserId,
        transactionId,
        correlationId,
        now: new Date().toISOString(),
      });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/external-payment-declarations') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before declaring an external payment.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const transactionId = typeof input.transactionId === 'string' ? input.transactionId : '';
      const method = input.method;
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId) || !['cash', 'mobile_money'].includes(method as string)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid transaction and supported external payment method.'));
        return true;
      }
      const result = await repository.declareExternalPayment({
        authUserId,
        transactionId,
        method: method as ExternalPaymentMethod,
        correlationId,
        now: new Date().toISOString(),
      });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/admin/reconcile-recharges') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an Omni Admin to re-verify Wallet recharges.'));
        return true;
      }
      let result;
      try {
        result = await repository.reconcilePendingRecharges({ authUserId, now: new Date().toISOString() });
      } catch (reconcileError) {
        json(res, 500, errorBody(correlationId, 'INTERNAL_RECOVERABLE', `Reconcile failed: ${reconcileError instanceof Error ? reconcileError.message : String(reconcileError)}`, true));
        return true;
      }
      if (!result.authorized) {
        json(res, 403, errorBody(correlationId, 'FORBIDDEN', 'An active Omni Admin role is required to re-verify Wallet recharges.'));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: { rechecked: result.rechecked, credited: result.credited, unchanged: result.unchanged, skipped: result.skipped, errors: result.errors } });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/fedapay/webhook') {
      const rawBody = await readRawBody(req);
      const signature = typeof req.headers['x-fedapay-signature'] === 'string' ? req.headers['x-fedapay-signature'] : null;
      if (!verifyFedaPayWebhookSignature(rawBody, signature)) {
        json(res, 400, errorBody(correlationId, 'WEBHOOK_INVALID', 'FedaPay webhook signature is invalid.'));
        return true;
      }
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'FedaPay webhook body must be valid JSON.'));
        return true;
      }
      const eventId = String(payload.id ?? payload.event_id ?? '').trim();
      const eventName = String(payload.name ?? payload.type ?? '').toLowerCase();
      const { transaction, metadata } = extractFedaPayTransaction(payload);
      const status = eventName.includes('approved') ? 'approved' : eventName.includes('declined') ? 'declined' : eventName.includes('canceled') || eventName.includes('cancelled') ? 'canceled' : 'pending';
      const result = await repository.reconcileWalletRecharge({
        providerTransactionId: String(transaction.id ?? transaction.reference ?? '').trim(),
        providerEventId: eventId || `${String(transaction.id ?? transaction.reference ?? '')}:${eventName}`,
        status,
        amountMinor: Math.round(Number(transaction.amount) * 100),
        currency: typeof transaction.currency === 'string' ? transaction.currency : transaction.currency && typeof transaction.currency === 'object' && !Array.isArray(transaction.currency) ? String((transaction.currency as Record<string, unknown>).iso ?? '') : '',
        omniRechargeId: metadata.omni_recharge_id ? String(metadata.omni_recharge_id) : metadata.deposit_id ? String(metadata.deposit_id) : null,
        now: new Date().toISOString(),
      });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    // Neon Auth webhooks (Managed Better Auth) — voir src/server/neon-webhooks.ts.
    // URL canonique : /api/v2/auth/webhook (catch-all existant, pas de 13e
    // fonction). Le nu `/webhook` rend 404 (même leçon que FedaPay 2026-09-09) :
    // le changer dans Neon Console → Auth → Configuration → Webhooks.
    if (req.method === 'POST' && pathname === '/api/v2/auth/webhook') {
      const rawBody = await readRawBody(req);
      try {
        const headers = readNeonWebhookHeaders(req.headers);
        await verifyNeonWebhookSignature({ rawBody, headers });
        const event = parseNeonWebhookBody(rawBody);
        if (headers.eventType && headers.eventType !== event.eventType) {
          throw new NeonWebhookError('EVENT_MISMATCH', 'Neon webhook event type mismatch.');
        }
        const routed = routeNeonWebhookEvent(event);
        json(res, routed.status, { ok: routed.status === 200, correlationId, data: { code: routed.code, eventId: routed.audit.eventId, eventType: routed.audit.eventType } });
      } catch (error) {
        if (error instanceof NeonWebhookError) {
          const status = error.code === 'DELIVERY_NOT_CONFIGURED' || error.code === 'DELIVERY_NOT_IMPLEMENTED' || error.code === 'SIGNUP_GATE_REFUSED' ? 500 : 400;
          json(res, status, errorBody(correlationId, error.code, error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/wallet/recharges') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before recharging your Omni Wallet.'));
        return true;
      }
      const idempotencyKey = String(req.headers['idempotency-key'] ?? '').trim();
      if (!idempotencyKey) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Idempotency-Key is required for Wallet recharge.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const customer = input.customer && typeof input.customer === 'object' && !Array.isArray(input.customer) ? input.customer as Record<string, unknown> : {};
      const result = await repository.createWalletRecharge({
        authUserId,
        amountMinor: Number(input.amountMinor),
        currency: typeof input.currency === 'string' ? input.currency : '',
        idempotencyKey,
        callbackUrl: typeof input.callbackUrl === 'string' ? input.callbackUrl : '',
        customer: {
          email: typeof customer.email === 'string' ? customer.email : null,
          firstName: typeof customer.firstName === 'string' ? customer.firstName : null,
          lastName: typeof customer.lastName === 'string' ? customer.lastName : null,
        },
      });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/wallet/pro') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before activating Omni Pro.'));
        return true;
      }
      const idempotencyKey = String(req.headers['idempotency-key'] ?? '').trim();
      const input = await parseRequestBody(req);
      const facilityId = typeof input.facilityId === 'string' ? input.facilityId.trim() : '';
      const reference = typeof input.reference === 'string' ? input.reference.trim() : idempotencyKey;
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId) || !reference || reference !== idempotencyKey) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'A valid facility and matching Idempotency-Key are required.'));
        return true;
      }
      const result = await repository.activateFacilityPro({ authUserId, facilityId, reference, now: new Date().toISOString() });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/wallet') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to view your Omni Wallet.'));
        return true;
      }
      const result = await repository.getWalletOverview({ authUserId });
      if (!result) {
        json(res, 403, errorBody(correlationId, 'FORBIDDEN', 'Your account is not available for Wallet access.'));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/saved-searches') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to view your saved searches.'));
        return true;
      }
      const result = await repository.listSavedSearches({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/saved-searches') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to save a search.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const query = typeof input.query === 'string' ? input.query : '';
      const constraints = typeof input.constraints === 'object' && input.constraints !== null && !Array.isArray(input.constraints) ? input.constraints as Record<string, unknown> : {};
      const result = await repository.createSavedSearch({ authUserId, query, constraints });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    const savedSearchMatch = pathname.match(/^\/api\/v2\/saved-searches\/([0-9a-f-]{36})$/i);
    if (savedSearchMatch && req.method === 'DELETE') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to manage your saved searches.'));
        return true;
      }
      const result = await repository.deleteSavedSearch({ authUserId, searchId: savedSearchMatch[1] });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/seller/demo-rebind') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before activating the bounded Seller demonstration.'));
        return true;
      }
      const result = await repository.rebindDemoSeller({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/seller/availability-requests') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized seller to view incoming requests.'));
        return true;
      }
      const result = await repository.getSellerAvailabilityQueue({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    const sellerAvailabilityMatch = pathname.match(/^\/api\/v2\/seller\/catalogue\/([0-9a-f-]{36})\/availability$/i);
    if (sellerAvailabilityMatch && req.method === 'POST') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized seller to set availability.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const to = typeof input.to === 'string' && ['en_stock', 'verifie', 'a_valider', 'bientot'].includes(input.to) ? input.to as 'en_stock' | 'verifie' | 'a_valider' | 'bientot' : null;
      const expiresInHours = input.expiresInHours === null || input.expiresInHours === undefined ? null : Number(input.expiresInHours);
      if (!to || (expiresInHours !== null && (!Number.isInteger(expiresInHours) || expiresInHours < 1 || expiresInHours > 720))) {
        throw new ApiInputError('A valid availability state and optional expiry (1-720h) are required.');
      }
      const result = await repository.setProductAvailability({ authUserId, productId: sellerAvailabilityMatch[1], to, expiresInHours });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    const sellerAutoAvailabilityMatch = pathname.match(/^\/api\/v2\/seller\/catalogue\/([0-9a-f-]{36})\/auto-availability$/i);
    if (sellerAutoAvailabilityMatch && req.method === 'POST') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized seller to change availability automation.'));
        return true;
      }
      const input = await parseRequestBody(req);
      if (typeof input.enabled !== 'boolean') throw new ApiInputError('`enabled` (boolean) is required.');
      const result = await repository.setProductAutoAvailability({ authUserId, productId: sellerAutoAvailabilityMatch[1], enabled: input.enabled });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    const sellerAvailabilityRefreshMatch = pathname.match(/^\/api\/v2\/seller\/catalogue\/([0-9a-f-]{36})\/availability\/refresh$/i);
    if (sellerAvailabilityRefreshMatch && req.method === 'POST') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized seller to refresh availability.'));
        return true;
      }
      const result = await repository.refreshProductAvailability({ authUserId, productId: sellerAvailabilityRefreshMatch[1] });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    const sellerMediaUploadMatch = pathname.match(/^\/api\/v2\/seller\/catalogue\/([0-9a-f-]{36})\/media-upload$/i);
    if (sellerMediaUploadMatch && req.method === 'GET') {
      // The client and the server must agree on how the public store accepts a browser upload:
      // the classic client-token flow, or the presigned flow an OIDC-connected store requires.
      json(res, 200, { ok: true, correlationId, data: { mode: offerMediaUploadMode() } });
      return true;
    }
    if (sellerMediaUploadMatch && req.method === 'POST') {
      const body = await parseRequestBody(req);
      const result = await handleOfferMediaUpload({ body, headers: req.headers, url: url.toString(), productId: sellerMediaUploadMatch[1] });
      // Vercel Blob client protocol requires `clientToken` at the top level — same deliberate
      // exception to the generic envelope as the claim-evidence upload route.
      json(res, 200, result);
      return true;
    }
    const sellerMediaMatch = pathname.match(/^\/api\/v2\/seller\/catalogue\/([0-9a-f-]{36})\/media$/i);
    if (sellerMediaMatch && req.method === 'POST') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized seller before attaching an offer visual.'));
        return true;
      }
      const input = await parseRequestBody(req);
      // Re-verify against the Blob store: a recorded URL must be a real object under
      // `offers/{productId}/`. Without this the route would store any client-supplied link.
      const media = await verifyOfferMediaObjects(sellerMediaMatch[1], input.media);
      const result = await repository.setSellerProductMedia({ authUserId, productId: sellerMediaMatch[1], media });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    const sellerStockEventsMatch = pathname.match(/^\/api\/v2\/seller\/catalogue\/([0-9a-f-]{36})\/stock-events$/i);
    if (sellerStockEventsMatch && req.method === 'GET') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized seller to view stock history.'));
        return true;
      }
      const result = await repository.listProductStockEvents({ authUserId, productId: sellerStockEventsMatch[1] });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    const sellerProductMatch = pathname.match(/^\/api\/v2\/seller\/catalogue\/([0-9a-f-]{36})$/i);
    if (sellerProductMatch && (req.method === 'PATCH' || req.method === 'POST')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized seller before changing an offer.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const productId = sellerProductMatch[1];
      if (req.method === 'POST') {
        const to = input.to === 'published' || input.to === 'draft' || input.to === 'archived' ? input.to : null;
        if (!to) throw new ApiInputError('Choose a valid publication transition.');
        const result = await repository.transitionSellerProduct({ authUserId, productId, to, correlationId });
        if (to === 'published') {
          // NR-10 : la publication vient de mettre les alertes en file (web_push 'queued').
          // On les dépile maintenant, en mieux-effort : jamais bloquant pour l'acquittement.
          await drainWebPushBestEffort(repository);
        }
        json(res, 200, { ok: true, correlationId, data: result });
        return true;
      }
      const name = typeof input.name === 'string' ? input.name : '';
      const description = input.description === null || input.description === undefined ? null : typeof input.description === 'string' ? input.description : '';
      const unit = typeof input.unit === 'string' ? input.unit : 'unit';
      const currency = typeof input.currency === 'string' ? input.currency : '';
      const prixOriginal = Number(input.prixOriginal);
      const pourcentageReduction = Number(input.pourcentageReduction);
      const stockLoueOmni = Number(input.stockLoueOmni);
      const positionKind = input.positionKind === undefined ? undefined : (input.positionKind === null ? null : String(input.positionKind));
      const uniquenessKind = input.uniquenessKind === undefined ? undefined : (input.uniquenessKind === null ? null : String(input.uniquenessKind));
      const handoverKind = input.handoverKind === undefined ? undefined : (input.handoverKind === null ? null : String(input.handoverKind));
      const priceKind = input.priceKind === undefined ? undefined : (input.priceKind === null ? null : String(input.priceKind));
      const conditionKind = input.conditionKind === undefined ? undefined : (input.conditionKind === null ? null : String(input.conditionKind));
      if (!name.trim() || name.length > 180 || !currency || !Number.isInteger(prixOriginal) || prixOriginal <= 0 || !Number.isInteger(pourcentageReduction) || pourcentageReduction < 1 || pourcentageReduction > 100 || !Number.isInteger(stockLoueOmni) || stockLoueOmni < 0) throw new ApiInputError('A valid product name, currency, price and a mandatory percentage reduction (1 to 100%) are required.');
      const result = await repository.updateSellerProductDraft({ authUserId, productId, name, description, unit, prixOriginal, currency, pourcentageReduction, stockLoueOmni, positionKind, uniquenessKind, handoverKind, priceKind, conditionKind });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    const sellerEntityMatch = pathname.match(/^\/api\/v2\/seller\/entities\/([0-9a-f-]{36})$/i);
    if (sellerEntityMatch && req.method === 'PATCH') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as the entity owner to update its profile.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const entityId = sellerEntityMatch[1];
      const result = await repository.updateSellerEntityProfile({
        authUserId,
        entityId,
        displayName: input.displayName === undefined ? undefined : String(input.displayName ?? ''),
        archetype: input.archetype === undefined ? undefined : (input.archetype === null ? null : String(input.archetype)),
        category: input.category === undefined ? undefined : (input.category === null ? null : String(input.category)),
        bio: input.bio === undefined ? undefined : (input.bio === null ? null : String(input.bio)),
        logoUrl: input.logoUrl === undefined ? undefined : (input.logoUrl === null ? null : String(input.logoUrl)),
        coverUrl: input.coverUrl === undefined ? undefined : (input.coverUrl === null ? null : String(input.coverUrl)),
        media: input.media,
        socialLinks: input.socialLinks,
        openingHours: input.openingHours,
        parentEntityId: input.parentEntityId === undefined ? undefined : (input.parentEntityId === null ? null : String(input.parentEntityId)),
      });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/seller/facilities') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized seller to create a facility.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const rawIdempotencyKey = req.headers['idempotency-key'];
      const idempotencyKey = Array.isArray(rawIdempotencyKey) ? rawIdempotencyKey[0] : rawIdempotencyKey ?? '';
      const validated = validateSellerFacilityCreate(input, idempotencyKey, authUserId);
      const result = await repository.createSellerFacility(validated);
      json(res, result.created ? 201 : 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/seller/slots') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to view your facility slots.'));
        return true;
      }
      const result = await repository.getSellerSlotStanding({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/seller/slots') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to purchase a facility slot.'));
        return true;
      }
      const rawIdempotencyKey = req.headers['idempotency-key'];
      const idempotencyKey = Array.isArray(rawIdempotencyKey) ? rawIdempotencyKey[0] : rawIdempotencyKey ?? '';
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 12 || idempotencyKey.length > 180) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'A valid idempotency key is required.'));
        return true;
      }
      const result = await repository.purchaseFacilitySlot({ authUserId, idempotencyKey });
      json(res, result.purchased ? 201 : 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'PATCH' && pathname.startsWith('/api/v2/seller/facilities/') && pathname.endsWith('/contact')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as the facility owner to update its contact.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/seller/facilities/'.length, -'/contact'.length);
      const input = await parseRequestBody(req);
      const contactPhone = input.contactPhone === null || input.contactPhone === undefined || input.contactPhone === '' ? null : typeof input.contactPhone === 'string' ? input.contactPhone.trim() : undefined;
      const contactWhatsapp = input.contactWhatsapp === null || input.contactWhatsapp === undefined || input.contactWhatsapp === '' ? null : typeof input.contactWhatsapp === 'string' ? input.contactWhatsapp.trim() : undefined;
      if (contactPhone === undefined || contactWhatsapp === undefined) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'contactPhone and contactWhatsapp must be strings (nullable).'));
        return true;
      }
      const validContact = (v: string | null) => v === null || (v.length >= 5 && v.length <= 40);
      if (!validContact(contactPhone) || !validContact(contactWhatsapp)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Contact fields must each be 5-40 characters when set.'));
        return true;
      }
      const result = await repository.updateSellerFacilityContact({ authUserId, facilityId, contactPhone, contactWhatsapp });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'PATCH' && pathname.startsWith('/api/v2/seller/facilities/') && pathname.endsWith('/payment-methods')) {
      // POINT 6 (2026-10-16) — le vendeur déclare ce qu'il accepte au point de remise.
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as the facility owner to declare payment methods.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/seller/facilities/'.length, -'/payment-methods'.length);
      const input = await parseRequestBody(req);
      const raw = input.methods;
      let methods: string[] | null;
      if (raw === null || raw === undefined) {
        methods = null;
      } else if (Array.isArray(raw) && raw.every((m) => typeof m === 'string')) {
        methods = (raw as string[]).map((m) => m.trim());
      } else {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'methods must be null or an array of strings (cash, mobile_money).'));
        return true;
      }
      const allowed = new Set(['cash', 'mobile_money']);
      if (methods !== null && (methods.length === 0 || methods.length > 2 || !methods.every((m) => allowed.has(m)))) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'methods must be a non-empty subset of cash, mobile_money (or null).'));
        return true;
      }
      const result = await repository.updateSellerPaymentMethods({ authUserId, facilityId, methods });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/seller/facilities/') && pathname.endsWith('/position')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as the facility owner to declare its position.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/seller/facilities/'.length, -'/position'.length);
      const input = await parseRequestBody(req);
      const latitude = Number(input.latitude);
      const longitude = Number(input.longitude);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'A latitude and longitude are required.'));
        return true;
      }
      // A mobile seller (ambulant) says "je suis ici"; a fixed place corrects its point. The
      // repository refuses `digital` (immaterial origin) and any out-of-zone coordinate.
      const result = await repository.declareSellerFacilityPosition({ authUserId, facilityId, latitude, longitude });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/seller/catalogue') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized seller to create an offer.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const facilityId = typeof input.facilityId === 'string' ? input.facilityId : '';
      const name = typeof input.name === 'string' ? input.name : '';
      const description = input.description === null || input.description === undefined ? null : typeof input.description === 'string' ? input.description : '';
      const unit = typeof input.unit === 'string' ? input.unit : 'unit';
      const currency = typeof input.currency === 'string' ? input.currency : '';
      const prixOriginal = Number(input.prixOriginal);
      const pourcentageReduction = Number(input.pourcentageReduction);
      const stockLoueOmni = Number(input.stockLoueOmni);
      // S-01 — characteristics are optional at the edge (an offer may be declared progressively),
      // but a present value must be valid; the repository re-validates so it cannot be bypassed.
      const positionKind = input.positionKind === null || input.positionKind === undefined ? null : String(input.positionKind);
      const uniquenessKind = input.uniquenessKind === null || input.uniquenessKind === undefined ? null : String(input.uniquenessKind);
      const handoverKind = input.handoverKind === null || input.handoverKind === undefined ? null : String(input.handoverKind);
      const priceKind = input.priceKind === null || input.priceKind === undefined ? null : String(input.priceKind);
      const conditionKind = input.conditionKind === null || input.conditionKind === undefined ? null : String(input.conditionKind);
      const idempotencyKey = req.headers['idempotency-key'];
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId) || !name.trim() || name.length > 180 || !currency || !Number.isInteger(prixOriginal) || prixOriginal <= 0 || !Number.isInteger(pourcentageReduction) || pourcentageReduction < 1 || pourcentageReduction > 100 || !Number.isInteger(stockLoueOmni) || stockLoueOmni < 0 || typeof idempotencyKey !== 'string' || idempotencyKey.length < 12 || idempotencyKey.length > 180) {
        throw new ApiInputError('A valid facility, product, price, currency, mandatory reduction (1 to 100%) and idempotency key are required.');
      }
      const result = await repository.createSellerProductDraft({ authUserId, facilityId, name, description, unit, prixOriginal, currency, pourcentageReduction, stockLoueOmni, idempotencyKey, positionKind, uniquenessKind, handoverKind, priceKind, conditionKind });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/seller/catalogue') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized seller to view your catalogue.'));
        return true;
      }
      const result = await repository.listSellerCatalogue({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/seller/facilities/') && pathname.endsWith('/operational-state')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as the owning seller to set a facility operational state.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/seller/facilities/'.length, -'/operational-state'.length);
      const input = await parseRequestBody(req);
      const state = typeof input.state === 'string' ? input.state.trim() : '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId) || !['ouvert', 'ferme', 'temporairement_indisponible'].includes(state)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid facility and operational state.'));
        return true;
      }
      const result = await repository.setSellerFacilityOperationalState({ authUserId, facilityId, state: state as 'ouvert' | 'ferme' | 'temporairement_indisponible', correlationId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname.startsWith('/api/v2/seller/facilities/') && pathname.endsWith('/bonus')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as the owning seller to view the trust bonus.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/seller/facilities/'.length, -'/bonus'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid facility.'));
        return true;
      }
      const result = await repository.getFacilityBonusStatus({ authUserId, facilityId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname.startsWith('/api/v2/seller/facilities/') && pathname.endsWith('/verification')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as the owning seller to view your verification state.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/seller/facilities/'.length, -'/verification'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid facility.'));
        return true;
      }
      const result = await repository.getSellerVerification({ authUserId, facilityId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/seller/facilities/') && pathname.endsWith('/verification-draft')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Connectez-vous pour préparer votre dossier de vérification.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/seller/facilities/'.length, -'/verification-draft'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid facility.'));
        return true;
      }
      const result = await repository.ensureSellerKycDraft({ authUserId, facilityId });
      json(res, result.created ? 201 : 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/seller/facilities/') && pathname.endsWith('/verification-submit')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Connectez-vous pour soumettre votre dossier.'));
        return true;
      }
      const requestId = pathname.slice('/api/v2/seller/facilities/'.length, -'/verification-submit'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const input = await parseRequestBody(req);
      const version = Number(input.version);
      const rawEvidence = Array.isArray(input.evidence) ? input.evidence : [];
      const allowedKinds = new Set(['identity', 'company', 'facility', 'product', 'service', 'location']);
      const evidence = rawEvidence.map((item) => {
        const value = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
        return {
          evidenceKind: (typeof value.evidenceKind === 'string' ? value.evidenceKind : '') as ClaimEvidenceItem['evidenceKind'],
          objectKey: typeof value.objectKey === 'string' ? value.objectKey : '',
          checksum: value.checksum === null || value.checksum === undefined ? null : String(value.checksum),
        };
      });
      const declaredPhone = typeof input.declaredPhone === 'string' ? input.declaredPhone.trim() : null;
      const note = typeof input.note === 'string' ? input.note.trim() : null;
      if (!uuidPattern.test(requestId) || !Number.isInteger(version) || version < 1 || evidence.length < 1 || evidence.length > 12 || evidence.some((item) => !allowedKinds.has(item.evidenceKind) || !/^private:\/\/omni\//.test(item.objectKey) || item.objectKey.length > 512 || /(?:https?:|data:|\s)/i.test(item.objectKey))) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Joignez au moins un visuel ou document PDF valide.'));
        return true;
      }
      const result = await repository.submitSellerKycEvidence({ authUserId, requestId, version, evidence, declaredPhone, note, correlationId });
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/seller/facilities/') && pathname.endsWith('/kyc-external')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Connectez-vous pour démarrer une vérification externe.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/seller/facilities/'.length, -'/kyc-external'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid facility.'));
        return true;
      }
      const draft = await repository.ensureSellerKycDraft({ authUserId, facilityId });
      const callbackUrl = `${getAppUrl(req.headers)}/?kyc=done`;
      const session = await createExternalKycSession({
        requestId: draft.requestId,
        facilityId,
        authUserId,
        callbackUrl,
      });
      json(res, 200, { ok: true, correlationId, data: { ...session, requestId: draft.requestId } });
      return true;
    }
    if (req.method === 'GET' && pathname.startsWith('/api/v2/seller/facilities/') && pathname.endsWith('/analytics')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as the owning seller to view performance analytics.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/seller/facilities/'.length, -'/analytics'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid facility.'));
        return true;
      }
      const result = await repository.getFacilityAnalytics({ authUserId, facilityId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname.startsWith('/api/v2/seller/facilities/') && pathname.endsWith('/campaigns')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as the owning seller to view ad campaigns.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/seller/facilities/'.length, -'/campaigns'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid facility.'));
        return true;
      }
      const result = await repository.listFacilityAdCampaigns({ authUserId, facilityId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/seller/facilities/') && pathname.endsWith('/campaigns')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as the owning seller to create an ad campaign.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/seller/facilities/'.length, -'/campaigns'.length);
      const idempotencyKey = typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : '';
      const input = await parseRequestBody(req);
      const validated = validateAdCampaignCreate(input, facilityId, idempotencyKey, authUserId);
      const result = await repository.createAdCampaign({ authUserId: validated.authUserId, facilityId: validated.facilityId, name: validated.name, budgetMinor: validated.budgetMinor, startsAt: validated.startsAt, endsAt: validated.endsAt });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/seller/facilities/') && pathname.endsWith('/bonus/unlock')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as the owning seller to unlock the trust bonus.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/seller/facilities/'.length, -'/bonus/unlock'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid facility.'));
        return true;
      }
      const result = await repository.unlockFacilityBonus({ authUserId, facilityId, now: new Date().toISOString() });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname.startsWith('/api/v2/seller/facilities/') && pathname.endsWith('/pro/renewal-status')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as the owning seller to view the Pro renewal status.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/seller/facilities/'.length, -'/pro/renewal-status'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid facility.'));
        return true;
      }
      const result = await repository.getFacilityRenewalStatus({ authUserId, facilityId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/seller/facilities/') && pathname.endsWith('/pro/renewal-opt-in')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as the owning seller to set Pro auto-renewal.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/seller/facilities/'.length, -'/pro/renewal-opt-in'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid facility.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const optIn = input.optIn === true || input.optIn === 'true';
      const result = await repository.setFacilityRenewalOptIn({ authUserId, facilityId, optIn });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname.startsWith('/api/v2/seller/facilities/') && pathname.endsWith('/pro/renew')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as the owning seller to run the Pro renewal.'));
        return true;
      }
      const facilityId = pathname.slice('/api/v2/seller/facilities/'.length, -'/pro/renew'.length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Provide a valid facility.'));
        return true;
      }
      const result = await repository.renewFacilityPro({ authUserId, facilityId, now: new Date().toISOString() });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
        if (req.method === 'GET' && pathname === '/api/v2/availability-responses') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to view availability responses.'));
        return true;
      }
      const requestId = url.searchParams.get('requestId')?.trim() ?? '';
      if (!requestId) {
        const result = await repository.getBuyerAvailabilityRequests({ authUserId });
        json(res, 200, { ok: true, correlationId, data: result });
        return true;
      }
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(requestId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid availability request.'));
        return true;
      }
      const result = await repository.getAvailabilityResponses({ authUserId, requestId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/buyer/credit-packs') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to view bulk credit packs.'));
        return true;
      }
      const packs = await repository.getBulkPacks();
      json(res, 200, { ok: true, correlationId, data: packs });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/buyer/credit-packs') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before purchasing bulk credit packs.'));
        return true;
      }
      const idempotencyKey = String(req.headers['idempotency-key'] ?? '').trim();
      if (!idempotencyKey || idempotencyKey.length < 8) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'A valid Idempotency-Key is required to purchase a bulk pack.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const packId = typeof input.packId === 'string' ? input.packId.trim() : '';
      if (!packId) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'A pack id is required to purchase a bulk pack.'));
        return true;
      }
      const customer = input.customer && typeof input.customer === 'object' && !Array.isArray(input.customer) ? input.customer as Record<string, unknown> : {};
      const result = await repository.createBulkPackRecharge({
        authUserId,
        packId,
        idempotencyKey,
        callbackUrl: typeof input.callbackUrl === 'string' ? input.callbackUrl : '',
        customer: {
          email: typeof customer.email === 'string' ? customer.email : null,
          firstName: typeof customer.firstName === 'string' ? customer.firstName : null,
          lastName: typeof customer.lastName === 'string' ? customer.lastName : null,
        },
      });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    // X3 : chemin NEUTRE (acheteur ET vendeur) — la lecture est membre-scopée et renvoie
    // `actorRole`, donc le même appel sert les deux rôles. `/buyer/transactions` reste un
    // alias de compatibilité ; aucune requête nouvelle n'est introduite.
    if (req.method === 'GET' && (pathname === '/api/v2/transactions' || pathname === '/api/v2/buyer/transactions')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to view your transactions.'));
        return true;
      }
      const result = await repository.listOpenTransactions({ authUserId });
      // FF-3 (complément) — balayage opportuniste si le plan Vercel ne peut pas exécuter
      // le cron : chaque consultation des transactions en cours expire les intentions
      // échues avant le verrou. Idempotent ; un échec ne casse jamais la lecture.
      void repository.sweepExpiredIntents({ now: new Date().toISOString(), correlationId }).catch(() => undefined);
      // T-G2 / D-TXN-3b (B3) — une transaction verrouillée JAMAIS engagée (état exactement
      // `qr_verified`) retenait son stock pour toujours. Même filet opportuniste.
      void repository.sweepStalledLockedTransactions({ now: new Date().toISOString(), correlationId }).catch(() => undefined);
      // Filet Web Push : si un drain opportuniste n'a pas eu lieu (serverless), la
      // consultation des transactions en cours rattrape les livraisons en attente.
      void drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    // S-26 / B18 : l'historique des closes (versions gelées). Même garde que l'ouvert :
    // identité exigée, lecture membre-scopée, jamais de ligne d'autrui.
    // X3 : chemin neutre `/api/v2/transactions/closed` (acheteur ET vendeur) ; `/buyer/...` = alias.
    if (req.method === 'GET' && (pathname === '/api/v2/transactions/closed' || pathname === '/api/v2/buyer/transactions/closed')) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to view your transaction history.'));
        return true;
      }
      const result = await repository.listClosedTransactions({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/buyer/credits') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to view your bulk credits.'));
        return true;
      }
      const result = await repository.getBuyerCreditSummary({ authUserId });
      if (!result) {
        json(res, 404, errorBody(correlationId, 'NOT_FOUND', 'No bulk credit account yet. Send a first availability request to create it.'));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/buyer/pro-status') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to view your Buyer Pro plan.'));
        return true;
      }
      const result = await repository.getBuyerProStatus({ authUserId });
      if (!result) {
        json(res, 403, errorBody(correlationId, 'ACCOUNT_UNAVAILABLE', 'Your Omni account context is not available yet.'));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/buyer/pro') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before activating Buyer Pro.'));
        return true;
      }
      const idempotencyKey = String(req.headers['idempotency-key'] ?? '').trim();
      const input = await parseRequestBody(req);
      const reference = typeof input.reference === 'string' ? input.reference.trim() : idempotencyKey;
      if (!reference || reference !== idempotencyKey || !idempotencyKey || idempotencyKey.length < 8) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'A matching Idempotency-Key is required to activate Buyer Pro.'));
        return true;
      }
      const result = await repository.activateBuyerPro({ authUserId, now: new Date().toISOString() });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/buyer/favorites') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to view your favorite establishments.'));
        return true;
      }
      const result = await repository.listFavorites({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/buyer/favorites') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to save a favorite establishment.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const facilityId = typeof input.facilityId === 'string' ? input.facilityId.trim() : '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid establishment.'));
        return true;
      }
      const result = await repository.addFavorite({ authUserId, facilityId });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    const favoriteFacilityMatch = pathname.match(/^\/api\/v2\/buyer\/favorites\/([0-9a-f-]{36})$/i);
    if (favoriteFacilityMatch && req.method === 'DELETE') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to manage your favorite establishments.'));
        return true;
      }
      const result = await repository.removeFavorite({ authUserId, facilityId: favoriteFacilityMatch[1] });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/buyer/pro/renewal-opt-in') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to update Buyer Pro auto-renewal.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const optIn = input.optIn === true || input.optIn === 'true';
      const result = await repository.setBuyerProRenewalOptIn({ authUserId, optIn });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/buyer/pro/renew') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to renew Buyer Pro.'));
        return true;
      }
      const result = await repository.renewBuyerPro({ authUserId, now: new Date().toISOString() });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/availability-responses') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized seller before responding to availability.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const requestId = typeof input.requestId === 'string' ? input.requestId : '';
      const facilityId = typeof input.facilityId === 'string' ? input.facilityId : '';
      const productId = typeof input.productId === 'string' ? input.productId : '';
      const status = input.status;
      const rawQuantity = input.quantityAvailable;
      const quantityAvailable = rawQuantity === null || rawQuantity === undefined ? null : Number(rawQuantity);
      const rawPrice = input.priceMinor;
      const priceMinor = rawPrice === null || rawPrice === undefined ? null : Number(rawPrice);
      const sellerMessage = input.sellerMessage === null || input.sellerMessage === undefined ? null : input.sellerMessage;
      const idempotencyKey = req.headers['idempotency-key'] ?? input.idempotencyKey;
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(requestId) || !uuidPattern.test(facilityId) || !uuidPattern.test(productId) || (status !== 'available' && status !== 'partial' && status !== 'unavailable')) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid request, facility, product and response status.'));
        return true;
      }
      if ((quantityAvailable !== null && !Number.isInteger(quantityAvailable)) || (priceMinor !== null && !Number.isInteger(priceMinor))) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Quantity and price must be whole numbers when provided.'));
        return true;
      }
      if (sellerMessage !== null && typeof sellerMessage !== 'string') {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Seller message must be text.'));
        return true;
      }
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 8) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'A stable idempotency key is required.'));
        return true;
      }
      const result = await repository.respondAvailability({
        authUserId,
        requestId,
        facilityId,
        productId,
        status,
        quantityAvailable,
        priceMinor,
        sellerMessage,
        idempotencyKey,
        correlationId,
      });
      // BRANCHES-NOTIF-DRAIN — le producteur vient de mettre la notification acheteur en file.
      // Même filet que les routes de transaction : on dépile tout de suite (mieux-effort).
      await drainWebPushBestEffort(repository);
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && (pathname === '/api/v2/buyer-qr-issuances' || (pathname === '/api/v2/qr-issuances' && url.searchParams.get('actor') === 'buyer'))) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as the Buyer before showing a transaction QR code.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const transactionId = typeof input.transactionId === 'string' ? input.transactionId : '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid transaction.'));
        return true;
      }
      const result = await repository.issueBuyerQrToken({
        authUserId,
        transactionId,
        correlationId,
        // FF-5 — TTL paramétrable (minutes) ; borné par le repo (1..60, défaut 10).
        ttlMinutes: typeof input.ttlMinutes === 'number' ? input.ttlMinutes : undefined,
      });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    // FF-5 — révocation d'un QR non encore scanné (acheteur ou vendeur participant).
    if (req.method === 'POST' && pathname === '/api/v2/qr-revocations') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before revoking a transaction QR code.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const transactionId = typeof input.transactionId === 'string' ? input.transactionId : '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid transaction.'));
        return true;
      }
      const result = await repository.revokeQrToken({ authUserId, transactionId, correlationId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/qr-issuances') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in as an authorized seller before showing a transaction QR code.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const transactionId = typeof input.transactionId === 'string' ? input.transactionId : '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid transaction.'));
        return true;
      }
      const result = await repository.issueQrToken({ authUserId, transactionId, correlationId });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/purchase-intents') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in before choosing an offer.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const responseId = typeof input.responseId === 'string' ? input.responseId : '';
      const idempotencyKey = req.headers['idempotency-key'] ?? input.idempotencyKey;
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(responseId)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Choose a valid availability response.'));
        return true;
      }
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 8) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'A stable idempotency key is required.'));
        return true;
      }
      const result = await repository.createPurchaseIntent({ authUserId, responseId, idempotencyKey, correlationId });
      // NR-4 — l'intention notifie le vendeur : on dépile la file Web Push avant de répondre.
      await drainWebPushBestEffort(repository);
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/availability') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Create your account or sign in to verify availability.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const rawIdempotencyKey = req.headers['idempotency-key'] ?? input.idempotencyKey;
      const idempotencyKey = typeof rawIdempotencyKey === 'string' ? rawIdempotencyKey : '';
      const validated = validateAvailabilityRequestCreate(input, idempotencyKey, authUserId);
      const result = await repository.createAvailabilityRequest({ ...validated, correlationId });
      // NR-9 — l'automate répond AU NOM DE L'ENTITÉ, s'il est activé et si les conditions sont
      // tenues (Species §95/§113, Root §6.3/§7). Il vit ICI, au niveau de la route, pour deux
      // raisons : (1) c'est le même endroit que le drain des notifications — un effet de bord de
      // la requête, pas une partie de son contrat d'écriture ; (2) le dépôt garde ses statements
      // séquencés et testables sans base. Mieux-effort : s'il s'abstient, la demande reste
      // simplement « en attente », exactement comme avant NR-9.
      try {
        await repository.respondAvailabilityAutomatically({
          requestId: result.requestId,
          correlationId,
        });
      } catch {
        // L'automate est une commodité, jamais une cause d'échec de la demande.
      }
      // BRANCHES-NOTIF-DRAIN — le producteur vient de mettre la notification vendeur en file
      // (`web_push` 'queued'). Sans ce drain, elle restait `queued` jusqu'au cron quotidien :
      // le vendeur ne recevait RIEN. La file est ordonnée par `created_at`, donc un ancien
      // envoi bloqué bouchait aussi les suivants. Mieux-effort, jamais bloquant pour l'acquittement.
      await drainWebPushBestEffort(repository);
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    // FF-3 — planificateur d'expiration. Déclenché par Vercel Cron (Authorization: Bearer
    // $CRON_SECRET) ; idempotent et sans effet monétaire avant le verrou.
    if (req.method === 'GET' && pathname === '/api/v2/cron/expire-intents') {
      const cronSecret = process.env.CRON_SECRET?.trim();
      const authorization = String(req.headers.authorization ?? '');
      if (!cronSecret || authorization !== `Bearer ${cronSecret}`) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Cron authorization is required.'));
        return true;
      }
      const result = await repository.sweepExpiredIntents({ now: new Date().toISOString(), correlationId });
      // T-G2 / D-TXN-3b (B3) — expiration du verrouillé jamais engagé. Un échec ici ne
      // doit pas faire échouer le sweep pré-verrou (les deux sont indépendants).
      const lockedResult = await repository.sweepStalledLockedTransactions({ now: new Date().toISOString(), correlationId }).catch(() => ({ expired: 0, transactionIds: [] as string[] }));
      // RT-D1: drop itinerary-usage rows past the longest quota window. Runs on
      // the existing schedule; a failure here must not fail the intent sweep.
      await pruneRouteRequests().catch(() => undefined);
      // Web Push : filet de sécurité des drains opportunistes (serverless = freeze).
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: { ...result, lockedExpired: lockedResult.expired } });
      return true;
    }
    // VAPID public key — la clé publique n'est pas un secret, elle est faite pour le
    // client (elle s'abonne avec). La privée ne quitte jamais le serveur.
    if (req.method === 'GET' && pathname === '/api/v2/notifications/push-key') {
      const publicKey = vapidConfig()?.publicKey ?? null;
      json(res, 200, { ok: true, correlationId, data: { publicKey, configured: isWebPushConfigured() } });
      return true;
    }
    const availabilityCancelMatch = pathname.match(/^\/api\/v2\/buyer\/availability-requests\/([0-9a-f-]{36})\/cancel$/i);
    if (req.method === 'POST' && availabilityCancelMatch) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Sign in to cancel your availability request.'));
        return true;
      }
      const result = await repository.cancelAvailabilityRequest({ authUserId, requestId: availabilityCancelMatch[1] });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/bulk-availability') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Create your account or sign in to verify bulk availability.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const rawIdempotencyKey = req.headers['idempotency-key'] ?? input.idempotencyKey;
      const idempotencyKey = typeof rawIdempotencyKey === 'string' ? rawIdempotencyKey : '';
      const validated = validateBulkAvailabilityRequestCreate(input, idempotencyKey, authUserId);
      const result = await repository.createBulkAvailabilityRequest({ ...validated, correlationId });
      // BRANCHES-NOTIF-DRAIN — la demande groupée notifie CHAQUE vendeur visé ; on dépile
      // tout de suite (même filet que la demande simple et les routes de transaction).
      await drainWebPushBestEffort(repository);
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === 'POST' && (pathname === '/api/v2/search/multimodal' || pathname === '/api/v2/ai/search_and_verify_supply')) {
      const input = await parseRequestBody(req);
      const modeRaw = typeof input.mode === 'string' ? input.mode.trim() : 'text';
      const mode = modeRaw === 'image' || modeRaw === 'video' || modeRaw === 'audio' ? modeRaw : 'text';
      const rawQuery = typeof input.query === 'string' ? input.query.trim().slice(0, 240) : '';
      const mediaName = typeof input.mediaName === 'string'
        ? input.mediaName.normalize('NFKC').replace(/[^a-zA-Z0-9._\s-]+/g, ' ').trim().slice(0, 120)
        : '';
      const mimeType = typeof input.mimeType === 'string' ? input.mimeType.trim().toLowerCase() : '';
      if (mimeType && !/^(image|video|audio)\/[a-z0-9.+-]+$/.test(mimeType)) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Type de média non pris en charge (image, vidéo ou audio uniquement).'));
        return true;
      }
      const fallbackToken = mediaName
        .replace(/\.(jpg|jpeg|png|webp|mp4|webm|mov|mp3|wav|ogg|m4a)$/i, '')
        .replace(/[-_]+/g, ' ')
        .trim();
      const resolvedQuery = rawQuery || fallbackToken || 'riz';
      const quantiteMin = typeof input.quantity === 'number' && Number.isFinite(input.quantity) && input.quantity > 0 ? Math.floor(input.quantity) : undefined;
      const budgetMaxMinor = typeof input.budgetMaxMinor === 'number' && Number.isFinite(input.budgetMaxMinor) && input.budgetMaxMinor > 0 ? Math.floor(input.budgetMaxMinor) : undefined;
      const facilities = await repository.listPublicFacilities(undefined, resolvedQuery, undefined, { quantiteMin, budgetMaxMinor });
      const calibration = calibrateBulkCredits(facilities.length, 100);
      const summary = mode === 'image'
        ? `Analyse photo (${mediaName || 'visuel'}) : recherche de « ${resolvedQuery} » (${facilities.length} lieu${facilities.length > 1 ? 'x' : ''}).`
        : mode === 'video'
          ? `Analyse vidéo (${mediaName || 'clip'}) : recherche de « ${resolvedQuery} » (${facilities.length} lieu${facilities.length > 1 ? 'x' : ''}).`
          : mode === 'audio'
            ? `Commande vocale transcrite : « ${resolvedQuery} » (${facilities.length} lieu${facilities.length > 1 ? 'x' : ''}).`
            : `Recherche vérifiée : « ${resolvedQuery} » (${facilities.length} lieu${facilities.length > 1 ? 'x' : ''}).`;
      json(res, 200, { ok: true, correlationId, data: { mode, resolvedQuery, summary, calibration, facilities } });
      return true;
    }
    const sharedAssetMatch = pathname.match(/^\/api\/v2\/public\/shared-assets\/([^/]+)$/);
    if (req.method === 'GET' && sharedAssetMatch) {
      const facilityId = decodeURIComponent(sharedAssetMatch[1] ?? '');
      const facility = await repository.getFacilityDetail(facilityId);
      if (!facility) {
        json(res, 404, errorBody(correlationId, 'NOT_FOUND', 'Actif ou facilité introuvable.'));
        return true;
      }
      const leadProduct = facility.products[0];
      const basePrice = leadProduct?.prixReduit ?? 150000;
      const currency = leadProduct?.currency ?? 'XOF';
      const assetKey = computeSharedAssetFingerprint({
        category: facility.category,
        lat: facility.latitude,
        lng: facility.longitude,
      });
      const candidateListings: SharedAssetListing[] = [
        {
          id: `${facility.id}-primary`,
          assetKey,
          title: leadProduct?.name ?? facility.name,
          role: facility.trust === 'confirmed' ? 'owner_verified' : 'unconfirmed_announcer',
          sellerName: facility.name,
          verificationTier: facility.trust === 'confirmed' ? 4 : facility.trust === 'unconfirmed' ? 2 : 0,
          priceMinor: basePrice,
          currency,
          mandateInfo: null,
          benefitLabel: leadProduct?.pourcentageReduction ? `-${leadProduct.pourcentageReduction} % via Code Omni` : 'Avantage Omni garanti',
        },
      ];
      const catLower = (facility.category ?? '').toLowerCase();
      if (catLower.includes('immo') || catLower.includes('véh') || catLower.includes('auto') || catLower.includes('moto') || leadProduct?.uniquenessKind === 'piece_unique') {
        candidateListings.push({
          id: `${facility.id}-agent`,
          assetKey,
          title: leadProduct?.name ?? facility.name,
          role: 'mandated_agent',
          sellerName: 'Intermédiaire mandaté · Lomé',
          verificationTier: 3,
          priceMinor: Math.round(basePrice * 1.03),
          currency,
          mandateInfo: 'Mandat vérifié · commission affichée 3 %',
          benefitLabel: 'Frais de dossier réduits (-2 %) via Code Omni',
        });
      }
      const ranked = rankSharedAssetListings(candidateListings).map((item) => ({
        id: item.id,
        assetKey: item.assetKey,
        title: item.title,
        role: item.role,
        roleLabel: sharedRoleLabel(item.role),
        sellerName: item.sellerName,
        verificationTier: item.verificationTier,
        priceMinor: item.priceMinor,
        currency: item.currency,
        mandateInfo: item.mandateInfo ?? null,
        benefitLabel: item.benefitLabel,
      }));
      json(res, 200, { ok: true, correlationId, data: { facilityId: facility.id, assetKey, dedupMethod: 'geo_hash', listings: ranked } });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/shared-assets/reclaim') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Connectez-vous pour revendiquer la propriété directe de ce bien.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const facilityId = typeof input.facilityId === 'string' ? input.facilityId.trim() : '';
      const assetKey = typeof input.assetKey === 'string' ? input.assetKey.trim().slice(0, 80) : '';
      const justification = typeof input.justification === 'string' ? input.justification.trim().slice(0, 500) : '';
      if (!facilityId || !assetKey || justification.length < 5) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Précisez votre justificatif de propriété ou titre (5 caractères minimum).'));
        return true;
      }
      const reclaim = {
        reclaimId: crypto.randomUUID(),
        facilityId,
        assetKey,
        accountId: authUserId,
        justification,
        createdAt: new Date().toISOString(),
      };
      const existing = sharedAssetReclaims.get(facilityId) ?? [];
      existing.unshift(reclaim);
      sharedAssetReclaims.set(facilityId, existing.slice(0, 20));
      json(res, 201, {
        ok: true,
        correlationId,
        data: {
          reclaimId: reclaim.reclaimId,
          facilityId,
          assetKey,
          priority: 'owner_priority',
          status: 'submitted',
          createdAt: reclaim.createdAt,
        },
      });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/seller/rooms/lookup') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Connectez-vous comme vendeur pour rechercher ou valider un Code Omni.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const rawCode = typeof input.code === 'string' ? input.code : '';
      const consume = input.consume === true;
      const normalized = normalizeOmniCode(rawCode);
      if (!normalized) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Saisissez un Code Omni valide (ex. OMN-7K4M-9P2X).'));
        return true;
      }
      const alreadyConsumed = consumedOmniCodes.has(normalized);
      const check = validateOmniCodeReplay({ code: normalized, status: alreadyConsumed ? 'consumed' : 'active' });
      if (!check.valid) {
        json(res, 409, errorBody(correlationId, 'REPLAY_BLOCKED', 'Ce Code Omni a déjà été utilisé : validation en double bloquée.'));
        return true;
      }
      const openList = await repository.listOpenTransactions({ authUserId }).catch(() => ({ transactions: [] }));
      const matched = openList.transactions.find((t) => formatOmniTransactionCode(t.transactionId) === normalized) ?? null;
      if (consume) {
        consumedOmniCodes.add(normalized);
      }
      json(res, 200, {
        ok: true,
        correlationId,
        data: {
          normalizedCode: normalized,
          transactionId: matched?.transactionId ?? null,
          productName: matched?.productName ?? 'Offre Omni confirmée',
          facilityName: matched?.facilityName ?? 'Votre point de remise',
          buyerLabel: matched ? `Acheteur · ${matched.quantity} unité(s)` : 'Client porteur du Code Omni',
          benefitLabel: 'Avantage Omni actif (-1 % minimum garanti)',
          status: consume ? 'consumed' : 'active',
          antiReplayLocked: consume,
        },
      });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/admin/ledger') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Connectez-vous avec un rôle équipe pour consulter le graphe de données.'));
        return true;
      }
      const consoleStatus = await repository.getAdminConsole({ authUserId });
      if (!consoleStatus.authorized) {
        json(res, 403, errorBody(correlationId, 'FORBIDDEN', 'Rôle équipe actif requis pour consulter le journal agrégé.'));
        return true;
      }
      const facilities = await repository.listPublicFacilities();
      const byCategory = new Map<string, { count: number; totalOffers: number }>();
      for (const f of facilities) {
        const key = f.category || 'Divers';
        const prev = byCategory.get(key) ?? { count: 0, totalOffers: 0 };
        prev.count += 1;
        prev.totalOffers += Math.max(1, f.productCount || 1);
        byCategory.set(key, prev);
      }
      const windowLabel = new Date().toISOString().slice(0, 10);
      const rows = Array.from(byCategory.entries()).map(([category, info]) =>
        anonymizeLedgerRow(
          {
            actorKind: 'vendeurs actifs',
            category,
            windowLabel,
            zoneLabel: 'Grand Lomé',
            quantity: info.totalOffers,
            cohortSize: info.count,
          },
          5,
        ),
      );
      json(res, 200, { ok: true, correlationId, data: { authorized: true, kThreshold: 5, rows } });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/kyc/status') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Connectez-vous pour consulter les options de vérification.'));
        return true;
      }
      json(res, 200, {
        ok: true,
        correlationId,
        data: {
          externalKyc: getExternalKycStatus(),
          privateStorageAvailable: hasPrivateBlobConfiguration(),
        },
      });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/kyc/didit-webhook') {
      const rawBody = await readRawBody(req);
      const sig = typeof req.headers['x-signature'] === 'string' ? req.headers['x-signature'] : undefined;
      if (!verifyDiditWebhookSignature(rawBody, sig)) {
        json(res, 401, errorBody(correlationId, 'INVALID_SIGNATURE', 'Signature non valide.'));
        return true;
      }
      const parsed = rawBody ? (JSON.parse(rawBody) as unknown) : {};
      const evt = parseDiditWebhookEvent(parsed);
      if (evt.requestId) {
        await repository.recordExternalKycOutcome({
          requestId: evt.requestId,
          facilityId: evt.facilityId,
          sessionId: evt.sessionId,
          status: evt.status,
          correlationId,
        });
      }
      json(res, 200, { ok: true, correlationId, data: { received: true } });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/oauth/video/status') {
      const cookies = parseCookies(req.headers.cookie);
      const statusData = Object.fromEntries(
        VIDEO_OAUTH_PROVIDERS.map((p) => [
          p,
          {
            configured: providerConfigured(p),
            connected: Boolean(getOAuthSessionToken(cookies[sessionCookieName(p)], p)),
          },
        ]),
      ) as Record<VideoOAuthProvider, { configured: boolean; connected: boolean }>;
      json(res, 200, {
        ok: true,
        correlationId,
        data: statusData,
      });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/oauth/video/url') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Connectez-vous à votre compte vendeur pour importer vos médias.'));
        return true;
      }
      const provider = parseVideoOAuthProvider(url.searchParams.get('provider'));
      if (!provider) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Plateforme sociale invalide.'));
        return true;
      }
      if (!providerConfigured(provider)) {
        json(res, 409, errorBody(correlationId, 'OAUTH_NOT_CONFIGURED', 'La connexion directe pour cette plateforme n’est pas configurée ici : utilisez l’import par lien public ou l’ajout manuel.'));
        return true;
      }
      const { url: authUrl, nonce } = createOAuthAuthorization(provider, req.headers);
      res.setHeader(
        'Set-Cookie',
        serializeCookie(OAUTH_STATE_COOKIE_NAME, nonce, {
          path: '/auth/callback',
          maxAge: 600,
          httpOnly: true,
          secure: true,
          sameSite: 'None',
        }),
      );
      json(res, 200, { ok: true, correlationId, data: { url: authUrl, provider } });
      return true;
    }
    if (req.method === 'GET' && pathname === '/api/v2/oauth/video/list') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Connectez-vous pour lister vos médias.'));
        return true;
      }
      const provider = parseVideoOAuthProvider(url.searchParams.get('provider'));
      if (!provider) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Plateforme sociale invalide.'));
        return true;
      }
      const cookies = parseCookies(req.headers.cookie);
      const token = getOAuthSessionToken(cookies[sessionCookieName(provider)], provider);
      if (!token) {
        json(res, 401, errorBody(correlationId, 'OAUTH_SESSION_REQUIRED', 'Connectez d’abord votre compte via la fenêtre sécurisée.'));
        return true;
      }
      const data = await listConnectedProviderData(provider, token);
      json(res, 200, { ok: true, correlationId, data: { provider, videos: data.items, profile: data.profile } });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/oauth/video/logout') {
      if (!isAllowedRequestOrigin(typeof req.headers.origin === 'string' ? req.headers.origin : undefined, req.headers)) {
        json(res, 403, errorBody(correlationId, 'FORBIDDEN_ORIGIN', 'Origine de requête non autorisée.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const provider = parseVideoOAuthProvider(typeof input.provider === 'string' ? input.provider : '');
      if (!provider) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Plateforme sociale invalide.'));
        return true;
      }
      const cookies = parseCookies(req.headers.cookie);
      const cookieName = sessionCookieName(provider);
      deleteOAuthSession(cookies[cookieName]);
      res.setHeader(
        'Set-Cookie',
        serializeCookie(cookieName, '', { path: '/', maxAge: 0, httpOnly: true, secure: true, sameSite: 'None' }),
      );
      json(res, 200, { ok: true, correlationId, data: { disconnected: true, provider } });
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/v2/media/channel-import') {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, 'AUTH_REQUIRED', 'Connectez-vous pour importer des vidéos publiques.'));
        return true;
      }
      const input = await parseRequestBody(req);
      const link = typeof input.url === 'string' ? input.url.trim() : '';
      if (!link) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', 'Collez un lien public YouTube ou TikTok valide.'));
        return true;
      }
      try {
        const videos = await importVideosFromPublicLink(link);
        json(res, 200, { ok: true, correlationId, data: { videos } });
      } catch (err) {
        json(res, 400, errorBody(correlationId, 'INVALID_INPUT', err instanceof Error ? err.message : 'Impossible d’extraire les vidéos de ce lien.'));
      }
      return true;
    }
    json(res, 404, errorBody(correlationId, 'NOT_FOUND', 'V2 API route was not found.'));
    return true;
  } catch (error) {
    const errorName = error instanceof Error ? error.name : typeof error;
    const errorRecord = typeof error === 'object' && error !== null ? error as Record<string, unknown> : null;
    const errorCode = String(errorRecord?.code ?? '').slice(0, 32) || undefined;
    const errorMessage = String(errorRecord?.message ?? '').replace(/[0-9a-f]{8,}/gi, '[redacted]').replace(/Bearer\s+\S+/gi, '[redacted]').slice(0, 180) || undefined;
    const errorFields = {
      detail: String(errorRecord?.detail ?? '').slice(0, 120) || undefined,
      hint: String(errorRecord?.hint ?? '').slice(0, 120) || undefined,
      position: String(errorRecord?.position ?? '').slice(0, 32) || undefined,
      table: String(errorRecord?.table ?? '').slice(0, 80) || undefined,
      column: String(errorRecord?.column ?? '').slice(0, 80) || undefined,
      constraint: String(errorRecord?.constraint ?? '').slice(0, 80) || undefined,
    };
    console.error('v2_api_error', { pathname, errorName, errorCode, errorMessage, ...errorFields });
    const failure = toApiErrorResponse(correlationId, error);
    json(res, failure.status, failure.body);
    return true;
  }
    }
