import type { IncomingMessage, ServerResponse } from 'node:http';
import { getAuthUserId } from './auth-context';
import {
  acceptTransactionBySeller,
  advanceTransactionDelivery,
  bindFacilityToOrganization,
  createJoinRequestByCode,
  createOrganization,
  createOrganizationInvite,
  debitOrCreditOrganizationWallet,
  discoverAndCacheWebEntities,
  getBuyerAdPreference,
  getFacilityOrganizationBinding,
  getIntentProfile,
  getKycPair,
  getOrCreateTransactionMeta,
  getPqcStatusInfo,
  isTransactionChatAndContactUnlocked,
  listOrganizationsForAccount,
  listSellerReviewsForFacility,
  publishSellerReview,
  recordKycPair,
  revokeOrganizationMember,
  saveBuyerAdPreference,
  saveIntentProfile,
  selectTransactionPaymentMethod,
  type AdPreference,
  type DeliveryMilestone,
  type OrganizationRole,
  type PaymentMethodChoice,
} from './v25-store';

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buf.length;
    if (bytes > 512 * 1024) throw new Error('Payload trop volumineux.');
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {};
}

export async function handleV25Api(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  url: URL,
  correlationId: string,
): Promise<boolean> {
  if (!pathname.startsWith('/api/v2/v25/')) return false;

  const err = (status: number, code: string, message: string) => {
    sendJson(res, status, { ok: false, correlationId, error: { code, message } });
    return true;
  };

  try {
    // Public: PQC public key & algorithm metadata
    if (req.method === 'GET' && pathname === '/api/v2/v25/pqc-status') {
      sendJson(res, 200, { ok: true, correlationId, data: getPqcStatusInfo() });
      return true;
    }

    // Public: Universal Web entity discovery (secondary below Omni local entities)
    if (req.method === 'GET' && pathname === '/api/v2/v25/web-search') {
      const q = url.searchParams.get('q')?.trim() ?? '';
      if (q.length < 2) {
        sendJson(res, 200, { ok: true, correlationId, data: { entities: [], providerUsed: 'none', degraded: false } });
        return true;
      }
      const data = await discoverAndCacheWebEntities(q);
      sendJson(res, 200, { ok: true, correlationId, data });
      return true;
    }

    // Public: Reviews list for a seller facility
    if (req.method === 'GET' && pathname.startsWith('/api/v2/v25/reviews/')) {
      const facilityId = decodeURIComponent(pathname.slice('/api/v2/v25/reviews/'.length)).trim();
      if (!facilityId) return err(400, 'INVALID_INPUT', 'Identifiant du lieu manquant.');
      sendJson(res, 200, { ok: true, correlationId, data: listSellerReviewsForFacility(facilityId) });
      return true;
    }

    // Public: Organization binding badge for a facility pin
    if (req.method === 'GET' && pathname.startsWith('/api/v2/v25/facility-org/')) {
      const facilityId = decodeURIComponent(pathname.slice('/api/v2/v25/facility-org/'.length)).trim();
      sendJson(res, 200, { ok: true, correlationId, data: getFacilityOrganizationBinding(facilityId) });
      return true;
    }

    // All remaining /api/v2/v25/* routes require Bearer authentication
    const authUserId = await getAuthUserId(req.headers);
    if (!authUserId) {
      return err(401, 'AUTH_REQUIRED', 'Connectez-vous pour accéder à cette fonctionnalité.');
    }

    // ── Organizations / Isolated Workspaces ────────────────────────────────
    if (req.method === 'GET' && pathname === '/api/v2/v25/organizations') {
      sendJson(res, 200, { ok: true, correlationId, data: listOrganizationsForAccount(authUserId) });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/v2/v25/organizations') {
      const body = await readJsonBody(req);
      const name = typeof body.name === 'string' ? body.name : '';
      const description = typeof body.description === 'string' ? body.description : '';
      const created = createOrganization({ ownerAccountId: authUserId, name, description });
      sendJson(res, 201, { ok: true, correlationId, data: created });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/v2/v25/organizations/join-request') {
      const body = await readJsonBody(req);
      const orgCode = typeof body.orgCode === 'string' ? body.orgCode : '';
      const reqRecord = createJoinRequestByCode({ orgCode, requesterAccountId: authUserId });
      sendJson(res, 201, { ok: true, correlationId, data: reqRecord });
      return true;
    }

    const orgMatch = /^\/api\/v2\/v25\/organizations\/([^/]+)\/(invite|revoke|wallet|bind-facility)$/.exec(pathname);
    if (req.method === 'POST' && orgMatch) {
      const orgId = decodeURIComponent(orgMatch[1]);
      const action = orgMatch[2];
      const body = await readJsonBody(req);

      if (action === 'invite') {
        const email = typeof body.email === 'string' ? body.email : '';
        const targetRoleRaw = typeof body.targetRole === 'string' ? body.targetRole : 'catalogue_op';
        const allowed: Array<Exclude<OrganizationRole, 'owner'>> = ['admin', 'manager', 'qr_cashier', 'catalogue_op'];
        const targetRole = allowed.includes(targetRoleRaw as Exclude<OrganizationRole, 'owner'>)
          ? (targetRoleRaw as Exclude<OrganizationRole, 'owner'>)
          : 'catalogue_op';
        const invite = createOrganizationInvite({ orgId, actorAccountId: authUserId, email, targetRole });
        sendJson(res, 201, { ok: true, correlationId, data: invite });
        return true;
      }

      if (action === 'revoke') {
        const targetAccountId = typeof body.targetAccountId === 'string' ? body.targetAccountId : authUserId;
        const member = revokeOrganizationMember({ orgId, actorAccountId: authUserId, targetAccountId });
        sendJson(res, 200, { ok: true, correlationId, data: member });
        return true;
      }

      if (action === 'wallet') {
        const deltaMinor = Number(body.deltaMinor);
        const reason = typeof body.reason === 'string' ? body.reason : 'Mouvement portefeuille organisation';
        if (!Number.isFinite(deltaMinor)) return err(400, 'INVALID_INPUT', 'Montant invalide.');
        const resWallet = debitOrCreditOrganizationWallet({
          orgId,
          actorAccountId: authUserId,
          deltaMinor,
          reason,
          referenceId: typeof body.referenceId === 'string' ? body.referenceId : undefined,
        });
        sendJson(res, 200, { ok: true, correlationId, data: resWallet });
        return true;
      }

      if (action === 'bind-facility') {
        const facilityId = typeof body.facilityId === 'string' ? body.facilityId.trim() : '';
        if (!facilityId) return err(400, 'INVALID_INPUT', 'Identifiant du lieu manquant.');
        const binding = bindFacilityToOrganization({ facilityId, organizationId: orgId, actorAccountId: authUserId });
        sendJson(res, 200, { ok: true, correlationId, data: binding });
        return true;
      }
    }

    // ── Onboarding Intent Profile ──────────────────────────────────────────
    if (pathname === '/api/v2/v25/intent-profile') {
      if (req.method === 'GET') {
        sendJson(res, 200, { ok: true, correlationId, data: getIntentProfile(authUserId) });
        return true;
      }
      if (req.method === 'POST') {
        const body = await readJsonBody(req);
        const categories = Array.isArray(body.categories) ? body.categories.map(String) : [];
        const mode = body.mode === 'local' || body.mode === 'online' || body.mode === 'both' ? body.mode : 'both';
        const frequency =
          body.frequency === 'daily' || body.frequency === 'weekly' || body.frequency === 'occasional'
            ? body.frequency
            : 'weekly';
        const saved = saveIntentProfile({ accountId: authUserId, categories, mode, frequency });
        sendJson(res, 200, { ok: true, correlationId, data: saved });
        return true;
      }
    }

    // ── Buyer Pro+ Ad Preferences ──────────────────────────────────────────
    if (pathname === '/api/v2/v25/ad-preferences') {
      if (req.method === 'GET') {
        sendJson(res, 200, { ok: true, correlationId, data: getBuyerAdPreference(authUserId) });
        return true;
      }
      if (req.method === 'POST') {
        const body = await readJsonBody(req);
        const prefRaw = typeof body.adPreference === 'string' ? body.adPreference : 'standard';
        const adPreference: AdPreference =
          prefRaw === 'zero_ads' || prefRaw === 'targeted_ads' || prefRaw === 'standard' ? prefRaw : 'standard';
        const adCategories = Array.isArray(body.adCategories) ? body.adCategories.map(String) : [];
        const saved = saveBuyerAdPreference({ accountId: authUserId, adPreference, adCategories });
        sendJson(res, 200, { ok: true, correlationId, data: saved });
        return true;
      }
    }

    // ── KYC Double Capture Validation ──────────────────────────────────────
    if (pathname === '/api/v2/v25/kyc-pair') {
      if (req.method === 'GET') {
        sendJson(res, 200, { ok: true, correlationId, data: getKycPair(authUserId) });
        return true;
      }
      if (req.method === 'POST') {
        const body = await readJsonBody(req);
        const saved = recordKycPair({
          accountId: authUserId,
          idDocumentRef: typeof body.idDocumentRef === 'string' ? body.idDocumentRef : '',
          portraitSelfieRef: typeof body.portraitSelfieRef === 'string' ? body.portraitSelfieRef : '',
          facadeProofRef: typeof body.facadeProofRef === 'string' ? body.facadeProofRef : null,
        });
        sendJson(res, 200, { ok: true, correlationId, data: saved });
        return true;
      }
    }

    // ── Transaction Lock, SLA, Payment Choice, Delivery & PQC ──────────────
    const txnMatch = /^\/api\/v2\/v25\/transactions\/([^/]+)(?:\/(accept|payment|delivery|review))?$/.exec(pathname);
    if (txnMatch) {
      const transactionId = decodeURIComponent(txnMatch[1]);
      const action = txnMatch[2];
      if (req.method === 'GET' && !action) {
        const stateParam = url.searchParams.get('state') ?? 'intent_created';
        const meta = getOrCreateTransactionMeta(transactionId);
        const unlocked = isTransactionChatAndContactUnlocked(transactionId, stateParam);
        sendJson(res, 200, {
          ok: true,
          correlationId,
          data: { ...meta, chatUnlocked: unlocked, contactUnlocked: unlocked },
        });
        return true;
      }
      if (req.method === 'POST' && action === 'accept') {
        const meta = acceptTransactionBySeller({ transactionId, actorAccountId: authUserId });
        sendJson(res, 200, {
          ok: true,
          correlationId,
          data: { ...meta, chatUnlocked: true, contactUnlocked: true },
        });
        return true;
      }
      if (req.method === 'POST' && action === 'payment') {
        const body = await readJsonBody(req);
        const pm = body.paymentMethod as PaymentMethodChoice;
        if (pm !== 'cash' && pm !== 'mobile_money' && pm !== 'omni_wallet') {
          return err(400, 'INVALID_INPUT', 'Mode de paiement invalide.');
        }
        const meta = selectTransactionPaymentMethod({ transactionId, actorAccountId: authUserId, paymentMethod: pm });
        sendJson(res, 200, { ok: true, correlationId, data: meta });
        return true;
      }
      if (req.method === 'POST' && action === 'delivery') {
        const body = await readJsonBody(req);
        const ds = body.deliveryState as Exclude<DeliveryMilestone, 'none'>;
        if (ds !== 'in_progress' && ds !== 'delivered') {
          return err(400, 'INVALID_INPUT', 'Étape de livraison invalide.');
        }
        const meta = advanceTransactionDelivery({ transactionId, actorAccountId: authUserId, deliveryState: ds });
        sendJson(res, 200, { ok: true, correlationId, data: meta });
        return true;
      }
      if (req.method === 'POST' && action === 'review') {
        const body = await readJsonBody(req);
        const sellerFacilityId = typeof body.sellerFacilityId === 'string' ? body.sellerFacilityId.trim() : '';
        if (!sellerFacilityId) return err(400, 'INVALID_INPUT', 'Lieu vendeur manquant.');
        const rating = Number(body.rating);
        const comment = typeof body.comment === 'string' ? body.comment : '';
        const review = publishSellerReview({
          transactionId,
          sellerFacilityId,
          sellerEntityId: typeof body.sellerEntityId === 'string' ? body.sellerEntityId : null,
          buyerAccountId: authUserId,
          rating,
          comment,
        });
        sendJson(res, 201, { ok: true, correlationId, data: review });
        return true;
      }
    }

    return err(404, 'NOT_FOUND', 'Route V2.5 introuvable.');
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Erreur serveur V2.5.';
    return err(400, 'V25_ERROR', message);
  }
}
