// src/server/auth-context.ts
import { createRemoteJWKSet, jwtVerify } from "jose";
var keySet = null;
var DEFAULT_NEON_AUTH_JWKS_URL = "https://ep-plain-butterfly-amn21o8h.neonauth.c-5.us-east-1.aws.neon.tech/neondb/auth/.well-known/jwks.json";
function remoteKeys() {
  const url = (process.env.NEON_AUTH_JWKS_URL ?? DEFAULT_NEON_AUTH_JWKS_URL).trim();
  keySet ??= createRemoteJWKSet(new URL(url));
  return keySet;
}
function getBearerToken(headers) {
  const authorization = headers.authorization;
  if (!authorization?.startsWith("Bearer ")) return null;
  const token = authorization.slice("Bearer ".length).trim();
  return token || null;
}
async function getAuthUserId(headers) {
  const token = getBearerToken(headers);
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, remoteKeys());
    return typeof payload.sub === "string" && payload.sub.length > 0 ? payload.sub : null;
  } catch {
    return null;
  }
}

// src/server/routing-gate.ts
function routingGate(input) {
  const env = input.env ?? process.env;
  const override = env.ROUTING_ACCESS_MODE?.trim().toLowerCase();
  if (override === "never") return "none";
  if (override === "always") return env.ROUTING_REQUIRE_INTENT === "1" ? "intent" : "identity";
  if (override === "billed") {
    if (input.provider !== "mapbox") return "none";
    return env.ROUTING_REQUIRE_INTENT === "1" ? "intent" : "identity";
  }
  if (input.provider !== "mapbox") return "none";
  return env.ROUTING_REQUIRE_INTENT === "1" ? "intent" : "identity";
}

// src/server/auth-proxy.ts
import { handleAuthProxyRequest } from "@neondatabase/auth/server";
var AUTH_PROXY_PREFIX = "/api/v2/auth";
var AUTH_WEBHOOK_PATH = "/api/v2/auth/webhook";
var ALLOWED_AUTH_PATHS = /* @__PURE__ */ new Set([
  "get-session",
  "sign-in/email",
  "sign-up/email",
  "sign-out",
  "email-otp/send-verification-otp",
  "email-otp/verify-email",
  "token"
]);
var DEFAULT_UPSTREAM_AUTH_URL = "https://ep-plain-butterfly-amn21o8h.neonauth.c-5.us-east-1.aws.neon.tech/neondb/auth";
function upstreamAuthBaseUrl(env = process.env) {
  const raw = (env.NEON_AUTH_URL ?? env.VITE_NEON_AUTH_URL ?? DEFAULT_UPSTREAM_AUTH_URL).trim();
  return raw ? raw.replace(/\/$/, "") : null;
}
function authCookieSecret(env = process.env) {
  const raw = (env.NEON_AUTH_COOKIE_SECRET ?? "").trim();
  return raw.length >= 32 ? raw : void 0;
}
function isAuthProxyPath(pathname) {
  if (pathname === AUTH_WEBHOOK_PATH) return false;
  return pathname === AUTH_PROXY_PREFIX || pathname.startsWith(`${AUTH_PROXY_PREFIX}/`);
}
function authProxyEndpoint(pathname) {
  const rest = pathname.slice(AUTH_PROXY_PREFIX.length).replace(/^\/+/, "");
  return ALLOWED_AUTH_PATHS.has(rest) ? rest : null;
}
async function toWebRequest(req, url) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers.set(key, value);
    else if (Array.isArray(value)) headers.set(key, value.join(", "));
  }
  const method = req.method ?? "GET";
  const body = method === "GET" || method === "HEAD" ? void 0 : new Uint8Array(await readIncomingBody(req));
  return new Request(url.toString(), { method, headers, body });
}
async function readIncomingBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}
async function handleAuthProxy(req, res, pathname, url) {
  if (!isAuthProxyPath(pathname)) return false;
  const endpoint = authProxyEndpoint(pathname);
  if (!endpoint) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify({ error: "Unknown auth endpoint.", code: "AUTH_ENDPOINT_NOT_ALLOWED" }));
    return true;
  }
  const baseUrl2 = upstreamAuthBaseUrl();
  if (!baseUrl2) {
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify({ error: "Authentication is not configured.", code: "AUTH_NOT_CONFIGURED" }));
    return true;
  }
  let upstream;
  try {
    upstream = await handleAuthProxyRequest({
      request: await toWebRequest(req, url),
      path: endpoint,
      baseUrl: baseUrl2,
      // A secret is required by the type, but the vendor only uses it for the
      // optional session-data cache. A stable fallback keeps this stateless
      // without weakening the session cookie (which upstream sets, we only rewrite).
      cookieSecret: authCookieSecret() ?? "omni-auth-proxy-session-data-cache-fallback",
      sameSite: "lax"
    });
  } catch {
    res.statusCode = 502;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify({ error: "Authentication is temporarily unavailable.", code: "AUTH_UPSTREAM_UNAVAILABLE" }));
    return true;
  }
  res.statusCode = upstream.status;
  for (const header of ["content-type"]) {
    const value = upstream.headers.get(header);
    if (value) res.setHeader("Content-Type", value);
  }
  res.setHeader("Cache-Control", "no-store");
  const cookies = upstream.headers.getSetCookie();
  if (cookies.length > 0) res.setHeader("Set-Cookie", cookies);
  const payload = Buffer.from(await upstream.arrayBuffer());
  res.end(payload);
  return true;
}

// src/server/route-quota.ts
import { neon } from "@neondatabase/serverless";
var ROUTE_QUOTA = {
  perHour: 60,
  perDay: 500
};
var WINDOWS = [
  { reason: "QUOTA_HOURLY", interval: "1 hour", limit: ROUTE_QUOTA.perHour },
  { reason: "QUOTA_DAILY", interval: "24 hours", limit: ROUTE_QUOTA.perDay }
];
function routeQuotaSql() {
  const url = process.env.V2_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) return null;
  return neon(url);
}
async function recordRouteRequest(input) {
  const sql = input.sql === void 0 ? routeQuotaSql() : input.sql;
  if (!sql) return;
  await sql`insert into v2_route_requests (auth_user_id) values (${input.authUserId})`;
}
async function pruneRouteRequests(input = {}) {
  const sql = input.sql === void 0 ? routeQuotaSql() : input.sql;
  if (!sql) return;
  await sql`delete from v2_route_requests where occurred_at < now() - interval '48 hours'`;
}
async function routeQuotaExceeded(input) {
  const sql = input.sql === void 0 ? routeQuotaSql() : input.sql;
  if (!sql) return null;
  for (const window of WINDOWS) {
    const rows = await sql`
      select count(*)::int as used
      from v2_route_requests
      where auth_user_id = ${input.authUserId}
        and occurred_at > now() - ${window.interval}::interval
    `;
    const used = Number(rows[0]?.used ?? 0);
    if (used >= window.limit) return window.reason;
  }
  return null;
}

// src/server/web-push.ts
var MAX_PUSH_ATTEMPTS = 5;
function classifyPushOutcome(statusCode) {
  if (typeof statusCode !== "number") return "retry";
  if (statusCode >= 200 && statusCode < 300) return "delivered";
  if (statusCode === 404 || statusCode === 410) return "revoke";
  if (statusCode === 429 || statusCode >= 500) return "retry";
  return "exhausted";
}
function nextAttemptDelayMs(attemptCount) {
  return Math.min(30 * 6e4, 2 ** Math.max(0, attemptCount) * 3e4);
}
function pushMessageFor(payload, entity = {}) {
  const state = typeof payload.state === "string" ? payload.state : "";
  const kind = typeof payload.kind === "string" ? payload.kind : "";
  const from = typeof payload.from === "string" ? payload.from : "";
  const targetUrl = entity.entityType === "transaction" && entity.entityId ? `/?notifs=1&txn=${encodeURIComponent(entity.entityId)}` : entity.entityType === "availability_request" && entity.entityId ? `/?notifs=1&request=${encodeURIComponent(entity.entityId)}` : entity.entityType === "saved_search" && entity.entityId ? `/?notifs=1&search=${encodeURIComponent(entity.entityId)}` : "/?notifs=1";
  const kindMessages = {
    transaction_intent_created: {
      title: "Omni \xB7 intention d\u2019achat",
      body: "Un acheteur veut cet article. Ouvrez la transaction pour valider.",
      url: targetUrl
    },
    availability_request_created: {
      title: "Omni \xB7 nouvelle demande",
      body: "Une demande de disponibilit\xE9 vous attend.",
      url: targetUrl
    },
    availability_response_created: {
      title: "Omni \xB7 r\xE9ponse re\xE7ue",
      body: "Le vendeur a r\xE9pondu \xE0 votre demande de disponibilit\xE9.",
      url: targetUrl
    },
    // TXN-G7 (GAP-7) — l'expiration n'est plus silencieuse. Chaque partie reçoit
    // l'alerte qui la concerne, avec la même cible que la notification in-app.
    availability_request_expired: {
      title: "Omni \xB7 demande expir\xE9e",
      body: "Votre demande a expir\xE9 sans transaction. Rien n\u2019a \xE9t\xE9 d\xE9bit\xE9.",
      url: targetUrl
    },
    availability_response_lapsed: {
      title: "Omni \xB7 demande expir\xE9e",
      body: "Cette demande a expir\xE9 avant la transaction. Le stock r\xE9serv\xE9 a \xE9t\xE9 lib\xE9r\xE9.",
      url: targetUrl
    },
    // NR-10 — l'alerte d'une recherche sauvegardée. La cible est la RECHERCHE elle-même
    // (`entityId` porte la requête), jamais l'Inbox : le tap doit montrer l'offre qui correspond.
    saved_search_match: {
      title: "Omni \xB7 nouvelle offre",
      body: "Une offre correspond \xE0 votre alerte.",
      url: targetUrl
    }
  };
  if (kindMessages[kind]) return kindMessages[kind];
  const titles = {
    qr_verified: "Omni \xB7 transaction",
    payment_declared: "Omni \xB7 paiement",
    payment_confirmed: "Omni \xB7 paiement confirm\xE9",
    fulfilled: "Omni \xB7 remise",
    received: "Omni \xB7 r\xE9ception",
    rated: "Omni \xB7 avis",
    closed: "Omni \xB7 transaction termin\xE9e"
  };
  const bodies = {
    qr_verified: "Le vendeur a scann\xE9 votre QR. \xC0 vous de d\xE9clarer le paiement.",
    payment_declared: "L\u2019acheteur a d\xE9clar\xE9 le paiement. Confirmez-le pour continuer.",
    payment_confirmed: "Paiement confirm\xE9. La remise peut avoir lieu.",
    fulfilled: "La remise a \xE9t\xE9 confirm\xE9e. Confirmez la r\xE9ception.",
    received: "R\xE9ception confirm\xE9e. Laissez un avis pour cl\xF4turer.",
    rated: "Un avis a \xE9t\xE9 laiss\xE9 sur cette transaction.",
    closed: "La transaction est termin\xE9e."
  };
  return {
    title: titles[state] || "Omni",
    body: bodies[state] || (state ? `Nouvelle \xE9tape : ${state}.` : "Vous avez une nouvelle \xE9tape de transaction."),
    // Cible du tap : la Room de cette transaction quand on la connaît (NR-8), sinon
    // l'Inbox. Le service worker rouvre ou met au premier plan l'app, puis cette
    // query ouvre la bonne surface — jamais un rechargement nu.
    url: targetUrl
  };
}
async function deliverPendingPush(deps, options = {}) {
  const limit = options.limit ?? 25;
  const now = options.now ?? /* @__PURE__ */ new Date();
  const pending = await deps.listPending(limit);
  const summary = { delivered: 0, retried: 0, revoked: 0, exhausted: 0, scanned: pending.length };
  const deadEndpoints = [];
  for (const delivery of pending) {
    const message = pushMessageFor(delivery.payload, { entityType: delivery.entityType, entityId: delivery.entityId });
    const body = JSON.stringify(message);
    let anyDelivered = false;
    let sawRetry = false;
    let sawRevoke = false;
    let firstError = "";
    for (const target of delivery.targets) {
      let result;
      try {
        result = await deps.send(target, body);
      } catch (error) {
        result = { ok: false, statusCode: void 0, errorClass: error instanceof Error ? error.name : "SendError" };
      }
      const outcome = result.ok ? "delivered" : classifyPushOutcome(result.statusCode);
      const errorClass = result.errorClass || (result.statusCode ? `HTTP_${result.statusCode}` : "NO_STATUS");
      if (outcome === "delivered") anyDelivered = true;
      else if (outcome === "revoke") {
        sawRevoke = true;
        deadEndpoints.push(target.endpoint);
      } else if (outcome === "retry") sawRetry = true;
      if (outcome !== "delivered" && !firstError) firstError = errorClass;
    }
    if (anyDelivered) {
      await deps.markDelivered(delivery.deliveryId, `web-push:${delivery.deliveryId}`);
      summary.delivered += 1;
    } else if (sawRetry && delivery.attemptCount + 1 < MAX_PUSH_ATTEMPTS) {
      const nextAttemptAt = new Date(now.getTime() + nextAttemptDelayMs(delivery.attemptCount + 1));
      await deps.markRetry(delivery.deliveryId, delivery.attemptCount + 1, nextAttemptAt, firstError || "NETWORK");
      summary.retried += 1;
    } else if (sawRevoke) {
      await deps.markExhausted(delivery.deliveryId, "ENDPOINT_GONE");
      summary.revoked += 1;
    } else {
      await deps.markExhausted(delivery.deliveryId, firstError || "EXHAUSTED");
      summary.exhausted += 1;
    }
  }
  if (deadEndpoints.length > 0) await deps.revokeEndpoints(deadEndpoints);
  return summary;
}

// src/server/web-push-provider.ts
import webpush from "web-push";
function vapidConfig(env = process.env) {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: env.VAPID_SUBJECT?.trim() || "mailto:hello@omni.tg" };
}
function isWebPushConfigured(env = process.env) {
  return vapidConfig(env) !== null;
}
async function sendWebPush(config, target, payload) {
  webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
  try {
    const response = await webpush.sendNotification(
      { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
      payload,
      { TTL: 60 * 60 * 24 }
    );
    return { ok: true, statusCode: response.statusCode };
  } catch (error) {
    const statusCode = error.statusCode;
    return { ok: false, statusCode, errorClass: error instanceof Error ? error.name : "WebPushError" };
  }
}

// src/server/trunk-repository.ts
import { neon as neon2 } from "@neondatabase/serverless";
import { createHash, randomBytes } from "node:crypto";

// src/domain/pricing.ts
var OMNI_BASE_CURRENCY = "USD";
var OMNI_PLAN_PRICES_USD_MINOR = {
  sellerPro: 1e3,
  // $10.00 /mois
  buyerPro: 500
  // $5.00 /mois
};
var OMNI_SLOT_PRICE_USD_MINOR = 200;
var SELLER_BONUS_USD_MINOR = 2e3;
var LOCAL_RATE_PER_USD_MINOR = {
  XOF: 500
  // 1 USD = 500 XOF
};
var OMNI_DEFAULT_LOCAL_CURRENCY = "XOF";
function convertUsdMinorToLocal(usdMinor, currency) {
  const rate = LOCAL_RATE_PER_USD_MINOR[String(currency).toUpperCase()];
  if (!rate || usdMinor <= 0) return usdMinor;
  return Math.round(usdMinor * rate);
}
var BULK_PACKS = [
  { id: "starter", credits: 10, priceMinor: 5e4, billingCurrency: "XOF" },
  // 500  F  → 10 crédits
  { id: "growth", credits: 30, priceMinor: 12e4, billingCurrency: "XOF" },
  // 1 200 F → 30 crédits
  { id: "scale", credits: 100, priceMinor: 35e4, billingCurrency: "XOF" }
  // 3 500 F → 100 crédits
];
function bulkPackById(id) {
  return BULK_PACKS.find((p) => p.id === id);
}

// src/domain/text-fold.ts
var ACCENT_FOLD_FROM = "\xE0\xE2\xE4\xE1\xE3\xE5\xE7\xE8\xE9\xEA\xEB\xEC\xED\xEE\xEF\xF1\xF2\xF3\xF4\xF5\xF6\xF9\xFA\xFB\xFC\xFD\xFF\xC0\xC2\xC4\xC1\xC3\xC5\xC7\xC8\xC9\xCA\xCB\xCC\xCD\xCE\xCF\xD1\xD2\xD3\xD4\xD5\xD6\xD9\xDA\xDB\xDC\xDD";
var ACCENT_FOLD_TO = "aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUY";
function foldAccents(input) {
  let out = "";
  for (const ch of input.toLowerCase()) {
    const i = ACCENT_FOLD_FROM.indexOf(ch);
    out += i >= 0 ? ACCENT_FOLD_TO[i] : ch;
  }
  return out;
}

// src/trunk/facility-identity.ts
var SHADOW_PROXIMITY_METERS = 250;
function foldPlaceName(input) {
  const folded = foldAccents(String(input ?? ""));
  return folded.replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}
function distanceMeters(a, b) {
  const R = 6371e3;
  const dLat = (b.latitude - a.latitude) * Math.PI / 180;
  const dLon = (b.longitude - a.longitude) * Math.PI / 180;
  const lat1 = a.latitude * Math.PI / 180;
  const lat2 = b.latitude * Math.PI / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
function findShadowedPlace(candidates, target) {
  const wanted = foldPlaceName(target.name);
  if (!wanted) return null;
  let best = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    if (foldPlaceName(candidate.name) !== wanted) continue;
    const d = distanceMeters(target, candidate);
    if (d <= SHADOW_PROXIMITY_METERS && d < bestDistance) {
      best = candidate;
      bestDistance = d;
    }
  }
  return best;
}
function shadowRefusalMessage(placeName) {
  return `\xAB ${placeName} \xBB existe d\xE9j\xE0 sur la carte \xE0 cet endroit. Ce n'est pas une cr\xE9ation : c'est une revendication. Ouvrez la fiche du lieu et revendiquez-le (preuve de contr\xF4le, arbitrage op\xE9rateur).`;
}
function slotStanding(slots) {
  const live = slots.filter((s) => s.status !== "revoked");
  const free = live.filter((s) => s.source === "free");
  const paid = live.filter((s) => s.source === "wallet" || s.source === "workspace");
  const freeUsed = free.filter((s) => s.status === "assigned").length;
  const freeAvailable = free.filter((s) => s.status === "available").length;
  const paidUsed = paid.filter((s) => s.status === "assigned").length;
  const paidAvailable = paid.filter((s) => s.status === "available").length;
  const canCreate = freeAvailable > 0 || paidAvailable > 0;
  return {
    freeTotal: free.length,
    freeUsed,
    freeAvailable,
    paidTotal: paid.length,
    paidUsed,
    paidAvailable,
    canCreate,
    needsPaidSlot: !canCreate
  };
}

// src/domain/invariants.ts
var FREE_OFFER_LIMIT = 20;
var CONFIRMED_SALES_THRESHOLD = 3;
var INDIVIDUAL_CONFIRMED_SALES_THRESHOLD = 1;

// src/server/evidence-contract.ts
import { head } from "@vercel/blob";
var CLAIM_EVIDENCE_MAX_BYTES = 10 * 1024 * 1024;
var CLAIM_EVIDENCE_MAX_ITEMS = 12;
var CLAIM_EVIDENCE_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
var REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var EVIDENCE_KINDS = /* @__PURE__ */ new Set(["identity", "company", "facility", "product", "service", "location"]);
var FieldPilotPolicyError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "FieldPilotPolicyError";
  }
};
var EvidenceStoragePolicyError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "EvidenceStoragePolicyError";
  }
};
function providerPathFromInternalKey(objectKey) {
  if (!objectKey.startsWith("private://omni/")) throw new FieldPilotPolicyError("Private evidence reference is invalid.");
  const providerPath = objectKey.slice("private://omni/".length);
  if (!providerPath || providerPath.includes("..") || providerPath.includes("\\") || /\s/.test(providerPath)) throw new FieldPilotPolicyError("Private evidence reference is invalid.");
  return providerPath;
}
function assertBoundObjectPath(requestId, evidence) {
  if (!REQUEST_ID_PATTERN.test(requestId) || !EVIDENCE_KINDS.has(evidence.evidenceKind)) throw new FieldPilotPolicyError("The claim or evidence category is invalid.");
  const providerPath = providerPathFromInternalKey(evidence.objectKey);
  const prefix = `claims/${requestId}/${evidence.evidenceKind}/`;
  if (!providerPath.startsWith(prefix) || providerPath.slice(prefix.length).length < 1 || providerPath.slice(prefix.length).includes("/")) throw new FieldPilotPolicyError("Evidence belongs to a different claim or category.");
  return providerPath;
}
function hasPrivateBlobConfiguration() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
}
async function verifyPrivateEvidenceObjects(requestId, evidence) {
  if (!hasPrivateBlobConfiguration()) throw new EvidenceStoragePolicyError("Private evidence storage is not configured; the claim remains a resumable draft.");
  if (evidence.length < 1 || evidence.length > CLAIM_EVIDENCE_MAX_ITEMS) throw new FieldPilotPolicyError("Provide one to twelve private evidence objects.");
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  if (!token) throw new EvidenceStoragePolicyError("Private evidence storage is not configured; no verification token is available.");
  const verified = await Promise.all(evidence.map(async (item) => {
    const providerPath = assertBoundObjectPath(requestId, item);
    let metadata;
    try {
      metadata = await head(providerPath, { token });
    } catch {
      throw new FieldPilotPolicyError("One or more private evidence objects are missing or inaccessible.");
    }
    if (!CLAIM_EVIDENCE_CONTENT_TYPES.includes(metadata.contentType) || metadata.size < 1 || metadata.size > CLAIM_EVIDENCE_MAX_BYTES || metadata.pathname !== providerPath) throw new FieldPilotPolicyError("One or more evidence objects have an unsupported type, size or path.");
    return { ...item, objectKey: `private://omni/${metadata.pathname}` };
  }));
  return verified;
}

// src/server/fedapay-adapter.ts
import { WebhookSignature } from "fedapay";
var FedaPayConfigurationError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "FedaPayConfigurationError";
  }
};
var FedaPayProviderError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "FedaPayProviderError";
  }
};
function environment() {
  const value = process.env.FEDAPAY_ENV?.trim().toLowerCase();
  if (value !== "sandbox" && value !== "live") {
    throw new FedaPayConfigurationError("FEDAPAY_ENV must be explicitly set to sandbox or live.");
  }
  return value;
}
function selectedSecretKey() {
  const env = environment();
  const name = env === "sandbox" ? "FEDAPAY_SANDBOX_SECRET_KEY" : "FEDAPAY_SECRET_KEY";
  const value = process.env[name]?.trim();
  if (!value) throw new FedaPayConfigurationError(`FedaPay ${env} recharge is not configured.`);
  return value;
}
function selectedWebhookSecret() {
  const env = environment();
  const name = env === "sandbox" ? "FEDAPAY_SANDBOX_WEBHOOK_SECRET" : "FEDAPAY_WEBHOOK_SECRET";
  const value = process.env[name]?.trim();
  if (!value) throw new FedaPayConfigurationError(`FedaPay ${env} webhook is not configured.`);
  return value;
}
function baseUrl() {
  return environment() === "sandbox" ? "https://sandbox-api.fedapay.com/v1" : "https://api.fedapay.com/v1";
}
function normalizeStatus(value) {
  const status = String(value ?? "").toLowerCase();
  if (status === "approved" || status === "transferred") return "approved";
  if (status === "canceled" || status === "cancelled" || status === "expired") return "canceled";
  if (status === "declined" || status === "failed") return "declined";
  return "pending";
}
async function requestProvider(path, init) {
  const response = await fetch(`${baseUrl()}${path}`, {
    ...init,
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      authorization: `Bearer ${selectedSecretKey()}`,
      ...init.headers ?? {}
    }
  });
  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new FedaPayProviderError("FedaPay returned an invalid response.");
    }
  }
  if (!response.ok) {
    throw new FedaPayProviderError("FedaPay rejected the recharge request.");
  }
  return payload;
}
function transactionPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return {};
  const root = payload;
  const nested = root["v1/transaction"];
  return nested && typeof nested === "object" && !Array.isArray(nested) ? nested : root;
}
function isFedaPayConfigured() {
  try {
    environment();
    selectedSecretKey();
    selectedWebhookSecret();
    return true;
  } catch {
    return false;
  }
}
async function createFedaPayCheckout(input) {
  if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
    throw new FedaPayConfigurationError("Recharge amount must be a positive integer in minor units.");
  }
  if (input.currency.toUpperCase() !== "XOF") {
    throw new FedaPayConfigurationError("FedaPay recharge currently supports XOF only.");
  }
  const created = await requestProvider("/transactions", {
    method: "POST",
    body: JSON.stringify({
      description: input.description.slice(0, 180),
      amount: Math.round(input.amountMinor / 100),
      currency: { iso: input.currency.toUpperCase() },
      callback_url: input.callbackUrl,
      custom_metadata: { omni_recharge_id: input.rechargeId },
      customer: {
        email: input.customer.email ?? void 0,
        firstname: input.customer.firstName ?? "Omni",
        lastname: input.customer.lastName ?? "User"
      }
    })
  });
  const transaction = transactionPayload(created);
  const transactionId = String(transaction.id ?? transaction.reference ?? "");
  if (!transactionId) throw new FedaPayProviderError("FedaPay did not return a transaction identifier.");
  const token = await requestProvider(`/transactions/${encodeURIComponent(transactionId)}/token`, {
    method: "POST",
    body: "{}"
  });
  const tokenPayload = token && typeof token === "object" && !Array.isArray(token) ? token : {};
  const checkoutUrl = String(tokenPayload.url ?? "");
  if (!checkoutUrl) throw new FedaPayProviderError("FedaPay did not return a checkout URL.");
  return { transactionId, checkoutUrl, status: normalizeStatus(transaction.status) };
}
async function fetchFedaPayTransaction(transactionId) {
  const payload = await requestProvider(`/transactions/${encodeURIComponent(transactionId)}`, { method: "GET" });
  const transaction = transactionPayload(payload);
  const currency = transaction.currency;
  const currencyIso = typeof currency === "string" ? currency : currency && typeof currency === "object" && !Array.isArray(currency) ? String(currency.iso ?? "") : null;
  const metadata = transaction.custom_metadata;
  const metadataObject = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata : {};
  return {
    transactionId,
    status: normalizeStatus(transaction.status),
    amountMinor: Math.round(Number(transaction.amount ?? 0) * 100),
    currency: currencyIso ? currencyIso.toUpperCase() : null,
    omniRechargeId: metadataObject.omni_recharge_id ? String(metadataObject.omni_recharge_id) : metadataObject.deposit_id ? String(metadataObject.deposit_id) : null
  };
}
function verifyFedaPayWebhookSignature(rawBody, signature) {
  if (!signature) return false;
  try {
    return WebhookSignature.verifyHeader(rawBody, signature, selectedWebhookSecret(), 300);
  } catch {
    return false;
  }
}

// src/trunk/transaction-time.ts
function resolveQrTtlMinutes(requested) {
  return Number.isInteger(requested) && requested > 0 && requested <= 60 ? requested : 10;
}
function qrExpiryFrom(issuedAtIso, ttlMinutes) {
  return new Date(new Date(issuedAtIso).getTime() + ttlMinutes * 60 * 1e3).toISOString();
}

// src/trunk/offer-uniqueness.ts
var UNIQUENESS_CAPACITIES = Object.freeze({
  renouvelable: Number.POSITIVE_INFINITY,
  piece_unique: 1
});
function isSinglePiece(kind) {
  return kind === "piece_unique";
}
function normalizeStockForUniqueness(stockLoueOmni, kind) {
  if (kind === "piece_unique") return 1;
  return stockLoueOmni;
}
function uniquenessStockRejection(stockLoueOmni, kind) {
  if (kind !== "piece_unique") return null;
  if (stockLoueOmni === 0 || stockLoueOmni === 1) return null;
  return "Une pi\xE8ce unique ne se d\xE9clare pas en plusieurs exemplaires : c\u2019est une pr\xE9sence, pas un stock. Indiquez 1 (pr\xE9sente) ou 0 (retir\xE9e).";
}
function isReservable(input) {
  if (isSinglePiece(input.uniquenessKind)) {
    return input.quantityAllocated >= 1 && input.quantityReserved < 1;
  }
  return Math.max(0, input.quantityAllocated - input.quantityReserved) > 0;
}

// src/trunk/offer-existence.ts
var EXISTENCE_LEVELS = [
  { label: "Pr\xE9sente", hint: "sur la carte, pas encore g\xE9r\xE9e" },
  { label: "Revendiqu\xE9e", hint: "une entit\xE9 en a pris la responsabilit\xE9" },
  { label: "Offre publi\xE9e", hint: "le vendeur a publi\xE9 une offre" },
  { label: "Disponibilit\xE9 vivante", hint: "confirm\xE9e r\xE9cemment" },
  { label: "Transactable", hint: "transaction Omni possible maintenant" }
];
var LEVELS = EXISTENCE_LEVELS;
var INTEGRITY_CHECKS = ["visuel", "prix", "description", "doublon"];
function isExpired(value, now) {
  if (value === null || value === void 0) return false;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  return date.getTime() <= now.getTime();
}
function computeExistenceLevel(input) {
  const published = input.publicationState === "published";
  if (!published) return input.hasEntity ? 1 : 0;
  const liveAvailability = (input.availabilityState === "en_stock" || input.availabilityState === "verifie") && !isExpired(input.availabilityExpiresAt, input.now ?? /* @__PURE__ */ new Date());
  if (!liveAvailability) return 2;
  return isReservable({
    uniquenessKind: input.uniquenessKind,
    quantityAllocated: input.quantityAllocated,
    quantityReserved: input.quantityReserved
  }) ? 4 : 3;
}
function existenceFor(input) {
  const level = computeExistenceLevel(input);
  return { level, label: LEVELS[level].label, hint: LEVELS[level].hint };
}
function hasMedia(media) {
  if (media === null || media === void 0) return false;
  if (Array.isArray(media)) return media.length > 0;
  if (typeof media === "string") {
    const trimmed = media.trim();
    return trimmed !== "" && trimmed !== "[]" && trimmed !== "null";
  }
  return false;
}
function normalizeProductMedia(raw) {
  let parsed = raw;
  if (typeof parsed === "string") {
    const trimmed = parsed.trim();
    if (trimmed === "" || trimmed === "null") return [];
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.map((item) => {
    if (!item || typeof item !== "object") return null;
    const record = item;
    const url = typeof record.url === "string" ? record.url.trim() : "";
    if (!url || !/^https:\/\//i.test(url) || url.length > 500) return null;
    return { url, kind: "image" };
  }).filter((item) => item !== null).slice(0, 4);
}
function computeIntegrity(input) {
  const results = {
    visuel: hasMedia(input.media),
    prix: input.priceMinor > 0,
    description: (input.description ?? "").trim().length >= 10,
    doublon: !input.duplicate
  };
  const failed = INTEGRITY_CHECKS.filter((check) => !results[check]);
  const passed = INTEGRITY_CHECKS.length - failed.length;
  const state = failed.length === 0 ? "ok" : passed >= 2 ? "partielle" : "insuffisante";
  return { state, passed, total: INTEGRITY_CHECKS.length, failed };
}
function computeReputation(count, scoreSum) {
  if (count <= 0 || scoreSum === null) return { count: 0, score: null };
  return { count, score: Math.round(scoreSum / count * 10) / 10 };
}

// src/trunk/offer-price.ts
function isNegotiable(priceKind) {
  return priceKind === "negociable";
}
function canProposePrice(priceKind) {
  return isNegotiable(priceKind);
}
function proposedPriceRejection(input) {
  if (input.proposedMinor === null) return null;
  if (!Number.isInteger(input.proposedMinor) || input.proposedMinor < 0) {
    return "Le prix propos\xE9 doit \xEAtre un montant positif.";
  }
  if (!canProposePrice(input.priceKind)) {
    return "Cette offre est \xE0 prix fixe : le prix affich\xE9 est le prix.";
  }
  if (input.proposedMinor > input.listedMinor) {
    return "N\xE9gocier, c\u2019est chercher un prix plus bas : votre proposition d\xE9passe le prix affich\xE9.";
  }
  return null;
}

// src/trunk/offer-freshness.ts
var FRESHNESS_STALE_WINDOW_MS = 4 * 60 * 60 * 1e3;
var ACTIVE_STATES = /* @__PURE__ */ new Set(["en_stock", "verifie"]);
function computeOfferFreshness(availabilityState, availabilityExpiresAt, now) {
  const expiresAtMs = availabilityExpiresAt === null || availabilityExpiresAt === void 0 ? null : new Date(availabilityExpiresAt).getTime();
  const hasExpiry = expiresAtMs !== null && Number.isFinite(expiresAtMs);
  const hasState = availabilityState !== null && availabilityState !== void 0;
  const state = hasState ? String(availabilityState) : null;
  const inactive = hasState && !ACTIVE_STATES.has(availabilityState);
  if (inactive || hasExpiry && now >= expiresAtMs) {
    return { level: "expired", expiresAtMs: hasExpiry ? expiresAtMs : null, state };
  }
  if (hasExpiry && now >= expiresAtMs - FRESHNESS_STALE_WINDOW_MS) {
    return { level: "stale", expiresAtMs, state };
  }
  return { level: "fresh", expiresAtMs: hasExpiry ? expiresAtMs : null, state };
}

// src/trunk/auto-response.ts
function decideAutoResponse(facts) {
  if (!facts.autoEnabled) {
    return { kind: "defer", reason: "not-enabled", detail: "La r\xE9ponse automatique n\u2019est pas activ\xE9e pour cette offre." };
  }
  if (!facts.proAlive) {
    return { kind: "defer", reason: "not-pro", detail: "La r\xE9ponse automatique demande un plan Pro vivant." };
  }
  const freshness = computeOfferFreshness(facts.availabilityState, facts.availabilityExpiresAt, facts.now);
  if (freshness.level !== "fresh") {
    return {
      kind: "defer",
      reason: "not-fresh",
      detail: freshness.level === "expired" ? "Le stock Omni n\u2019est plus frais : le vendeur doit re-confirmer." : "Le stock Omni vieillit : le vendeur doit re-confirmer."
    };
  }
  if (facts.requestedQuantity < 1 || facts.availableStock < facts.requestedQuantity) {
    return {
      kind: "defer",
      reason: "insufficient-stock",
      detail: `Le stock Omni (${Math.max(0, facts.availableStock)}) ne couvre pas la quantit\xE9 demand\xE9e (${facts.requestedQuantity}).`
    };
  }
  if (facts.proposedPriceMinor !== null) {
    return {
      kind: "defer",
      reason: "negotiation-open",
      detail: "L\u2019acheteur propose un prix : la n\xE9gociation revient au vendeur."
    };
  }
  return {
    kind: "respond",
    status: "available",
    quantityAvailable: facts.requestedQuantity,
    priceMinor: facts.listedPriceMinor,
    freshnessLevel: "fresh"
  };
}

// src/domain/phone.ts
function normalizeTogoPhone(input) {
  const digits = (input ?? "").replace(/[^\d+]/g, "").replace(/^\+/, "");
  if (!/^\d+$/.test(digits)) return null;
  if (/^228\d{8}$/.test(digits)) return `+${digits}`;
  if (/^\d{8}$/.test(digits)) return `+228${digits}`;
  return null;
}

// src/domain/entity-media.ts
var ENTITY_ARCHETYPES = [
  "entreprise",
  "informel",
  "independant",
  "particulier"
];
var WEEKDAY_ORDER = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
function defaultOpeningHours() {
  return {
    mode: "weekly",
    days: {
      mon: { open: true, start: "08:00", end: "18:00" },
      tue: { open: true, start: "08:00", end: "18:00" },
      wed: { open: true, start: "08:00", end: "18:00" },
      thu: { open: true, start: "08:00", end: "18:00" },
      fri: { open: true, start: "08:00", end: "18:00" },
      sat: { open: true, start: "09:00", end: "16:00" },
      sun: { open: false, start: "09:00", end: "13:00" }
    },
    note: null
  };
}
function sanitizeExternalUrl(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (!parsed.hostname || parsed.hostname.includes(" ")) return null;
  return parsed.toString();
}
function parseVideoEmbed(rawUrl) {
  const canonicalUrl = sanitizeExternalUrl(rawUrl);
  if (!canonicalUrl) return null;
  let parsed;
  try {
    parsed = new URL(canonicalUrl);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
  const path = parsed.pathname;
  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const watchId = parsed.searchParams.get("v");
    if (watchId && /^[a-zA-Z0-9_-]{6,20}$/.test(watchId)) {
      return {
        provider: "youtube",
        embedUrl: `https://www.youtube-nocookie.com/embed/${watchId}`,
        canonicalUrl
      };
    }
    const shortsMatch = path.match(/^\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{6,20})/);
    if (shortsMatch) {
      return {
        provider: "youtube",
        embedUrl: `https://www.youtube-nocookie.com/embed/${shortsMatch[1]}`,
        canonicalUrl
      };
    }
    return null;
  }
  if (host === "youtu.be") {
    const idMatch = path.match(/^\/([a-zA-Z0-9_-]{6,20})/);
    if (idMatch) {
      return {
        provider: "youtube",
        embedUrl: `https://www.youtube-nocookie.com/embed/${idMatch[1]}`,
        canonicalUrl
      };
    }
    return null;
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const vimeoMatch = path.match(/^\/(?:video\/)?(\d{5,15})/);
    if (vimeoMatch) {
      return {
        provider: "vimeo",
        embedUrl: `https://player.vimeo.com/video/${vimeoMatch[1]}`,
        canonicalUrl
      };
    }
    return null;
  }
  if (host === "tiktok.com") {
    const ttMatch = path.match(/\/video\/(\d{6,25})/);
    if (ttMatch) {
      return {
        provider: "tiktok",
        embedUrl: `https://www.tiktok.com/embed/v2/${ttMatch[1]}`,
        canonicalUrl
      };
    }
    return null;
  }
  if (host === "instagram.com") {
    const igMatch = path.match(/^\/(p|reel|tv)\/([a-zA-Z0-9_-]{5,30})/);
    if (igMatch) {
      return {
        provider: "instagram",
        embedUrl: `https://www.instagram.com/${igMatch[1]}/${igMatch[2]}/embed`,
        canonicalUrl
      };
    }
    return null;
  }
  if (host === "facebook.com" || host === "web.facebook.com" || host === "fb.watch") {
    const isFbVideo = host === "fb.watch" || /\/(?:videos|reel|watch)\b/i.test(path) || /\/share\/(?:r|v)\//i.test(path) || Boolean(parsed.searchParams.get("v"));
    if (isFbVideo && path.length > 1) {
      return {
        provider: "facebook",
        embedUrl: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(canonicalUrl)}&show_text=false`,
        canonicalUrl
      };
    }
    return null;
  }
  if (host === "linkedin.com") {
    const urnMatch = canonicalUrl.match(/(urn:li:(?:activity|ugcPost|share):\d{8,25})/);
    if (urnMatch) {
      return {
        provider: "linkedin",
        embedUrl: `https://www.linkedin.com/embed/feed/update/${urnMatch[1]}`,
        canonicalUrl
      };
    }
    const postIdMatch = path.match(/\/posts\/[^/]+-(?:activity|ugcPost)-(\d{8,25})/);
    if (postIdMatch) {
      return {
        provider: "linkedin",
        embedUrl: `https://www.linkedin.com/embed/feed/update/urn:li:activity:${postIdMatch[1]}`,
        canonicalUrl
      };
    }
    return null;
  }
  return null;
}
function normalizeEntityMedia(raw, maxItems = 12) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (out.length >= maxItems) break;
    if (!item || typeof item !== "object") continue;
    const record = item;
    const kind = record.kind === "video_embed" ? "video_embed" : record.kind === "image" ? "image" : null;
    if (!kind) continue;
    const caption = typeof record.caption === "string" && record.caption.trim() ? record.caption.trim().slice(0, 140) : null;
    const alt = typeof record.alt === "string" && record.alt.trim() ? record.alt.trim().slice(0, 140) : null;
    if (kind === "image") {
      const url = sanitizeExternalUrl(record.url);
      if (!url) continue;
      out.push({ kind: "image", url, caption, alt });
    } else {
      const parsed = parseVideoEmbed(record.url);
      if (!parsed) continue;
      out.push({
        kind: "video_embed",
        url: parsed.canonicalUrl,
        provider: parsed.provider,
        embedUrl: parsed.embedUrl,
        caption,
        alt
      });
    }
  }
  return out;
}
function normalizeSocialLinks(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const record = raw;
  const out = {};
  ["website", "instagram", "facebook", "tiktok", "youtube", "linkedin"].forEach((key) => {
    const clean = sanitizeExternalUrl(record[key]);
    if (clean) out[key] = clean;
  });
  return out;
}
var TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
function normalizeOpeningHours(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw;
  const mode = record.mode === "always_open" || record.mode === "by_appointment" || record.mode === "weekly" ? record.mode : null;
  if (!mode) return null;
  const base = defaultOpeningHours();
  const rawDays = record.days && typeof record.days === "object" && !Array.isArray(record.days) ? record.days : {};
  const days = { ...base.days };
  for (const key of WEEKDAY_ORDER) {
    const entry = rawDays[key];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const e = entry;
    const open = e.open === true;
    const start = typeof e.start === "string" && TIME_PATTERN.test(e.start) ? e.start : base.days[key].start;
    const end = typeof e.end === "string" && TIME_PATTERN.test(e.end) ? e.end : base.days[key].end;
    days[key] = { open, start, end };
  }
  const note = typeof record.note === "string" && record.note.trim() ? record.note.trim().slice(0, 180) : null;
  return { mode, days, note };
}
function normalizeEntityArchetype(raw) {
  if (typeof raw !== "string") return null;
  return ENTITY_ARCHETYPES.includes(raw) ? raw : null;
}

// src/server/routing-adapter.ts
var PILOT_ZONE_BOUNDS = { west: 1, south: 5.85, east: 2.45, north: 6.5 };
var RoutingOutOfZoneError = class extends Error {
  constructor() {
    super("This facility is outside the Omni pilot zone, so a road itinerary is not offered.");
    this.name = "RoutingOutOfZoneError";
  }
};
var RoutingConfigurationError = class extends Error {
  constructor() {
    super("Routing provider is not configured.");
    this.name = "RoutingConfigurationError";
  }
};
var RoutingProviderError = class extends Error {
  /** Why the provider failed, kept so the caller can tell an operator problem
   * (bad token) from a transient one (outage) instead of flattening both into
   * one message the buyer cannot act on. */
  causeKind;
  providerStatus;
  constructor(message, causeKind = "server", providerStatus = null) {
    super(message);
    this.name = "RoutingProviderError";
    this.causeKind = causeKind;
    this.providerStatus = providerStatus;
  }
};
function isInsidePilotZone(point) {
  return Number.isFinite(point.latitude) && Number.isFinite(point.longitude) && point.longitude >= PILOT_ZONE_BOUNDS.west && point.longitude <= PILOT_ZONE_BOUNDS.east && point.latitude >= PILOT_ZONE_BOUNDS.south && point.latitude <= PILOT_ZONE_BOUNDS.north;
}
function activeRoutingProvider() {
  if (process.env.MAPBOX_ACCESS_TOKEN?.trim()) return "mapbox";
  if (process.env.OSRM_BASE_URL?.trim()) return "osrm";
  return null;
}
function classifyProviderStatus(status) {
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate_limit";
  return "server";
}
var CACHE_TTL_MS = 5 * 60 * 1e3;
var CACHE_MAX_ENTRIES = 200;
var cache = /* @__PURE__ */ new Map();
function cacheKey(provider, from, to, profile) {
  const r = (n) => n.toFixed(5);
  return `${provider}:${profile}:${r(from.latitude)},${r(from.longitude)}>${r(to.latitude)},${r(to.longitude)}`;
}
var REQUEST_TIMEOUT_MS = 6e3;
async function fetchRoadRoute(input) {
  const profile = input.profile ?? "driving";
  if (!isInsidePilotZone(input.from) || !isInsidePilotZone(input.to)) {
    throw new RoutingOutOfZoneError();
  }
  const provider = activeRoutingProvider();
  if (!provider) throw new RoutingConfigurationError();
  const key = cacheKey(provider, input.from, input.to, profile);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  const value = provider === "mapbox" ? await fetchFromMapbox(input.from, input.to, profile) : await fetchFromOsrm(input.from, input.to, profile);
  if (cache.size >= CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), value });
  return value;
}
async function fetchJson(url, providerLabel) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    throw new RoutingProviderError(
      timedOut ? `The ${providerLabel} routing provider did not respond in time.` : `The ${providerLabel} routing provider could not be reached.`,
      timedOut ? "timeout" : "unreachable"
    );
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    const kind = classifyProviderStatus(response.status);
    const hint = kind === "auth" ? " (check MAPBOX_ACCESS_TOKEN: it must have no URL restriction, since these calls send no browser Referer)" : "";
    throw new RoutingProviderError(`The ${providerLabel} routing provider returned ${response.status}.${hint}`, kind, response.status);
  }
  try {
    return await response.json();
  } catch {
    throw new RoutingProviderError(`The ${providerLabel} routing provider returned a malformed response.`, "malformed");
  }
}
async function fetchFromMapbox(from, to, profile) {
  const token = process.env.MAPBOX_ACCESS_TOKEN?.trim();
  if (!token) throw new RoutingConfigurationError();
  const wantTraffic = profile === "driving" && process.env.MAPBOX_DRIVING_PROFILE?.trim() === "driving-traffic";
  const mapboxProfile = profile === "foot" ? "mapbox/walking" : wantTraffic ? "mapbox/driving-traffic" : "mapbox/driving";
  const params = new URLSearchParams({
    geometries: "geojson",
    overview: "full",
    steps: "true",
    language: "fr",
    access_token: token
  });
  const url = `https://api.mapbox.com/directions/v5/${mapboxProfile}/${from.longitude},${from.latitude};${to.longitude},${to.latitude}?${params.toString()}`;
  const payload = await fetchJson(url, "Mapbox");
  if (payload.code && payload.code !== "Ok") {
    throw new RoutingProviderError(
      payload.code === "NoRoute" || payload.code === "NoSegment" ? "No road itinerary could be found between these two points." : payload.message?.trim() || `Mapbox refused the request (${payload.code}).`,
      payload.code === "NoRoute" || payload.code === "NoSegment" ? "no_route" : "server"
    );
  }
  const route = payload.routes?.[0];
  const coordinates = route?.geometry?.coordinates ?? [];
  if (!route || coordinates.length < 2 || typeof route.distance !== "number" || typeof route.duration !== "number") {
    throw new RoutingProviderError("The Mapbox routing provider returned no usable itinerary.", "no_route");
  }
  return {
    provider: "mapbox",
    profile,
    distanceMeters: route.distance,
    durationSeconds: route.duration,
    coordinates,
    steps: (route.legs?.[0]?.steps ?? []).map((step) => ({
      instruction: step.maneuver?.instruction?.trim() || formatStepInstruction(step),
      distanceMeters: step.distance ?? 0,
      durationSeconds: step.duration ?? 0
    }))
  };
}
async function fetchFromOsrm(from, to, profile) {
  const baseUrl2 = process.env.OSRM_BASE_URL?.trim();
  if (!baseUrl2) throw new RoutingConfigurationError();
  const coords = `${from.longitude},${from.latitude};${to.longitude},${to.latitude}`;
  const url = `${baseUrl2.replace(/\/+$/, "")}/route/v1/${profile}/${coords}?overview=full&geometries=geojson&steps=true`;
  const payload = await fetchJson(url, "OSRM");
  const route = payload.routes?.[0];
  const coordinates = route?.geometry?.coordinates ?? [];
  if (!route || coordinates.length < 2 || typeof route.distance !== "number" || typeof route.duration !== "number") {
    throw new RoutingProviderError("The OSRM routing provider returned no usable itinerary.", "no_route");
  }
  return {
    provider: "osrm",
    profile,
    distanceMeters: route.distance,
    durationSeconds: route.duration,
    coordinates,
    steps: (route.legs?.[0]?.steps ?? []).map((step) => ({
      instruction: formatStepInstruction(step),
      distanceMeters: step.distance ?? 0,
      durationSeconds: step.duration ?? 0
    }))
  };
}
function formatStepInstruction(step) {
  const modifier = step.maneuver?.modifier;
  const name = step.name?.trim();
  const on = name ? ` sur ${name}` : "";
  switch (step.maneuver?.type) {
    case "depart":
      return name ? `Partez${on}` : "Partez";
    case "arrive":
      return "Vous \xEAtes arriv\xE9";
    case "roundabout":
      return name ? `Au rond-point, continuez${on}` : "Au rond-point, continuez";
    case "merge":
      return `Ins\xE9rez-vous${on}`;
    case "fork":
      return `\xC0 la bifurcation, gardez${modifier === "left" ? " la gauche" : " la droite"}`;
    case "end of road":
      return `Au bout de la route, tournez${modifier === "left" ? " \xE0 gauche" : " \xE0 droite"}${on}`;
    case "turn": {
      const dir = modifier === "left" || modifier === "sharp left" || modifier === "slight left" ? " \xE0 gauche" : modifier === "right" || modifier === "sharp right" || modifier === "slight right" ? " \xE0 droite" : "";
      return `Tournez${dir}${on}`;
    }
    case "new name":
    case "continue":
    default:
      return name ? `Continuez${on}` : "Continuez tout droit";
  }
}
function formatDistanceLabel(meters) {
  return meters < 1e3 ? `${Math.round(meters)} m` : `${(meters / 1e3).toFixed(1).replace(".", ",")} km`;
}
function formatDurationLabel(seconds) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}

// src/server/offline-demo-repository.ts
var futureIso = (hours = 20) => new Date(Date.now() + hours * 36e5).toISOString();
var DEMO_FACILITIES = [
  {
    id: "11111111-1111-4111-8111-111111111101",
    name: "March\xE9 Frais Adidogom\xE9",
    category: "Alimentation",
    address: "Route de Kpalim\xE9, Adidogom\xE9, Lom\xE9",
    latitude: 6.1784,
    longitude: 1.1812,
    trust: "confirmed",
    plan: "pro_active",
    productCount: 2,
    minPriceMinor: 18e4,
    minPriceOriginalMinor: 2e5,
    priceCurrency: "XOF",
    maxDiscountPercent: 10,
    entityId: "22222222-2222-4222-8222-222222222201",
    entityName: "Coop\xE9rative Adidogom\xE9 Frais",
    entityKind: "organisation",
    sponsored: true,
    existenceLevel: 4,
    availabilityExpiresAt: futureIso(18),
    availabilityState: "en_stock",
    facilityType: "fixe",
    rayonKm: null,
    products: [
      {
        id: "33333333-3333-4333-8333-333333333301",
        facilityId: "11111111-1111-4111-8111-111111111101",
        name: "Panier de fruits locaux",
        description: "Mangues, ananas Pain de Sucre et papayes r\xE9colt\xE9s le matin \xE0 Lom\xE9.",
        category: "Alimentation",
        unit: "panier",
        couponLabel: "-10%",
        currency: "XOF",
        stockLoueOmni: 12,
        prixOriginal: 25e4,
        prixReduit: 225e3,
        pourcentageReduction: 10,
        positionKind: "fixe",
        uniquenessKind: "renouvelable",
        handoverKind: "retrait",
        priceKind: "fixe",
        conditionKind: "neuf",
        media: [{ url: "/demo/panier-fruits.png", kind: "image" }],
        availabilityState: "en_stock",
        availabilityExpiresAt: futureIso(18),
        existence: { level: 4, label: "Transactable", hint: "transaction Omni possible maintenant" },
        integrity: { state: "ok", passed: 4, total: 4, failed: [] },
        reputation: { count: 14, score: 4.8 }
      },
      {
        id: "33333333-3333-4333-8333-333333333302",
        facilityId: "11111111-1111-4111-8111-111111111101",
        name: "Jus de gingembre press\xE9 (1L)",
        description: "Bouteille fra\xEEche sans conservateurs, gingembre bio et ananas.",
        category: "Boissons",
        unit: "bouteille",
        couponLabel: "-10%",
        currency: "XOF",
        stockLoueOmni: 24,
        prixOriginal: 2e5,
        prixReduit: 18e4,
        pourcentageReduction: 10,
        positionKind: "fixe",
        uniquenessKind: "renouvelable",
        handoverKind: "livraison",
        priceKind: "fixe",
        conditionKind: "neuf",
        media: [{ url: "/demo/jus-gingembre.png", kind: "image" }],
        availabilityState: "verifie",
        availabilityExpiresAt: futureIso(18),
        existence: { level: 4, label: "Transactable", hint: "transaction Omni possible maintenant" },
        integrity: { state: "ok", passed: 4, total: 4, failed: [] },
        reputation: { count: 9, score: 4.9 }
      }
    ]
  },
  {
    id: "11111111-1111-4111-8111-111111111102",
    name: "Atelier B\xE8-Ch\xE2teau",
    category: "\xC9lectronique & R\xE9paration",
    address: "Boulevard Houphou\xEBt-Boigny, B\xE8, Lom\xE9",
    latitude: 6.1356,
    longitude: 1.2368,
    trust: "confirmed",
    plan: "free",
    productCount: 1,
    minPriceMinor: 35e4,
    minPriceOriginalMinor: 35e4,
    priceCurrency: "XOF",
    maxDiscountPercent: 0,
    entityId: "22222222-2222-4222-8222-222222222202",
    entityName: "Koffi Tech Lom\xE9",
    entityKind: "individu",
    sponsored: false,
    existenceLevel: 4,
    availabilityExpiresAt: futureIso(12),
    availabilityState: "en_stock",
    facilityType: "fixe",
    rayonKm: null,
    products: [
      {
        id: "33333333-3333-4333-8333-333333333303",
        facilityId: "11111111-1111-4111-8111-111111111102",
        name: "Chargeur USB-C 65W GaN (pi\xE8ce unique)",
        description: "Adaptateur rapide test\xE9 en atelier, c\xE2ble tress\xE9 inclus.",
        category: "\xC9lectronique",
        unit: "pi\xE8ce",
        couponLabel: null,
        currency: "XOF",
        stockLoueOmni: 1,
        prixOriginal: 35e4,
        prixReduit: 35e4,
        pourcentageReduction: 0,
        positionKind: "fixe",
        uniquenessKind: "piece_unique",
        handoverKind: "retrait",
        priceKind: "negociable",
        conditionKind: "occasion",
        media: [],
        availabilityState: "en_stock",
        availabilityExpiresAt: futureIso(12),
        existence: { level: 4, label: "Transactable", hint: "transaction Omni possible maintenant" },
        integrity: { state: "partielle", passed: 3, total: 4, failed: ["visuel"] },
        reputation: { count: 4, score: 4.5 }
      }
    ]
  },
  {
    id: "11111111-1111-4111-8111-111111111103",
    name: "Cuisine Tokoin Ramco",
    category: "Restauration",
    address: "Carrefour Ramco, Tokoin, Lom\xE9",
    latitude: 6.1538,
    longitude: 1.2175,
    trust: "unconfirmed",
    plan: "pro_active",
    productCount: 1,
    minPriceMinor: 3e5,
    minPriceOriginalMinor: 3e5,
    priceCurrency: "XOF",
    maxDiscountPercent: 0,
    entityId: "22222222-2222-4222-8222-222222222203",
    entityName: "Maison Tokoin",
    entityKind: "organisation",
    sponsored: false,
    existenceLevel: 3,
    availabilityExpiresAt: futureIso(6),
    availabilityState: "en_stock",
    facilityType: "mobile",
    rayonKm: 8,
    products: [
      {
        id: "33333333-3333-4333-8333-333333333304",
        facilityId: "11111111-1111-4111-8111-111111111103",
        name: "Box D\xE9jeuner Grillades & Alloco",
        description: "Portion compl\xE8te pr\xE9par\xE9e sur commande, livraison dans un rayon de 8 km.",
        category: "Restauration",
        unit: "box",
        couponLabel: null,
        currency: "XOF",
        stockLoueOmni: 8,
        prixOriginal: 3e5,
        prixReduit: 3e5,
        pourcentageReduction: 0,
        positionKind: "mobile",
        uniquenessKind: "renouvelable",
        handoverKind: "livraison",
        priceKind: "fixe",
        conditionKind: "neuf",
        media: [{ url: "/demo/box-dejeuner.png", kind: "image" }],
        availabilityState: "en_stock",
        availabilityExpiresAt: futureIso(6),
        existence: { level: 3, label: "Disponibilit\xE9 vivante", hint: "confirm\xE9e r\xE9cemment" },
        integrity: { state: "ok", passed: 4, total: 4, failed: [] },
        reputation: { count: 7, score: 4.7 }
      }
    ]
  },
  {
    id: "11111111-1111-4111-8111-111111111104",
    name: "Pharmacie Grand March\xE9",
    category: "Sant\xE9",
    address: "Rue du Commerce, Assigam\xE9, Lom\xE9",
    latitude: 6.1282,
    longitude: 1.2255,
    trust: "unclaimed",
    plan: "free",
    productCount: 0,
    entityId: null,
    entityName: null,
    entityKind: null,
    sponsored: false,
    existenceLevel: 0,
    availabilityExpiresAt: null,
    availabilityState: null,
    facilityType: null,
    rayonKm: null,
    products: []
  },
  {
    id: "11111111-1111-4111-8111-111111111105",
    name: "Librairie Ago\xE8-Nyiv\xE9",
    category: "Livres & Papeterie",
    address: "Carrefour 2 Lions, Ago\xE8, Lom\xE9",
    latitude: 6.2121,
    longitude: 1.1995,
    trust: "unclaimed",
    plan: "free",
    productCount: 0,
    entityId: null,
    entityName: null,
    entityKind: null,
    sponsored: false,
    existenceLevel: 0,
    availabilityExpiresAt: null,
    availabilityState: null,
    facilityType: "fixe",
    rayonKm: null,
    products: []
  }
];
function createOfflineDemoRepository() {
  const favorites = /* @__PURE__ */ new Map();
  const savedSearches = /* @__PURE__ */ new Map();
  const base = {
    async listPublicFacilities(bounds, query, category, constraints) {
      const q = foldAccents(query ?? "").trim();
      const cat = foldAccents(category ?? "").trim();
      return DEMO_FACILITIES.filter((f) => {
        if (bounds) {
          const [west, south, east, north] = bounds;
          if (f.longitude < west || f.longitude > east || f.latitude < south || f.latitude > north) return false;
        }
        if (cat && !foldAccents(f.category).includes(cat)) return false;
        if (q) {
          const haystack = foldAccents(
            [f.name, f.category, f.address ?? "", f.entityName ?? "", ...f.products.map((p) => `${p.name} ${p.description ?? ""}`)].join(" ")
          );
          if (!q.split(/\s+/).every((tok) => haystack.includes(tok))) return false;
        }
        if (constraints?.budgetMaxMinor !== void 0 && constraints.budgetMaxMinor > 0) {
          if (f.minPriceMinor === void 0 || f.minPriceMinor > constraints.budgetMaxMinor) return false;
        }
        if (constraints?.quantiteMin !== void 0 && constraints.quantiteMin > 0) {
          if (!f.products.some((p) => p.stockLoueOmni >= constraints.quantiteMin)) return false;
        }
        return true;
      }).map(({ products: _p, ...summary }) => summary);
    },
    async getPublicStats() {
      const offers = DEMO_FACILITIES.reduce((sum, f) => sum + f.products.length, 0);
      return { facilities: DEMO_FACILITIES.length, offers };
    },
    async getFacilityDetail(id) {
      return DEMO_FACILITIES.find((f) => f.id === id) ?? null;
    },
    async searchPublicEntities(query) {
      const q = foldAccents(query ?? "").trim();
      const byEntity = /* @__PURE__ */ new Map();
      for (const f of DEMO_FACILITIES) {
        if (!f.entityId || !f.entityName) continue;
        if (q && !foldAccents(f.entityName).includes(q)) continue;
        byEntity.set(f.entityId, {
          id: f.entityId,
          name: f.entityName,
          kind: f.entityKind ?? "organisation",
          trust: f.trust,
          category: f.category,
          address: f.address,
          latitude: f.latitude,
          longitude: f.longitude,
          offerCount: f.products.length,
          minPriceMinor: f.minPriceMinor ?? null,
          currency: f.priceCurrency ?? "XOF"
        });
      }
      return Array.from(byEntity.values());
    },
    async getPublicEntity(id) {
      const facility = DEMO_FACILITIES.find((f) => f.entityId === id);
      if (!facility || !facility.entityId || !facility.entityName) return null;
      return {
        id: facility.entityId,
        name: facility.entityName,
        kind: facility.entityKind ?? "organisation",
        trust: facility.trust,
        category: facility.category,
        address: facility.address,
        latitude: facility.latitude,
        longitude: facility.longitude,
        offerCount: facility.products.length,
        minPriceMinor: facility.minPriceMinor ?? null,
        currency: facility.priceCurrency ?? "XOF",
        offers: facility.products
      };
    },
    async getAccountContext(input) {
      return {
        accountId: `demo-${input.authUserId}`,
        roles: ["buyer"],
        onboardingState: "buyer_ready",
        suspended: false,
        facilityCount: 0,
        ownedFacilityIds: [],
        capabilities: {
          sellerWorkspace: false,
          operatorTools: false,
          reviewerWorkspace: false,
          adminTools: false
        },
        phoneDeclared: null
      };
    },
    async listFavorites(input) {
      const ids = Array.from(favorites.get(input.authUserId) ?? []);
      return DEMO_FACILITIES.filter((f) => ids.includes(f.id)).map(({ products: _p, ...f }) => f);
    },
    async addFavorite(input) {
      const set = favorites.get(input.authUserId) ?? /* @__PURE__ */ new Set();
      set.add(input.facilityId);
      favorites.set(input.authUserId, set);
      return { ok: true, facilityId: input.facilityId };
    },
    async removeFavorite(input) {
      favorites.get(input.authUserId)?.delete(input.facilityId);
      return { ok: true, facilityId: input.facilityId };
    },
    async listSavedSearches(input) {
      return savedSearches.get(input.authUserId) ?? [];
    },
    async createSavedSearch(input) {
      const list = savedSearches.get(input.authUserId) ?? [];
      const item = {
        id: crypto.randomUUID(),
        query: input.query,
        category: input.category ?? null,
        budgetMaxMinor: input.budgetMaxMinor ?? null,
        createdAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      list.unshift(item);
      savedSearches.set(input.authUserId, list);
      return item;
    },
    async deleteSavedSearch(input) {
      const list = (savedSearches.get(input.authUserId) ?? []).filter((s) => s.id !== input.searchId);
      savedSearches.set(input.authUserId, list);
      return { deleted: true };
    },
    async listNotificationInbox() {
      return [];
    },
    async getBuyerCreditSummary(input) {
      const month = (/* @__PURE__ */ new Date()).toISOString().slice(0, 7);
      return {
        accountId: input?.authUserId ? `demo-${input.authUserId}` : "demo-buyer",
        plan: "free",
        monthlyQuota: 3,
        creditsUsed: 0,
        extraCredits: 0,
        creditsRemaining: 3,
        periodMonth: month
      };
    },
    async getBuyerProStatus(input) {
      return {
        accountId: input?.authUserId ? `demo-${input.authUserId}` : "demo-buyer",
        plan: "free",
        entitlementId: null,
        startsAt: null,
        endsAt: null,
        renewalOptIn: false,
        daysLeft: 0,
        proPriceMinor: 3e5,
        billingCurrency: "XOF",
        baseProPriceUsdMinor: 500,
        baseBillingCurrency: "USD",
        walletBalanceMinor: 0,
        sufficientFunds: false,
        compareQuota: 3
      };
    },
    async getBulkPacks() {
      return BULK_PACKS.map((p) => ({
        id: p.id,
        credits: p.credits,
        priceMinor: p.priceMinor,
        billingCurrency: p.billingCurrency
      }));
    },
    async listOpenTransactions() {
      return [];
    },
    async listClosedTransactions() {
      return [];
    },
    async getBuyerAvailabilityRequests() {
      return [];
    },
    async getWalletOverview(input) {
      return {
        walletId: input?.authUserId ? `demo-wallet-${input.authUserId}` : "demo-wallet",
        currency: "XOF",
        balanceMinor: 0,
        bonusBalanceMinor: 0,
        facilities: [],
        entries: []
      };
    },
    async getSellerCatalogue() {
      return { authorized: true, catalogReady: true, facilities: [], products: [] };
    },
    async getSellerAvailabilityQueue() {
      return { authorized: true, requests: [] };
    },
    async getSellerSlots() {
      return {
        standing: {
          freeTotal: 1,
          freeUsed: 0,
          freeAvailable: 1,
          paidTotal: 0,
          paidUsed: 0,
          paidAvailable: 0,
          canCreate: true,
          needsPaidSlot: false
        },
        slotPriceMinor: 3e5,
        billingCurrency: "XOF"
      };
    },
    async listPendingPushDeliveries() {
      return [];
    },
    async hasLivePurchaseIntent() {
      return false;
    },
    async getAdminConsole() {
      return { authorized: false, pendingActivations: 0, pendingClaims: 0, pendingReports: 0, auditEventsToday: 0 };
    }
  };
  return new Proxy(base, {
    get(target, prop) {
      if (typeof prop === "string" && prop in target) return target[prop];
      return async () => {
        throw new Error("Base de donn\xE9es non configur\xE9e dans cet environnement.");
      };
    }
  });
}

// src/server/trunk-repository.ts
function database() {
  const url = process.env.V2_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error("V2_DATABASE_URL is not configured for the server runtime.");
  return neon2(url);
}
var PUBLIC_TRUST_STATES = /* @__PURE__ */ new Set(["unclaimed", "unconfirmed", "confirmed"]);
function buildWordBoundaryPattern(raw) {
  const tokens = foldAccents(raw).split(/[^a-z0-9]+/).filter((t) => t.length > 0);
  if (tokens.length === 0) return null;
  return tokens.map((t) => `(?<![a-z0-9])${t}[sx]?(?![a-z0-9])`).join(".*");
}
var PUBLIC_FACILITIES_WINDOW_LIMIT = 2e3;
var toEntity = (row) => ({
  id: String(row.id),
  name: String(row.name),
  kind: String(row.kind) === "individu" ? "individu" : "organisation",
  // D-01: `certified` is an INTERNAL milestone and must never be a public claim — the
  // same convention `toFacility` already applies. Anything not publicly claimable reads
  // as `unconfirmed` (an entity was created by someone, unlike a cold-start place).
  trust: PUBLIC_TRUST_STATES.has(String(row.trust_state)) ? String(row.trust_state) : "unconfirmed",
  category: row.category === null || row.category === void 0 ? null : String(row.category),
  address: row.address === null || row.address === void 0 ? null : String(row.address),
  latitude: row.latitude === null || row.latitude === void 0 ? null : Number(row.latitude),
  longitude: row.longitude === null || row.longitude === void 0 ? null : Number(row.longitude),
  offerCount: Number(row.offer_count ?? 0),
  minPriceMinor: row.min_price_minor === null || row.min_price_minor === void 0 ? null : Number(row.min_price_minor),
  currency: row.currency === null || row.currency === void 0 ? null : String(row.currency),
  ...row.archetype !== void 0 ? { archetype: normalizeEntityArchetype(row.archetype) } : {},
  ...row.bio !== void 0 ? { bio: row.bio === null ? null : String(row.bio) } : {},
  ...row.logo_url !== void 0 ? { logoUrl: sanitizeExternalUrl(row.logo_url) } : {},
  ...row.cover_url !== void 0 ? { coverUrl: sanitizeExternalUrl(row.cover_url) } : {},
  ...row.social_links !== void 0 ? { socialLinks: normalizeSocialLinks(row.social_links) } : {},
  ...row.facility_type !== void 0 ? {
    facilityType: row.facility_type === "fixe" || row.facility_type === "mobile" || row.facility_type === "digital" ? String(row.facility_type) : null
  } : {}
});
var toFacility = (row) => ({
  id: String(row.id),
  name: String(row.name),
  category: String(row.category ?? "Local supply"),
  address: row.address ? String(row.address) : null,
  latitude: Number(row.latitude),
  longitude: Number(row.longitude),
  // Internal verification states are never a public trust claim. Before review, the public meaning remains unclaimed.
  trust: PUBLIC_TRUST_STATES.has(String(row.trust_state)) ? String(row.trust_state) : "unclaimed",
  plan: String(row.commercial_plan),
  productCount: Number(row.product_count ?? 0),
  // SEARCH-01 — real entry price of the place's cheapest published offer (discount
  // applied), with its OWN currency. Absent on read paths that don't aggregate it.
  minPriceMinor: row.min_price_minor === null || row.min_price_minor === void 0 ? void 0 : Number(row.min_price_minor),
  // BRANCHES-PRICE-DISPLAY : l'origine (sans remise) de cette même offre la moins chère.
  // Présente seulement quand le chemin de lecture agrège les prix.
  minPriceOriginalMinor: row.min_price_original_minor === null || row.min_price_original_minor === void 0 ? void 0 : Number(row.min_price_original_minor),
  priceCurrency: row.price_currency === null || row.price_currency === void 0 ? void 0 : String(row.price_currency),
  maxDiscountPercent: row.max_discount_percent === null || row.max_discount_percent === void 0 ? void 0 : Number(row.max_discount_percent),
  // R-E (S-11): the entity behind the place. A place may exist without one (cold-start, S-05).
  entityId: row.entity_id === null || row.entity_id === void 0 ? null : String(row.entity_id),
  entityName: row.entity_name === null || row.entity_name === void 0 ? null : String(row.entity_name),
  entityKind: row.entity_kind === null || row.entity_kind === void 0 ? null : String(row.entity_kind),
  // NW-13j: an active sponsored campaign exists when the aggregate row says so.
  sponsored: row.sponsored !== void 0 ? Boolean(row.sponsored) : row.sponsored_campaign_id !== void 0 && row.sponsored_campaign_id !== null,
  // S-06: the place's level is the max of its published offers — projected in SQL, absent on
  // read paths that do not compute it (never invented).
  existenceLevel: row.existence_level === null || row.existence_level === void 0 ? void 0 : Number(row.existence_level),
  // SEARCH-02 (D-03): the place's freshness is the worst of its published offers — a projection
  // of the same rule as the offer level, absent when the read path doesn't compute it.
  availabilityExpiresAt: row.availability_expires_at === null || row.availability_expires_at === void 0 ? row.availability_expires_at === void 0 ? void 0 : null : new Date(String(row.availability_expires_at)).toISOString(),
  availabilityState: row.availability_state === void 0 ? void 0 : row.availability_state === null ? null : String(row.availability_state),
  // S4 (Heartwood) — la FORME du lieu, telle que déclarée. `null` = non déclarée (fond de
  // carte, S-05) : jamais inventée. `rayonKm` n'a de sens que pour `mobile`.
  facilityType: row.facility_type === null || row.facility_type === void 0 ? row.facility_type === void 0 ? void 0 : null : row.facility_type === "fixe" || row.facility_type === "mobile" || row.facility_type === "digital" ? String(row.facility_type) : null,
  rayonKm: row.rayon_km === null || row.rayon_km === void 0 ? null : Number(row.rayon_km),
  ...row.website_url !== void 0 ? { websiteUrl: sanitizeExternalUrl(row.website_url) } : {},
  ...row.entity_bio !== void 0 ? { entityBio: row.entity_bio === null ? null : String(row.entity_bio) } : {}
});
var retryDatabase = async (operation) => {
  let lastError;
  for (const delay of [0, 800, 1800]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      return await operation();
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Neon database request failed after bounded recovery attempts.");
};
var AvailabilityPolicyError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "AvailabilityPolicyError";
  }
};
var InsufficientCreditsError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "InsufficientCreditsError";
  }
};
var SellerCataloguePolicyError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "SellerCataloguePolicyError";
  }
};
var FacilityShadowError = class extends Error {
  existingFacilityId;
  existingFacilityName;
  constructor(existingFacilityId, existingFacilityName) {
    super(shadowRefusalMessage(existingFacilityName));
    this.name = "FacilityShadowError";
    this.existingFacilityId = existingFacilityId;
    this.existingFacilityName = existingFacilityName;
  }
};
var SlotPolicyError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "SlotPolicyError";
  }
};
var AccountDeletionPolicyError = class extends Error {
  openTransactions;
  constructor(openTransactions) {
    super(
      openTransactions > 0 ? `Vous avez ${openTransactions} transaction${openTransactions > 1 ? "s" : ""} en cours. Terminez-la (ou laissez-la expirer) avant de supprimer votre compte.` : "La suppression du compte a \xE9t\xE9 refus\xE9e."
    );
    this.name = "AccountDeletionPolicyError";
    this.openTransactions = openTransactions;
  }
};
var BuyerSearchPolicyError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "BuyerSearchPolicyError";
  }
};
var PurchaseIntentPolicyError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "PurchaseIntentPolicyError";
  }
};
var AvailabilityResponsePolicyError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "AvailabilityResponsePolicyError";
  }
};
var SellerAuthorizationPolicyError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "SellerAuthorizationPolicyError";
  }
};
var FACILITY_OPERATIONAL_STATES = ["ouvert", "ferme", "temporairement_indisponible"];
var TransactionPolicyError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "TransactionPolicyError";
  }
};
var WalletPolicyError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "WalletPolicyError";
  }
};
var toProduct = (row) => {
  const priceMinor = Number(row.price_minor ?? 0);
  const discountValueMinor = row.discount_value === null || row.discount_value === void 0 ? 0 : Number(row.discount_value);
  const percentage = row.discount_kind === "percentage" ? Math.round(discountValueMinor) : 0;
  const discountAmount = percentage > 0 ? Math.floor(priceMinor * percentage / 100) : 0;
  const prixReduit = Math.max(0, priceMinor - discountAmount);
  const hasExistenceFacts = row.publication_state !== void 0;
  const hasEntity = row.has_entity === true || row.entity_id !== null && row.entity_id !== void 0;
  const reputationCount = row.reputation_count === null || row.reputation_count === void 0 ? 0 : Number(row.reputation_count);
  const reputationSum = row.reputation_sum === null || row.reputation_sum === void 0 ? null : Number(row.reputation_sum);
  return {
    id: String(row.id),
    facilityId: String(row.facility_id),
    name: String(row.name),
    description: row.description ? String(row.description) : null,
    category: row.category ? String(row.category) : null,
    unit: String(row.unit ?? "unit"),
    couponLabel: row.coupon_label ? String(row.coupon_label) : null,
    currency: String(row.currency ?? "XOF"),
    stockLoueOmni: row.quantity_allocated_omni === null || row.quantity_allocated_omni === void 0 ? 0 : Math.max(0, Number(row.quantity_allocated_omni) - Number(row.quantity_reserved_omni ?? 0)),
    prixOriginal: priceMinor,
    prixReduit,
    pourcentageReduction: percentage,
    positionKind: ["fixe", "mobile", "immaterielle"].includes(String(row.position_kind)) ? String(row.position_kind) : null,
    uniquenessKind: ["renouvelable", "piece_unique"].includes(String(row.uniqueness_kind)) ? String(row.uniqueness_kind) : null,
    handoverKind: ["retrait", "livraison", "immateriel"].includes(String(row.handover_kind)) ? String(row.handover_kind) : null,
    priceKind: ["fixe", "negociable"].includes(String(row.price_kind)) ? String(row.price_kind) : null,
    conditionKind: ["neuf", "occasion"].includes(String(row.condition_kind)) ? String(row.condition_kind) : null,
    media: normalizeProductMedia(row.media),
    ...row.availability_state !== void 0 ? {
      availabilityState: ["en_stock", "verifie", "a_valider", "bientot"].includes(String(row.availability_state)) ? String(row.availability_state) : "a_valider",
      availabilityExpiresAt: row.availability_expires_at === null || row.availability_expires_at === void 0 ? null : new Date(String(row.availability_expires_at)).toISOString()
    } : {},
    ...hasExistenceFacts ? {
      existence: existenceFor({
        publicationState: row.publication_state === null || row.publication_state === void 0 ? null : String(row.publication_state),
        hasEntity,
        availabilityState: row.availability_state === null || row.availability_state === void 0 ? null : String(row.availability_state),
        availabilityExpiresAt: row.availability_expires_at ?? null,
        quantityAllocated: Number(row.quantity_allocated_omni ?? 0),
        quantityReserved: Number(row.quantity_reserved_omni ?? 0),
        uniquenessKind: row.uniqueness_kind === null || row.uniqueness_kind === void 0 ? null : String(row.uniqueness_kind)
      }),
      integrity: computeIntegrity({
        media: row.media,
        priceMinor,
        description: row.description ? String(row.description) : null,
        duplicate: row.is_duplicate === true
      }),
      reputation: computeReputation(reputationCount, reputationSum)
    } : {}
  };
};
var OFFER_POSITION_KINDS = ["fixe", "mobile", "immaterielle"];
var OFFER_UNIQUENESS_KINDS = ["renouvelable", "piece_unique"];
var OFFER_HANDOVER_KINDS = ["retrait", "livraison", "immateriel"];
var OFFER_PRICE_KINDS = ["fixe", "negociable"];
var OFFER_CONDITION_KINDS = ["neuf", "occasion"];
function normalizeOfferCharacteristics(input) {
  const pick = (value, allowed) => {
    if (value === null || value === void 0 || value === "") return null;
    if (!allowed.includes(value)) throw new SellerCataloguePolicyError("INVALID_INPUT");
    return value;
  };
  return {
    positionKind: pick(input.positionKind, OFFER_POSITION_KINDS),
    uniquenessKind: pick(input.uniquenessKind, OFFER_UNIQUENESS_KINDS),
    handoverKind: pick(input.handoverKind, OFFER_HANDOVER_KINDS),
    priceKind: pick(input.priceKind, OFFER_PRICE_KINDS),
    conditionKind: pick(input.conditionKind, OFFER_CONDITION_KINDS)
  };
}
async function readProductUniquenessKind(sql, authUserId, productId) {
  const rows = await retryDatabase(() => sql`
    select p.uniqueness_kind
    from v2_products p
    join v2_facilities f on f.id = p.facility_id
    join v2_accounts a on a.id = f.account_id
    where p.id = ${productId}::uuid and a.auth_user_id = ${authUserId} and a.suspended_at is null
    limit 1
  `);
  const row = rows[0];
  if (!row) return null;
  return row.uniqueness_kind === null || row.uniqueness_kind === void 0 ? null : String(row.uniqueness_kind);
}
function listedPriceMinor(row) {
  const priceMinor = Number(row.price_minor ?? 0);
  const kind = row.discount_kind === null || row.discount_kind === void 0 ? null : String(row.discount_kind);
  const value = Number(row.discount_value ?? 0);
  if (kind === "percentage") return priceMinor - Math.floor(priceMinor * value / 100);
  if (kind === "fixed") return Math.max(0, priceMinor - value);
  return priceMinor;
}
function createLiveTrunkRepository(sql) {
  return {
    async getAccountContext(input) {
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
      `).catch(() => []);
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
      const row = rows[0];
      if (!row) return null;
      const roles = Array.isArray(row.roles) ? row.roles.map(String).filter((role) => ["buyer", "seller", "admin", "operator", "reviewer"].includes(role)) : [];
      const suspended = row.suspended_at !== null;
      return {
        accountId: String(row.id),
        roles,
        onboardingState: String(row.onboarding_state),
        suspended,
        facilityCount: Number(row.facility_count ?? 0),
        ownedFacilityIds: Array.isArray(row.facility_ids) ? row.facility_ids.map(String) : [],
        capabilities: {
          sellerWorkspace: !suspended && (String(row.onboarding_state) === "seller_ready" || row.has_seller_slot === true),
          operatorTools: !suspended && roles.includes("operator"),
          reviewerWorkspace: !suspended && roles.includes("reviewer"),
          adminTools: !suspended && roles.includes("admin")
        },
        phoneDeclared: row.phone_declared === null || row.phone_declared === void 0 ? null : String(row.phone_declared)
      };
    },
    /**
     * S3-a — déclaration d'un numéro Togo (+228XXXXXXXX). CONFIANCE DÉCLARÉE, jamais vérifiée :
     * aucun code n'est envoyé, aucun retour WhatsApp n'est attendu (S3-0 = A + B, contrat
     * `omni-heartwood-s3-phone-free-contract-2026-10-07.md`). Un numéro invalide est REJETÉ
     * (jamais stocké) ; `null` efface la déclaration. La contrainte SQL est la garde en profondeur.
     */
    async setDeclaredPhone(input) {
      const normalized = input.phone === null || input.phone.trim() === "" ? null : normalizeTogoPhone(input.phone);
      if (input.phone !== null && input.phone.trim() !== "" && normalized === null) {
        throw new SellerCataloguePolicyError("INVALID_PHONE");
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
      const row = rows[0];
      if (!row) return null;
      return { phoneDeclared: row.phone_declared === null ? null : String(row.phone_declared) };
    },
    async deleteAccount(input) {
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
      const row = rows[0];
      if (!row) {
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
        const probeRow = probe[0];
        if (probeRow && Number(probeRow.open_txn ?? 0) > 0) {
          throw new AccountDeletionPolicyError(Number(probeRow.open_txn));
        }
        throw new SellerCataloguePolicyError("FORBIDDEN_OR_ACCOUNT_UNAVAILABLE");
      }
      return {
        accountId: String(row.account_id),
        facilitiesDetached: Number(row.facilities_detached ?? 0),
        offersArchived: Number(row.offers_archived ?? 0)
      };
    },
    async listRoleManagementAccounts(input) {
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
      const accounts = rows.map((row) => ({
        accountId: String(row.account_id),
        authUserId: String(row.auth_user_id),
        email: row.email ? String(row.email) : null,
        name: row.name ? String(row.name) : null,
        roles: (Array.isArray(row.roles) ? row.roles.map(String) : []).filter((role) => ["buyer", "seller", "admin", "operator", "reviewer"].includes(role)),
        onboardingState: String(row.onboarding_state),
        suspended: row.suspended_at !== null,
        facilityCount: Number(row.facility_count ?? 0)
      }));
      const authorized = accounts.length > 0;
      return { authorized, accounts };
    },
    async setManagedStaffRole(input) {
      if (!["operator", "reviewer"].includes(input.role) || !["active", "revoked"].includes(input.status) || input.reason.trim().length < 3 || input.reason.trim().length > 1e3) {
        throw new FieldPilotPolicyError("A valid managed role, status and bounded reason are required.");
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
        )
        select upserted.account_id, upserted.role, upserted.status
        from upserted join audit on audit.entity_id = upserted.account_id::text
      `);
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The Admin session is not authorized or the target account is unavailable.");
      return { accountId: String(row.account_id), role: String(row.role), status: String(row.status) };
    },
    async listMyTeamInvites(input) {
      const accountRows = await retryDatabase(() => sql`
          select a.id
          from v2_accounts a
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
          limit 1
        `);
      if (!accountRows[0]) return { authorized: false, invites: [] };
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
        invites: rows.map((row) => ({
          id: String(row.id),
          teamId: String(row.team_id),
          teamName: String(row.team_name),
          teamZone: row.team_zone === null || row.team_zone === void 0 ? null : String(row.team_zone),
          roleInTeam: String(row.role_in_team),
          status: String(row.status),
          invitedByAccountId: row.invited_by_account_id === null || row.invited_by_account_id === void 0 ? null : String(row.invited_by_account_id),
          createdAt: String(row.created_at),
          acceptedAt: row.accepted_at === null || row.accepted_at === void 0 ? null : String(row.accepted_at)
        }))
      };
    },
    async acceptTeamInvite(input) {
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The invitation is not available for this account or is no longer pending.");
      return { id: String(row.id), teamId: String(row.team_id), roleInTeam: String(row.role_in_team), status: "accepted", memberId: String(row.member_id) };
    },
    async assignFacilityZone(input) {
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
            select admin.id, 'facility_zone_assigned', 'facility', updated.id::text, ${input.correlationId}, ${"Assigned zone " + (zone ?? "\u2205")}
            from updated cross join admin
            returning entity_id
          )
          select updated.id as facility_id, updated.zone
          from updated
          where exists (select 1 from audit where audit.entity_id = updated.id::text)
        `);
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The Admin session is not authorized or the facility is unavailable.");
      return { facilityId: String(row.facility_id), zone: row.zone === null || row.zone === void 0 ? null : String(row.zone) };
    },
    async listTeams(input) {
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("Team listing is unavailable.");
      const parseArray = (raw) => {
        if (!Array.isArray(raw)) return [];
        return raw;
      };
      const teams = parseArray(row.teams).map((r) => ({
        id: String(r.id),
        name: String(r.name),
        zone: r.zone === null || r.zone === void 0 ? null : String(r.zone),
        description: r.description === null || r.description === void 0 ? null : String(r.description),
        createdByAccountId: r.created_by_account_id === null || r.created_by_account_id === void 0 ? null : String(r.created_by_account_id),
        createdAt: String(r.created_at),
        memberCount: Number(r.member_count ?? 0)
      }));
      const members = parseArray(row.members).map((r) => ({
        id: String(r.id),
        teamId: String(r.team_id),
        accountId: String(r.account_id),
        authUserId: String(r.auth_user_id ?? ""),
        roleInTeam: String(r.role_in_team),
        status: String(r.status),
        addedByAccountId: r.added_by_account_id === null || r.added_by_account_id === void 0 ? null : String(r.added_by_account_id),
        createdAt: String(r.created_at),
        revokedAt: r.revoked_at === null || r.revoked_at === void 0 ? null : String(r.revoked_at)
      }));
      const invites = parseArray(row.invites).map((r) => ({
        id: String(r.id),
        teamId: String(r.team_id),
        email: String(r.email),
        roleInTeam: String(r.role_in_team),
        status: String(r.status),
        invitedByAccountId: r.invited_by_account_id === null || r.invited_by_account_id === void 0 ? null : String(r.invited_by_account_id),
        createdAt: String(r.created_at),
        acceptedAt: r.accepted_at === null || r.accepted_at === void 0 ? null : String(r.accepted_at),
        revokedAt: r.revoked_at === null || r.revoked_at === void 0 ? null : String(r.revoked_at)
      }));
      return { authorized: Boolean(row.authorized), data: { teams, members, invites } };
    },
    async createTeam(input) {
      const name = input.name.trim();
      if (name.length < 1 || name.length > 60) throw new FieldPilotPolicyError("A team name between 1 and 60 characters is required.");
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
          select created.created_by_account_id, 'team_created', 'team', created.id::text, ${input.correlationId}, ${"Created team " + name}
          from created
          returning entity_id
        )
        select created.id, created.name, created.zone
        from created
        where exists (select 1 from audit where audit.entity_id = created.id::text)
      `);
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The Admin session is not authorized to create teams.");
      return { id: String(row.id), name: String(row.name), zone: row.zone === null || row.zone === void 0 ? null : String(row.zone) };
    },
    async inviteTeamMember(input) {
      const email = input.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new FieldPilotPolicyError("A valid email is required for the invite.");
      if (input.roleInTeam !== "lead" && input.roleInTeam !== "member") throw new FieldPilotPolicyError("roleInTeam must be lead or member.");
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
          select admin.id, 'team_invite_created', 'team_invite', invite.id::text, ${input.correlationId}, ${"Invited " + email + " to team " + input.teamId}
          from invite cross join admin
          returning entity_id
        )
        select invite.id, invite.team_id, invite.email, invite.role_in_team, invite.status
        from invite
        where exists (select 1 from audit where audit.entity_id = invite.id::text)
      `);
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The Admin session is not authorized or the team is unavailable.");
      return { id: String(row.id), teamId: String(row.team_id), email: String(row.email), roleInTeam: String(row.role_in_team), status: String(row.status) };
    },
    async revokeTeamInvite(input) {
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The Admin session is not authorized or the invite is no longer pending.");
      return { id: String(row.id), status: "revoked" };
    },
    async setTeamMemberStatus(input) {
      if (input.roleInTeam !== "lead" && input.roleInTeam !== "member") throw new FieldPilotPolicyError("roleInTeam must be lead or member.");
      if (input.status !== "active" && input.status !== "revoked") throw new FieldPilotPolicyError("status must be active or revoked.");
      if (input.reason.trim().length < 3) throw new FieldPilotPolicyError("A reason at least 3 characters is required.");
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The Admin session is not authorized or the membership is unavailable.");
      return { teamId: String(row.team_id), accountId: String(row.account_id), roleInTeam: String(row.role_in_team), status: String(row.status) };
    },
    async getAdminConsole(input) {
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
      const row = rows[0];
      if (!row || Number(row.is_admin) === 0) return { authorized: false, pendingClaims: 0, pendingActivations: 0, operatorRuns: 0, auditEventsToday: 0, pendingReports: 0 };
      return { authorized: true, pendingClaims: Number(row.pending_claims), pendingActivations: Number(row.pending_activations), operatorRuns: Number(row.operator_runs), auditEventsToday: Number(row.audit_today), pendingReports: Number(row.pending_reports ?? 0) };
    },
    async setFacilityOperationalState(input) {
      if (!FACILITY_OPERATIONAL_STATES.includes(input.state) || input.reason.trim().length < 3 || input.reason.trim().length > 1e3) {
        throw new FieldPilotPolicyError("A valid operational state and a bounded reason are required.");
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The Admin session is not authorized or the facility is unavailable.");
      return { facilityId: String(row.id), operationalState: String(row.operational_state) };
    },
    async setSellerFacilityOperationalState(input) {
      if (!FACILITY_OPERATIONAL_STATES.includes(input.state)) {
        throw new FieldPilotPolicyError("A valid operational state is required.");
      }
      const reason = input.state === "ouvert" ? "Ouverture d\xE9clar\xE9e par le vendeur" : "Fermeture d\xE9clar\xE9e par le vendeur";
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The Seller session is not authorized for this facility or the facility is unavailable.");
      return { facilityId: String(row.id), operationalState: String(row.operational_state) };
    },
    async correctFacilitySalesCounter(input) {
      if (!Number.isInteger(input.qualifyingSales) || input.qualifyingSales < 0 || input.qualifyingSales > 3 || input.reason.trim().length < 3 || input.reason.trim().length > 1e3) {
        throw new FieldPilotPolicyError("A counter value between 0 and 3 and a bounded reason are required.");
      }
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The Admin session is not authorized, the facility is unavailable, or the counter already holds that value.");
      return { facilityId: String(row.id), qualifyingSales: Number(row.qualifying_sales), previousQualifyingSales: Number(row.previous_sales) };
    },
    async listAdminAuditEvents(input) {
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        join v2_account_roles ar on ar.account_id = a.id and ar.role = 'admin' AND ar.status = 'active'
        where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
        limit 1
      `);
      if (!authorizationRows[0]) return { authorized: false, events: [] };
      const limit = Math.min(Math.max(Math.trunc(input.limit ?? 50), 1), 100);
      const eventType = input.eventType?.trim() ?? "";
      const rows = eventType ? await retryDatabase(() => sql`
            select e.id, e.event_type, e.entity_type, e.entity_id, e.actor_account_id, e.reason, e.created_at,
              f.name as facility_name, f.latitude, f.longitude
            from v2_audit_events e
            left join v2_facilities f on e.entity_type = 'facility' and f.id::text = e.entity_id
            where e.event_type = ${eventType}
            order by e.created_at desc, e.id desc
            limit ${limit}
          `) : await retryDatabase(() => sql`
            select e.id, e.event_type, e.entity_type, e.entity_id, e.actor_account_id, e.reason, e.created_at,
              f.name as facility_name, f.latitude, f.longitude
            from v2_audit_events e
            left join v2_facilities f on e.entity_type = 'facility' and f.id::text = e.entity_id
            order by e.created_at desc, e.id desc
            limit ${limit}
          `);
      return { authorized: true, events: rows.map((row) => ({ id: String(row.id), eventType: String(row.event_type), entityType: String(row.entity_type), entityId: String(row.entity_id), actorAccountId: row.actor_account_id === null ? null : String(row.actor_account_id), reason: row.reason === null ? null : String(row.reason), createdAt: new Date(String(row.created_at)).toISOString(), facilityName: row.facility_name === null ? null : String(row.facility_name), latitude: row.latitude === null ? null : Number(row.latitude), longitude: row.longitude === null ? null : Number(row.longitude) })) };
    },
    async createSellerFacility(input) {
      const typeValid = input.facilityType === "fixe" || input.facilityType === "mobile" || input.facilityType === "digital";
      const nameValid = input.name.trim().length > 0 && input.name.trim().length <= 180;
      const keyValid = input.idempotencyKey.trim().length > 0 && input.idempotencyKey.length <= 180;
      const latitudeValid = input.latitude === null || Number.isFinite(input.latitude) && input.latitude >= -90 && input.latitude <= 90;
      const longitudeValid = input.longitude === null || Number.isFinite(input.longitude) && input.longitude >= -180 && input.longitude <= 180;
      const rayonValid = input.rayonKm === null || Number.isFinite(input.rayonKm) && input.rayonKm > 0 && input.rayonKm <= 500;
      const contactValid = (v) => v === null || v.trim().length >= 5 && v.trim().length <= 40;
      if (!typeValid || !nameValid || !keyValid || !latitudeValid || !longitudeValid || !rayonValid || !contactValid(input.contactPhone) || !contactValid(input.contactWhatsapp)) {
        throw new SellerCataloguePolicyError("INVALID_INPUT");
      }
      if (input.facilityType !== "digital" && (input.latitude === null || input.longitude === null)) {
        throw new SellerCataloguePolicyError("INVALID_INPUT");
      }
      if (input.rayonKm !== null && input.facilityType !== "mobile") {
        throw new SellerCataloguePolicyError("INVALID_INPUT");
      }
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
      if (input.latitude !== null && input.longitude !== null) {
        const box = 0.01;
        const candidateRows = await retryDatabase(() => sql`
          select f.id, f.name, f.latitude, f.longitude
          from v2_facilities f
          where f.latitude between ${input.latitude - box} and ${input.latitude + box}
            and f.longitude between ${input.longitude - box} and ${input.longitude + box}
            and f.trust_state <> 'rejected'
            and not exists (
              select 1 from v2_accounts a
              where a.auth_user_id = ${input.authUserId} and a.id = f.account_id
            )
          limit 200
        `);
        const shadowed = findShadowedPlace(
          candidateRows.map((r) => ({ id: String(r.id), name: String(r.name), latitude: Number(r.latitude), longitude: Number(r.longitude) })),
          { name: input.name, latitude: input.latitude, longitude: input.longitude }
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
      const row = rows[0];
      if (!row) {
        const slotRows = await retryDatabase(() => sql`
          select count(*)::int as available
          from v2_facility_slots fs
          join v2_accounts a on a.id = fs.account_id
          where a.auth_user_id = ${input.authUserId} and a.suspended_at is null and fs.status = 'available'
        `);
        const available = Number(slotRows[0]?.available ?? 0);
        if (available === 0) throw new SlotPolicyError("Aucun emplacement disponible : achetez un emplacement pour cr\xE9er une autre facilit\xE9.");
        throw new SellerCataloguePolicyError("FORBIDDEN_OR_SLOT_REQUIRED");
      }
      return { facilityId: String(row.facility_id), slotId: String(row.slot_id), trustState: "unconfirmed", facilityType: input.facilityType, created: row.created === true };
    },
    async getSellerSlotStanding(input) {
      const rows = await retryDatabase(() => sql`
        select fs.source, fs.status
        from v2_facility_slots fs
        join v2_accounts a on a.id = fs.account_id
        where a.auth_user_id = ${input.authUserId} and a.suspended_at is null
      `);
      const facts = rows.map((r) => ({ source: String(r.source), status: String(r.status) }));
      return {
        standing: slotStanding(facts),
        slotPriceMinor: convertUsdMinorToLocal(OMNI_SLOT_PRICE_USD_MINOR, OMNI_DEFAULT_LOCAL_CURRENCY),
        billingCurrency: OMNI_DEFAULT_LOCAL_CURRENCY
      };
    },
    async purchaseFacilitySlot(input) {
      if (!input.idempotencyKey.trim() || input.idempotencyKey.length > 180) throw new SlotPolicyError("A bounded idempotency key is required to purchase a slot.");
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
      const row = rows[0];
      if (!row) {
        const balanceRows = await retryDatabase(() => sql`
          select coalesce(sum(case when e.kind in ('recharge', 'bonus_grant', 'reversal', 'coupon_credit') then e.amount_minor else -e.amount_minor end), 0)::int as balance_minor
          from v2_wallet_ledger_entries e
          join v2_wallets w on w.id = e.wallet_id
          join v2_accounts a on a.id = w.account_id
          where a.auth_user_id = ${input.authUserId} and e.status = 'confirmed'
        `);
        const balance = Number(balanceRows[0]?.balance_minor ?? 0);
        throw new SlotPolicyError(`Solde insuffisant pour acheter un emplacement (${priceMinor} requis, ${Math.max(0, balance)} disponible).`);
      }
      return { slotId: row.slot_id === null || row.slot_id === void 0 ? null : String(row.slot_id), walletId: String(row.wallet_id), amountMinor: Number(row.amount_minor), billingCurrency: OMNI_DEFAULT_LOCAL_CURRENCY, purchased: row.purchased === true };
    },
    async updateSellerFacilityContact(input) {
      const contactValid = (v) => v === null || v.trim().length >= 5 && v.trim().length <= 40;
      if (!contactValid(input.contactPhone) || !contactValid(input.contactWhatsapp)) {
        throw new SellerCataloguePolicyError("INVALID_INPUT");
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
      const row = rows[0];
      if (!row) throw new SellerCataloguePolicyError("FORBIDDEN_OR_FACILITY_NOT_FOUND");
      return {
        facilityId: String(row.facility_id),
        contactPhone: row.contact_phone === null || row.contact_phone === void 0 ? null : String(row.contact_phone),
        contactWhatsapp: row.contact_whatsapp === null || row.contact_whatsapp === void 0 ? null : String(row.contact_whatsapp)
      };
    },
    // POINT 6 (2026-10-16) — le vendeur DÉCLARE les moyens de paiement acceptés au point de
    // remise. Avant, la Room proposait deux boutons figés (Mobile Money, cash) : le vendeur
    // n'avait aucun endroit pour dire ce qu'il accepte, l'acheteur ne choisissait rien.
    // Null = non déclaré (l'acheteur voit les deux, repli honnête) ; sinon un sous-ensemble
    // non vide de {cash, mobile_money} — le CHECK de la migration 072 le garantit.
    async updateSellerPaymentMethods(input) {
      const allowed = /* @__PURE__ */ new Set(["cash", "mobile_money"]);
      const cleaned = input.methods === null ? null : Array.from(new Set(input.methods.filter((m) => allowed.has(m))));
      if (cleaned !== null && (cleaned.length === 0 || cleaned.length > 2)) {
        throw new SellerCataloguePolicyError("INVALID_INPUT");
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
      const row = rows[0];
      if (!row) throw new SellerCataloguePolicyError("FORBIDDEN_OR_FACILITY_NOT_FOUND");
      return {
        facilityId: String(row.facility_id),
        methods: Array.isArray(row.accepted_payment_methods) ? row.accepted_payment_methods.map((m) => String(m)) : null
      };
    },
    // BRANCHES-MOBILE-POSITION — a mobile seller (ambulant) says "je suis ici". The point moves;
    // the declaration is timestamped but NEVER marked verified (S-31): `position_declared_at`
    // records the seller's own claim, `position_verified_at` stays untouched. A `digital`
    // facility has an immaterial origin and no place to move — the write is refused. Out-of-zone
    // coordinates are refused too (the same perimeter that gates routing and import, S-15).
    async declareSellerFacilityPosition(input) {
      if (!Number.isFinite(input.latitude) || input.latitude < -90 || input.latitude > 90 || !Number.isFinite(input.longitude) || input.longitude < -180 || input.longitude > 180) {
        throw new SellerCataloguePolicyError("INVALID_COORDINATES");
      }
      if (!isInsidePilotZone({ latitude: input.latitude, longitude: input.longitude })) {
        throw new SellerCataloguePolicyError("OUT_OF_ZONE");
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
      const row = rows[0];
      if (!row) throw new SellerCataloguePolicyError("FORBIDDEN_OR_FACILITY_NOT_FOUND");
      return {
        facilityId: String(row.facility_id),
        latitude: Number(row.latitude),
        longitude: Number(row.longitude),
        positionDeclaredAt: String(row.position_declared_at),
        facilityType: row.facility_type === "fixe" || row.facility_type === "mobile" || row.facility_type === "digital" ? String(row.facility_type) : null
      };
    },
    async createPublicFacilityImport(input) {
      if (input.provider !== "openstreetmap" || !input.sourceRef.trim() || !input.name.trim() || !Number.isFinite(input.latitude) || !Number.isFinite(input.longitude) || input.latitude < -90 || input.latitude > 90 || input.longitude < -180 || input.longitude > 180) {
        throw new FieldPilotPolicyError("The public facility import payload is invalid.");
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
      const actor = actorRows[0];
      if (!actor) throw new FieldPilotPolicyError("An active Omni operator role is required for public imports.");
      let sourceRows = await retryDatabase(() => sql`
        select id from v2_public_sources where provider = ${input.provider} limit 1
      `);
      if (!sourceRows[0]) {
        sourceRows = await retryDatabase(() => sql`
          insert into v2_public_sources (provider, attribution)
          values (${input.provider}, ${input.attribution})
          returning id
        `);
      }
      const source = sourceRows[0];
      if (!source) throw new FieldPilotPolicyError("The public source could not be prepared.");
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
          select id, ${String(source.id)}::uuid, ${input.sourceRef.trim()}, ${JSON.stringify({ provider: input.provider, name: input.name.trim(), category: input.category?.trim() || null, latitude: input.latitude, longitude: input.longitude, address: input.address?.trim() || null, ...input.intakeTier ? { intake_tier: input.intakeTier } : {} })}::jsonb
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The public facility import did not produce a recoverable result.");
      return { runId: String(row.run_id), facilityId: String(row.facility_id), sourceRef: input.sourceRef.trim(), created: row.created === true, trust: "unclaimed" };
    },
    async listOperatorRuns(input) {
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        join v2_account_roles ar on ar.account_id = a.id and ar.role in ('operator', 'reviewer') and ar.status = 'active'
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        limit 1
      `);
      if (!authorizationRows[0]) return { authorized: false, runs: [] };
      const rows = await retryDatabase(() => sql`
        select r.id, r.operation, r.provider, r.outcome, r.result_count, r.error_class, r.started_at, r.finished_at
        from v2_operator_runs r
        join v2_accounts a on a.id = r.operator_account_id
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        order by r.started_at desc, r.id desc
        limit 100
      `);
      return { authorized: true, runs: rows.map((row) => ({ id: String(row.id), operation: String(row.operation), provider: row.provider === null ? null : String(row.provider), outcome: String(row.outcome), resultCount: Number(row.result_count), errorClass: row.error_class === null ? null : String(row.error_class), startedAt: new Date(String(row.started_at)).toISOString(), finishedAt: row.finished_at === null ? null : new Date(String(row.finished_at)).toISOString() })) };
    },
    async canUploadClaimEvidence(input) {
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
      return Boolean(rows[0]);
    },
    async getClaimEvidenceForViewer(input) {
      if (!Number.isInteger(input.index) || input.index < 0 || input.index >= 12) throw new FieldPilotPolicyError("The evidence index is invalid.");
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
      const row = rows[0];
      if (!row) return null;
      return { objectKey: String(row.object_key), evidenceKind: String(row.evidence_kind), contentType: row.content_type === null ? null : String(row.content_type), size: row.size === null ? null : Number(row.size) };
    },
    async createClaimDraft(input) {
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The facility is unavailable for a claim or already claimed by another account.");
      return { requestId: String(row.request_id), facilityId: String(row.facility_id), state: row.state ? String(row.state) : "draft", version: Number(row.version), created: row.created === true };
    },
    // DEC-V2-30 claim-by-OSM-reference. A place known ONLY from the map tiles has no row, so
    // createClaimDraft cannot be reached. One guarded statement resolves or materialises the
    // facility AND creates the draft: the claim is the moment of materialisation (no OSM call,
    // no backfill, no eager import).
    async createClaimDraftFromOsmRef(input) {
      const osmType = input.osmType;
      const osmId = input.osmId;
      const name = String(input.name ?? "").trim();
      const category = input.category === null || input.category === void 0 ? null : String(input.category).trim() || null;
      const address = input.address === null || input.address === void 0 ? null : String(input.address).trim() || null;
      const intakeTier = input.intakeTier;
      if (osmType !== "node" && osmType !== "way" && osmType !== "relation") throw new FieldPilotPolicyError("The OpenStreetMap reference type is invalid.");
      if (!Number.isSafeInteger(osmId) || osmId < 1) throw new FieldPilotPolicyError("The OpenStreetMap reference id is invalid.");
      if (name.length < 1 || name.length > 180) throw new FieldPilotPolicyError("The facility name must be 1 to 180 characters.");
      if (!Number.isFinite(input.latitude) || input.latitude < -90 || input.latitude > 90) throw new FieldPilotPolicyError("The facility latitude is invalid.");
      if (!Number.isFinite(input.longitude) || input.longitude < -180 || input.longitude > 180) throw new FieldPilotPolicyError("The facility longitude is invalid.");
      if (category !== null && category.length > 120 || address !== null && address.length > 240) throw new FieldPilotPolicyError("The facility category or address is too long.");
      if (intakeTier !== "pilot" && intakeTier !== "world" && intakeTier !== "quarantine") throw new FieldPilotPolicyError("The intake tier is invalid.");
      const sourceRef = `${osmType}/${osmId}`;
      const rawMetadata = JSON.stringify({
        provider: "openstreetmap",
        name,
        category,
        latitude: input.latitude,
        longitude: input.longitude,
        address,
        intake_tier: intakeTier,
        origin: "claim-on-sight"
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The facility is unavailable for a claim or already claimed by another account.");
      return {
        requestId: String(row.request_id),
        facilityId: String(row.facility_id),
        state: row.state ? String(row.state) : "draft",
        version: Number(row.version),
        created: row.created === true,
        materialized: row.materialized === true
      };
    },
    // MV1 X03 — deep-link d'une notification vers sa demande : lecture membre-scopée
    // (demandeur) ou reviewer actif. Un étranger reçoit la même absence qu'un id inconnu.
    async getClaimRequest(input) {
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(input.requestId)) throw new FieldPilotPolicyError("The claim request id is invalid.");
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
      const row = rows[0];
      if (!row) return null;
      return {
        requestId: String(row.id),
        facilityId: String(row.facility_id),
        state: String(row.state),
        version: Number(row.version)
      };
    },
    async cancelClaim(input) {
      if (!Number.isInteger(input.version) || input.version < 1) throw new FieldPilotPolicyError("The claim version is invalid.");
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The claim cannot be cancelled from this account or version.");
      return { requestId: String(row.request_id), facilityId: String(row.facility_id), state: "cancelled", version: Number(row.version) };
    },
    async submitClaimEvidence(input) {
      const allowedKinds = /* @__PURE__ */ new Set(["identity", "company", "facility", "product", "service", "location"]);
      if (!Number.isInteger(input.version) || input.version < 1 || !Array.isArray(input.evidence) || input.evidence.length < 1 || input.evidence.length > 12 || input.evidence.some((item) => !allowedKinds.has(item.evidenceKind) || typeof item.objectKey !== "string" || !item.objectKey.startsWith("private://omni/") || item.objectKey.length > 512 || /(?:https?:|data:|\s)/i.test(item.objectKey) || item.checksum !== null && item.checksum !== void 0 && (typeof item.checksum !== "string" || item.checksum.length > 128))) {
        throw new FieldPilotPolicyError("Provide one to twelve typed private evidence references; raw files and public URLs are not accepted.");
      }
      if (!hasPrivateBlobConfiguration()) throw new EvidenceStoragePolicyError("Private evidence storage is not configured; the claim remains a resumable draft.");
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
      if (!candidateRows[0]) throw new FieldPilotPolicyError("The claim cannot be submitted from this account or version.");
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The claim cannot be submitted from this account or version.");
      return { requestId: String(row.request_id), facilityId: String(row.facility_id), state: "submitted", facilityTrust: "verification_submitted", version: Number(row.version), evidenceCount: Number(row.evidence_count), created: true };
    },
    async ensureSellerKycDraft(input) {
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("Ce lieu n\u2019appartient pas \xE0 votre compte vendeur.");
      return {
        requestId: String(row.request_id),
        facilityId: String(row.facility_id),
        state: String(row.state),
        version: Number(row.version),
        created: row.created === true
      };
    },
    async submitSellerKycEvidence(input) {
      const allowedKinds = /* @__PURE__ */ new Set(["identity", "company", "facility", "product", "service", "location"]);
      if (!Number.isInteger(input.version) || input.version < 1 || !Array.isArray(input.evidence) || input.evidence.length < 1 || input.evidence.length > 12 || input.evidence.some((item) => !allowedKinds.has(item.evidenceKind) || typeof item.objectKey !== "string" || !item.objectKey.startsWith("private://omni/") || item.objectKey.length > 512 || /(?:https?:|data:|\s)/i.test(item.objectKey) || item.checksum !== null && item.checksum !== void 0 && (typeof item.checksum !== "string" || item.checksum.length > 128))) {
        throw new FieldPilotPolicyError("Joignez au moins une photo ou un document PDF valide.");
      }
      if (!hasPrivateBlobConfiguration()) throw new EvidenceStoragePolicyError("Le coffre priv\xE9 de justificatifs n\u2019est pas configur\xE9 dans cet environnement.");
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
      if (!candidateRows[0]) throw new FieldPilotPolicyError("Ce dossier ne peut pas \xEAtre soumis depuis ce compte.");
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("Ce dossier KYC n\u2019a pas pu \xEAtre soumis.");
      return {
        requestId: String(row.request_id),
        facilityId: String(row.facility_id),
        state: "submitted",
        facilityTrust: "verification_submitted",
        version: Number(row.version),
        evidenceCount: Number(row.evidence_count),
        created: true
      };
    },
    async recordExternalKycOutcome(input) {
      const payload = JSON.stringify({
        provider: "didit",
        sessionId: input.sessionId,
        status: input.status,
        facilityId: input.facilityId
      });
      await retryDatabase(() => sql`
        insert into v2_audit_events (event_type, entity_type, entity_id, payload, correlation_id)
        values ('external_kyc_status', 'verification_request', ${input.requestId}, ${payload}::jsonb, ${input.correlationId})
      `);
    },
    async listReviewQueue(input) {
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        join v2_account_roles ar on ar.account_id = a.id and ar.role = 'reviewer' and ar.status = 'active'
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        limit 1
      `);
      if (!authorizationRows[0]) return { authorized: false, requests: [] };
      const reviewerAccountId = String(authorizationRows[0].id);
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
        requests: rows.map((row) => {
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
            zone: row.zone === null || row.zone === void 0 ? null : String(row.zone),
            isSellerKyc: row.is_seller_kyc === true,
            submittedPhone: row.submitted_phone === null || row.submitted_phone === void 0 ? null : String(row.submitted_phone),
            submittedNote: row.submitted_note === null || row.submitted_note === void 0 ? null : String(row.submitted_note),
            evidenceItems: orderedKinds.map((kind, index) => ({ index, evidenceKind: kind }))
          };
        })
      };
    },
    async reviewFacilityClaim(input) {
      if (!["certified", "rejected", "needs_more_evidence"].includes(input.outcome) || input.reason.trim().length < 3 || input.reason.trim().length > 1e3) {
        throw new FieldPilotPolicyError("A review outcome and a bounded reason are required.");
      }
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The claim is not reviewable by this reviewer or is no longer pending.");
      if (input.outcome === "certified") {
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
      const facilityTrust = row.facility_trust ? String(row.facility_trust) : input.outcome === "certified" ? "unconfirmed" : input.outcome === "needs_more_evidence" ? "verification_draft" : "rejected";
      return { requestId: String(row.request_id), facilityId: String(row.facility_id), outcome: input.outcome, state: input.outcome, facilityTrust, version: Number(row.version) };
    },
    async listSellerActivationQueue(input) {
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
      if (!rows.length && !reviewerRows.length) {
        throw new FieldPilotPolicyError("The account is not authorized to review seller activation.");
      }
      return { candidates: rows.map((row) => ({ accountId: String(row.account_id), authUserId: String(row.auth_user_id), onboardingState: String(row.onboarding_state), facilityCount: Number(row.facility_count), createdAt: new Date(String(row.created_at)).toISOString(), suspended: row.suspended_at !== null })) };
    },
    async activateSellerAccount(input) {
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The account is not eligible for separate seller activation.");
      return { accountId: String(row.id), onboardingState: "seller_ready", activated: true };
    },
    async setSellerAccountSuspension(input) {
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The account is not eligible for this suspension change.");
      return { accountId: String(row.id), suspended: input.suspended };
    },
    async listNotificationInbox(input) {
      const rows = await retryDatabase(() => sql`
        select e.id, e.event_type, e.entity_type, e.entity_id, e.state, e.created_at, e.seen_at, e.payload
        from v2_notification_events e
        join v2_accounts a on a.id = e.recipient_account_id
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        order by e.created_at desc, e.id desc
        limit 100
      `);
      return { notifications: rows.map((row) => {
        const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
        const outcome = payload.outcome;
        return { id: String(row.id), eventType: String(row.event_type), entityType: String(row.entity_type), entityId: String(row.entity_id), state: String(row.state), createdAt: new Date(String(row.created_at)).toISOString(), seenAt: row.seen_at === null ? null : new Date(String(row.seen_at)).toISOString(), ...outcome === "certified" || outcome === "needs_more_evidence" || outcome === "rejected" ? { reviewOutcome: outcome } : {} };
      }) };
    },
    async markNotificationSeen(input) {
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The notification is not available to this account.");
      return { notificationId: String(row.id), seen: true };
    },
    async upsertWebPushSubscription(input) {
      if (!/^https:\/\//.test(input.endpoint) || input.endpoint.length > 2048 || !input.p256dh.trim() || !input.auth.trim() || (input.userAgent?.length ?? 0) > 512) {
        throw new FieldPilotPolicyError("The Web Push subscription payload is invalid.");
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("The subscription account is not available.");
      return { subscriptionId: String(row.id), state: "granted", created: row.created === true };
    },
    async revokeWebPushSubscription(input) {
      if (!/^https:\/\//.test(input.endpoint) || input.endpoint.length > 2048) throw new FieldPilotPolicyError("The Web Push endpoint is invalid.");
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
      if (!rows[0]) throw new FieldPilotPolicyError("The subscription is not available to this account.");
      return { revoked: true, endpoint: input.endpoint };
    },
    async listWebPushSubscriptionStatus(input) {
      const rows = await retryDatabase(() => sql`
        select count(*)::int as active
        from v2_web_push_subscriptions s
        join v2_accounts a on a.id = s.account_id
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
          and s.permission_state = 'granted'
          and s.revoked_at is null
      `);
      return { active: Number(rows[0]?.active ?? 0) };
    },
    // Web Push — la file que personne ne dépilait. Un événement vise un compte ; on
    // ramasse TOUS ses appareils vivants pour livrer une fois par compte.
    async listPendingPushDeliveries(input) {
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
      return rows.map((row) => ({
        deliveryId: String(row.delivery_id),
        attemptCount: Number(row.attempt_count ?? 0),
        payload: row.payload ?? {},
        entityType: row.entity_type === null || row.entity_type === void 0 ? null : String(row.entity_type),
        entityId: row.entity_id === null || row.entity_id === void 0 ? null : String(row.entity_id),
        targets: Array.isArray(row.targets) ? row.targets : []
      }));
    },
    async markPushDeliveryDelivered(input) {
      await retryDatabase(() => sql`
        update v2_notification_deliveries
        set state = 'delivered', delivered_at = now(), provider_reference = ${input.providerReference}
        where id = ${input.deliveryId}
      `);
    },
    async markPushDeliveryRetry(input) {
      await retryDatabase(() => sql`
        update v2_notification_deliveries
        set state = 'retrying', attempt_count = ${input.attemptCount}, next_attempt_at = ${input.nextAttemptAt}::timestamptz, last_error_class = ${input.errorClass}
        where id = ${input.deliveryId}
      `);
    },
    async markPushDeliveryExhausted(input) {
      await retryDatabase(() => sql`
        update v2_notification_deliveries
        set state = 'exhausted', attempt_count = attempt_count + 1, last_error_class = ${input.errorClass}
        where id = ${input.deliveryId}
      `);
    },
    // Un endpoint 404/410 n'existe plus : on révoque l'abonnement pour ne plus le viser.
    async revokePushEndpoints(input) {
      if (input.endpoints.length === 0) return 0;
      const rows = await retryDatabase(() => sql`
        update v2_web_push_subscriptions
        set permission_state = 'revoked', revoked_at = coalesce(revoked_at, now())
        where endpoint = any(${input.endpoints}::text[])
          and permission_state = 'granted'
        returning endpoint
      `);
      return rows.length;
    },
    async listPublicFacilities(bounds, query, category, constraints) {
      return retryDatabase(async () => {
        const [west, south, east, north] = bounds ?? [-180, -90, 180, 90];
        const queryText = query?.trim() ?? "";
        const namePattern = buildWordBoundaryPattern(queryText);
        const categoryText = category?.trim() ?? "";
        const budgetMaxMinor = constraints?.budgetMaxMinor ?? null;
        const budgetCurrency = (constraints?.budgetCurrency?.trim() || "XOF").toUpperCase();
        const budgetRatePerUsdMinor = constraints?.budgetRatePerUsdMinor ?? 500;
        const quantiteMin = constraints?.quantiteMin ?? null;
        const rayonKm = constraints?.rayonKm ?? null;
        const operationalState = constraints?.operationalState ?? null;
        const channel = constraints?.channel ?? "all";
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
            ${channel === "digital" ? sql`and (f.facility_type = 'digital' or coalesce(e.social_links ->> 'website', '') <> '')` : channel === "physical" ? sql`and (f.facility_type is null or f.facility_type in ('fixe', 'mobile'))` : channel === "service" ? sql`and (translate(lower(coalesce(f.category, '') || ' ' || coalesce(e.category, '') || ' ' || coalesce(f.description, '') || ' ' || coalesce(e.bio, '')), ${ACCENT_FOLD_FROM}, ${ACCENT_FOLD_TO}) ~ 'service|reparation|livraison|abonnement|artisan|installation|coiffure|conseil' or exists (select 1 from v2_products sp where sp.facility_id = f.id and sp.publication_state = 'published' and translate(lower(coalesce(sp.category, '') || ' ' || coalesce(sp.name, '') || ' ' || coalesce(sp.description, '')), ${ACCENT_FOLD_FROM}, ${ACCENT_FOLD_TO}) ~ 'service|reparation|abonnement|livraison|forfait|prestation|maintenance'))` : sql``}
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
        return rows.map(toFacility);
      });
    },
    /**
     * X5 — compte public honnête pour la preuve sociale de l'onboarding.
     * Réutilise EXACTEMENT la porte de visibilité de `listPublicFacilities`
     * (états de confiance publics), sans filtre géo (la recherche publique n'en a
     * pas par défaut). Le chiffre affiché = « ce que la carte montre », jamais un
     * total interne trompeur. Aucun frais (S-15).
     */
    async getPublicStats() {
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
      const row = rows[0];
      return { facilities: Number(row?.facilities ?? 0), offers: Number(row?.offers ?? 0) };
    },
    async getFacilityDetail(id) {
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
      const row = facilities[0];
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
      return { ...toFacility(row), products: products.map(toProduct) };
    },
    /**
     * R-E (S-11) — level ENTITY: find an OFFERER by its identity.
     * Public read (D-05: browsing needs no account). Never returns contact (E-2),
     * and never filters on offer constraints (E-5) — those belong to the offer level.
     */
    async searchPublicEntities(query, channel) {
      const queryText = query?.trim() ?? "";
      const namePattern = buildWordBoundaryPattern(queryText);
      const activeChannel = channel ?? "all";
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
          ${activeChannel === "digital" ? sql`and (f.facility_type = 'digital' or coalesce(e.social_links ->> 'website', '') <> '' or f.id is null)` : activeChannel === "physical" ? sql`and (f.id is not null and (f.facility_type is null or f.facility_type in ('fixe', 'mobile')))` : activeChannel === "service" ? sql`and translate(lower(coalesce(e.category, f.category, '') || ' ' || coalesce(e.bio, '') || ' ' || coalesce(e.display_name, '')), ${ACCENT_FOLD_FROM}, ${ACCENT_FOLD_TO}) ~ 'service|reparation|livraison|abonnement|artisan|installation|coiffure|conseil'` : sql``}
        group by e.id, e.display_name, e.kind, e.trust_state, e.archetype, e.bio, e.logo_url, e.cover_url, e.social_links, f.category, f.address, f.latitude, f.longitude, f.facility_type
        order by e.trust_state = 'certified' desc, count(p.id) desc, e.display_name
        limit 100
      `);
      return rows.map(toEntity);
    },
    /** R-E (S-11) — the entity's public page: identity + digital showcase + branches + published offers. No contact. */
    async getPublicEntity(id) {
      const isMissingColumnError = (err) => {
        if (!err || typeof err !== "object") return false;
        const code = err.code;
        const message = String(err.message ?? "");
        return code === "42703" || /column .* does not exist/i.test(message);
      };
      let rows;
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
        `);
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
        `);
      }
      const row = rows[0];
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
        `)
      ]);
      const branches = branchRows.map((b) => ({
        id: String(b.id),
        name: String(b.name),
        category: b.category === null || b.category === void 0 ? null : String(b.category),
        address: b.address === null || b.address === void 0 ? null : String(b.address),
        facilityType: b.facility_type === "fixe" || b.facility_type === "mobile" || b.facility_type === "digital" ? String(b.facility_type) : null,
        operationalState: ["ouvert", "ferme", "temporairement_indisponible"].includes(String(b.operational_state)) ? String(b.operational_state) : "ouvert",
        latitude: b.latitude === null || b.latitude === void 0 ? null : Number(b.latitude),
        longitude: b.longitude === null || b.longitude === void 0 ? null : Number(b.longitude)
      }));
      return {
        ...toEntity(row),
        media: normalizeEntityMedia(row.media),
        socialLinks: normalizeSocialLinks(row.social_links),
        openingHours: normalizeOpeningHours(row.opening_hours),
        parentEntityId: row.parent_entity_id === null || row.parent_entity_id === void 0 ? null : String(row.parent_entity_id),
        branches,
        offers: offers.map(toProduct)
      };
    },
    async rebindDemoSeller(input) {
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
      const target = rows[0];
      if (!target || target.labeled_demo_facility !== true) {
        throw new SellerAuthorizationPolicyError("The labeled Seller demonstration fixture is unavailable.");
      }
      if (target.conflicting_auth_binding === true) {
        throw new SellerAuthorizationPolicyError("This Auth identity is already bound to another Omni account.");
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
      if (!updated[0]) {
        throw new SellerAuthorizationPolicyError("The Seller demonstration fixture could not be safely rebound.");
      }
      return { authorized: true };
    },
    async listSellerCatalogue(input) {
      await retryDatabase(() => sql`select v2_expire_stale_availability()`).catch(() => []);
      await retryDatabase(() => sql`select v2_reconcile_auto_availability()`).catch(() => []);
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        limit 1
      `);
      if (!authorizationRows[0]) return { authorized: false, catalogReady: false, facilities: [], products: [], entities: [] };
      const isMissingColumnError = (err) => {
        if (!err || typeof err !== "object") return false;
        const code = err.code;
        const message = String(err.message ?? "");
        return code === "42703" || /column .* does not exist/i.test(message);
      };
      let facilityRows;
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
        `);
      } catch (err) {
        if (!isMissingColumnError(err)) throw err;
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
        `);
      }
      const facilities = facilityRows.map((row) => ({
        id: String(row.id),
        name: String(row.name),
        category: String(row.category),
        address: row.address === null ? null : String(row.address),
        currency: String(row.currency),
        slotState: "active",
        operationalState: ["ouvert", "ferme", "temporairement_indisponible"].includes(String(row.operational_state)) ? String(row.operational_state) : "ouvert",
        productCount: Number(row.product_count ?? 0),
        facilityType: row.facility_type === "fixe" || row.facility_type === "mobile" || row.facility_type === "digital" ? String(row.facility_type) : null,
        rayonKm: row.rayon_km === null ? null : Number(row.rayon_km),
        trustState: String(row.trust_state ?? "unclaimed"),
        contactPhone: row.contact_phone === null || row.contact_phone === void 0 ? null : String(row.contact_phone),
        contactWhatsapp: row.contact_whatsapp === null || row.contact_whatsapp === void 0 ? null : String(row.contact_whatsapp),
        paymentMethods: Array.isArray(row.accepted_payment_methods) ? row.accepted_payment_methods.map((m) => String(m)) : null,
        positionDeclaredAt: row.position_declared_at === null || row.position_declared_at === void 0 ? null : String(row.position_declared_at),
        entityId: row.entity_id === null || row.entity_id === void 0 ? null : String(row.entity_id),
        entityKind: String(row.entity_kind) === "individu" ? "individu" : "organisation",
        qualifyingSales: Number(row.qualifying_sales ?? 0),
        availabilityProEligible: row.availability_pro_eligible === true
      }));
      const entityMap = /* @__PURE__ */ new Map();
      for (const row of facilityRows) {
        const eid = row.entity_id === null || row.entity_id === void 0 ? null : String(row.entity_id);
        if (!eid || entityMap.has(eid)) continue;
        entityMap.set(eid, {
          id: eid,
          displayName: String(row.entity_display_name ?? row.name ?? ""),
          kind: String(row.entity_kind) === "individu" ? "individu" : "organisation",
          archetype: normalizeEntityArchetype(row.entity_archetype),
          category: row.entity_category === null || row.entity_category === void 0 ? null : String(row.entity_category),
          bio: row.entity_bio === null || row.entity_bio === void 0 ? null : String(row.entity_bio),
          logoUrl: sanitizeExternalUrl(row.entity_logo_url),
          coverUrl: sanitizeExternalUrl(row.entity_cover_url),
          media: normalizeEntityMedia(row.entity_media),
          socialLinks: normalizeSocialLinks(row.entity_social_links),
          openingHours: normalizeOpeningHours(row.entity_opening_hours),
          parentEntityId: row.entity_parent_entity_id === null || row.entity_parent_entity_id === void 0 ? null : String(row.entity_parent_entity_id),
          trustState: String(row.trust_state ?? "unconfirmed"),
          qualifyingSales: Number(row.qualifying_sales ?? 0),
          isPro: row.availability_pro_eligible === true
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
      const products = rows.map((row) => ({
        id: String(row.id),
        entityId: String(row.entity_id),
        entityName: String(row.entity_name),
        facilityId: row.facility_id === null || row.facility_id === void 0 ? null : String(row.facility_id),
        facilityName: row.facility_name === null || row.facility_name === void 0 ? null : String(row.facility_name),
        name: String(row.name),
        description: row.description === null ? null : String(row.description),
        unit: String(row.unit),
        currency: String(row.currency),
        stockLoueOmni: row.quantity_allocated_omni === null || row.quantity_allocated_omni === void 0 ? 0 : Math.max(0, Number(row.quantity_allocated_omni) - Number(row.quantity_reserved_omni ?? 0)),
        prixOriginal: Number(row.price_minor),
        prixReduit: row.net_price_minor === null || row.net_price_minor === void 0 ? Number(row.price_minor) : Number(row.net_price_minor),
        pourcentageReduction: row.discount_kind === "percentage" ? Math.round(Number(row.discount_value ?? 0)) : 0,
        publicationState: String(row.publication_state),
        availabilityState: ["en_stock", "verifie", "a_valider", "bientot"].includes(String(row.availability_state)) ? String(row.availability_state) : "a_valider",
        availabilityExpiresAt: row.availability_expires_at === null || row.availability_expires_at === void 0 ? null : new Date(String(row.availability_expires_at)).toISOString(),
        availabilityProEligible: row.availability_pro_eligible === true,
        autoAvailability: row.auto_availability === true,
        positionKind: OFFER_POSITION_KINDS.includes(String(row.position_kind)) ? String(row.position_kind) : null,
        uniquenessKind: OFFER_UNIQUENESS_KINDS.includes(String(row.uniqueness_kind)) ? String(row.uniqueness_kind) : null,
        handoverKind: OFFER_HANDOVER_KINDS.includes(String(row.handover_kind)) ? String(row.handover_kind) : null,
        priceKind: OFFER_PRICE_KINDS.includes(String(row.price_kind)) ? String(row.price_kind) : null,
        conditionKind: OFFER_CONDITION_KINDS.includes(String(row.condition_kind)) ? String(row.condition_kind) : null,
        media: normalizeProductMedia(row.media)
      }));
      const catalogReady = products.length > 0 && products.some((p) => (p.stockLoueOmni ?? 0) > 0);
      return { authorized: true, facilities, products, entities, catalogReady };
    },
    async createSellerProductDraft(input) {
      if (!input.name.trim() || input.name.trim().length > 180 || !Number.isInteger(input.prixOriginal) || input.prixOriginal <= 0 || !Number.isInteger(input.pourcentageReduction) || input.pourcentageReduction < 1 || input.pourcentageReduction > 100 || !Number.isInteger(input.stockLoueOmni) || input.stockLoueOmni < 0) {
        throw new SellerCataloguePolicyError("INVALID_INPUT");
      }
      const carac = normalizeOfferCharacteristics(input);
      const rejectStock = uniquenessStockRejection(input.stockLoueOmni, carac.uniquenessKind);
      if (rejectStock) throw new SellerCataloguePolicyError("UNIQUENESS_INCOHERENT_STOCK");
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
          select of.id, of.entity_id, ${input.name.trim()}, ${input.description?.trim() || null}, ${input.unit.trim() || "unit"}, ${input.prixOriginal}, ${input.currency.toUpperCase()}, 'percentage', ${input.pourcentageReduction}, ${stockLoueOmni}, ${input.idempotencyKey}, 'draft',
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
      const row = rows[0];
      if (!row) throw new SellerCataloguePolicyError("FORBIDDEN_OR_SLOT_REQUIRED");
      if (String(row.discount_kind) !== "percentage" || Number(row.discount_value) !== input.pourcentageReduction || String(row.name ?? input.name) !== input.name.trim()) throw new SellerCataloguePolicyError("IDEMPOTENCY_CONFLICT");
      return { productId: String(row.id), facilityId: String(row.facility_id), publicationState: "draft", prixReduit: input.prixOriginal - discount };
    },
    /**
     * La nature EXISTANTE d'une offre (propriétaire seulement). Sert à lire la caractéristique que
     * l'appelant n'a pas fournie — sans cette lecture, l'invariant de pièce unique serait
     * contournable par un simple PATCH, et l'édition écraserait la nature de l'offre.
     */
    async readProductUniquenessKindForOwner(input) {
      return readProductUniquenessKind(sql, input.authUserId, input.productId);
    },
    async updateSellerProductDraft(input) {
      if (!input.name.trim() || input.name.trim().length > 180 || !Number.isInteger(input.prixOriginal) || input.prixOriginal <= 0 || !Number.isInteger(input.pourcentageReduction) || input.pourcentageReduction < 1 || input.pourcentageReduction > 100 || !Number.isInteger(input.stockLoueOmni) || input.stockLoueOmni < 0) throw new SellerCataloguePolicyError("INVALID_INPUT");
      const carac = normalizeOfferCharacteristics(input);
      const effectiveUniqueness = carac.uniquenessKind ?? await readProductUniquenessKind(sql, input.authUserId, input.productId);
      const rejectStock = uniquenessStockRejection(input.stockLoueOmni, effectiveUniqueness);
      if (rejectStock) throw new SellerCataloguePolicyError("UNIQUENESS_INCOHERENT_STOCK");
      const stockLoueOmni = normalizeStockForUniqueness(input.stockLoueOmni, effectiveUniqueness);
      const discount = Math.floor(input.prixOriginal * input.pourcentageReduction / 100);
      const rows = await retryDatabase(() => sql`
        update v2_products p
        set name = ${input.name.trim()}, description = ${input.description?.trim() || null}, unit = ${input.unit.trim() || "unit"}, price_minor = ${input.prixOriginal}, currency = ${input.currency.toUpperCase()}, discount_kind = 'percentage', discount_value = ${input.pourcentageReduction}, quantity_allocated_omni = ${stockLoueOmni},
            position_kind = ${carac.positionKind ?? sql`p.position_kind`}, uniqueness_kind = ${carac.uniquenessKind ?? sql`p.uniqueness_kind`}, handover_kind = ${carac.handoverKind ?? sql`p.handover_kind`}, price_kind = ${carac.priceKind ?? sql`p.price_kind`}, condition_kind = ${carac.conditionKind ?? sql`p.condition_kind`},
            updated_at = now()
        from v2_facilities f join v2_accounts a on a.id = f.account_id
        where p.id = ${input.productId}::uuid and p.facility_id = f.id
          and a.auth_user_id = ${input.authUserId} and a.suspended_at is null and a.onboarding_state = 'seller_ready'
          and p.publication_state in ('draft', 'published')
        returning p.id, p.publication_state
      `);
      const row = rows[0];
      if (!row) throw new SellerCataloguePolicyError("FORBIDDEN_OR_NOT_EDITABLE");
      const state = String(row.publication_state) === "published" ? "published" : "draft";
      return { productId: String(row.id), publicationState: state, prixReduit: input.prixOriginal - discount };
    },
    async updateSellerEntityProfile(input) {
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(input.entityId)) throw new SellerCataloguePolicyError("INVALID_INPUT");
      const cleanName = typeof input.displayName === "string" ? input.displayName.trim().slice(0, 140) : null;
      if (input.displayName !== void 0 && !cleanName) throw new SellerCataloguePolicyError("INVALID_INPUT");
      const cleanArchetype = input.archetype === void 0 ? void 0 : normalizeEntityArchetype(input.archetype);
      const cleanCategory = input.category === void 0 ? void 0 : typeof input.category === "string" && input.category.trim() ? input.category.trim().slice(0, 80) : null;
      const cleanBio = input.bio === void 0 ? void 0 : typeof input.bio === "string" && input.bio.trim() ? input.bio.trim().slice(0, 600) : null;
      const cleanLogoUrl = input.logoUrl === void 0 ? void 0 : sanitizeExternalUrl(input.logoUrl);
      const cleanCoverUrl = input.coverUrl === void 0 ? void 0 : sanitizeExternalUrl(input.coverUrl);
      const cleanMedia = input.media === void 0 ? void 0 : normalizeEntityMedia(input.media);
      const cleanSocial = input.socialLinks === void 0 ? void 0 : normalizeSocialLinks(input.socialLinks);
      const cleanHours = input.openingHours === void 0 ? void 0 : normalizeOpeningHours(input.openingHours);
      const cleanParentId = input.parentEntityId === void 0 ? void 0 : typeof input.parentEntityId === "string" && uuidPattern.test(input.parentEntityId) && input.parentEntityId !== input.entityId ? input.parentEntityId : null;
      let rows;
      try {
        rows = await retryDatabase(() => sql`
          update v2_entities e
          set
            display_name = coalesce(${cleanName}, e.display_name),
            archetype = ${cleanArchetype === void 0 ? sql`e.archetype` : cleanArchetype},
            category = ${cleanCategory === void 0 ? sql`e.category` : cleanCategory},
            bio = ${cleanBio === void 0 ? sql`e.bio` : cleanBio},
            logo_url = ${cleanLogoUrl === void 0 ? sql`e.logo_url` : cleanLogoUrl},
            cover_url = ${cleanCoverUrl === void 0 ? sql`e.cover_url` : cleanCoverUrl},
            media = ${cleanMedia === void 0 ? sql`e.media` : sql`${JSON.stringify(cleanMedia)}::jsonb`},
            social_links = ${cleanSocial === void 0 ? sql`e.social_links` : sql`${JSON.stringify(cleanSocial)}::jsonb`},
            opening_hours = ${cleanHours === void 0 ? sql`e.opening_hours` : cleanHours === null ? null : sql`${JSON.stringify(cleanHours)}::jsonb`},
            parent_entity_id = ${cleanParentId === void 0 ? sql`e.parent_entity_id` : cleanParentId === null ? null : sql`${cleanParentId}::uuid`},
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
        `);
      } catch (err) {
        if (err && typeof err === "object" && (err.code === "42703" || /column .* does not exist/i.test(String(err.message ?? "")))) {
          throw new SellerCataloguePolicyError("SCHEMA_UPGRADE_REQUIRED");
        }
        throw err;
      }
      const row = rows[0];
      if (!row) throw new SellerCataloguePolicyError("FORBIDDEN_OR_NOT_FOUND");
      return {
        id: String(row.id),
        displayName: String(row.display_name),
        kind: String(row.kind) === "individu" ? "individu" : "organisation",
        archetype: normalizeEntityArchetype(row.archetype),
        category: row.category === null || row.category === void 0 ? null : String(row.category),
        bio: row.bio === null || row.bio === void 0 ? null : String(row.bio),
        logoUrl: sanitizeExternalUrl(row.logo_url),
        coverUrl: sanitizeExternalUrl(row.cover_url),
        media: normalizeEntityMedia(row.media),
        socialLinks: normalizeSocialLinks(row.social_links),
        openingHours: normalizeOpeningHours(row.opening_hours),
        parentEntityId: row.parent_entity_id === null || row.parent_entity_id === void 0 ? null : String(row.parent_entity_id),
        trustState: String(row.trust_state ?? "unconfirmed"),
        qualifyingSales: Number(row.qualifying_sales ?? 0),
        isPro: row.is_pro === true
      };
    },
    async transitionSellerProduct(input) {
      const alertRows = input.to === "published" ? await retryDatabase(() => sql`
            select id, account_id, query from v2_saved_searches where active
          `) : [];
      const alertTargets = alertRows.map((r) => ({ id: String(r.id), accountId: String(r.account_id), query: String(r.query), pattern: buildWordBoundaryPattern(String(r.query)) })).filter((t) => t.pattern !== null);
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
      const row = rows[0];
      if (row?.block_reason) throw new SellerCataloguePolicyError(String(row.block_reason));
      if (!row || row.changed_id === null || row.changed_id === void 0) throw new SellerCataloguePolicyError("FORBIDDEN_OR_LIMIT_REACHED");
      return { productId: String(row.changed_id), publicationState: String(row.changed_state) };
    },
    /**
     * S-20 / E-03 — ownership check used to authorize an offer-visual upload token, before the
     * object exists. Mirrors `canUploadClaimEvidence`: the caller must own the offer.
     */
    async canManageSellerProduct(input) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.productId)) return false;
      const rows = await retryDatabase(() => sql`
        select 1 as ok
        from v2_products p
        left join v2_facilities f on f.id = p.facility_id
        join v2_entities e on e.id = coalesce(p.entity_id, f.entity_id)
        join v2_accounts a on a.id = e.account_id
        where p.id = ${input.productId}::uuid and a.auth_user_id = ${input.authUserId} and a.suspended_at is null
        limit 1
      `);
      return rows.length > 0;
    },
    /**
     * S-20 / E-03 — attach the offer's public visual(s). Owner-bound: the same join as every
     * other seller operation. The caller (route) re-verifies each URL against the Blob store
     * before this runs, so a client cannot record an arbitrary URL.
     * Editing a PUBLISHED offer is allowed and leaves it published — E-03 is about the
     * FIRST publication (D-RH-5 grandfathers what is already live).
     */
    async setSellerProductMedia(input) {
      const media = normalizeProductMedia(input.media);
      if (media.length < 1 || media.length > 4) throw new SellerCataloguePolicyError("INVALID_INPUT");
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
      const row = rows[0];
      if (!row) throw new SellerCataloguePolicyError("FORBIDDEN_OR_NOT_EDITABLE");
      return { productId: String(row.id), media: normalizeProductMedia(row.media) };
    },
    async setProductAvailability(input) {
      if (!["en_stock", "verifie", "a_valider", "bientot"].includes(input.to)) throw new SellerCataloguePolicyError("INVALID_INPUT");
      if (input.expiresInHours !== null && (!Number.isInteger(input.expiresInHours) || input.expiresInHours < 1 || input.expiresInHours > 720)) throw new SellerCataloguePolicyError("INVALID_INPUT");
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
      const row = rows[0];
      if (!row) throw new SellerCataloguePolicyError("FORBIDDEN_OR_PRO_REQUIRED");
      return { productId: String(row.id), availabilityState: input.to, previousState: row.from_state === null ? null : String(row.from_state) };
    },
    // TRUNK-X2 : bascule Pro de la disponibilité automatique. Décision fondateur 2026-10-07
    // (« construire »). La dispo auto DÉRIVE le badge du stock alloué ; activer réconcilie
    // immédiatement. Le garde Pro se juge sur l'entitlement VIVANT (lieu OU entité, R-4b),
    // jamais sur la colonne commercial_plan.
    async setProductAutoAvailability(input) {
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
      const row = rows[0];
      if (!row) throw new SellerCataloguePolicyError("FORBIDDEN_OR_PRO_REQUIRED");
      if (input.enabled) await retryDatabase(() => sql`select v2_reconcile_auto_availability()`).catch(() => []);
      const refreshed = await retryDatabase(() => sql`select availability_state from v2_products where id = ${input.productId}::uuid limit 1`);
      const state = refreshed[0]?.availability_state;
      return { productId: input.productId, autoAvailability: input.enabled, availabilityState: state === void 0 || state === null ? null : String(state) };
    },
    // TRUNK-X2 : « mettre à jour maintenant » — réconcilie le badge de stock (Pro + auto).
    async refreshProductAvailability(input) {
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
      if (!before[0]) throw new SellerCataloguePolicyError("FORBIDDEN_OR_PRO_REQUIRED");
      const stateRows = await retryDatabase(() => sql`select availability_state from v2_products where id = ${input.productId}::uuid limit 1`);
      const prev = stateRows[0]?.availability_state;
      const changedCount = await retryDatabase(() => sql`select v2_reconcile_auto_availability()`).catch(() => [{ count: 0 }]);
      const after = await retryDatabase(() => sql`select availability_state from v2_products where id = ${input.productId}::uuid limit 1`);
      const now = after[0]?.availability_state;
      return {
        productId: input.productId,
        availabilityState: now === void 0 || now === null ? null : String(now),
        changed: String(prev ?? "") !== String(now ?? "") || Number(changedCount[0]?.v2_reconcile_auto_availability ?? 0) > 0
      };
    },
    async listProductStockEvents(input) {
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
        events: rows.map((row) => ({
          id: String(row.id),
          fromState: row.from_state === null ? null : String(row.from_state),
          toState: String(row.to_state),
          source: String(row.source) === "auto" ? "auto" : "manual",
          reason: row.reason === null ? null : String(row.reason),
          createdAt: new Date(String(row.created_at)).toISOString()
        }))
      };
    },
    async listSavedSearches(input) {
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
        searches: rows.map((row) => ({
          id: String(row.id),
          query: String(row.query),
          constraints: typeof row.constraints === "object" && row.constraints !== null ? row.constraints : {},
          active: row.active === true,
          createdAt: new Date(String(row.created_at)).toISOString()
        }))
      };
    },
    async createSavedSearch(input) {
      const query = input.query.trim();
      if (!query || query.length > 200) throw new BuyerSearchPolicyError("INVALID_INPUT");
      const rows = await retryDatabase(() => sql`
        insert into v2_saved_searches (account_id, query, constraints)
        select a.id, ${query}, ${JSON.stringify(input.constraints ?? {})}::jsonb
        from v2_accounts a
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        returning id, query, created_at
      `);
      const row = rows[0];
      if (!row) throw new BuyerSearchPolicyError("ACCOUNT_UNAVAILABLE");
      return { id: String(row.id), query: String(row.query), createdAt: new Date(String(row.created_at)).toISOString() };
    },
    async deleteSavedSearch(input) {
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
      const row = rows[0];
      if (!row) throw new BuyerSearchPolicyError("NOT_FOUND");
      return { deleted: true };
    },
    async getSellerAvailabilityQueue(input) {
      const sellerRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        where a.auth_user_id = ${input.authUserId}
          and a.onboarding_state in ('seller_ready', 'complete')
          and a.suspended_at is null
        limit 1
      `);
      const seller = sellerRows[0];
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
        requests: rows.map((row) => ({
          id: String(row.id),
          facilityId: String(row.facility_id),
          facilityName: String(row.facility_name),
          facilityCategory: String(row.facility_category ?? "Local supply"),
          facilityTrust: row.facility_trust,
          facilityPlan: row.facility_plan,
          productId: String(row.product_id),
          productName: String(row.product_name),
          availableStock: Number(row.available_stock),
          listedPriceMinor: row.product_price_minor === null || row.product_price_minor === void 0 ? null : Number(row.product_price_minor),
          requestedQuantity: Number(row.requested_quantity),
          budgetMode: row.budget_mode,
          budgetMinor: row.budget_minor === null ? null : Number(row.budget_minor),
          proposedPriceMinor: row.proposed_price_minor === null || row.proposed_price_minor === void 0 ? null : Number(row.proposed_price_minor),
          likelierPriceKind: row.offer_price_kind === null || row.offer_price_kind === void 0 ? null : String(row.offer_price_kind),
          deliveryMode: row.delivery_mode,
          requestNote: row.request_note === null ? null : String(row.request_note),
          requestStatus: row.request_status,
          createdAt: new Date(String(row.created_at)).toISOString(),
          expiresAt: new Date(String(row.expires_at)).toISOString(),
          responseStatus: row.response_status === null || row.response_status === void 0 ? null : row.response_status,
          responseObservedAt: row.response_observed_at === null || row.response_observed_at === void 0 ? null : new Date(String(row.response_observed_at)).toISOString(),
          freshness: row.freshness
        }))
      };
    },
    async getBuyerAvailabilityRequests(input) {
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
        requests: rows.map((row) => ({
          id: String(row.id),
          facilityId: String(row.facility_id),
          facilityName: String(row.facility_name),
          facilityCategory: String(row.facility_category ?? "Local supply"),
          productId: String(row.product_id),
          productName: String(row.product_name),
          requestedQuantity: Number(row.requested_quantity),
          budgetMode: row.budget_mode,
          budgetMinor: row.budget_minor === null ? null : Number(row.budget_minor),
          deliveryMode: row.delivery_mode,
          note: row.request_note === null ? null : String(row.request_note),
          requestStatus: row.request_status,
          createdAt: new Date(String(row.created_at)).toISOString(),
          expiresAt: new Date(String(row.expires_at)).toISOString(),
          responseCount: Number(row.response_count),
          latitude: Number(row.facility_latitude),
          longitude: Number(row.facility_longitude)
        }))
      };
    },
    // FF-4 — l'acheteur annule sa PROPRE demande de dispo tant que rien n'est engagé.
    // Phase A uniquement : refusé si une intention d'achat existe (le verrou est pris),
    // si la demande est déjà annulée/expirée, ou si elle n'appartient pas à l'appelant.
    // Aucun effet monétaire : la vérification manuelle est gratuite.
    async cancelAvailabilityRequest(input) {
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
      const row = rows[0];
      if (!row) {
        throw new AvailabilityPolicyError("Cette demande ne peut pas \xEAtre annul\xE9e : elle est d\xE9j\xE0 engag\xE9e, expir\xE9e ou introuvable.");
      }
      return { requestId: String(row.id), status: "cancelled", cancelled: true };
    },
    async getAvailabilityResponses(input) {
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
      const typedRows = rows;
      const first = typedRows[0];
      if (!first) throw new AvailabilityPolicyError("Availability request was not found or is not owned by this account.");
      const expiresAt = new Date(String(first.expires_at)).toISOString();
      const now = Date.now();
      const responses = typedRows.filter((row) => row.response_id !== null && row.response_id !== void 0).map((row) => ({
        id: String(row.response_id),
        requestId: String(row.request_id),
        facilityId: String(row.response_facility_id),
        facilityName: String(row.facility_name ?? "Facility"),
        facilityCategory: String(row.facility_category ?? "Local supply"),
        productId: String(row.product_id),
        productName: String(row.product_name ?? "Catalogue offer"),
        status: String(row.response_status),
        quantityAvailable: row.quantity_available === null ? null : Number(row.quantity_available),
        priceMinor: row.price_minor === null ? null : Number(row.price_minor),
        currency: String(row.currency ?? "XOF"),
        sellerMessage: row.seller_message === null ? null : String(row.seller_message),
        observedAt: new Date(String(row.observed_at)).toISOString(),
        freshness: String(row.freshness),
        responderKind: row.responder_kind === "automation" ? "automation" : "seller"
      }));
      const requestStatus = String(first.request_status) === "cancelled" ? "cancelled" : responses.length > 0 ? "responses" : new Date(expiresAt).getTime() <= now ? "expired" : String(first.request_status) === "responding" ? "responding" : "submitted";
      return {
        requestId: String(first.request_id),
        productId: String(first.product_id),
        facilityId: String(first.facility_id),
        deliveryMode: String(first.delivery_mode),
        note: first.request_note === null ? null : String(first.request_note),
        requestStatus,
        expiresAt,
        responses
      };
    },
    async confirmExternalPayment(input) {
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
      const row = rows[0];
      if (!row) throw new TransactionPolicyError("Payment confirmation requires a seller member and a buyer declaration in payment-declared state.");
      return {
        declarationId: String(row.declaration_id),
        transactionId: String(row.transaction_id),
        buyerAccountId: String(row.buyer_account_id),
        sellerAccountId: String(row.seller_account_id),
        state: "payment_confirmed"
      };
    },
    async declareExternalPayment(input) {
      if (!["cash", "mobile_money"].includes(input.method)) {
        throw new TransactionPolicyError("External payment method is not supported.");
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
      const row = rows[0];
      if (!row) throw new TransactionPolicyError("Payment declaration requires a buyer member after QR verification.");
      if (String(row.method) !== input.method) {
        throw new TransactionPolicyError("A different external payment method was already declared for this transaction.");
      }
      return {
        declarationId: String(row.id),
        transactionId: String(row.transaction_id),
        method: row.method,
        buyerAccountId: String(row.buyer_account_id)
      };
    },
    async submitTransactionRating(input) {
      const sellerBonusLocalMinor = convertUsdMinorToLocal(SELLER_BONUS_USD_MINOR, OMNI_DEFAULT_LOCAL_CURRENCY);
      const note = input.note?.trim() || null;
      if (!Number.isInteger(input.score) || input.score < 1 || input.score > 5) {
        throw new TransactionPolicyError("A rating score between 1 and 5 is required.");
      }
      if (note && note.length > 500) throw new TransactionPolicyError("The rating note must be 500 characters or fewer.");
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
      const row = rows[0];
      if (!row) throw new TransactionPolicyError("Rating is available only after the Buyer confirms receipt.");
      return { ratingId: String(row.id), transactionId: String(row.transaction_id), score: Number(row.score), note: row.note === null || row.note === void 0 ? null : String(row.note), state: "rated" };
    },
    async transitionTransaction(input) {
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
      const row = rows[0];
      if (!row) throw new TransactionPolicyError("Transaction state is stale, membership is invalid, or the actor transition is not allowed.");
      return {
        accepted: true,
        transactionId: String(row.transaction_id),
        from: input.from,
        to: input.to,
        actorRole: input.actorRole
      };
    },
    async getWalletOverview(input) {
      const walletRows = await retryDatabase(() => sql`
        insert into v2_wallets (account_id)
        select a.id
        from v2_accounts a
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        on conflict (account_id) do update set currency = v2_wallets.currency
        returning id, account_id, currency
      `);
      const wallet = walletRows[0];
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
        `)
      ]);
      const balance = balanceRows[0];
      return {
        walletId,
        currency: String(wallet.currency ?? "XOF"),
        balanceMinor: Number(balance?.balance_minor ?? 0),
        entries: entryRows.map((row) => ({
          id: String(row.id),
          kind: String(row.kind),
          amountMinor: Number(row.amount_minor),
          status: String(row.status),
          reference: String(row.reference),
          facilityId: row.facility_id === null || row.facility_id === void 0 ? null : String(row.facility_id),
          createdAt: new Date(String(row.created_at)).toISOString(),
          confirmedAt: row.confirmed_at === null || row.confirmed_at === void 0 ? null : new Date(String(row.confirmed_at)).toISOString()
        })),
        facilities: facilityRows.map((row) => {
          const nowMs = Date.now();
          const endsAtMs = row.ends_at ? new Date(String(row.ends_at)).getTime() : null;
          const activeNow = String(row.entitlement_state) === "active" && (endsAtMs === null || endsAtMs > nowMs);
          const daysLeft = endsAtMs !== null ? Math.max(0, Math.ceil((endsAtMs - nowMs) / 864e5)) : 0;
          const plan = activeNow ? "pro_active" : row.entitlement_id ? "pro_expired" : String(row.commercial_plan) === "pro_active" ? "pro_active" : String(row.commercial_plan) === "pro_expired" ? "pro_expired" : "free";
          return {
            facilityId: String(row.facility_id),
            facilityName: String(row.facility_name),
            plan,
            slotState: "active",
            proPriceMinor: Number(row.pro_price_minor),
            billingCurrency: String(row.billing_currency),
            baseProPriceUsdMinor: Number(row.base_pro_price_usd_minor),
            baseBillingCurrency: String(row.base_billing_currency),
            proEndsAt: row.ends_at ? new Date(String(row.ends_at)).toISOString() : null,
            renewalOptIn: Boolean(row.renewal_opt_in),
            daysLeft
          };
        })
      };
    },
    async unlockFacilityBonus(input) {
      const reference = `facility-bonus:${input.facilityId}`;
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
      const row = rows[0];
      if (!row) throw new WalletPolicyError("Facility bonus requires confirmed trust, three qualifying sales and an owned wallet.");
      return {
        ledgerEntryId: String(row.id),
        walletId: String(row.wallet_id),
        kind: "bonus_grant",
        amountMinor: sellerBonusLocalMinor,
        status: "confirmed",
        facilityId: String(row.facility_id)
      };
    },
    async getFacilityBonusStatus(input) {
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
      const row = rows[0];
      if (!row) {
        return {
          facilityId: input.facilityId,
          unlockType: "pro_test_credit_20_usd",
          distinctBuyerCount: 0,
          requiredCount: 3,
          status: "locked",
          amountMinor: sellerBonusLocalMinor,
          trustState: "unconfirmed",
          qualifyingSales: 0,
          bonusUnlockedAt: null
        };
      }
      if (row.unlock_type === null || row.unlock_type === void 0) {
        return {
          facilityId: String(row.facility_id),
          unlockType: "pro_test_credit_20_usd",
          distinctBuyerCount: 0,
          requiredCount: Number(row.kind_required_count),
          status: "locked",
          amountMinor: sellerBonusLocalMinor,
          trustState: String(row.trust_state),
          qualifyingSales: Number(row.qualifying_sales ?? 0),
          bonusUnlockedAt: null
        };
      }
      return {
        facilityId: String(row.facility_id),
        unlockType: String(row.unlock_type),
        distinctBuyerCount: Number(row.distinct_buyer_count),
        // R-4c : la ligne stockee peut avoir ete ecrite avant le correctif (required_count = DEFAULT 3).
        // Le seuil affiche suit donc le VOLUME calcule, pas la valeur stockee.
        requiredCount: Number(row.kind_required_count),
        status: String(row.status),
        amountMinor: Number(row.amount_minor),
        trustState: String(row.trust_state),
        qualifyingSales: Number(row.qualifying_sales),
        bonusUnlockedAt: row.bonus_unlocked_at === null || row.bonus_unlocked_at === void 0 ? null : new Date(String(row.bonus_unlocked_at)).toISOString()
      };
    },
    async createWalletRecharge(input) {
      if (!Number.isInteger(input.amountMinor) || input.amountMinor < 100 || input.amountMinor > 1e8) {
        throw new WalletPolicyError("Recharge amount must be between 100 and 100,000,000 minor units.");
      }
      const currency = input.currency.trim().toUpperCase();
      if (currency !== "XOF" || !input.idempotencyKey.trim() || input.idempotencyKey.length > 180) {
        throw new WalletPolicyError("Recharge currency or idempotency key is invalid.");
      }
      if (!isFedaPayConfigured()) {
        throw new WalletPolicyError("FedaPay recharge is not configured for this environment.");
      }
      const purpose = input.purpose === "pack" ? "pack" : "wallet";
      const packCredits = purpose === "pack" && Number.isInteger(input.packCredits) && Number(input.packCredits) > 0 ? Number(input.packCredits) : null;
      if (purpose === "pack" && (packCredits === null || input.amountMinor < 100)) {
        throw new WalletPolicyError("A bulk pack recharge requires a positive pack size and a valid amount.");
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
      const existing = existingRows[0];
      if (existing) {
        if (Number(existing.amount_minor) !== input.amountMinor || String(existing.currency) !== currency) {
          throw new WalletPolicyError("The recharge idempotency key is already used with different terms.");
        }
        if (!existing.provider_transaction_id || !existing.checkout_url || String(existing.status) !== "pending") {
          throw new WalletPolicyError("The existing recharge cannot be resumed automatically.");
        }
        return { rechargeId: String(existing.id), accountId: String(existing.account_id), amountMinor: Number(existing.amount_minor), currency, status: "pending", providerTransactionId: String(existing.provider_transaction_id), checkoutUrl: String(existing.checkout_url), purpose: String(existing.purpose) === "pack" ? "pack" : "wallet", packCredits: existing.pack_credits === null || existing.pack_credits === void 0 ? null : Number(existing.pack_credits) };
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
      const intent = intentRows[0];
      if (!intent) throw new WalletPolicyError("An active account Wallet is required for recharge.");
      const checkout = await createFedaPayCheckout({
        rechargeId: String(intent.id),
        amountMinor: input.amountMinor,
        currency,
        description: purpose === "pack" ? `Pack cr\xE9dits bulk ${packCredits ?? ""}` : "Recharge Omni Wallet",
        callbackUrl: input.callbackUrl,
        customer: input.customer
      });
      const updatedRows = await retryDatabase(() => sql`
        update v2_wallet_recharge_intents
        set provider_transaction_id = ${checkout.transactionId}, checkout_url = ${checkout.checkoutUrl}, updated_at = now()
        where id = ${String(intent.id)}::uuid and status = 'pending'
        returning id, account_id, amount_minor, currency, status, provider_transaction_id, checkout_url, purpose, pack_credits
      `);
      const updated = updatedRows[0];
      if (!updated) throw new WalletPolicyError("Recharge state changed while creating the provider checkout.");
      return { rechargeId: String(updated.id), accountId: String(updated.account_id), amountMinor: Number(updated.amount_minor), currency: String(updated.currency), status: "pending", providerTransactionId: String(updated.provider_transaction_id), checkoutUrl: String(updated.checkout_url), purpose: String(updated.purpose) === "pack" ? "pack" : "wallet", packCredits: updated.pack_credits === null || updated.pack_credits === void 0 ? null : Number(updated.pack_credits) };
    },
    async getBulkPacks() {
      return BULK_PACKS.map((p) => ({ id: p.id, credits: p.credits, priceMinor: p.priceMinor, billingCurrency: p.billingCurrency }));
    },
    async createBulkPackRecharge(input) {
      const pack = bulkPackById(input.packId.trim());
      if (!pack) throw new WalletPolicyError("The requested bulk pack does not exist.");
      return this.createWalletRecharge({
        authUserId: input.authUserId,
        amountMinor: pack.priceMinor,
        currency: pack.billingCurrency,
        idempotencyKey: input.idempotencyKey,
        callbackUrl: input.callbackUrl,
        customer: input.customer,
        purpose: "pack",
        packCredits: pack.credits
      });
    },
    async reconcileWalletRecharge(input) {
      const providerTransactionId = input.providerTransactionId.trim();
      const providerEventId = input.providerEventId.trim();
      if (!providerTransactionId || !providerEventId || !Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
        throw new WalletPolicyError("FedaPay webhook payload is invalid.");
      }
      const currency = input.currency.trim().toUpperCase();
      if (currency !== "XOF") throw new WalletPolicyError("FedaPay webhook currency is not supported.");
      const existingEventRows = await retryDatabase(() => sql`
        select id from v2_wallet_recharge_intents where provider_event_id = ${providerEventId} limit 1
      `);
      if (existingEventRows[0]) return { status: "ignored" };
      const intentRows = await retryDatabase(() => sql`
        select r.id, r.account_id, r.wallet_id, r.amount_minor, r.currency, r.status, r.provider_transaction_id
        from v2_wallet_recharge_intents r
        where r.provider_transaction_id = ${providerTransactionId}
        limit 1
      `);
      const intent = intentRows[0];
      if (!intent) throw new WalletPolicyError("FedaPay webhook does not match a pending Omni recharge.");
      if (input.omniRechargeId && String(intent.id) !== input.omniRechargeId) throw new WalletPolicyError("FedaPay webhook reference does not match the Omni recharge.");
      if (Number(intent.amount_minor) !== input.amountMinor || String(intent.currency).toUpperCase() !== currency) throw new WalletPolicyError("FedaPay webhook amount or currency does not match the Omni recharge.");
      if (String(intent.status) !== "pending") return { status: String(intent.status) === "confirmed" ? "confirmed" : String(intent.status) === "failed" ? "failed" : "canceled", rechargeId: String(intent.id) };
      const nextStatus = input.status === "approved" ? "confirmed" : input.status === "canceled" ? "canceled" : input.status === "declined" ? "failed" : "pending";
      if (nextStatus === "pending") return { status: "pending", rechargeId: String(intent.id) };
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
      const row = rows[0];
      if (!row) return { status: "ignored" };
      return { status: nextStatus, rechargeId: String(row.recharge_id), ledgerEntryId: row.ledger_entry_id ? String(row.ledger_entry_id) : void 0, packCreditsGranted: row.pack_credits_granted === null || row.pack_credits_granted === void 0 ? void 0 : Number(row.pack_credits_granted) };
    },
    async reconcilePendingRecharges(input) {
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
      const pendingRows = await retryDatabase(() => sql`
        select r.id, r.provider_transaction_id, r.wallet_id, r.account_id, r.amount_minor, r.currency
        from v2_wallet_recharge_intents r
        where r.status = 'pending'
          and r.provider_transaction_id is not null
        order by r.created_at
      `);
      const errors = [];
      const skipped = [];
      let credited = 0;
      for (const pending of pendingRows) {
        const providerTransactionId = String(pending.provider_transaction_id).trim();
        try {
          const snapshot = await fetchFedaPayTransaction(providerTransactionId);
          if (snapshot.status !== "approved") {
            skipped.push({ providerTransactionId, providerStatus: snapshot.status, reason: "not_approved" });
            continue;
          }
          if (!snapshot.omniRechargeId) {
            skipped.push({ providerTransactionId, providerStatus: snapshot.status, reason: "missing_reference" });
            continue;
          }
          const outcome = await this.reconcileWalletRecharge({
            providerTransactionId,
            providerEventId: `fedapay:${providerTransactionId}:admin-reconcile`,
            status: "approved",
            amountMinor: snapshot.amountMinor,
            currency: snapshot.currency ?? "XOF",
            omniRechargeId: snapshot.omniRechargeId,
            now: input.now
          });
          if (outcome.status === "confirmed") credited += 1;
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
        errors
      };
    },
    async spendWallet(input) {
      if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0 || !input.reference.trim()) {
        throw new WalletPolicyError("Wallet spend amount and reference are invalid.");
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
      const row = rows[0];
      if (!row) throw new WalletPolicyError("Wallet is unavailable, facility ownership is invalid, or confirmed funds are insufficient.");
      if (String(row.kind) !== input.kind || Number(row.amount_minor) !== input.amountMinor || String(row.facility_id) !== input.facilityId) {
        throw new WalletPolicyError("The wallet reference is already used for a different spend.");
      }
      return {
        ledgerEntryId: String(row.id),
        walletId: String(row.wallet_id),
        kind: row.kind,
        amountMinor: Number(row.amount_minor),
        status: "confirmed",
        facilityId: String(row.facility_id)
      };
    },
    async activateFacilityPro(input) {
      if (!input.reference.trim() || input.reference.length > 180) throw new WalletPolicyError("Pro activation reference is invalid.");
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
      const row = rows[0];
      if (!row) throw new WalletPolicyError("Pro activation requires an assigned facility slot and sufficient confirmed Wallet funds.");
      return { facilityId: String(row.facility_id), entitlementId: String(row.entitlement_id), endsAt: new Date(String(row.ends_at)).toISOString(), spendLedgerEntryId: String(row.spend_ledger_entry_id ?? "") };
    },
    async getFacilityRenewalStatus(input) {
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
      const row = rows[0];
      if (!row) throw new SellerAuthorizationPolicyError("Facility not found or not owned by the current user.");
      const nowMs = Date.now();
      const endsAtMs = row.ends_at ? new Date(String(row.ends_at)).getTime() : null;
      const daysLeft = endsAtMs !== null ? Math.max(0, Math.ceil((endsAtMs - nowMs) / 864e5)) : 0;
      const activeNow = String(row.entitlement_state) === "active" && (endsAtMs === null || endsAtMs > nowMs);
      const plan = activeNow ? "pro_active" : row.entitlement_id || String(row.entitlement_state) === "active" || String(row.entitlement_state) === "expired" ? "pro_expired" : "free";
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
        sufficientFunds: balanceMinor >= price
      };
    },
    async getFacilityAnalytics(input) {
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
      const row = rows[0];
      if (!row) throw new SellerAuthorizationPolicyError("Facility not found or not owned by the current user.");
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
        scanToVerifyAvgMs: row.scan_to_verify_avg_ms === null || row.scan_to_verify_avg_ms === void 0 ? null : Number(row.scan_to_verify_avg_ms)
      };
    },
    async createAdCampaign(input) {
      if (input.budgetMinor <= 0 || input.startsAt >= input.endsAt) {
        throw new WalletPolicyError("Ad campaign requires a positive budget and a window where the start is before the end.");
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
      const row = rows[0];
      if (!row) {
        const [probe] = await retryDatabase(() => sql`
          select f.commercial_plan
          from v2_facilities f
          join v2_accounts a on a.id = f.account_id
          where f.id = ${input.facilityId}::uuid
            and a.auth_user_id = ${input.authUserId}
            and a.suspended_at is null
          limit 1
        `);
        if (!probe) throw new SellerAuthorizationPolicyError("Facility not found or not owned by the current user.");
        if (probe.commercial_plan !== "pro_active") throw new WalletPolicyError("Sponsored ad campaigns require an active Pro plan on the facility.");
        throw new WalletPolicyError("Insufficient wallet balance to reserve the campaign budget.");
      }
      return {
        campaign: {
          id: String(row.campaign_id),
          facilityId: String(row.facility_id),
          name: String(row.name),
          budgetMinor: Number(row.budget_minor),
          spentMinor: Number(row.spent_minor),
          status: String(row.status),
          startsAt: String(row.starts_at),
          endsAt: String(row.ends_at),
          createdAt: String(row.created_at)
        },
        spendLedgerEntryId: String(row.spend_ledger_entry_id),
        budgetRemainingMinor: Number(row.budget_remaining_minor),
        billingCurrency: OMNI_DEFAULT_LOCAL_CURRENCY
      };
    },
    async listFacilityAdCampaigns(input) {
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
      const row = rows[0];
      if (!row) throw new SellerAuthorizationPolicyError("Facility not found or not owned by the current user.");
      const campaigns = (row.campaigns ?? []).map((c) => ({
        id: String(c.id),
        facilityId: String(c.facilityId),
        name: String(c.name),
        budgetMinor: Number(c.budgetMinor),
        spentMinor: Number(c.spentMinor),
        status: String(c.status),
        startsAt: String(c.startsAt),
        endsAt: String(c.endsAt),
        createdAt: String(c.createdAt)
      }));
      return {
        campaigns,
        budgetRemainingMinor: Number(row.budget_remaining_minor),
        billingCurrency: OMNI_DEFAULT_LOCAL_CURRENCY
      };
    },
    async setFacilityRenewalOptIn(input) {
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
      const row = rows[0];
      if (!row) {
        throw new WalletPolicyError("Activate Omni Pro once before choosing auto-renewal.");
      }
      return { facilityId: String(row.facility_id), renewalOptIn: Boolean(row.renewal_opt_in) };
    },
    async renewFacilityPro(input) {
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
      const renewedRow = rows[0];
      if (renewedRow) {
        return {
          facilityId: String(renewedRow.facility_id),
          renewed: true,
          reason: "renewed",
          newEntitlementId: String(renewedRow.new_entitlement_id),
          endsAt: new Date(String(renewedRow.ends_at)).toISOString(),
          spendLedgerEntryId: String(renewedRow.spend_ledger_entry_id ?? ""),
          status: "succeeded"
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
      const staleRow = staleRows[0];
      const fallbackStatus = staleRow ? String(staleRow.status) : "skipped";
      return {
        facilityId: input.facilityId,
        renewed: false,
        reason: fallbackStatus === "insufficient_funds" ? "insufficient_funds" : "not_due_or_no_opt_in",
        newEntitlementId: null,
        endsAt: null,
        spendLedgerEntryId: null,
        status: fallbackStatus
      };
    },
    // ── Buyer Pro (NW-13h, D-K). Favorites + compare quota + account Pro plan. ──────────
    async listFavorites(input) {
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
        favorites: rows.map((row) => ({
          id: String(row.favorite_id),
          facilityId: String(row.facility_id),
          facilityName: String(row.facility_name),
          facilityCategory: String(row.facility_category ?? "Local supply"),
          createdAt: new Date(String(row.created_at)).toISOString()
        }))
      };
    },
    async addFavorite(input) {
      const rows = await retryDatabase(() => sql`
        insert into v2_account_favorites (account_id, facility_id)
        select a.id, ${input.facilityId}::uuid
        from v2_accounts a
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        on conflict (account_id, facility_id) do nothing
        returning id, facility_id
      `);
      const row = rows[0];
      if (!row) throw new BuyerSearchPolicyError("ACCOUNT_UNAVAILABLE");
      return { favoriteId: String(row.id), facilityId: String(row.facility_id) };
    },
    async removeFavorite(input) {
      const rows = await retryDatabase(() => sql`
        delete from v2_account_favorites f
        using v2_accounts a
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
          and f.facility_id = ${input.facilityId}::uuid
          and f.account_id = a.id
        returning f.id
      `);
      const row = rows[0];
      if (!row) throw new BuyerSearchPolicyError("NOT_FOUND");
      return { removed: true };
    },
    async getBuyerProStatus(input) {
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
      const row = rows[0];
      if (!row) return null;
      const nowMs = Date.now();
      const endsAtMs = row.ends_at ? new Date(String(row.ends_at)).getTime() : null;
      const daysLeft = endsAtMs !== null ? Math.max(0, Math.ceil((endsAtMs - nowMs) / 864e5)) : 0;
      const activeNow = String(row.entitlement_state) === "active" && (endsAtMs === null || endsAtMs > nowMs);
      const plan = activeNow ? "pro_active" : row.entitlement_id ? "pro_expired" : "free";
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
        compareQuota: plan === "pro_active" ? 5 : 1
      };
    },
    async activateBuyerPro(input) {
      const reference = `buyer-pro:${input.authUserId}:${input.now.slice(0, 7)}`;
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
      const row = rows[0];
      if (!row) throw new WalletPolicyError("Insufficient wallet balance to activate Buyer Pro.");
      return {
        accountId: String(row.account_id),
        entitlementId: String(row.id),
        plan: "pro_active",
        endsAt: new Date(String(row.ends_at)).toISOString(),
        spendLedgerEntryId: String(row.spend_ledger_entry_id)
      };
    },
    async setBuyerProRenewalOptIn(input) {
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
      const row = rows[0];
      if (!row) throw new WalletPolicyError("Activate Buyer Pro once before choosing auto-renewal.");
      return { accountId: String(row.account_id), renewalOptIn: Boolean(row.renewal_opt_in) };
    },
    async renewBuyerPro(input) {
      const periodKey = new Date(input.now).toISOString().slice(0, 7);
      const reference = `buyer-pro-renew:${input.authUserId}:${periodKey}`;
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
      const renewedRow = rows[0];
      if (renewedRow) {
        return {
          accountId: String(renewedRow.account_id),
          renewed: true,
          reason: "renewed",
          newEntitlementId: String(renewedRow.entitlement_id),
          endsAt: new Date(String(renewedRow.ends_at)).toISOString(),
          spendLedgerEntryId: String(renewedRow.spend_ledger_entry_id ?? ""),
          status: "succeeded"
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
      const staleRow = staleRows[0];
      return {
        accountId: staleRow ? String(staleRow.account_id) : input.authUserId,
        renewed: false,
        reason: staleRow && String(staleRow.status) === "insufficient_funds" ? "insufficient_funds" : "not_due_or_no_opt_in",
        newEntitlementId: null,
        endsAt: null,
        spendLedgerEntryId: null,
        status: staleRow ? String(staleRow.status) : "skipped"
      };
    },
    async respondAvailability(input) {
      if (!["available", "partial", "unavailable"].includes(input.status)) {
        throw new AvailabilityResponsePolicyError("Choose an allowed availability response status.");
      }
      if (input.status === "unavailable") {
        if (input.quantityAvailable !== 0 || input.priceMinor !== null) {
          throw new AvailabilityResponsePolicyError("An unavailable response must have zero quantity and no price.");
        }
      } else if (!Number.isInteger(input.quantityAvailable) || Number(input.quantityAvailable) < 1 || !Number.isInteger(input.priceMinor) || Number(input.priceMinor) < 0) {
        throw new AvailabilityResponsePolicyError("An available or partial response requires a positive quantity and non-negative price.");
      }
      if (input.sellerMessage && input.sellerMessage.length > 1e3) {
        throw new AvailabilityResponsePolicyError("The seller message is too long.");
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
      const row = rows[0];
      if (!row) {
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
        const diag = diagnosis[0];
        if (diag && diag.context_ok === true && input.quantityAvailable !== null && Number(diag.available_stock) < input.quantityAvailable) {
          throw new AvailabilityResponsePolicyError(`The offered quantity exceeds the available stock (${Number(diag.available_stock)}). Reduce the quantity or reply partial.`);
        }
        throw new AvailabilityResponsePolicyError("The seller is not authorized for this request, facility or product.");
      }
      const responseShapeMatches = String(row.request_id) === input.requestId && String(row.facility_id) === input.facilityId && String(row.product_id) === input.productId && String(row.status) === input.status && (row.quantity_available === null ? null : Number(row.quantity_available)) === input.quantityAvailable && (row.price_minor === null ? null : Number(row.price_minor)) === input.priceMinor;
      if (!responseShapeMatches) {
        throw new AvailabilityResponsePolicyError("The idempotency key is already used for a different availability response.");
      }
      return {
        responseId: String(row.id),
        requestId: String(row.request_id),
        facilityId: String(row.facility_id),
        productId: String(row.product_id),
        status: row.status,
        quantityAvailable: row.quantity_available === null ? null : Number(row.quantity_available),
        priceMinor: row.price_minor === null ? null : Number(row.price_minor),
        observedAt: new Date(String(row.observed_at)).toISOString()
      };
    },
    async issueBuyerQrToken(input) {
      const token = randomBytes(32).toString("base64url");
      const tokenHash = createHash("sha256").update(token).digest("hex");
      const issuedAt = input.now ?? (/* @__PURE__ */ new Date()).toISOString();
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
      const row = rows[0];
      if (!row) throw new TransactionPolicyError("Buyer QR issuance requires an authorized buyer transaction in intent-created state.");
      return {
        transactionId: String(row.transaction_id),
        token,
        expiresAt: new Date(String(row.expires_at)).toISOString()
      };
    },
    async issueQrToken(input) {
      const token = randomBytes(32).toString("base64url");
      const tokenHash = createHash("sha256").update(token).digest("hex");
      const expiresAt = new Date(Date.now() + 10 * 60 * 1e3).toISOString();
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
      const row = rows[0];
      if (!row) throw new TransactionPolicyError("QR issuance requires an authorized seller transaction in intent-created state.");
      return {
        transactionId: String(row.transaction_id),
        token,
        expiresAt: new Date(String(row.expires_at)).toISOString()
      };
    },
    // FF-5 — révocation d'un QR non encore vérifié. Le vendeur (ou un opérateur)
    // peut invalider un lien QR émis par erreur avant tout scan ; l'acheteur peut
    // alors ré-émettre. Sans effet après vérification (verrou).
    async revokeQrToken(input) {
      const now = input.now ?? (/* @__PURE__ */ new Date()).toISOString();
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
      const row = rows[0];
      if (!row) throw new TransactionPolicyError("QR revocation requires an authorized unverified transaction QR.");
      return { transactionId: String(row.transaction_id), revoked: true };
    },
    async createPurchaseIntent(input) {
      const token = randomBytes(32).toString("base64url");
      const tokenHash = createHash("sha256").update(token).digest("hex");
      const expiresAt = new Date(Date.now() + 10 * 60 * 1e3).toISOString();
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
      const row = rows[0];
      if (!row) {
        const diagnostic = await retryDatabase(() => sql`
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
        `);
        const eligibleCount = Number(diagnostic[0]?.eligible_count ?? 0);
        const available = diagnostic[0]?.available === null || diagnostic[0]?.available === void 0 ? null : Number(diagnostic[0].available);
        if (eligibleCount > 0 && available !== null) {
          throw new PurchaseIntentPolicyError("This offer is no longer available: the remaining stock has been reserved by another transaction.");
        }
        throw new PurchaseIntentPolicyError("No eligible availability response belongs to the authenticated buyer.");
      }
      if (String(row.response_id) !== input.responseId) {
        throw new PurchaseIntentPolicyError("The idempotency key is already used for a different purchase intent.");
      }
      return {
        intentId: String(row.id),
        responseId: String(row.response_id),
        transactionId: String(row.transaction_id),
        buyerAccountId: String(row.buyer_account_id),
        state: String(row.state),
        qrToken: row.expires_at ? token : null,
        qrExpiresAt: row.expires_at ? new Date(String(row.expires_at)).toISOString() : null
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
    async hasLivePurchaseIntent(input) {
      const rows = await retryDatabase(() => sql`
        select 1
        from v2_purchase_intents pi
        join v2_accounts a on a.id = pi.buyer_account_id
        where a.auth_user_id = ${input.authUserId}
          and pi.state = 'active'
        limit 1
      `);
      return rows.length > 0;
    },
    async verifyQrToken(input) {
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
      const row = rows[0];
      if (!row) return { accepted: false, transactionId: input.transactionId, reason: "NOT_VERIFIED" };
      return {
        accepted: true,
        transactionId: String(row.transaction_id),
        verifiedAt: new Date(String(row.verified_at)).toISOString(),
        nextReplayCount: Number(row.replay_count),
        facilityId: String(row.facility_id),
        productId: String(row.product_id),
        productName: String(row.product_name ?? "Offre catalogue"),
        quantity: Number(row.quantity),
        unitPriceMinor: Number(row.unit_price_minor),
        couponCode: row.coupon_code === null || row.coupon_code === void 0 ? null : String(row.coupon_code),
        netAmountMinor: Number(row.net_amount_minor)
      };
    },
    async listTransactionMessages(input) {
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
      const mapped = rows.map((row) => ({
        id: String(row.id),
        transactionId: String(row.transaction_id),
        senderRole: String(row.sender_role),
        body: String(row.body),
        createdAt: new Date(String(row.created_at)).toISOString(),
        seenAt: row.seen_at ? new Date(String(row.seen_at)).toISOString() : null
      }));
      return { transactionId: input.transactionId, messages: mapped };
    },
    async createTransactionMessage(input) {
      const body = input.body.trim();
      if (!body || body.length > 2e3) throw new TransactionPolicyError("MESSAGE_INVALID");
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
      const row = rows[0];
      if (!row) throw new TransactionPolicyError("FORBIDDEN");
      return {
        id: String(row.id),
        transactionId: String(row.transaction_id),
        senderRole: String(row.sender_role),
        body: String(row.body),
        createdAt: new Date(String(row.created_at)).toISOString(),
        seenAt: row.seen_at ? new Date(String(row.seen_at)).toISOString() : null
      };
    },
    // MV1 X04 — ce que Lomé cherche sans trouver : les recherches sauvegardées
    // marquées `no_match` (vide constaté), agrégées par demande normalisée. ZÉRO
    // migration : le marqueur vit dans le jsonb `constraints` des sauvegardes (jamais
    // relu par la recherche — le replay ne rejoue que le texte). Garde staff
    // (reviewer/admin/operator) comme les files : c'est de l'intel marché, pas du public.
    async listDemandSignals(input) {
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        join v2_account_roles ar on ar.account_id = a.id and ar.role in ('reviewer', 'admin', 'operator') and ar.status = 'active'
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        limit 1
      `);
      if (!authorizationRows[0]) return { authorized: false, signals: [] };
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
        signals: rows.map((row) => ({
          query: String(row.query),
          seekers: Number(row.seekers ?? 0),
          lastSeenAt: new Date(String(row.last_seen_at)).toISOString()
        }))
      };
    },
    // TF-5 — signaler une offre (maquette `signal`). UNE instruction : le re-clic
    // du même acheteur sur la même offre renvoie la ligne existante (`duplicate`),
    // jamais une erreur — un no-op honnête (D-SIG-3). Le vendeur visé n'apparaît
    // nulle part (D-SIG-5) ; aucun effet sur S-32 ici (D-SIG-2, flag séparé à venir).
    async createOfferReport(input) {
      const motif = input.motif;
      if (motif !== "prix_trompeur" && motif !== "visuel_non_conforme" && motif !== "indisponible") {
        throw new FieldPilotPolicyError("MOTIF_REQUIRED");
      }
      const detail = (input.detail ?? "").trim();
      if (detail.length > 500) throw new FieldPilotPolicyError("DETAIL_TOO_LONG");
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
          select target.id, reporter.id, ${motif}, ${detail === "" ? null : detail}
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("This offer cannot receive a report right now.");
      return {
        report: {
          id: String(row.id),
          productId: String(row.product_id),
          motif: String(row.motif),
          detail: row.detail === null || row.detail === void 0 ? null : String(row.detail),
          state: String(row.state),
          createdAt: new Date(String(row.created_at)).toISOString()
        },
        duplicate: Boolean(row.duplicate)
      };
    },
    async listOfferReports(input) {
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        join v2_account_roles ar on ar.account_id = a.id and ar.role in ('reviewer', 'admin', 'operator') and ar.status = 'active'
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        limit 1
      `);
      if (!authorizationRows[0]) return { authorized: false, reports: [] };
      const rows = await retryDatabase(() => sql`
        select r.id, r.product_id, p.name as product_name, r.motif, r.detail, r.state, r.created_at
        from v2_offer_reports r
        join v2_products p on p.id = r.product_id
        order by (r.state = 'nouveau') desc, r.created_at desc, r.id
        limit 100
      `);
      return {
        authorized: true,
        reports: rows.map((row) => ({
          id: String(row.id),
          productId: String(row.product_id),
          productName: String(row.product_name ?? ""),
          motif: String(row.motif),
          detail: row.detail === null || row.detail === void 0 ? null : String(row.detail),
          state: String(row.state),
          createdAt: new Date(String(row.created_at)).toISOString()
        }))
      };
    },
    // TF-5 / D-SIG-1 — trancher après constat. L'opérateur constate
    // (`constate_*`, depuis `nouveau` seulement) ; reviewer/admin constate OU clôt
    // (`traite`, depuis `nouveau` ou constaté). Motif obligatoire : une décision
    // sans raison est incroyable. Une seule erreur générique (état, droit, inconnu).
    async decideOfferReport(input) {
      const outcome = input.outcome;
      if (outcome !== "constate_infirme" && outcome !== "constate_confirme" && outcome !== "traite") {
        throw new FieldPilotPolicyError("OUTCOME_REQUIRED");
      }
      const reason = input.reason.trim();
      if (reason.length < 3 || reason.length > 1e3) throw new FieldPilotPolicyError("REASON_REQUIRED");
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
          select staff.id, 'offer_report_decided', 'offer_report', updated.id::text, ${input.correlationId}, ${outcome + ": " + reason}
          from updated cross join staff
          returning entity_id
        )
        select updated.id, updated.state from updated
        where exists (select 1 from audit where audit.entity_id = updated.id::text)
      `);
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("This report cannot be decided in its current state.");
      return { id: String(row.id), state: String(row.state) };
    },
    // TF-5 / D-SIG-4 — objectifs d'acquisition : de vrais objets suivis, nourris
    // par la demande TF-2. Même pattern no-op honnête : un objectif ouvert identique
    // existe déjà → renvoyé (`duplicate`), pas dupliqué.
    async createAcquisitionObjective(input) {
      const query = input.query.trim();
      if (query.length < 1 || query.length > 120) throw new FieldPilotPolicyError("QUERY_REQUIRED");
      const zone = (input.zone ?? "").trim() === "" ? null : (input.zone ?? "").trim();
      const seekersSnapshot = Number.isInteger(input.seekersSnapshot) && input.seekersSnapshot >= 0 ? input.seekersSnapshot : 0;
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("This acquisition objective cannot be created right now.");
      return {
        objective: {
          id: String(row.id),
          query: String(row.query),
          zone: row.zone === null || row.zone === void 0 ? null : String(row.zone),
          seekersSnapshot: Number(row.seekers_snapshot ?? 0),
          state: String(row.state),
          createdAt: new Date(String(row.created_at)).toISOString()
        },
        duplicate: Boolean(row.duplicate)
      };
    },
    async listAcquisitionObjectives(input) {
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        join v2_account_roles ar on ar.account_id = a.id and ar.role in ('reviewer', 'admin', 'operator') and ar.status = 'active'
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        limit 1
      `);
      if (!authorizationRows[0]) return { authorized: false, objectives: [] };
      const rows = await retryDatabase(() => sql`
        select o.id, o.query, o.zone, o.seekers_snapshot, o.state, o.created_at
        from v2_acquisition_objectives o
        order by (o.state = 'clos') asc, o.created_at desc, o.id
        limit 100
      `);
      return {
        authorized: true,
        objectives: rows.map((row) => ({
          id: String(row.id),
          query: String(row.query),
          zone: row.zone === null || row.zone === void 0 ? null : String(row.zone),
          seekersSnapshot: Number(row.seekers_snapshot ?? 0),
          state: String(row.state),
          createdAt: new Date(String(row.created_at)).toISOString()
        }))
      };
    },
    async setAcquisitionObjectiveState(input) {
      const state = input.state;
      if (state !== "ouvert" && state !== "recrute" && state !== "clos") {
        throw new FieldPilotPolicyError("STATE_REQUIRED");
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("This acquisition objective cannot be updated right now.");
      return { id: String(row.id), state: String(row.state) };
    },
    // TF-6 — mettre un dossier en tournée (admin). La décision badge reste aux
    // files existantes (D-OPS-3) : la visite ne fait que constater. Un dossier =
    // une tournée active (garde DB + pré-contrôle honnête).
    async createFieldVisit(input) {
      const subjectType = input.subjectType;
      if (subjectType !== "verification" && subjectType !== "claim" && subjectType !== "offer_report") {
        throw new FieldPilotPolicyError("SUBJECT_REQUIRED");
      }
      const zone = (input.zone ?? "").trim() === "" ? null : (input.zone ?? "").trim();
      if (zone !== null && zone.length > 120) throw new FieldPilotPolicyError("ZONE_TOO_LONG");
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
      const visitRow = rows[0];
      if (!visitRow) throw new FieldPilotPolicyError("This dossier cannot join the tour right now.");
      return {
        id: String(visitRow.id),
        subjectType: String(visitRow.subject_type),
        subjectId: String(visitRow.subject_id),
        zone: visitRow.zone === null || visitRow.zone === void 0 ? null : String(visitRow.zone),
        state: String(visitRow.state)
      };
    },
    // TF-6 — tournée du jour (maquette `op-queue`). Même garde et même scope
    // zone que les files (P2-C) : sans équipe zonée, tout est visible ; sinon,
    // la zone de mission filtre. Les non-assignées portent `mine: false`.
    async listVisitQueue(input) {
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        join v2_account_roles ar on ar.account_id = a.id and ar.role in ('reviewer', 'admin', 'operator') and ar.status = 'active'
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        limit 1
      `);
      if (!authorizationRows[0]) return { authorized: false, visits: [] };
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
        visits: rows.map((row) => ({
          id: String(row.id),
          subjectType: String(row.subject_type),
          subjectId: String(row.subject_id),
          subjectName: String(row.subject_name ?? ""),
          zone: row.zone === null || row.zone === void 0 ? null : String(row.zone),
          state: String(row.state),
          mine: Boolean(row.mine),
          latitude: row.latitude === null || row.latitude === void 0 ? null : Number(row.latitude),
          longitude: row.longitude === null || row.longitude === void 0 ? null : Number(row.longitude),
          createdAt: new Date(String(row.created_at)).toISOString()
        }))
      };
    },
    // TF-6 — prise d'un dossier (D-OPS-1 : file premier-preneur). Re-prise par le
    // même opérateur = no-op honnête (`alreadyMine`), jamais une erreur.
    async claimVisit(input) {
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("This dossier cannot be taken right now.");
      return { id: String(row.id), state: String(row.state), alreadyMine: Boolean(row.already_mine) };
    },
    // TF-6 — transmettre le constat (maquette `op-report`). Preuves BLOQUANTES
    // (D-OPS-2) : photos scope `visit` + position relevée, contrôlées ici, pas
    // seulement côté client. Le constaté ne touche aucun badge (D-OPS-3).
    async submitVisitReport(input) {
      if (typeof input.lieuOk !== "boolean" || typeof input.contactOk !== "boolean") {
        throw new FieldPilotPolicyError("FINDINGS_REQUIRED");
      }
      const activite = input.activite.trim();
      if (activite.length < 1 || activite.length > 500) throw new FieldPilotPolicyError("ACTIVITE_REQUIRED");
      const reserve = (input.reserve ?? "").trim();
      if (reserve.length > 500) throw new FieldPilotPolicyError("RESERVE_TOO_LONG");
      const prefix = `visits/${input.visitId}/photo/`;
      const photoRefs = Array.isArray(input.photoRefs) ? input.photoRefs : [];
      if (photoRefs.length < 1 || photoRefs.length > 4) throw new FieldPilotPolicyError("PHOTOS_REQUIRED");
      for (const ref of photoRefs) {
        if (typeof ref !== "string" || !ref.startsWith(prefix)) throw new FieldPilotPolicyError("PHOTO_NOT_BOUND");
        const tail = ref.slice(prefix.length);
        if (!tail || tail.includes("/") || tail.includes("..") || tail.includes("\\") || /\s/.test(tail) || tail.length > 200) {
          throw new FieldPilotPolicyError("PHOTO_NOT_BOUND");
        }
      }
      if (!Number.isFinite(input.latitude) || !Number.isFinite(input.longitude)) {
        throw new FieldPilotPolicyError("POSITION_REQUIRED");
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
          select mine.id, ${input.lieuOk}, ${activite}, ${input.contactOk}, ${reserve === "" ? null : reserve}, ${JSON.stringify(photoRefs)}::jsonb, ${input.latitude}, ${input.longitude}, staff.id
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("This constat cannot be transmitted right now.");
      return { visitId: String(row.id), state: String(row.state) };
    },
    // TF-6 — reprogrammer : sortie honnête sans preuves (D-OPS-2), motif obligatoire.
    async reprogramVisit(input) {
      const reason = input.reason.trim();
      if (reason.length < 3 || reason.length > 1e3) throw new FieldPilotPolicyError("REASON_REQUIRED");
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
      const row = rows[0];
      if (!row) throw new FieldPilotPolicyError("This visit cannot be reprogrammed right now.");
      return { id: String(row.id), state: String(row.state) };
    },
    // TF-6 / D-OPS-6 — l'upload photo visite est réservé au preneur (ou
    // reviewer/admin) d'une visite en cours. Miroir de `canUploadClaimEvidence`.
    async canUploadVisitEvidence(input) {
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
      return Boolean(rows[0]);
    },
    // TF-6 — lecture staff d'une preuve de visite (privée, no-store côté HTTP).
    async getVisitEvidenceForViewer(input) {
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
      const row = rows[0];
      const key = row === void 0 ? null : row.object_key;
      if (typeof key !== "string" || key === "") return null;
      return { objectKey: key };
    },
    // TF-6 — op-side (maquette `op-side`) : aperçu LECTURE SEULE de ce que voit une
    // entité, pour comprendre un dossier. Même garde + même scope zone que la tournée
    // (P2-C). Aucune écriture, aucune décision (D-OPS-3) : l'opérateur regarde, il ne
    // modifie jamais à la place de l'entité. `visitId` = le dossier ouvert.
    async getOperatorEntitySide(input) {
      const authorizationRows = await retryDatabase(() => sql`
        select a.id
        from v2_accounts a
        join v2_account_roles ar on ar.account_id = a.id and ar.role in ('reviewer', 'admin', 'operator') and ar.status = 'active'
        where a.auth_user_id = ${input.authUserId}
          and a.suspended_at is null
        limit 1
      `);
      if (!authorizationRows[0]) return { authorized: false, side: null };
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
      const row = rows[0];
      if (!row) return { authorized: true, side: null };
      return { authorized: true, side: {
        subjectType: String(row.subject_type),
        facilityId: row.facility_id === null || row.facility_id === void 0 ? null : String(row.facility_id),
        entityId: row.entity_id === null || row.entity_id === void 0 ? null : String(row.entity_id),
        entityName: row.entity_name === null || row.entity_name === void 0 ? null : String(row.entity_name),
        entityKind: row.entity_kind === null || row.entity_kind === void 0 ? null : String(row.entity_kind),
        trustState: String(row.trust_state),
        qualifyingSales: Number(row.qualifying_sales ?? 0),
        publishedOfferCount: Number(row.published_offer_count ?? 0),
        pendingRequestCount: Number(row.pending_request_count ?? 0)
      } };
    },
    // DS-14 — `seller-verif` (maquette « État de votre vérification ») : la surface
    // côté VENDEUR de l'état de vérification de son entité. LECTURE SEULE (D-OPS-5) :
    // badge, étape, ventes qualifiantes, zone/date de visite — jamais un contact
    // acheteur, jamais un message, jamais une écriture de badge.
    async getSellerVerification(input) {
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
      const row = rows[0];
      if (!row) throw new SellerAuthorizationPolicyError("Facility not found or not owned by the current user.");
      return {
        facilityId: String(row.facility_id),
        facilityName: String(row.facility_name ?? ""),
        subjectType: "verification",
        trustState: String(row.trust_state ?? "unclaimed"),
        qualifyingSales: Number(row.qualifying_sales ?? 0),
        requiredCount: Number(row.required_count ?? CONFIRMED_SALES_THRESHOLD),
        requestState: row.request_state === null || row.request_state === void 0 ? null : String(row.request_state),
        visitState: row.visit_state === null || row.visit_state === void 0 ? null : String(row.visit_state),
        visitZone: row.visit_zone === null || row.visit_zone === void 0 ? null : String(row.visit_zone),
        visitDate: row.visit_date === null || row.visit_date === void 0 ? null : new Date(String(row.visit_date)).toISOString()
      };
    },
    async getTransaction(input) {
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
      const row = rows[0];
      if (!row) return null;
      const currentState = row.intent_state === "expired" ? "expired" : String(row.current_state);
      return {
        transactionId: String(row.transaction_id),
        state: currentState,
        actorRole: String(row.actor_role),
        productId: String(row.product_id),
        facilityId: String(row.facility_id),
        productName: row.product_name === null || row.product_name === void 0 ? null : String(row.product_name),
        quantity: Number(row.quantity),
        unitPriceMinor: Number(row.unit_price_minor),
        listPriceMinor: row.list_price_minor === null || row.list_price_minor === void 0 ? null : Number(row.list_price_minor),
        discountMinor: Number(row.discount_minor ?? 0),
        couponCode: row.coupon_code === null || row.coupon_code === void 0 ? null : String(row.coupon_code),
        netAmountMinor: Number(row.net_amount_minor),
        // Le « ciment » (option B fondateur) est DÉRIVÉ de l'événement `qr_verified`, jamais
        // d'une colonne : le snapshot est append-only, une colonne ne pourrait pas être écrite.
        cemented: currentState !== "intent_created" && currentState !== "qr_ready" && currentState !== "expired",
        sellerPaymentMethods: Array.isArray(row.seller_payment_methods) ? row.seller_payment_methods.map((m) => String(m)) : null,
        sellerFacilityName: row.seller_facility_name === null || row.seller_facility_name === void 0 ? null : String(row.seller_facility_name),
        sellerContactPhone: row.seller_contact_phone === null || row.seller_contact_phone === void 0 ? null : String(row.seller_contact_phone),
        sellerContactWhatsapp: row.seller_contact_whatsapp === null || row.seller_contact_whatsapp === void 0 ? null : String(row.seller_contact_whatsapp),
        sellerFacilityLatitude: row.seller_facility_latitude === null || row.seller_facility_latitude === void 0 ? null : Number(row.seller_facility_latitude),
        sellerFacilityLongitude: row.seller_facility_longitude === null || row.seller_facility_longitude === void 0 ? null : Number(row.seller_facility_longitude),
        qrState: row.qr_state === null || row.qr_state === void 0 ? null : {
          issued: true,
          active: Boolean(row.qr_state.active),
          expiresAt: new Date(String(row.qr_state.expiresAt)).toISOString()
        }
      };
    },
    // FF-2 — transactions non terminales de l'appelant (acheteur ou vendeur), pour
    // permettre de REPRENDRE une transaction en cours après avoir quitté l'écran.
    // Lecture seule : aucune mutation, aucune annulation possible ici.
    async listOpenTransactions(input) {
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
        transactions: rows.map((row) => ({
          transactionId: String(row.transaction_id),
          state: String(row.current_state),
          actorRole: String(row.actor_role),
          productId: String(row.product_id),
          productName: row.product_name === null || row.product_name === void 0 ? null : String(row.product_name),
          facilityId: String(row.facility_id),
          facilityName: row.facility_name === null || row.facility_name === void 0 ? null : String(row.facility_name),
          quantity: Number(row.quantity),
          netAmountMinor: Number(row.net_amount_minor),
          lastEventAt: new Date(String(row.last_event_at)).toISOString(),
          createdAt: new Date(String(row.created_at)).toISOString()
        }))
      };
    },
    // S-26 (MV1 B18 + maquette `recu`) : chaque transaction clôturée est une VERSION
    // gelée (prix + coupon au moment T) portée par le snapshot. Miroir exact de
    // listOpenTransactions, filtre inversé : l'historique ne montre QUE du `closed`.
    // Lecture membre-scopée, même garde : on ne lit que ses propres transactions.
    async listClosedTransactions(input) {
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
        transactions: rows.map((row) => ({
          transactionId: String(row.transaction_id),
          state: String(row.current_state),
          actorRole: String(row.actor_role),
          productId: String(row.product_id),
          productName: row.product_name === null || row.product_name === void 0 ? null : String(row.product_name),
          facilityId: String(row.facility_id),
          facilityName: row.facility_name === null || row.facility_name === void 0 ? null : String(row.facility_name),
          sellerName: row.seller_name === null || row.seller_name === void 0 ? null : String(row.seller_name),
          quantity: Number(row.quantity),
          netAmountMinor: Number(row.net_amount_minor),
          lastEventAt: new Date(String(row.last_event_at)).toISOString(),
          createdAt: new Date(String(row.created_at)).toISOString()
        }))
      };
    },
    // FF-3 — planificateur d'expiration (serveur). Une intention parquée non verrouillée
    // (aucun événement 'qr_verified') qui dépasse sa fenêtre est expirée ; la demande de
    // dispo associée passe 'expired'. Après le verrou, le temps ne libère jamais : il ne
    // fait que relancer/notifier (D-TXN-8). Idempotent : la clause where n'attrape que
    // les états vivants.
    async sweepExpiredIntents(input) {
      const windowMinutes = Number.isInteger(input.windowMinutes) && input.windowMinutes > 0 ? input.windowMinutes : 60;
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
      const typed = rows;
      return {
        expired: typed.length,
        requestIds: typed.map((row) => String(row.request_id))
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
    async sweepStalledLockedTransactions(input) {
      const windowMinutes = Number.isInteger(input.windowMinutes) && input.windowMinutes > 0 ? input.windowMinutes : 72 * 60;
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
      const typed = rows;
      return {
        expired: typed.length,
        transactionIds: typed.map((row) => String(row.transaction_id))
      };
    },
    async getOrCreateCreditStanding(input) {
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
      const row = rows[0];
      if (!row) return null;
      return {
        accountId: String(row.buyer_account_id),
        plan: String(row.plan),
        monthlyQuota: Number(row.monthly_quota),
        creditsUsed: Number(row.credits_used),
        extraCredits: Number(row.extra_credits),
        creditsRemaining: Number(row.monthly_quota) + Number(row.extra_credits) - Number(row.credits_used),
        periodMonth: String(row.period_month)
      };
    },
    async getBuyerCreditSummary(input) {
      const rows = await retryDatabase(() => sql`
        select c.buyer_account_id, c.plan, c.monthly_quota, c.credits_used, c.extra_credits, c.period_month
        from v2_buyer_credit_accounts c
        join v2_accounts a on a.id = c.buyer_account_id and a.auth_user_id = ${input.authUserId}
        limit 1
      `);
      const row = rows[0];
      if (!row) return null;
      return {
        accountId: String(row.buyer_account_id),
        plan: String(row.plan),
        monthlyQuota: Number(row.monthly_quota),
        creditsUsed: Number(row.credits_used),
        extraCredits: Number(row.extra_credits),
        creditsRemaining: Number(row.monthly_quota) + Number(row.extra_credits) - Number(row.credits_used),
        periodMonth: String(row.period_month)
      };
    },
    async createAvailabilityRequest(input) {
      const expiresAt = new Date(Date.now() + 15 * 60 * 1e3).toISOString();
      if (input.proposedPriceMinor !== null) {
        const nature = await retryDatabase(() => sql`
          select p.price_kind, p.discount_kind, p.discount_value, p.price_minor
          from v2_products p
          where p.id = ${input.productId}::uuid
          limit 1
        `);
        const natureRow = nature[0];
        if (!natureRow) throw new AvailabilityPolicyError("The selected product is not published at the requested facility.");
        const listed = listedPriceMinor(natureRow);
        const rejection = proposedPriceRejection({
          priceKind: natureRow.price_kind === null || natureRow.price_kind === void 0 ? null : String(natureRow.price_kind),
          listedMinor: listed,
          proposedMinor: input.proposedPriceMinor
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
      const row = rows[0];
      if (!row) {
        throw new AvailabilityPolicyError("The selected product is not published at the requested facility.");
      }
      if (String(row.product_id) !== input.productId || String(row.facility_id) !== input.facilityId || Number(row.requested_quantity) !== input.quantity || String(row.budget_mode) !== input.budgetMode || (row.budget_minor === null ? null : Number(row.budget_minor)) !== input.budgetMinor || String(row.delivery_mode) !== input.deliveryMode || (row.request_note === null ? null : String(row.request_note)) !== input.note) {
        throw new AvailabilityPolicyError("The idempotency key is already used for a different availability request.");
      }
      const standing = await this.getOrCreateCreditStanding({ authUserId: input.authUserId });
      return {
        requestId: String(row.id),
        productId: String(row.product_id),
        facilityId: String(row.facility_id),
        status: String(row.status),
        expiresAt: new Date(String(row.expires_at)).toISOString(),
        deliveryMode: String(row.delivery_mode),
        note: row.request_note === null ? null : String(row.request_note),
        message: "Request sent. The facility can now confirm the live availability.",
        creditCost: 0,
        creditsRemaining: standing ? standing.creditsRemaining : 0,
        monthlyQuota: standing ? standing.monthlyQuota : 0,
        plan: standing ? standing.plan : "free"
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
    async respondAvailabilityAutomatically(input) {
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
      const factsRow = factsRows[0];
      if (!factsRow) return { responded: false, reason: "not-open" };
      const allocated = Number(factsRow.quantity_allocated_omni ?? 0);
      const reserved = Number(factsRow.quantity_reserved_omni ?? 0);
      const availableStock = factsRow.uniqueness_kind === "piece_unique" ? allocated >= 1 && reserved < 1 ? 1 : 0 : Math.max(0, allocated - reserved);
      const decision = decideAutoResponse({
        autoEnabled: factsRow.auto_availability === true,
        proAlive: factsRow.pro_alive === true,
        availabilityState: factsRow.availability_state === null || factsRow.availability_state === void 0 ? null : String(factsRow.availability_state),
        availabilityExpiresAt: factsRow.availability_expires_at === null || factsRow.availability_expires_at === void 0 ? null : String(factsRow.availability_expires_at),
        availableStock,
        requestedQuantity: Number(factsRow.requested_quantity),
        listedPriceMinor: listedPriceMinor(factsRow),
        proposedPriceMinor: factsRow.proposed_price_minor === null || factsRow.proposed_price_minor === void 0 ? null : Number(factsRow.proposed_price_minor),
        now: Date.now()
      });
      if (decision.kind === "defer") return { responded: false, reason: decision.reason };
      const facilityId = String(factsRow.facility_id);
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
      const wrote = rows[0];
      if (!wrote) return { responded: false, reason: "race-or-guard" };
      await retryDatabase(() => sql`
        insert into v2_audit_events (actor_account_id, event_type, entity_type, entity_id, correlation_id, reason, created_at)
        values (null, 'availability_response_created', 'availability_response', ${String(wrote.id)}, ${input.correlationId}, 'automation', now())
        on conflict (correlation_id, event_type, entity_type, entity_id) do nothing
      `);
      return { responded: true };
    },
    async createBulkAvailabilityRequest(input) {
      if (input.facilityIds.length < 2) {
        throw new AvailabilityPolicyError("A bulk request must target at least 2 facilities. Use single availability request for one facility.");
      }
      const expiresAt = new Date(Date.now() + 15 * 60 * 1e3).toISOString();
      const standing = await this.getOrCreateCreditStanding({ authUserId: input.authUserId });
      const creditCost = 1;
      const uniqueIdList = Array.from(new Set(input.facilityIds.map((id) => id.trim())));
      if (uniqueIdList.length !== input.facilityIds.length) {
        throw new AvailabilityPolicyError("Duplicate facilityIds are not allowed in a bulk request.");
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
      const row = rows[0];
      if (!row) {
        throw new AvailabilityPolicyError("The selected product is not published at all requested facilities.");
      }
      if (Number(row.is_new) === 1 && Number(row.debited) === 0) {
        const availableAfterRace = Number(row.monthly_quota) + Number(row.extra_credits) - Number(row.credits_used_result);
        throw new InsufficientCreditsError(`This bulk need costs 1 bulk credit (it does not grow with the number of suppliers). You have ${availableAfterRace}. Missing ${Math.max(0, creditCost - availableAfterRace)}. Recharge with packs to send.`);
      }
      const scopes = row.facility_scope.map((v) => String(v));
      if (String(row.product_id) !== input.productId || scopes.length !== input.facilityIds.length || input.facilityIds.some((id) => !scopes.includes(id)) || Number(row.requested_quantity) !== input.quantity || String(row.budget_mode) !== input.budgetMode || (row.budget_minor === null ? null : Number(row.budget_minor)) !== input.budgetMinor || String(row.delivery_mode) !== input.deliveryMode || (row.request_note === null ? null : String(row.request_note)) !== input.note) {
        throw new AvailabilityPolicyError("The idempotency key is already used for a different availability request.");
      }
      return {
        requestId: String(row.id),
        productId: String(row.product_id),
        facilityIds: scopes,
        facilityCount: scopes.length,
        status: String(row.status),
        expiresAt: new Date(String(row.expires_at)).toISOString(),
        deliveryMode: String(row.delivery_mode),
        note: row.request_note === null ? null : String(row.request_note),
        message: `Bulk request sent to ${scopes.length} facility(ies). Each facility can now confirm live availability.`,
        creditCost,
        creditsRemaining: Number(row.monthly_quota) + Number(row.extra_credits) - Number(row.credits_used_result),
        monthlyQuota: Number(row.monthly_quota),
        plan: String(row.plan)
      };
    }
  };
}
function createTrunkRepository(sql) {
  if (!sql && !(process.env.V2_DATABASE_URL ?? process.env.DATABASE_URL)) {
    return createOfflineDemoRepository();
  }
  return createLiveTrunkRepository(sql ?? database());
}

// src/server/evidence-storage.ts
import { get } from "@vercel/blob";
import { handleUpload } from "@vercel/blob/client";
var REQUEST_ID_PATTERN2 = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var EVIDENCE_KINDS2 = /* @__PURE__ */ new Set(["identity", "company", "facility", "product", "service", "location"]);
var ClaimEvidenceNotFoundError = class extends Error {
  constructor(message = "The requested private evidence was not found.") {
    super(message);
    this.name = "ClaimEvidenceNotFoundError";
  }
};
function requiredBlobToken() {
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  if (!token) throw new EvidenceStoragePolicyError("Private evidence storage is not configured; no upload token was issued.");
  return token;
}
function parseClientPayload(value) {
  if (!value) throw new FieldPilotPolicyError("Evidence category is required.");
  try {
    const parsed = JSON.parse(value);
    if (typeof parsed.evidenceKind !== "string" || !EVIDENCE_KINDS2.has(parsed.evidenceKind)) throw new Error("invalid category");
    return { evidenceKind: parsed.evidenceKind };
  } catch {
    throw new FieldPilotPolicyError("Evidence category is invalid.");
  }
}
function requestFromHeaders(url, headers, body) {
  const requestHeaders = new Headers();
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === "string") requestHeaders.set(key, value);
    else if (Array.isArray(value)) requestHeaders.set(key, value.join(", "));
  }
  return new Request(url, { method: "POST", headers: requestHeaders, body: JSON.stringify(body) });
}
async function handleClaimEvidenceUpload(input) {
  if (!hasPrivateBlobConfiguration()) throw new EvidenceStoragePolicyError("Private evidence storage is not configured; no upload token was issued.");
  if (!REQUEST_ID_PATTERN2.test(input.requestId)) throw new FieldPilotPolicyError("The claim request is invalid.");
  const token = requiredBlobToken();
  const repository = createTrunkRepository();
  const webRequest = requestFromHeaders(input.url, input.headers, input.body);
  return handleUpload({
    body: input.body,
    request: webRequest,
    token,
    onBeforeGenerateToken: async (pathname, clientPayload) => {
      const authUserId = await getAuthUserId(input.headers);
      if (!authUserId) throw new FieldPilotPolicyError("An authenticated claimant session is required for evidence upload.");
      const payload = parseClientPayload(clientPayload);
      const expectedPrefix = `claims/${input.requestId}/${payload.evidenceKind}/`;
      const filePart = pathname.startsWith(expectedPrefix) ? pathname.slice(expectedPrefix.length) : "";
      if (!filePart || filePart.includes("/") || filePart.includes("..") || filePart.includes("\\") || /\s/.test(filePart)) throw new FieldPilotPolicyError("The upload path is not bound to this claim.");
      const authorized = await repository.canUploadClaimEvidence({ authUserId, requestId: input.requestId });
      if (!authorized) throw new FieldPilotPolicyError("Only the claimant of an open draft may upload evidence.");
      return {
        allowedContentTypes: [...CLAIM_EVIDENCE_CONTENT_TYPES],
        maximumSizeInBytes: CLAIM_EVIDENCE_MAX_BYTES,
        addRandomSuffix: true,
        tokenPayload: JSON.stringify({ requestId: input.requestId, evidenceKind: payload.evidenceKind })
      };
    },
    onUploadCompleted: async ({ blob, tokenPayload }) => {
      let payload;
      try {
        payload = JSON.parse(tokenPayload ?? "{}");
      } catch {
        throw new FieldPilotPolicyError("The upload completion context is invalid.");
      }
      if (!payload.requestId || !payload.evidenceKind || !blob.pathname.startsWith(`claims/${payload.requestId}/${payload.evidenceKind}/`)) throw new FieldPilotPolicyError("The completed object is not bound to the claim.");
    }
  });
}
async function handleVisitEvidenceUpload(input) {
  if (!hasPrivateBlobConfiguration()) throw new EvidenceStoragePolicyError("Private evidence storage is not configured; no upload token was issued.");
  if (!REQUEST_ID_PATTERN2.test(input.visitId)) throw new FieldPilotPolicyError("The field visit is invalid.");
  const token = requiredBlobToken();
  const repository = createTrunkRepository();
  const webRequest = requestFromHeaders(input.url, input.headers, input.body);
  return handleUpload({
    body: input.body,
    request: webRequest,
    token,
    onBeforeGenerateToken: async (pathname, _clientPayload) => {
      const authUserId = await getAuthUserId(input.headers);
      if (!authUserId) throw new FieldPilotPolicyError("An authenticated team session is required for visit evidence upload.");
      const expectedPrefix = `visits/${input.visitId}/photo/`;
      const filePart = pathname.startsWith(expectedPrefix) ? pathname.slice(expectedPrefix.length) : "";
      if (!filePart || filePart.includes("/") || filePart.includes("..") || filePart.includes("\\") || /\s/.test(filePart)) throw new FieldPilotPolicyError("The upload path is not bound to this visit.");
      const authorized = await repository.canUploadVisitEvidence({ authUserId, visitId: input.visitId });
      if (!authorized) throw new FieldPilotPolicyError("Only the assignee of an open visit may upload visit evidence.");
      return {
        allowedContentTypes: [...CLAIM_EVIDENCE_CONTENT_TYPES],
        maximumSizeInBytes: CLAIM_EVIDENCE_MAX_BYTES,
        addRandomSuffix: true,
        tokenPayload: JSON.stringify({ visitId: input.visitId })
      };
    },
    onUploadCompleted: async ({ blob, tokenPayload }) => {
      let payload;
      try {
        payload = JSON.parse(tokenPayload ?? "{}");
      } catch {
        throw new FieldPilotPolicyError("The upload completion context is invalid.");
      }
      if (!payload.visitId || !blob.pathname.startsWith(`visits/${payload.visitId}/photo/`)) throw new FieldPilotPolicyError("The completed object is not bound to the visit.");
    }
  });
}
async function readPrivateEvidence(objectKey) {
  if (!hasPrivateBlobConfiguration()) throw new EvidenceStoragePolicyError("Private evidence storage is not configured.");
  const result = await get(providerPathFromInternalKey(objectKey), { access: "private", token: requiredBlobToken(), useCache: false });
  if (!result) throw new ClaimEvidenceNotFoundError();
  const body = Buffer.from(await new Response(result.stream).arrayBuffer());
  if (body.length < 1 || body.length > CLAIM_EVIDENCE_MAX_BYTES) throw new FieldPilotPolicyError("The private evidence object exceeds the allowed size.");
  return { body, contentType: result.blob.contentType ?? "application/octet-stream", size: body.length };
}

// src/server/neon-webhooks.ts
import { generateKeyPair } from "jose";
var NeonWebhookError = class extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.name = "NeonWebhookError";
    this.code = code;
  }
};
function readNeonWebhookHeaders(headers) {
  const first = (value) => typeof value === "string" ? value : Array.isArray(value) && typeof value[0] === "string" ? value[0] : null;
  return {
    signature: first(headers["x-neon-signature"]),
    kid: first(headers["x-neon-signature-kid"]),
    timestamp: first(headers["x-neon-timestamp"]),
    eventType: first(headers["x-neon-event-type"]),
    eventId: first(headers["x-neon-event-id"])
  };
}
var TIMESTAMP_TOLERANCE_MS = 5 * 60 * 1e3;
var DEFAULT_NEON_AUTH_JWKS_URL2 = "https://ep-plain-butterfly-amn21o8h.neonauth.c-5.us-east-1.aws.neon.tech/neondb/auth/.well-known/jwks.json";
async function verifyNeonWebhookSignature(input) {
  const { rawBody, headers } = input;
  if (!headers.signature || !headers.kid || !headers.timestamp) {
    throw new NeonWebhookError("SIGNATURE_REQUIRED", "Neon webhook signature headers are required.");
  }
  const jwksUrl = (input.jwksUrl ?? (process.env.NEON_AUTH_WEBHOOK_JWKS_URL ?? "").trim()) || DEFAULT_NEON_AUTH_JWKS_URL2;
  let jwks;
  try {
    const response = await fetch(jwksUrl, { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`jwks ${response.status}`);
    jwks = await response.json();
  } catch {
    throw new NeonWebhookError("JWKS_UNAVAILABLE", "Neon webhook signing keys are unavailable.");
  }
  const jwk = Array.isArray(jwks.keys) ? jwks.keys.find((key) => key.kid === headers.kid) : void 0;
  if (!jwk) throw new NeonWebhookError("KEY_UNKNOWN", "Neon webhook signing key is unknown.");
  const [headerB64, emptyPayload, signatureB64] = headers.signature.split(".");
  if (!headerB64 || emptyPayload !== "" || !signatureB64) {
    throw new NeonWebhookError("SIGNATURE_MALFORMED", "Neon webhook signature is malformed.");
  }
  const { default: crypto4 } = await import("node:crypto");
  let publicKey;
  try {
    publicKey = crypto4.createPublicKey({ key: jwk, format: "jwk" });
  } catch {
    throw new NeonWebhookError("KEY_INVALID", "Neon webhook signing key is invalid.");
  }
  const payloadB64 = Buffer.from(rawBody, "utf8").toString("base64url");
  const signaturePayloadB64 = Buffer.from(`${headers.timestamp}.${payloadB64}`, "utf8").toString("base64url");
  const signingInput = Buffer.from(`${headerB64}.${signaturePayloadB64}`, "utf8");
  let signatureBytes;
  try {
    signatureBytes = Buffer.from(signatureB64, "base64url");
  } catch {
    throw new NeonWebhookError("SIGNATURE_MALFORMED", "Neon webhook signature is malformed.");
  }
  const valid = crypto4.verify(null, signingInput, publicKey, signatureBytes);
  if (!valid) {
    throw new NeonWebhookError("SIGNATURE_INVALID", "Neon webhook signature is invalid.");
  }
  const ageMs = (input.now ?? Date.now()) - Number.parseInt(headers.timestamp, 10);
  if (!Number.isFinite(ageMs) || ageMs > TIMESTAMP_TOLERANCE_MS) {
    throw new NeonWebhookError("TIMESTAMP_STALE", "Neon webhook timestamp is too old.");
  }
}
function parseNeonWebhookBody(rawBody) {
  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new NeonWebhookError("BODY_INVALID", "Neon webhook body must be valid JSON.");
  }
  if (!parsed || typeof parsed !== "object") throw new NeonWebhookError("BODY_INVALID", "Neon webhook body must be valid JSON.");
  const record = parsed;
  const eventType = typeof record.event_type === "string" ? record.event_type : "";
  if (!eventType) throw new NeonWebhookError("EVENT_REQUIRED", "Neon webhook event type is required.");
  const eventData = record.event_data && typeof record.event_data === "object" ? record.event_data : {};
  const user = record.user && typeof record.user === "object" ? record.user : {};
  return {
    eventId: typeof record.event_id === "string" ? record.event_id : null,
    eventType,
    eventData,
    user
  };
}
function hasOtpDeliveryConfiguration() {
  const emailReady = (process.env.OTP_EMAIL_API_KEY ?? "").trim() !== "" && (process.env.OTP_EMAIL_FROM ?? "").trim() !== "";
  const smsReady = (process.env.OTP_SMS_ACCOUNT_SID ?? "").trim() !== "" && (process.env.OTP_SMS_AUTH_TOKEN ?? "").trim() !== "" && (process.env.OTP_SMS_FROM_NUMBER ?? "").trim() !== "";
  return emailReady || smsReady;
}
function routeNeonWebhookEvent(event) {
  const audit = { eventId: event.eventId, eventType: event.eventType };
  switch (event.eventType) {
    case "send.otp":
    case "send.magic_link":
      if (!hasOtpDeliveryConfiguration()) {
        throw new NeonWebhookError("DELIVERY_NOT_CONFIGURED", "OTP delivery is not configured.");
      }
      throw new NeonWebhookError("DELIVERY_NOT_IMPLEMENTED", "OTP delivery provider is not implemented.");
    case "user.before_create":
      throw new NeonWebhookError("SIGNUP_GATE_REFUSED", "Signup gating is not operated by this endpoint.");
    case "phone_number.verified":
    case "user.created":
      return { status: 200, code: "IGNORED", audit };
    default:
      return { status: 200, code: "IGNORED_UNKNOWN", audit };
  }
}

// src/server/offer-media-storage.ts
import { head as head2, issueSignedToken } from "@vercel/blob";
import { handleUpload as handleUpload2, handleUploadPresigned } from "@vercel/blob/client";
var PRODUCT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var OFFER_MEDIA_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"];
var OFFER_MEDIA_MAX_BYTES = 5 * 1024 * 1024;
var OFFER_MEDIA_MAX_ITEMS = 4;
var PRIVATE_BLOB_URL = /^https?:\/\/[^/]*\.private\.blob\.vercel-storage\.com\//i;
var OfferMediaPolicyError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "OfferMediaPolicyError";
  }
};
var OfferMediaStorageError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "OfferMediaStorageError";
  }
};
var OfferMediaAuthError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "OfferMediaAuthError";
  }
};
var OfferMediaRequestError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "OfferMediaRequestError";
  }
};
var PUBLIC_BLOB_TOKEN_ENV_VARS = ["BLOB_PUBLIC_READ_WRITE_TOKEN", "OMNI_READ_WRITE_TOKEN", "OMNI_WEB_READ_WRITE_TOKEN"];
var PUBLIC_BLOB_STORE_ID_ENV_VARS = ["BLOB_PUBLIC_STORE_ID", "OMNI_STORE_ID", "OMNI_WEB_STORE_ID"];
var PUBLIC_BLOB_WEBHOOK_KEY_ENV_VARS = ["BLOB_PUBLIC_WEBHOOK_PUBLIC_KEY", "OMNI_WEBHOOK_PUBLIC_KEY", "OMNI_WEB_WEBHOOK_PUBLIC_KEY"];
function firstEnv(names) {
  for (const name of names) {
    const value = (process.env[name] ?? "").trim();
    if (value) return value;
  }
  return "";
}
function offerMediaBlobToken() {
  return firstEnv(PUBLIC_BLOB_TOKEN_ENV_VARS) || (process.env.BLOB_READ_WRITE_TOKEN ?? "").trim();
}
function offerMediaStoreId() {
  return firstEnv(PUBLIC_BLOB_STORE_ID_ENV_VARS);
}
function offerMediaWebhookKey() {
  return firstEnv(PUBLIC_BLOB_WEBHOOK_KEY_ENV_VARS);
}
function offerMediaUploadMode() {
  if (firstEnv(PUBLIC_BLOB_TOKEN_ENV_VARS)) return "token";
  if (offerMediaStoreId() && offerMediaWebhookKey()) return "presigned";
  if ((process.env.BLOB_READ_WRITE_TOKEN ?? "").trim()) return "token";
  return "none";
}
function hasOfferMediaStorage() {
  return offerMediaUploadMode() !== "none";
}
function requiredBlobToken2() {
  const token = offerMediaBlobToken();
  if (!token) throw new OfferMediaStorageError("Offer visual storage is not configured; no upload token was issued.");
  return token;
}
function offerMediaPrefix(productId) {
  if (!PRODUCT_ID_PATTERN.test(productId)) throw new OfferMediaPolicyError("The offer is invalid.");
  return `offers/${productId}/`;
}
function requestFromHeaders2(url, headers, body) {
  const requestHeaders = new Headers();
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === "string") requestHeaders.set(key, value);
    else if (Array.isArray(value)) requestHeaders.set(key, value.join(", "));
  }
  return new Request(url, { method: "POST", headers: requestHeaders, body: JSON.stringify(body) });
}
async function handleOfferMediaUpload(input) {
  if (!hasOfferMediaStorage()) throw new OfferMediaStorageError("Offer visual storage is not configured; no upload token was issued.");
  const prefix = offerMediaPrefix(input.productId);
  const body = input.body;
  const isGenerate = body?.type === "blob.generate-client-token" || body?.type === "blob.generate-presigned-url";
  const isCompleted = body?.type === "blob.upload-completed";
  if (!body || typeof body !== "object" || !isGenerate && !isCompleted) {
    throw new OfferMediaRequestError("The upload request is not a valid Blob client-token request.");
  }
  const webRequest = requestFromHeaders2(input.url, input.headers, input.body);
  const authorize = async (pathname) => {
    const authUserId = await getAuthUserId(input.headers);
    if (!authUserId) throw new OfferMediaAuthError("Sign in as an authorized seller before uploading an offer visual.");
    const filePart = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : "";
    if (!filePart || filePart.includes("/") || filePart.includes("..") || filePart.includes("\\") || /\s/.test(filePart)) throw new OfferMediaPolicyError("The upload path is not bound to this offer.");
    const repository = createTrunkRepository();
    const authorized = await repository.canManageSellerProduct({ authUserId, productId: input.productId });
    if (!authorized) throw new OfferMediaPolicyError("Only the owner of the offer may attach a visual.");
  };
  const onUploadCompleted = async ({ blob, tokenPayload }) => {
    let payload;
    try {
      payload = JSON.parse(tokenPayload ?? "{}");
    } catch {
      throw new OfferMediaPolicyError("The upload completion context is invalid.");
    }
    if (!payload.productId || !blob.pathname.startsWith(offerMediaPrefix(payload.productId))) throw new OfferMediaPolicyError("The completed object is not bound to this offer.");
  };
  if (offerMediaUploadMode() === "presigned") {
    const storeId = offerMediaStoreId();
    const webhookPublicKey = offerMediaWebhookKey();
    if (!storeId || !webhookPublicKey) throw new OfferMediaStorageError("The public store is incomplete; presigned uploads need a store id and a webhook key.");
    return withHonestProviderError("presigned upload", () => handleUploadPresigned({
      body: input.body,
      request: webRequest,
      webhookPublicKey,
      onUploadCompleted,
      getSignedToken: async (pathname) => {
        await authorize(pathname);
        const token2 = await issueSignedToken({ storeId, pathname, operations: ["put"] });
        return {
          token: token2,
          urlOptions: {
            allowedContentTypes: [...OFFER_MEDIA_CONTENT_TYPES],
            maximumSizeInBytes: OFFER_MEDIA_MAX_BYTES,
            addRandomSuffix: true,
            tokenPayload: JSON.stringify({ productId: input.productId })
          }
        };
      }
    }));
  }
  const token = requiredBlobToken2();
  return withHonestProviderError("upload token", () => handleUpload2({
    body: input.body,
    request: webRequest,
    token,
    onBeforeGenerateToken: async (pathname) => {
      await authorize(pathname);
      return {
        allowedContentTypes: [...OFFER_MEDIA_CONTENT_TYPES],
        maximumSizeInBytes: OFFER_MEDIA_MAX_BYTES,
        addRandomSuffix: true,
        tokenPayload: JSON.stringify({ productId: input.productId })
      };
    },
    onUploadCompleted
  }));
}
async function withHonestProviderError(stage, run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof OfferMediaAuthError || error instanceof OfferMediaPolicyError || error instanceof OfferMediaRequestError || error instanceof OfferMediaStorageError) throw error;
    const detail = error instanceof Error ? error.message : String(error);
    throw new OfferMediaStorageError(`The public store refused the ${stage} (${detail}).`);
  }
}
async function verifyOfferMediaObjects(productId, raw) {
  const media = normalizeProductMedia(raw);
  if (media.length < 1 || media.length > OFFER_MEDIA_MAX_ITEMS) throw new OfferMediaPolicyError("Provide one to four offer visuals.");
  if (!hasOfferMediaStorage()) throw new OfferMediaStorageError("Offer visual storage is not configured.");
  const prefix = offerMediaPrefix(productId);
  const mode = offerMediaUploadMode();
  const headOptions = mode === "presigned" ? { storeId: offerMediaStoreId() } : { token: offerMediaBlobToken() };
  const verified = [];
  for (const item of media) {
    let metadata = null;
    let headError = null;
    try {
      metadata = await head2(item.url, headOptions);
    } catch (error) {
      metadata = null;
      headError = error;
    }
    if (!metadata || !metadata.pathname.startsWith(prefix) || metadata.pathname.slice(prefix.length).length < 1) {
      const detail = headError instanceof Error ? headError.message : headError ? String(headError) : "no metadata returned";
      throw new OfferMediaPolicyError(`One or more offer visuals do not belong to this offer (${detail}).`);
    }
    if (PRIVATE_BLOB_URL.test(metadata.url)) {
      throw new OfferMediaPolicyError("Offer visuals must be stored in the public store, not a private one.");
    }
    if (!OFFER_MEDIA_CONTENT_TYPES.includes(metadata.contentType)) {
      throw new OfferMediaPolicyError("Offer visuals must be a JPEG, PNG or WebP image.");
    }
    if (metadata.size < 1 || metadata.size > OFFER_MEDIA_MAX_BYTES) throw new OfferMediaPolicyError("One or more offer visuals exceed the allowed size.");
    verified.push({ url: metadata.url, kind: "image" });
  }
  return verified;
}

// src/domain/contracts.ts
var TRANSACTION_STATES = [
  "intent_created",
  "qr_ready",
  "qr_verified",
  "payment_declared",
  "payment_confirmed",
  "fulfilment_pending",
  "fulfilled",
  "received",
  "rated",
  "closed",
  "expired"
];

// src/domain/place-intake.ts
var PLACEHOLDER_NAME = /^\s*unnamed\b/i;
function classifyIntakePoint(point, isPilotZone) {
  const { latitude, longitude } = point;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return { tier: "quarantine", reasons: ["insane-coordinates"] };
  }
  if (latitude === 0 && longitude === 0) {
    return { tier: "quarantine", reasons: ["null-island"] };
  }
  const name = (point.name ?? "").trim();
  const address = (point.address ?? "")?.trim() || null;
  if (!name) {
    return address ? { tier: "world", reasons: ["nameless-with-address"] } : { tier: "quarantine", reasons: ["nameless"] };
  }
  if (PLACEHOLDER_NAME.test(name) && !address) {
    return { tier: "quarantine", reasons: ["placeholder-no-address"] };
  }
  if (isPilotZone({ latitude, longitude })) {
    return { tier: "pilot", reasons: [] };
  }
  return { tier: "world", reasons: ["outside-pilot-zone"] };
}
function parseIntakeScope(value) {
  return value === "world" ? "world" : "pilot";
}
function admitIntakeBatch(items, scope, isPilotZone) {
  const admitted = [];
  let skippedOutOfZone = 0;
  let skippedQuarantine = 0;
  for (const item of items) {
    const verdict = classifyIntakePoint(item, isPilotZone);
    if (verdict.tier === "quarantine") {
      skippedQuarantine += 1;
      continue;
    }
    if (scope === "pilot" && verdict.tier !== "pilot") {
      skippedOutOfZone += 1;
      continue;
    }
    admitted.push({ ...item, intakeTier: verdict.tier });
  }
  return { admitted, skippedOutOfZone, skippedQuarantine };
}

// src/server/kyc-provider.ts
import crypto2 from "node:crypto";
var ExternalKycPolicyError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "ExternalKycPolicyError";
  }
};
function diditConfig() {
  const apiKey = process.env["DIDIT_API_KEY"]?.trim() || "";
  const workflowId = process.env["DIDIT_WORKFLOW_ID"]?.trim() || "";
  if (!apiKey || !workflowId) return null;
  const rawBase = process.env["DIDIT_BASE_URL"]?.trim() || "https://verification.didit.me";
  const baseUrl2 = rawBase.replace(/\/+$/, "");
  const webhookSecret = process.env["DIDIT_WEBHOOK_SECRET"]?.trim() || null;
  return { apiKey, workflowId, baseUrl: baseUrl2, webhookSecret };
}
function getExternalKycStatus() {
  const cfg = diditConfig();
  if (!cfg) {
    return { configured: false, provider: null, providerLabel: null };
  }
  return {
    configured: true,
    provider: "didit",
    providerLabel: "V\xE9rification d\u2019identit\xE9 express (Didit)"
  };
}
async function createExternalKycSession(input) {
  const cfg = diditConfig();
  if (!cfg) {
    throw new ExternalKycPolicyError("La v\xE9rification externe express n\u2019est pas activ\xE9e dans cet environnement ; utilisez le d\xE9p\xF4t de pi\xE8ces ci-dessous.");
  }
  const resp = await fetch(`${cfg.baseUrl}/v2/session/`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "x-api-key": cfg.apiKey
    },
    body: JSON.stringify({
      workflow_id: cfg.workflowId,
      vendor_data: `${input.requestId}:${input.facilityId}`,
      callback: input.callbackUrl,
      metadata: {
        requestId: input.requestId,
        facilityId: input.facilityId
      }
    })
  });
  const payload = await resp.json().catch(() => ({}));
  const verificationUrl = payload.url || payload.verification_url || "";
  const sessionId = payload.session_id || "";
  if (!resp.ok || !verificationUrl || !sessionId) {
    throw new ExternalKycPolicyError(payload.detail || payload.message || "Impossible d\u2019ouvrir la session de v\xE9rification externe.");
  }
  return {
    provider: "didit",
    sessionId,
    verificationUrl
  };
}
function verifyDiditWebhookSignature(rawBody, signatureHeader) {
  const secret = process.env["DIDIT_WEBHOOK_SECRET"]?.trim();
  if (!secret || !signatureHeader) return false;
  const expected = crypto2.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const provided = signatureHeader.replace(/^sha256=/i, "").trim();
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  return a.length === b.length && crypto2.timingSafeEqual(a, b);
}
function parseDiditWebhookEvent(body) {
  const data = body && typeof body === "object" ? body : {};
  const vendorData = typeof data["vendor_data"] === "string" ? data["vendor_data"] : "";
  const [reqPart, facPart] = vendorData.split(":");
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const rawStatus = String(data["status"] ?? "").toLowerCase();
  const status = rawStatus === "approved" || rawStatus === "verified" ? "approved" : rawStatus === "declined" || rawStatus === "rejected" ? "declined" : "pending";
  return {
    requestId: reqPart && uuidPattern.test(reqPart) ? reqPart : null,
    facilityId: facPart && uuidPattern.test(facPart) ? facPart : null,
    sessionId: typeof data["session_id"] === "string" ? data["session_id"] : null,
    status
  };
}

// src/server/oauth-media.ts
import crypto3 from "node:crypto";
var VIDEO_OAUTH_PROVIDERS = [
  "youtube",
  "tiktok",
  "instagram",
  "facebook",
  "linkedin"
];
function parseVideoOAuthProvider(raw) {
  if (typeof raw !== "string") return null;
  return VIDEO_OAUTH_PROVIDERS.includes(raw) ? raw : null;
}
var STATE_TTL_MS = 10 * 60 * 1e3;
var MAX_PENDING_STATES = 1e3;
var SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1e3;
var MAX_SESSIONS = 5e3;
var globalStore = globalThis;
var pendingStates = globalStore.__omniVideoOAuthStates ??= /* @__PURE__ */ new Map();
var sessions = globalStore.__omniVideoOAuthSessions ??= /* @__PURE__ */ new Map();
var OAUTH_STATE_COOKIE_NAME = "oauth_state_nonce";
var OAUTH_SESSION_COOKIE_PREFIX = "omni_media_oauth_";
function sessionCookieName(provider) {
  return `${OAUTH_SESSION_COOKIE_PREFIX}${provider}`;
}
function getAppUrl(headers) {
  const configured = process.env["APP_URL"]?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const protoRaw = headers?.["x-forwarded-proto"];
  const hostRaw = headers?.["x-forwarded-host"] ?? headers?.["host"];
  const proto = Array.isArray(protoRaw) ? protoRaw[0] : protoRaw?.split(",")[0]?.trim();
  const host = Array.isArray(hostRaw) ? hostRaw[0] : hostRaw?.split(",")[0]?.trim();
  if (host) {
    const scheme = proto === "https" || proto === "http" ? proto : host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https";
    return `${scheme}://${host}`.replace(/\/+$/, "");
  }
  return "http://localhost:3000";
}
function getExpectedOrigin(headers) {
  return new URL(getAppUrl(headers)).origin;
}
function isAllowedRequestOrigin(originHeader, headers) {
  return Boolean(originHeader && originHeader === getExpectedOrigin(headers));
}
function getRedirectUri(headers) {
  return `${getAppUrl(headers)}/auth/callback`;
}
function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}
function serializeCookie(name, value, opts) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${opts.path ?? "/"}`);
  if (typeof opts.maxAge === "number") parts.push(`Max-Age=${Math.max(0, Math.floor(opts.maxAge))}`);
  if (opts.httpOnly) parts.push("HttpOnly");
  if (opts.secure) parts.push("Secure");
  if (opts.sameSite) parts.push(`SameSite=${opts.sameSite}`);
  return parts.join("; ");
}
function sha256Hex(value) {
  return crypto3.createHash("sha256").update(value, "utf8").digest("hex");
}
function sha256Base64Url(value) {
  return crypto3.createHash("sha256").update(value, "utf8").digest("base64url");
}
function providerConfigured(provider) {
  switch (provider) {
    case "youtube":
      return Boolean(process.env["YOUTUBE_CLIENT_ID"]?.trim() && process.env["YOUTUBE_CLIENT_SECRET"]?.trim());
    case "tiktok":
      return Boolean(process.env["TIKTOK_CLIENT_KEY"]?.trim() && process.env["TIKTOK_CLIENT_SECRET"]?.trim());
    case "instagram":
      return Boolean(process.env["INSTAGRAM_CLIENT_ID"]?.trim() && process.env["INSTAGRAM_CLIENT_SECRET"]?.trim());
    case "facebook":
      return Boolean(process.env["FACEBOOK_CLIENT_ID"]?.trim() && process.env["FACEBOOK_CLIENT_SECRET"]?.trim());
    case "linkedin":
      return Boolean(process.env["LINKEDIN_CLIENT_ID"]?.trim() && process.env["LINKEDIN_CLIENT_SECRET"]?.trim());
  }
}
function createOAuthAuthorization(provider, headers) {
  const now = Date.now();
  for (const [k, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }
  const state = crypto3.randomBytes(32).toString("hex");
  const nonce = crypto3.randomBytes(32).toString("hex");
  const codeVerifier = crypto3.randomBytes(32).toString("base64url");
  pendingStates.set(state, {
    provider,
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS
  });
  const redirectUri = getRedirectUri(headers);
  if (provider === "youtube") {
    const clientId = process.env["YOUTUBE_CLIENT_ID"]?.trim() || "";
    const params2 = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "https://www.googleapis.com/auth/youtube.readonly",
      access_type: "online",
      include_granted_scopes: "true",
      prompt: "consent",
      state
    });
    return { url: `https://accounts.google.com/o/oauth2/v2/auth?${params2.toString()}`, nonce };
  }
  if (provider === "instagram") {
    const clientId = process.env["INSTAGRAM_CLIENT_ID"]?.trim() || "";
    const params2 = new URLSearchParams({
      enable_fb_login: "0",
      force_authentication: "1",
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "instagram_business_basic",
      state
    });
    return { url: `https://www.instagram.com/oauth/authorize?${params2.toString()}`, nonce };
  }
  if (provider === "facebook") {
    const clientId = process.env["FACEBOOK_CLIENT_ID"]?.trim() || "";
    const params2 = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "public_profile,pages_show_list,pages_read_engagement",
      state
    });
    return { url: `https://www.facebook.com/v20.0/dialog/oauth?${params2.toString()}`, nonce };
  }
  if (provider === "linkedin") {
    const clientId = process.env["LINKEDIN_CLIENT_ID"]?.trim() || "";
    const params2 = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
      scope: "openid profile email"
    });
    return { url: `https://www.linkedin.com/oauth/v2/authorization?${params2.toString()}`, nonce };
  }
  const clientKey = process.env["TIKTOK_CLIENT_KEY"]?.trim() || "";
  const params = new URLSearchParams({
    client_key: clientKey,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "user.info.basic,video.list",
    state,
    code_challenge: sha256Base64Url(codeVerifier),
    code_challenge_method: "S256"
  });
  return { url: `https://www.tiktok.com/v2/auth/authorize/?${params.toString()}`, nonce };
}
function consumeOAuthState(incomingState, cookieNonce) {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return null;
  const expectedBuf = Buffer.from(entry.nonceHash, "utf8");
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), "utf8");
  if (expectedBuf.length !== actualBuf.length || !crypto3.timingSafeEqual(expectedBuf, actualBuf)) {
    return null;
  }
  return entry;
}
async function exchangeOAuthCode(input) {
  const redirectUri = getRedirectUri(input.headers);
  if (input.provider === "youtube") {
    const resp2 = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: process.env["YOUTUBE_CLIENT_ID"]?.trim() || "",
        client_secret: process.env["YOUTUBE_CLIENT_SECRET"]?.trim() || "",
        code: input.code,
        redirect_uri: redirectUri
      })
    });
    const data2 = await resp2.json().catch(() => ({}));
    if (!resp2.ok || !data2.access_token) throw new Error(data2.error || "YouTube token exchange failed");
    return data2.access_token;
  }
  if (input.provider === "instagram") {
    const resp2 = await fetch("https://api.instagram.com/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env["INSTAGRAM_CLIENT_ID"]?.trim() || "",
        client_secret: process.env["INSTAGRAM_CLIENT_SECRET"]?.trim() || "",
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code: input.code
      })
    });
    const data2 = await resp2.json().catch(() => ({}));
    if (!resp2.ok || !data2.access_token) throw new Error(data2.error_message || data2.error || "Instagram token exchange failed");
    return data2.access_token;
  }
  if (input.provider === "facebook") {
    const params = new URLSearchParams({
      client_id: process.env["FACEBOOK_CLIENT_ID"]?.trim() || "",
      client_secret: process.env["FACEBOOK_CLIENT_SECRET"]?.trim() || "",
      redirect_uri: redirectUri,
      code: input.code
    });
    const resp2 = await fetch(`https://graph.facebook.com/v20.0/oauth/access_token?${params.toString()}`, {
      headers: { Accept: "application/json" }
    });
    const data2 = await resp2.json().catch(() => ({}));
    if (!resp2.ok || !data2.access_token) throw new Error(data2.error?.message || "Facebook token exchange failed");
    return data2.access_token;
  }
  if (input.provider === "linkedin") {
    const resp2 = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: input.code,
        redirect_uri: redirectUri,
        client_id: process.env["LINKEDIN_CLIENT_ID"]?.trim() || "",
        client_secret: process.env["LINKEDIN_CLIENT_SECRET"]?.trim() || ""
      })
    });
    const data2 = await resp2.json().catch(() => ({}));
    if (!resp2.ok || !data2.access_token) throw new Error(data2.error_description || data2.error || "LinkedIn token exchange failed");
    return data2.access_token;
  }
  const resp = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_key: process.env["TIKTOK_CLIENT_KEY"]?.trim() || "",
      client_secret: process.env["TIKTOK_CLIENT_SECRET"]?.trim() || "",
      code: input.code,
      redirect_uri: redirectUri,
      code_verifier: input.codeVerifier ?? ""
    })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.access_token) throw new Error(data.error_description || data.error || "TikTok token exchange failed");
  return data.access_token;
}
function saveOAuthSession(provider, accessToken) {
  const now = Date.now();
  for (const [k, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(k);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (!oldest) break;
    sessions.delete(oldest);
  }
  const sid = crypto3.randomBytes(32).toString("hex");
  sessions.set(sid, { provider, accessToken, expiresAt: now + SESSION_TTL_MS });
  return sid;
}
function getOAuthSessionToken(sid, provider) {
  if (!sid) return null;
  const entry = sessions.get(sid);
  if (!entry || entry.provider !== provider) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sid);
    return null;
  }
  return entry.accessToken;
}
function deleteOAuthSession(sid) {
  if (sid) sessions.delete(sid);
}
function renderOAuthCallbackHtml(success, provider, errorMessage) {
  const payload = success ? { type: "OAUTH_AUTH_SUCCESS", provider: provider ?? null } : { type: "OAUTH_AUTH_ERROR", provider: provider ?? null, error: errorMessage || "Authentication failed" };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const statusText = success ? "Connexion r\xE9ussie. Cette fen\xEAtre va se fermer automatiquement." : "Connexion non aboutie. Vous pouvez fermer cette fen\xEAtre et r\xE9essayer.";
  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Omni OAuth Callback</title></head>
  <body>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
async function listConnectedProviderData(provider, accessToken) {
  if (provider === "youtube") {
    const chResp = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails&mine=true", {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" }
    });
    const chData = await chResp.json().catch(() => ({}));
    const ch = chData.items?.[0];
    const custom = ch?.snippet?.customUrl?.trim();
    const profileUrl = custom ? sanitizeExternalUrl(`https://www.youtube.com/${custom.startsWith("@") ? custom : `@${custom}`}`) : ch?.id ? sanitizeExternalUrl(`https://www.youtube.com/channel/${ch.id}`) : null;
    const profile2 = ch ? {
      provider: "youtube",
      displayName: ch.snippet?.title ?? null,
      username: custom ?? null,
      profileUrl,
      avatarUrl: sanitizeExternalUrl(
        ch.snippet?.thumbnails?.high?.url ?? ch.snippet?.thumbnails?.medium?.url ?? ch.snippet?.thumbnails?.default?.url
      ),
      bio: ch.snippet?.description?.trim().slice(0, 600) || null
    } : null;
    const uploadsId = ch?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploadsId) return { items: [], profile: profile2 };
    const plResp = await fetch(`https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=15&playlistId=${encodeURIComponent(uploadsId)}`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" }
    });
    const plData = await plResp.json().catch(() => ({}));
    const items2 = (plData.items ?? []).map((item) => {
      const videoId = item.snippet?.resourceId?.videoId;
      if (!videoId) return null;
      return {
        id: videoId,
        provider: "youtube",
        kind: "video_embed",
        title: item.snippet?.title || `Vid\xE9o YouTube ${videoId}`,
        url: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
        thumbnailUrl: item.snippet?.thumbnails?.medium?.url ?? item.snippet?.thumbnails?.default?.url ?? null,
        publishedAt: item.snippet?.publishedAt ?? null
      };
    }).filter((item) => item !== null);
    return { items: items2, profile: profile2 };
  }
  if (provider === "instagram") {
    const meResp = await fetch(
      `https://graph.instagram.com/me?fields=user_id,username,name,profile_picture_url,biography&access_token=${encodeURIComponent(accessToken)}`,
      { headers: { Accept: "application/json" } }
    );
    const meData = await meResp.json().catch(() => ({}));
    const igUser = meData.username?.trim();
    const profile2 = igUser || meData.name || meData.user_id || meData.id ? {
      provider: "instagram",
      displayName: meData.name ?? igUser ?? null,
      username: igUser ?? null,
      profileUrl: igUser ? sanitizeExternalUrl(`https://www.instagram.com/${encodeURIComponent(igUser)}/`) : null,
      avatarUrl: sanitizeExternalUrl(meData.profile_picture_url),
      bio: meData.biography?.trim().slice(0, 600) || null
    } : null;
    const mediaResp = await fetch(
      `https://graph.instagram.com/me/media?fields=id,caption,media_type,media_url,thumbnail_url,permalink,timestamp&limit=15&access_token=${encodeURIComponent(accessToken)}`,
      { headers: { Accept: "application/json" } }
    );
    const mediaData = await mediaResp.json().catch(() => ({}));
    const items2 = (mediaData.data ?? []).map((m) => {
      if (!m.id) return null;
      const isVideo = m.media_type === "VIDEO" || m.media_type === "REELS";
      const permalink = sanitizeExternalUrl(m.permalink);
      const mediaUrl = sanitizeExternalUrl(m.media_url);
      const thumbUrl = sanitizeExternalUrl(m.thumbnail_url) ?? mediaUrl;
      if (isVideo && permalink && parseVideoEmbed(permalink)) {
        return {
          id: m.id,
          provider: "instagram",
          kind: "video_embed",
          title: m.caption?.trim().slice(0, 100) || `Vid\xE9o Instagram ${m.id}`,
          url: permalink,
          thumbnailUrl: thumbUrl,
          publishedAt: m.timestamp ?? null
        };
      }
      if (mediaUrl) {
        return {
          id: m.id,
          provider: "instagram",
          kind: "image",
          title: m.caption?.trim().slice(0, 100) || `Publication Instagram ${m.id}`,
          url: mediaUrl,
          thumbnailUrl: mediaUrl,
          publishedAt: m.timestamp ?? null
        };
      }
      return null;
    }).filter((item) => item !== null);
    return { items: items2, profile: profile2 };
  }
  if (provider === "facebook") {
    const meResp = await fetch(
      `https://graph.facebook.com/v20.0/me?fields=id,name,link,picture.type(large)&access_token=${encodeURIComponent(accessToken)}`,
      { headers: { Accept: "application/json" } }
    );
    const meData = await meResp.json().catch(() => ({}));
    const pagesResp = await fetch(
      `https://graph.facebook.com/v20.0/me/accounts?fields=id,name,link,about,picture{url},access_token&limit=5&access_token=${encodeURIComponent(accessToken)}`,
      { headers: { Accept: "application/json" } }
    );
    const pagesData = await pagesResp.json().catch(() => ({}));
    const firstPage = pagesData.data?.[0];
    const targetId = firstPage?.id ?? "me";
    const targetToken = firstPage?.access_token ?? accessToken;
    const profile2 = firstPage ? {
      provider: "facebook",
      displayName: firstPage.name ?? meData.name ?? null,
      profileUrl: sanitizeExternalUrl(firstPage.link) ?? (firstPage.id ? `https://www.facebook.com/${firstPage.id}` : sanitizeExternalUrl(meData.link)),
      avatarUrl: sanitizeExternalUrl(firstPage.picture?.data?.url) ?? sanitizeExternalUrl(meData.picture?.data?.url),
      bio: firstPage.about?.trim().slice(0, 600) || null
    } : meData.name || meData.id ? {
      provider: "facebook",
      displayName: meData.name ?? null,
      profileUrl: sanitizeExternalUrl(meData.link),
      avatarUrl: sanitizeExternalUrl(meData.picture?.data?.url),
      bio: null
    } : null;
    const [vidResp, photoResp] = await Promise.all([
      fetch(
        `https://graph.facebook.com/v20.0/${encodeURIComponent(targetId)}/videos?fields=id,title,description,permalink_url,picture,created_time&limit=10&access_token=${encodeURIComponent(targetToken)}`,
        { headers: { Accept: "application/json" } }
      ),
      fetch(
        `https://graph.facebook.com/v20.0/${encodeURIComponent(targetId)}/photos?type=uploaded&fields=id,name,images,created_time&limit=10&access_token=${encodeURIComponent(targetToken)}`,
        { headers: { Accept: "application/json" } }
      )
    ]);
    const vidData = await vidResp.json().catch(() => ({}));
    const photoData = await photoResp.json().catch(() => ({}));
    const items2 = [];
    for (const v of vidData.data ?? []) {
      if (!v.id) continue;
      const rawPermalink = v.permalink_url?.startsWith("/") ? `https://www.facebook.com${v.permalink_url}` : v.permalink_url || `https://www.facebook.com/watch/?v=${encodeURIComponent(v.id)}`;
      const safeUrl = sanitizeExternalUrl(rawPermalink);
      if (!safeUrl) continue;
      items2.push({
        id: `fb-v-${v.id}`,
        provider: "facebook",
        kind: "video_embed",
        title: (v.title || v.description || `Vid\xE9o Facebook ${v.id}`).slice(0, 100),
        url: safeUrl,
        thumbnailUrl: sanitizeExternalUrl(v.picture),
        publishedAt: v.created_time ?? null
      });
    }
    for (const ph of photoData.data ?? []) {
      if (!ph.id) continue;
      const imgUrl = sanitizeExternalUrl(ph.images?.[0]?.source);
      if (!imgUrl) continue;
      items2.push({
        id: `fb-p-${ph.id}`,
        provider: "facebook",
        kind: "image",
        title: (ph.name || `Photo Facebook ${ph.id}`).slice(0, 100),
        url: imgUrl,
        thumbnailUrl: imgUrl,
        publishedAt: ph.created_time ?? null
      });
    }
    return { items: items2, profile: profile2 };
  }
  if (provider === "linkedin") {
    const userResp2 = await fetch("https://api.linkedin.com/v2/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" }
    });
    const userData = await userResp2.json().catch(() => ({}));
    const avatarUrl = sanitizeExternalUrl(userData.picture);
    const displayName = userData.name || [userData.given_name, userData.family_name].filter(Boolean).join(" ") || null;
    const profile2 = displayName || avatarUrl || userData.sub ? {
      provider: "linkedin",
      displayName,
      avatarUrl,
      profileUrl: null,
      bio: null
    } : null;
    const items2 = avatarUrl ? [{
      id: `li-avatar-${userData.sub ?? "me"}`,
      provider: "linkedin",
      kind: "image",
      title: displayName ? `Photo LinkedIn \xB7 ${displayName}` : "Photo de profil LinkedIn",
      url: avatarUrl,
      thumbnailUrl: avatarUrl,
      publishedAt: null
    }] : [];
    return { items: items2, profile: profile2 };
  }
  const [tkResp, userResp] = await Promise.all([
    fetch("https://open.tiktokapis.com/v2/video/list/?fields=id,title,cover_image_url,share_url,create_time", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ max_count: 15 })
    }),
    fetch("https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url,bio_description,profile_deep_link", {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" }
    })
  ]);
  const tkData = await tkResp.json().catch(() => ({}));
  const tkUser = await userResp.json().catch(() => ({}));
  const uInfo = tkUser.data?.user;
  const profile = uInfo ? {
    provider: "tiktok",
    displayName: uInfo.display_name ?? null,
    profileUrl: sanitizeExternalUrl(uInfo.profile_deep_link),
    avatarUrl: sanitizeExternalUrl(uInfo.avatar_url),
    bio: uInfo.bio_description?.trim().slice(0, 600) || null
  } : null;
  const items = (tkData.data?.videos ?? []).map((v) => {
    const shareUrl = v.share_url ? sanitizeExternalUrl(v.share_url) : null;
    if (!v.id || !shareUrl) return null;
    return {
      id: v.id,
      provider: "tiktok",
      kind: "video_embed",
      title: v.title || `Vid\xE9o TikTok ${v.id}`,
      url: shareUrl,
      thumbnailUrl: v.cover_image_url ? sanitizeExternalUrl(v.cover_image_url) : null,
      publishedAt: typeof v.create_time === "number" ? new Date(v.create_time * 1e3).toISOString() : null
    };
  }).filter((item) => item !== null);
  return { items, profile };
}
function extractXmlTag(block, tag) {
  const match = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return match ? match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim() : null;
}
async function importVideosFromPublicLink(rawUrl) {
  const safe = sanitizeExternalUrl(rawUrl);
  if (!safe) throw new Error("Adresse https:// invalide.");
  const u = new URL(safe);
  const host = u.hostname.toLowerCase();
  if (host.includes("youtube.com") || host.includes("youtu.be")) {
    const playlistId = u.searchParams.get("list");
    if (playlistId && /^[a-zA-Z0-9_-]{8,64}$/.test(playlistId)) {
      const feedRes = await fetch(`https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(playlistId)}`);
      if (feedRes.ok) return parseYoutubeFeedXml(await feedRes.text());
    }
    const channelMatch = u.pathname.match(/\/channel\/(UC[a-zA-Z0-9_-]{10,40})/);
    if (channelMatch) {
      const feedRes = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelMatch[1])}`);
      if (feedRes.ok) return parseYoutubeFeedXml(await feedRes.text());
    }
    const handleMatch = u.pathname.match(/\/(@[a-zA-Z0-9._-]{2,60})/);
    if (handleMatch) {
      const pageRes = await fetch(`https://www.youtube.com/${encodeURIComponent(handleMatch[1])}`, {
        headers: { "User-Agent": "Mozilla/5.0" }
      });
      if (pageRes.ok) {
        const html = await pageRes.text();
        const cidMatch = html.match(/"externalId"\s*:\s*"(UC[a-zA-Z0-9_-]{10,40})"/);
        if (cidMatch) {
          const feedRes = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(cidMatch[1])}`);
          if (feedRes.ok) return parseYoutubeFeedXml(await feedRes.text());
        }
      }
    }
    const oembed = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(safe)}`);
    if (oembed.ok) {
      const meta = await oembed.json().catch(() => ({}));
      return [{
        id: u.searchParams.get("v") || u.pathname.split("/").pop() || "yt",
        provider: "youtube",
        kind: "video_embed",
        title: meta.title || "Vid\xE9o YouTube",
        url: safe,
        thumbnailUrl: meta.thumbnail_url ? sanitizeExternalUrl(meta.thumbnail_url) : null,
        publishedAt: null
      }];
    }
  }
  if (host.includes("tiktok.com")) {
    const oembed = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(safe)}`);
    if (oembed.ok) {
      const meta = await oembed.json().catch(() => ({}));
      return [{
        id: u.pathname.split("/").filter(Boolean).pop() || "tt",
        provider: "tiktok",
        kind: "video_embed",
        title: meta.title || (meta.author_name ? `Vid\xE9o de ${meta.author_name}` : "Vid\xE9o TikTok"),
        url: safe,
        thumbnailUrl: meta.thumbnail_url ? sanitizeExternalUrl(meta.thumbnail_url) : null,
        publishedAt: null
      }];
    }
    throw new Error("Pour importer plusieurs vid\xE9os d\u2019un profil TikTok, connectez votre compte TikTok (mode 1) ou collez le lien direct d\u2019une vid\xE9o TikTok.");
  }
  if (host.includes("instagram.com")) {
    const parsed = parseVideoEmbed(safe);
    if (parsed && parsed.provider === "instagram") {
      return [{
        id: u.pathname.split("/").filter(Boolean).pop() || "ig",
        provider: "instagram",
        kind: "video_embed",
        title: "Publication / Reel Instagram",
        url: parsed.canonicalUrl,
        thumbnailUrl: null,
        publishedAt: null
      }];
    }
    throw new Error("Connectez votre compte Instagram (mode 1) pour importer tout votre flux, ou collez le lien direct d\u2019un Reel / post (/reel/... ou /p/...).");
  }
  if (host.includes("facebook.com") || host.includes("fb.watch")) {
    const parsed = parseVideoEmbed(safe);
    if (parsed && parsed.provider === "facebook") {
      return [{
        id: u.pathname.split("/").filter(Boolean).pop() || u.searchParams.get("v") || "fb",
        provider: "facebook",
        kind: "video_embed",
        title: "Vid\xE9o / Reel Facebook",
        url: parsed.canonicalUrl,
        thumbnailUrl: null,
        publishedAt: null
      }];
    }
    throw new Error("Connectez votre page Facebook (mode 1) pour importer vos photos et vid\xE9os, ou collez le lien direct d\u2019une vid\xE9o / Reel Facebook.");
  }
  if (host.includes("linkedin.com")) {
    const parsed = parseVideoEmbed(safe);
    if (parsed && parsed.provider === "linkedin") {
      return [{
        id: u.pathname.split("/").filter(Boolean).pop() || "li",
        provider: "linkedin",
        kind: "video_embed",
        title: "Publication LinkedIn",
        url: parsed.canonicalUrl,
        thumbnailUrl: null,
        publishedAt: null
      }];
    }
    throw new Error("Collez le lien direct d\u2019une publication LinkedIn contenant son identifiant de post (/posts/... ou urn:li:...).");
  }
  throw new Error("Lien non reconnu comme cha\xEEne/playlist YouTube ou publication TikTok, Instagram, Facebook ou LinkedIn.");
}
function parseYoutubeFeedXml(xml) {
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/gi) ?? [];
  const items = [];
  for (const entry of entries.slice(0, 15)) {
    const vid = extractXmlTag(entry, "yt:videoId");
    const title = extractXmlTag(entry, "title") ?? "Vid\xE9o YouTube";
    const published = extractXmlTag(entry, "published");
    const thumbMatch = entry.match(/<media:thumbnail[^>]+url=["']([^"']+)["']/i);
    if (!vid) continue;
    items.push({
      id: vid,
      provider: "youtube",
      title: decodeHtmlEntities(title),
      url: `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`,
      thumbnailUrl: thumbMatch ? sanitizeExternalUrl(thumbMatch[1]) : null,
      publishedAt: published
    });
  }
  return items;
}
function decodeHtmlEntities(text) {
  return text.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

// src/domain/omni-core-rules.ts
var SHARED_ROLE_WEIGHT = {
  owner_verified: 0,
  mandated_agent: 1,
  unconfirmed_announcer: 2
};
function sharedRoleLabel(role) {
  if (role === "owner_verified") return "Propri\xE9taire v\xE9rifi\xE9";
  if (role === "mandated_agent") return "D\xE9marcheur mandat\xE9";
  return "Annonceur non confirm\xE9";
}
function computeSharedAssetFingerprint(input) {
  const idClean = input.identifier?.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (idClean && idClean.length >= 4) return `id:${idClean.slice(0, 24)}`;
  const pHash = input.photoHash?.trim().toLowerCase().replace(/[^a-f0-9]/g, "");
  if (pHash && pHash.length >= 8) return `ph:${pHash.slice(0, 24)}`;
  const cat = (input.category ?? "actif").trim().toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 16) || "actif";
  const rLat = typeof input.lat === "number" && Number.isFinite(input.lat) ? input.lat.toFixed(4) : "0.0000";
  const rLng = typeof input.lng === "number" && Number.isFinite(input.lng) ? input.lng.toFixed(4) : "0.0000";
  return `geo:${cat}:${rLat}:${rLng}`;
}
function rankSharedAssetListings(listings) {
  return [...listings].sort((a, b) => {
    const roleDiff = SHARED_ROLE_WEIGHT[a.role] - SHARED_ROLE_WEIGHT[b.role];
    if (roleDiff !== 0) return roleDiff;
    const tierDiff = b.verificationTier - a.verificationTier;
    if (tierDiff !== 0) return tierDiff;
    return a.priceMinor - b.priceMinor;
  });
}
var ENTITIES_PER_BULK_CREDIT = 100;
function calibrateBulkCredits(availableEntities, requestedCap) {
  const safeAvailable = Math.max(0, Math.floor(availableEntities));
  const safeCap = Math.max(1, Math.floor(requestedCap));
  const entitiesTargeted = Math.min(safeAvailable, safeCap);
  if (entitiesTargeted === 0) {
    return { entitiesTargeted: 0, creditsRequired: 0, label: "Aucune entit\xE9 disponible dans cette zone." };
  }
  const creditsRequired = Math.max(0.01, Math.round(entitiesTargeted / ENTITIES_PER_BULK_CREDIT * 100) / 100);
  const label = creditsRequired <= 1 ? `${entitiesTargeted} vendeur${entitiesTargeted > 1 ? "s" : ""} \xB7 ${creditsRequired.toFixed(2).replace(".", ",")} cr\xE9dit` : `${entitiesTargeted} vendeurs \xB7 ${creditsRequired.toFixed(2).replace(".", ",")} cr\xE9dits`;
  return { entitiesTargeted, creditsRequired, label };
}
function formatOmniTransactionCode(rawId) {
  const cleaned = rawId.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  const core = cleaned.slice(0, 8).padEnd(8, "0");
  return `OMN-${core.slice(0, 4)}-${core.slice(4, 8)}`;
}
function normalizeOmniCode(raw) {
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return null;
  const direct = trimmed.match(/^OMN[- ]?([A-Z0-9]{4})[- ]?([A-Z0-9]{4})$/);
  if (direct) return `OMN-${direct[1]}-${direct[2]}`;
  if (trimmed.includes(":")) {
    const idPart = trimmed.split(":")[0]?.replace(/[^A-Z0-9]/g, "");
    if (idPart && idPart.length >= 8) return formatOmniTransactionCode(idPart);
  }
  const alnum = trimmed.replace(/[^A-Z0-9]/g, "");
  if (alnum.length === 8) return `OMN-${alnum.slice(0, 4)}-${alnum.slice(4, 8)}`;
  return null;
}
function validateOmniCodeReplay(record, nowMs = Date.now()) {
  if (!normalizeOmniCode(record.code)) return { valid: false, reason: "INVALID_FORMAT" };
  if (record.status === "consumed") return { valid: false, reason: "REPLAY_BLOCKED" };
  if (record.status === "revoked") return { valid: false, reason: "REVOKED" };
  if (record.status === "expired") return { valid: false, reason: "EXPIRED" };
  if (record.expiresAt) {
    const exp = Date.parse(record.expiresAt);
    if (Number.isFinite(exp) && exp <= nowMs) return { valid: false, reason: "EXPIRED" };
  }
  return { valid: true };
}
function anonymizeLedgerRow(row, minK = 5) {
  const safeCohort = Math.max(0, Math.floor(row.cohortSize));
  const cohortOk = safeCohort >= minK;
  return {
    cohortOk,
    qui: cohortOk ? `Cohorte ${row.actorKind} (${safeCohort})` : `Agr\xE9gat prot\xE9g\xE9 (< ${minK})`,
    quoi: row.category,
    quand: row.windowLabel,
    ou: row.zoneLabel,
    combien: cohortOk ? `${Math.max(0, Math.round(row.quantity))} unit\xE9s` : "Masqu\xE9"
  };
}

// src/server/http.ts
var MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;
var consumedOmniCodes = /* @__PURE__ */ new Set();
var sharedAssetReclaims = /* @__PURE__ */ new Map();
var json = (res, status, body) => {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
};
var errorBody = (correlationId, code, message, retryable = false) => ({
  ok: false,
  correlationId,
  error: { code, message, retryable }
});
async function drainWebPushBestEffort(repository) {
  const config = vapidConfig();
  if (!config) return;
  try {
    await deliverPendingPush({
      listPending: (limit) => repository.listPendingPushDeliveries({ limit }),
      send: (target, payload) => sendWebPush(config, target, payload),
      markDelivered: (deliveryId, providerReference) => repository.markPushDeliveryDelivered({ deliveryId, providerReference }),
      markRetry: (deliveryId, attemptCount, nextAttemptAt, errorClass) => repository.markPushDeliveryRetry({ deliveryId, attemptCount, nextAttemptAt: nextAttemptAt.toISOString(), errorClass }),
      markExhausted: (deliveryId, errorClass) => repository.markPushDeliveryExhausted({ deliveryId, errorClass }),
      revokeEndpoints: (endpoints) => repository.revokePushEndpoints({ endpoints }).then(() => void 0)
    }, { limit: 25 });
  } catch {
  }
}
var ApiInputError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "ApiInputError";
  }
};
function toApiErrorResponse(correlationId, error) {
  if (error instanceof ApiInputError) {
    return { status: 400, body: errorBody(correlationId, "INVALID_INPUT", error.message) };
  }
  if (error instanceof EvidenceStoragePolicyError || error instanceof OfferMediaStorageError) {
    return { status: 409, body: errorBody(correlationId, "EVIDENCE_STORAGE_UNAVAILABLE", error.message) };
  }
  if (error instanceof OfferMediaAuthError) {
    return { status: 401, body: errorBody(correlationId, "AUTH_REQUIRED", error.message) };
  }
  if (error instanceof OfferMediaRequestError) {
    return { status: 400, body: errorBody(correlationId, "INVALID_INPUT", error.message) };
  }
  if (error instanceof OfferMediaPolicyError) {
    return { status: 400, body: errorBody(correlationId, "INVALID_INPUT", error.message) };
  }
  if (error instanceof ClaimEvidenceNotFoundError) {
    return { status: 404, body: errorBody(correlationId, "EVIDENCE_NOT_FOUND", error.message) };
  }
  if (error instanceof InsufficientCreditsError) {
    return { status: 403, body: errorBody(correlationId, "INSUFFICIENT_CREDITS", error.message) };
  }
  if (error instanceof FacilityShadowError) {
    return { status: 409, body: { ok: false, correlationId, error: { code: "FACILITY_SHADOWED", message: error.message, retryable: false, existingFacilityId: error.existingFacilityId, existingFacilityName: error.existingFacilityName } } };
  }
  if (error instanceof AccountDeletionPolicyError) {
    return { status: 409, body: { ok: false, correlationId, error: { code: "ACCOUNT_DELETION_BLOCKED", message: error.message, retryable: true, openTransactions: error.openTransactions } } };
  }
  if (error instanceof SlotPolicyError) {
    return { status: 409, body: errorBody(correlationId, "SLOT_REQUIRED", error.message) };
  }
  if (error instanceof AvailabilityPolicyError || error instanceof AvailabilityResponsePolicyError || error instanceof PurchaseIntentPolicyError || error instanceof SellerAuthorizationPolicyError || error instanceof SellerCataloguePolicyError || error instanceof TransactionPolicyError || error instanceof FieldPilotPolicyError || error instanceof WalletPolicyError || error instanceof BuyerSearchPolicyError || error instanceof ExternalKycPolicyError) {
    return { status: 409, body: errorBody(correlationId, "POLICY_REJECTED", error.message) };
  }
  return {
    status: 500,
    body: errorBody(correlationId, "INTERNAL_RECOVERABLE", "The service is temporarily unavailable. Please try again.", true)
  };
}
async function readRawBody(req) {
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.from(chunk);
    totalBytes += buf.byteLength;
    if (totalBytes > MAX_JSON_BODY_BYTES) {
      throw new ApiInputError("Request payload exceeds maximum allowed size (2 MB).");
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}
async function parseRequestBody(req) {
  const raw = await readRawBody(req);
  if (!raw) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ApiInputError("Request body must be valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new ApiInputError("Request body must be an object.");
  const safe = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    safe[k] = v;
  }
  return safe;
}
function validateSellerFacilityCreate(body, idempotencyKey, authUserId) {
  const name = typeof body.name === "string" ? body.name : "";
  const facilityType = typeof body.facilityType === "string" ? body.facilityType : "";
  const category = body.category === null || body.category === void 0 ? null : typeof body.category === "string" ? body.category : "";
  const description = body.description === null || body.description === void 0 ? null : typeof body.description === "string" ? body.description : "";
  const address = body.address === null || body.address === void 0 ? null : typeof body.address === "string" ? body.address : "";
  const latitude = body.latitude === null || body.latitude === void 0 || body.latitude === "" ? null : Number(body.latitude);
  const longitude = body.longitude === null || body.longitude === void 0 || body.longitude === "" ? null : Number(body.longitude);
  const rayonKm = body.rayonKm === null || body.rayonKm === void 0 || body.rayonKm === "" ? null : Number(body.rayonKm);
  const contactPhone = body.contactPhone === null || body.contactPhone === void 0 || body.contactPhone === "" ? null : typeof body.contactPhone === "string" ? body.contactPhone.trim() : null;
  const contactWhatsapp = body.contactWhatsapp === null || body.contactWhatsapp === void 0 || body.contactWhatsapp === "" ? null : typeof body.contactWhatsapp === "string" ? body.contactWhatsapp.trim() : null;
  const validContact = (v) => v === null || v.length >= 5 && v.length <= 40;
  const ownerKindRaw = typeof body.ownerKind === "string" ? body.ownerKind.trim() : "";
  const ownerKind = ownerKindRaw === "individu" ? "individu" : "organisation";
  if (ownerKindRaw !== "" && ownerKindRaw !== "individu" && ownerKindRaw !== "organisation") {
    throw new ApiInputError("A valid owner kind (individu, organisation) is required.");
  }
  if (facilityType !== "fixe" && facilityType !== "mobile" && facilityType !== "digital") {
    throw new ApiInputError("A valid facility type (fixe, mobile, digital) is required.");
  }
  const type = facilityType;
  const coordsRequired = type !== "digital";
  const validCoords = (v, min, max) => v === null || Number.isFinite(v) && v >= min && v <= max;
  if (!name.trim() || name.length > 180 || coordsRequired && (latitude === null || longitude === null) || !validCoords(latitude, -90, 90) || !validCoords(longitude, -180, 180) || type === "mobile" && (rayonKm === null || !Number.isFinite(rayonKm) || rayonKm <= 0 || rayonKm > 500) || type !== "mobile" && rayonKm !== null || !validContact(contactPhone) || !validContact(contactWhatsapp) || typeof idempotencyKey !== "string" || idempotencyKey.length < 12 || idempotencyKey.length > 180) {
    throw new ApiInputError("A valid facility name, type, coordinates (fixe/mobile) or radius (mobile) and idempotency key are required.");
  }
  return { authUserId, name: name.trim(), facilityType: type, ownerKind, category, description, address, latitude, longitude, rayonKm, contactPhone, contactWhatsapp, idempotencyKey };
}
function validateAvailabilityRequestCreate(body, idempotencyKey, authUserId) {
  const productId = typeof body.productId === "string" ? body.productId : "";
  const facilityId = typeof body.facilityId === "string" ? body.facilityId : "";
  const quantity = Number(body.quantity);
  const budgetMode = body.budgetMode === "maximum" ? "maximum" : "unlimited";
  const budgetMinor = body.budgetMinor === null || body.budgetMinor === void 0 ? null : Number(body.budgetMinor);
  const deliveryMode = body.deliveryMode === "livraison" ? "livraison" : "retrait";
  const note = typeof body.note === "string" && body.note.trim().length > 0 ? body.note.trim() : null;
  const proposedPriceMinor = body.proposedPriceMinor === null || body.proposedPriceMinor === void 0 ? null : Number(body.proposedPriceMinor);
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(productId) || !uuidPattern.test(facilityId) || !Number.isInteger(quantity) || quantity < 1 || budgetMinor !== null && (!Number.isInteger(budgetMinor) || budgetMinor < 0) || proposedPriceMinor !== null && (!Number.isInteger(proposedPriceMinor) || proposedPriceMinor < 0) || typeof idempotencyKey !== "string" || idempotencyKey.length < 8) {
    throw new ApiInputError("A valid product, facility, positive quantity and a stable idempotency key are required.");
  }
  return { authUserId, productId, facilityId, quantity, budgetMode, budgetMinor, proposedPriceMinor, deliveryMode, note, idempotencyKey };
}
function validateBulkAvailabilityRequestCreate(body, idempotencyKey, authUserId) {
  const productId = typeof body.productId === "string" ? body.productId : "";
  const facilityIds = Array.isArray(body.facilityIds) ? body.facilityIds.filter((v) => typeof v === "string") : [];
  const quantity = Number(body.quantity);
  const budgetMode = body.budgetMode === "maximum" ? "maximum" : "unlimited";
  const budgetMinor = body.budgetMinor === null || body.budgetMinor === void 0 ? null : Number(body.budgetMinor);
  const deliveryMode = body.deliveryMode === "livraison" ? "livraison" : "retrait";
  const note = typeof body.note === "string" && body.note.trim().length > 0 ? body.note.trim() : null;
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(productId) || facilityIds.length < 2 || facilityIds.some((id) => !uuidPattern.test(id)) || new Set(facilityIds).size !== facilityIds.length || !Number.isInteger(quantity) || quantity < 1 || budgetMinor !== null && (!Number.isInteger(budgetMinor) || budgetMinor < 0) || typeof idempotencyKey !== "string" || idempotencyKey.length < 8) {
    throw new ApiInputError("A valid product, at least 2 distinct facility ids and a stable idempotency key are required for a bulk request.");
  }
  return { authUserId, productId, facilityIds, quantity, budgetMode, budgetMinor, deliveryMode, note, idempotencyKey };
}
function validateAdCampaignCreate(body, facilityId, idempotencyKey, authUserId) {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const budgetMinor = Number(body.budgetMinor);
  const startsAt = typeof body.startsAt === "string" ? body.startsAt : "";
  const endsAt = typeof body.endsAt === "string" ? body.endsAt : "";
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const windowsOk = startsAt !== "" && endsAt !== "" && new Date(startsAt).getTime() < new Date(endsAt).getTime();
  if (!uuidPattern.test(facilityId) || name.length === 0 || name.length > 60 || !Number.isFinite(budgetMinor) || !Number.isInteger(budgetMinor) || budgetMinor <= 0 || !windowsOk || typeof idempotencyKey !== "string" || idempotencyKey.length < 12 || idempotencyKey.length > 180) {
    throw new ApiInputError("A campaign name (\u226460 chars), a positive integer budget in minor units and a window where the start is before the end are required.");
  }
  return { authUserId, facilityId, name, budgetMinor, startsAt, endsAt, idempotencyKey };
}
function validateTeamInviteAccept(body, inviteId) {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(inviteId)) throw new ApiInputError("A valid team invite id is required.");
  return { inviteId };
}
function validateFacilityZoneAssignment(body, facilityId) {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const zone = body.zone === null || body.zone === void 0 ? null : typeof body.zone === "string" ? body.zone.trim() : "";
  if (!uuidPattern.test(facilityId) || zone !== null && (zone.length < 1 || zone.length > 120)) {
    throw new ApiInputError("A valid facility id and an optional zone (\u2264120 chars) are required.");
  }
  return { facilityId, zone };
}
function validateDeclaredPhone(body) {
  const raw = body.phone;
  if (raw === null || raw === void 0 || raw === "") return { phone: null };
  if (typeof raw !== "string") throw new ApiInputError("A phone number string or null is required.");
  const trimmed = raw.trim();
  if (trimmed.length > 40) throw new ApiInputError("The phone number is too long.");
  return { phone: trimmed };
}
function validateOfferReportCreate(body) {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const productId = typeof body.productId === "string" ? body.productId : "";
  const motif = body.motif;
  if (!uuidPattern.test(productId)) throw new ApiInputError("A valid offer id is required.");
  if (motif !== "prix_trompeur" && motif !== "visuel_non_conforme" && motif !== "indisponible") {
    throw new ApiInputError("A valid report motif (prix_trompeur, visuel_non_conforme, indisponible) is required.");
  }
  const detail = typeof body.detail === "string" ? body.detail.trim() : "";
  if (detail.length > 500) throw new ApiInputError("The report detail is bounded to 500 chars.");
  return { productId, motif, detail: detail === "" ? null : detail };
}
function validateOfferReportDecision(body, reportId) {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const outcome = body.outcome;
  if (!uuidPattern.test(reportId)) throw new ApiInputError("A valid report id is required.");
  if (outcome !== "constate_infirme" && outcome !== "constate_confirme" && outcome !== "traite") {
    throw new ApiInputError("A valid decision outcome (constate_infirme, constate_confirme, traite) is required.");
  }
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 3 || reason.length > 1e3) throw new ApiInputError("A bounded decision reason (3 to 1000 chars) is required.");
  return { reportId, outcome, reason };
}
function validateAcquisitionObjectiveCreate(body) {
  const query = typeof body.query === "string" ? body.query.trim() : "";
  const zone = body.zone === null || body.zone === void 0 ? null : typeof body.zone === "string" ? body.zone.trim() : "";
  const seekersSnapshot = typeof body.seekersSnapshot === "number" && Number.isInteger(body.seekersSnapshot) && body.seekersSnapshot >= 0 ? body.seekersSnapshot : 0;
  if (query.length < 1 || query.length > 120) throw new ApiInputError("A bounded demand query (1 to 120 chars) is required.");
  if (zone !== null && (zone.length < 1 || zone.length > 120)) throw new ApiInputError("An optional zone (\u2264120 chars) is required.");
  return { query, zone, seekersSnapshot };
}
function validateAcquisitionObjectiveState(body, objectiveId) {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const state = body.state;
  if (!uuidPattern.test(objectiveId)) throw new ApiInputError("A valid objective id is required.");
  if (state !== "ouvert" && state !== "recrute" && state !== "clos") {
    throw new ApiInputError("A valid objective state (ouvert, recrute, clos) is required.");
  }
  return { objectiveId, state };
}
function validateFieldVisitCreate(body) {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const subjectType = body.subjectType;
  const subjectId = typeof body.subjectId === "string" ? body.subjectId : "";
  const zone = body.zone === null || body.zone === void 0 ? null : typeof body.zone === "string" ? body.zone.trim() : "";
  if (subjectType !== "verification" && subjectType !== "claim" && subjectType !== "offer_report") {
    throw new ApiInputError("A valid visit subject kind (verification, claim, offer_report) is required.");
  }
  if (!uuidPattern.test(subjectId)) throw new ApiInputError("A valid subject id is required.");
  if (zone !== null && (zone.length < 1 || zone.length > 120)) throw new ApiInputError("An optional zone (\u2264120 chars) is required.");
  return { subjectType, subjectId, zone };
}
function validateVisitClaim(body, visitId) {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(visitId)) throw new ApiInputError("A valid visit id is required.");
  return { visitId };
}
function validateVisitReportSubmit(body, visitId) {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(visitId)) throw new ApiInputError("A valid visit id is required.");
  if (typeof body.lieuOk !== "boolean" || typeof body.contactOk !== "boolean") {
    throw new ApiInputError("The field findings (lieuOk, contactOk) are required.");
  }
  const activite = typeof body.activite === "string" ? body.activite.trim() : "";
  if (activite.length < 1 || activite.length > 500) throw new ApiInputError("A bounded activity finding (1 to 500 chars) is required.");
  const reserve = body.reserve === null || body.reserve === void 0 ? null : typeof body.reserve === "string" ? body.reserve.trim() : "";
  if (reserve !== null && reserve.length > 500) throw new ApiInputError("The visit reserve is bounded to 500 chars.");
  const prefix = `visits/${visitId}/photo/`;
  const photoRefs = Array.isArray(body.photoRefs) ? body.photoRefs : [];
  if (photoRefs.length < 1 || photoRefs.length > 4) throw new ApiInputError("One to four visit photo references are required.");
  for (const ref of photoRefs) {
    if (typeof ref !== "string" || !ref.startsWith(prefix)) throw new ApiInputError("Visit photos must be bound to this visit.");
    const tail = ref.slice(prefix.length);
    if (!tail || tail.includes("/") || tail.includes("..") || tail.includes("\\") || /\s/.test(tail) || tail.length > 200) {
      throw new ApiInputError("Visit photos must be bound to this visit.");
    }
  }
  const latitude = typeof body.latitude === "number" ? body.latitude : Number.NaN;
  const longitude = typeof body.longitude === "number" ? body.longitude : Number.NaN;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new ApiInputError("A finite recorded position is required.");
  }
  return { visitId, lieuOk: body.lieuOk, activite, contactOk: body.contactOk, reserve: reserve === "" ? null : reserve, photoRefs, latitude, longitude };
}
function validateVisitReprogram(body, visitId) {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!uuidPattern.test(visitId)) throw new ApiInputError("A valid visit id is required.");
  if (reason.length < 3 || reason.length > 1e3) throw new ApiInputError("A bounded reprogram reason (3 to 1000 chars) is required.");
  return { visitId, reason };
}
function validateClaimByOsmRef(body) {
  if (body.sourceRef !== void 0) throw new ApiInputError("The OpenStreetMap reference is derived by the server and cannot be supplied.");
  const osmType = body.osmType;
  if (osmType !== "node" && osmType !== "way" && osmType !== "relation") throw new ApiInputError("A valid OpenStreetMap reference type (node, way, relation) is required.");
  const osmId = Number(body.osmId);
  if (!Number.isSafeInteger(osmId) || osmId < 1) throw new ApiInputError("A valid OpenStreetMap reference id is required.");
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length < 1 || name.length > 180) throw new ApiInputError("A facility name of 1 to 180 characters is required.");
  const category = body.category === null || body.category === void 0 ? null : typeof body.category === "string" ? body.category.trim() : "";
  const address = body.address === null || body.address === void 0 ? null : typeof body.address === "string" ? body.address.trim() : "";
  if (category !== null && category.length > 120 || address !== null && address.length > 240) throw new ApiInputError("The facility category or address is too long.");
  if (body.latitude === null || body.latitude === void 0 || body.longitude === null || body.longitude === void 0) throw new ApiInputError("Valid facility coordinates are required.");
  const latitude = Number(body.latitude);
  const longitude = Number(body.longitude);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) throw new ApiInputError("Valid facility coordinates are required.");
  return { osmType, osmId, name, category, address, latitude, longitude };
}
function extractFedaPayTransaction(payload) {
  const object = payload.object && typeof payload.object === "object" && !Array.isArray(payload.object) ? payload.object : null;
  const nested = object && object.transaction && typeof object.transaction === "object" && !Array.isArray(object.transaction) ? object.transaction : object ?? null;
  const entity = payload.entity && typeof payload.entity === "object" && !Array.isArray(payload.entity) ? payload.entity : null;
  const data = payload.data && typeof payload.data === "object" && !Array.isArray(payload.data) ? payload.data : null;
  const dataNested = data && data.transaction && typeof data.transaction === "object" && !Array.isArray(data.transaction) ? data.transaction : data;
  const transaction = entity ?? nested ?? dataNested ?? payload;
  const metadata = transaction.custom_metadata && typeof transaction.custom_metadata === "object" && !Array.isArray(transaction.custom_metadata) ? transaction.custom_metadata : {};
  return { transaction, metadata };
}
var isTransactionState = (value) => typeof value === "string" && TRANSACTION_STATES.includes(value);
function numberParam(url, key, fallback) {
  const value = Number(url.searchParams.get(key));
  return Number.isFinite(value) ? value : fallback;
}
function coordinateParam(url, key) {
  const raw = url.searchParams.get(key)?.trim();
  if (!raw) return Number.NaN;
  const value = Number(raw);
  return Number.isFinite(value) ? value : Number.NaN;
}
async function handleApi(req, res, pathname, url) {
  const correlationId = crypto.randomUUID();
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.end();
    return true;
  }
  if (req.method === "GET" && (pathname === "/auth/callback" || pathname === "/auth/callback/")) {
    const code = url.searchParams.get("code")?.trim() || "";
    const state = url.searchParams.get("state")?.trim() || "";
    const providerError = url.searchParams.get("error_description") || url.searchParams.get("error") || "";
    const cookies = parseCookies(req.headers.cookie);
    const clearNonce = serializeCookie(OAUTH_STATE_COOKIE_NAME, "", {
      path: "/auth/callback",
      maxAge: 0,
      httpOnly: true,
      secure: true,
      sameSite: "None"
    });
    if (providerError || !code) {
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Set-Cookie", clearNonce);
      res.end(renderOAuthCallbackHtml(false, void 0, providerError || "Autorisation refus\xE9e."));
      return true;
    }
    const pending = consumeOAuthState(state, cookies[OAUTH_STATE_COOKIE_NAME]);
    if (!pending) {
      res.statusCode = 400;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Set-Cookie", clearNonce);
      res.end(renderOAuthCallbackHtml(false, void 0, "Session OAuth expir\xE9e ou invalide."));
      return true;
    }
    try {
      const accessToken = await exchangeOAuthCode({
        provider: pending.provider,
        code,
        codeVerifier: pending.codeVerifier,
        headers: req.headers
      });
      const sid = saveOAuthSession(pending.provider, accessToken);
      const sessionCookie = serializeCookie(sessionCookieName(pending.provider), sid, {
        path: "/",
        maxAge: 7 * 24 * 60 * 60,
        httpOnly: true,
        secure: true,
        sameSite: "None"
      });
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Set-Cookie", [clearNonce, sessionCookie]);
      res.end(renderOAuthCallbackHtml(true, pending.provider));
    } catch (error) {
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Set-Cookie", clearNonce);
      res.end(renderOAuthCallbackHtml(false, pending.provider, error instanceof Error ? error.message : "\xC9chec de connexion vid\xE9o."));
    }
    return true;
  }
  if (!pathname.startsWith("/api/v2/")) return false;
  res.setHeader("Access-Control-Allow-Origin", process.env.ALLOWED_ORIGIN ?? "*");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key");
  if (isAuthProxyPath(pathname)) {
    return await handleAuthProxy(req, res, pathname, url);
  }
  if (req.method === "GET" && pathname === "/api/v2/public/routing") {
    const from = {
      latitude: coordinateParam(url, "from_lat"),
      longitude: coordinateParam(url, "from_lng")
    };
    const to = {
      latitude: coordinateParam(url, "to_lat"),
      longitude: coordinateParam(url, "to_lng")
    };
    if (![from.latitude, from.longitude, to.latitude, to.longitude].every(Number.isFinite)) {
      json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide from_lat, from_lng, to_lat and to_lng."));
      return true;
    }
    const gate = routingGate({ provider: activeRoutingProvider() });
    const authUserId = gate === "none" ? null : await getAuthUserId(req.headers);
    if (gate !== "none" && !authUserId) {
      json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to get a road itinerary for this destination."));
      return true;
    }
    if (gate === "intent" && authUserId) {
      const hasIntent = await (async () => {
        try {
          return await createTrunkRepository().hasLivePurchaseIntent({ authUserId });
        } catch {
          return true;
        }
      })();
      if (!hasIntent) {
        json(res, 200, { ok: true, correlationId, data: { available: false, reason: "INTENT_REQUIRED", message: "Choose this offer before loading the itinerary to it." } });
        return true;
      }
    }
    if (authUserId) {
      const exceeded = await (async () => {
        try {
          return await routeQuotaExceeded({ authUserId });
        } catch {
          return null;
        }
      })();
      if (exceeded) {
        json(res, 200, { ok: true, correlationId, data: { available: false, reason: exceeded, message: "Too many itineraries requested. Try again later." } });
        return true;
      }
    }
    const requestedProfile = url.searchParams.get("profile");
    const profile = requestedProfile === "foot" ? "foot" : "driving";
    try {
      const route = await fetchRoadRoute({ from, to, profile });
      if (authUserId) {
        await recordRouteRequest({ authUserId }).catch(() => void 0);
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
          steps: route.steps
        }
      });
    } catch (error) {
      if (error instanceof RoutingConfigurationError) {
        json(res, 200, { ok: true, correlationId, data: { available: false, reason: "PROVIDER_NOT_CONFIGURED", message: "No routing provider is configured for this environment." } });
        return true;
      }
      if (error instanceof RoutingOutOfZoneError) {
        json(res, 200, { ok: true, correlationId, data: { available: false, reason: "OUT_OF_ZONE", message: error.message } });
        return true;
      }
      if (error instanceof RoutingProviderError) {
        console.error("routing_provider_error", {
          causeKind: error.causeKind,
          providerStatus: error.providerStatus,
          // Never log the request URL: it carries MAPBOX_ACCESS_TOKEN.
          message: error.message
        });
        const reason = error.causeKind === "no_route" ? "NO_ROUTE" : "PROVIDER_ERROR";
        json(res, 200, { ok: true, correlationId, data: { available: false, reason, message: error.message } });
        return true;
      }
      throw error;
    }
    return true;
  }
  try {
    const repository = createTrunkRepository();
    if (req.method === "GET" && pathname === "/api/v2/account/context") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to load your Omni account context."));
        return true;
      }
      const result = await repository.getAccountContext({ authUserId });
      if (!result) {
        json(res, 403, errorBody(correlationId, "ACCOUNT_UNAVAILABLE", "Your Omni account context is not available yet."));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/account/phone") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to declare a phone number."));
        return true;
      }
      let payload;
      try {
        payload = await parseRequestBody(req);
      } catch {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a JSON body with an optional phone."));
        return true;
      }
      const { phone } = validateDeclaredPhone(payload);
      let result;
      try {
        result = await repository.setDeclaredPhone({ authUserId, phone });
      } catch (error) {
        if (error instanceof SellerCataloguePolicyError) {
          json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Num\xE9ro Togo invalide : attendu +228 puis 8 chiffres."));
          return true;
        }
        throw error;
      }
      if (!result) {
        json(res, 403, errorBody(correlationId, "ACCOUNT_UNAVAILABLE", "Your Omni account context is not available yet."));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: { phoneDeclared: result.phoneDeclared, declaration: "declared_unverified" } });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/account/delete") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to delete your account."));
        return true;
      }
      let payload = {};
      try {
        payload = await parseRequestBody(req);
      } catch {
        payload = {};
      }
      const reason = typeof payload.reason === "string" ? payload.reason : null;
      let result;
      try {
        result = await repository.deleteAccount({ authUserId, reason });
      } catch (error) {
        if (error instanceof AccountDeletionPolicyError) {
          json(res, 409, { ok: false, correlationId, error: { code: "ACCOUNT_DELETION_BLOCKED", message: error.message, retryable: true, openTransactions: error.openTransactions } });
          return true;
        }
        if (error instanceof SellerCataloguePolicyError) {
          json(res, 403, errorBody(correlationId, "ACCOUNT_UNAVAILABLE", "Your Omni account is not available for deletion."));
          return true;
        }
        throw error;
      }
      if (!result) {
        json(res, 403, errorBody(correlationId, "ACCOUNT_UNAVAILABLE", "Your Omni account is not available for deletion."));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: { ...result, detachedAs: "unclaimed" } });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/admin/role-management") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an Omni Admin to manage staff roles."));
        return true;
      }
      const result = await repository.listRoleManagementAccounts({ authUserId });
      if (!result.authorized) {
        json(res, 403, errorBody(correlationId, "FORBIDDEN", "An active Omni Admin role is required for role management."));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/admin/role-management") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an Omni Admin to manage staff roles."));
        return true;
      }
      const input = await parseRequestBody(req);
      const accountId = typeof input.accountId === "string" ? input.accountId.trim() : "";
      const role = input.role === "operator" || input.role === "reviewer" ? input.role : "";
      const status = input.status === "active" || input.status === "revoked" ? input.status : "";
      const reason = typeof input.reason === "string" ? input.reason.trim() : "";
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(accountId) || !role || !status || reason.length < 3 || reason.length > 1e3) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid account, managed role, status and bounded reason."));
        return true;
      }
      const result = await repository.setManagedStaffRole({ authUserId, accountId, role, status, reason, correlationId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/admin/teams") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an Omni Admin to manage teams."));
        return true;
      }
      const result = await repository.listTeams({ authUserId });
      if (!result.authorized) {
        json(res, 403, errorBody(correlationId, "FORBIDDEN", "An active Omni Admin role is required for team management."));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/admin/teams") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an Omni Admin to manage teams."));
        return true;
      }
      const input = await parseRequestBody(req);
      const name = typeof input.name === "string" ? input.name.trim() : "";
      const zone = typeof input.zone === "string" ? input.zone.trim() : "";
      const description = typeof input.description === "string" ? input.description.trim() : "";
      if (name.length < 1 || name.length > 60 || zone.length > 120 || description.length > 1e3) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a team name (1..60), optional zone (<=120) and description (<=1000)."));
        return true;
      }
      const result = await repository.createTeam({ authUserId, name, zone: zone || null, description: description || null, correlationId });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/admin/teams/") && pathname.endsWith("/invite")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an Omni Admin to invite team members."));
        return true;
      }
      const match = /^\/api\/v2\/admin\/teams\/([0-9a-f-]{36})\/invite$/.exec(pathname);
      const teamId = match ? match[1] : "";
      const input = await parseRequestBody(req);
      const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
      const roleInTeam = input.roleInTeam === "lead" || input.roleInTeam === "member" ? input.roleInTeam : "";
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(teamId) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !roleInTeam) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid team, email and roleInTeam (lead|member)."));
        return true;
      }
      const result = await repository.inviteTeamMember({ authUserId, teamId, email, roleInTeam, correlationId });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/admin/team-invites/") && pathname.endsWith("/revoke")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an Omni Admin to revoke team invites."));
        return true;
      }
      const match = /^\/api\/v2\/admin\/team-invites\/([0-9a-f-]{36})\/revoke$/.exec(pathname);
      const invokeId = match ? match[1] : "";
      const input = await parseRequestBody(req);
      const reason = typeof input.reason === "string" ? input.reason.trim() : "";
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(invokeId) || reason.length < 3 || reason.length > 1e3) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid invite id and a reason (3..1000)."));
        return true;
      }
      const result = await repository.revokeTeamInvite({ authUserId, invokeId, correlationId, reason });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/team/invites") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to view your team invitations."));
        return true;
      }
      const result = await repository.listMyTeamInvites({ authUserId });
      if (!result.authorized) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "No active account is linked to this session."));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: { invites: result.invites } });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/team/invites/") && pathname.endsWith("/accept")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to accept your team invitation."));
        return true;
      }
      const match = /^\/api\/v2\/team\/invites\/([0-9a-f-]{36})\/accept$/.exec(pathname);
      const inviteId = match ? match[1] : "";
      const input = await parseRequestBody(req);
      const validated = validateTeamInviteAccept(input, inviteId);
      const result = await repository.acceptTeamInvite({ authUserId, inviteId: validated.inviteId, correlationId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/admin/teams/") && pathname.includes("/members/") && pathname.endsWith("/status")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an Omni Admin to manage team members."));
        return true;
      }
      const match = /^\/api\/v2\/admin\/teams\/([0-9a-f-]{36})\/members\/([0-9a-f-]{36})\/status$/.exec(pathname);
      const teamId = match ? match[1] : "";
      const accountId = match ? match[2] : "";
      const input = await parseRequestBody(req);
      const roleInTeam = input.roleInTeam === "lead" || input.roleInTeam === "member" ? input.roleInTeam : "";
      const status = input.status === "active" || input.status === "revoked" ? input.status : "";
      const reason = typeof input.reason === "string" ? input.reason.trim() : "";
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(teamId) || !uuidPattern.test(accountId) || !roleInTeam || !status || reason.length < 3 || reason.length > 1e3) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid team, member, roleInTeam, status and reason."));
        return true;
      }
      const result = await repository.setTeamMemberStatus({ authUserId, teamId, accountId, roleInTeam, status, correlationId, reason });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/admin/console") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an Omni Admin to open the team console."));
        return true;
      }
      const result = await repository.getAdminConsole({ authUserId });
      if (!result.authorized) {
        json(res, 403, errorBody(correlationId, "FORBIDDEN", "An active Omni Admin role is required for the team console."));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/admin/audit-events") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an Omni Admin to read the audit log."));
        return true;
      }
      const eventType = url.searchParams.get("event_type") ?? void 0;
      const limitParam = Number(url.searchParams.get("limit") ?? "50");
      const result = await repository.listAdminAuditEvents({ authUserId, eventType, limit: Number.isFinite(limitParam) ? limitParam : 50 });
      if (!result.authorized) {
        json(res, 403, errorBody(correlationId, "FORBIDDEN", "An active Omni Admin role is required for the audit log."));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/admin/facilities/") && pathname.endsWith("/operational-state")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an Omni Admin to set a facility operational state."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/admin/facilities/".length, -"/operational-state".length);
      const input = await parseRequestBody(req);
      const state = typeof input.state === "string" ? input.state.trim() : "";
      const reason = typeof input.reason === "string" ? input.reason.trim() : "";
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId) || !["ouvert", "ferme", "temporairement_indisponible"].includes(state) || reason.length < 3 || reason.length > 1e3) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid facility, operational state and bounded reason."));
        return true;
      }
      const result = await repository.setFacilityOperationalState({ authUserId, facilityId, state, reason, correlationId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/admin/facilities/") && pathname.endsWith("/zone")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an Omni Admin to assign a facility zone."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/admin/facilities/".length, -"/zone".length);
      const input = await parseRequestBody(req);
      const validated = validateFacilityZoneAssignment(input, facilityId);
      const result = await repository.assignFacilityZone({ authUserId, facilityId: validated.facilityId, zone: validated.zone, correlationId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/admin/facilities/") && pathname.endsWith("/sales-counter")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an Omni Admin to correct a sales counter."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/admin/facilities/".length, -"/sales-counter".length);
      const input = await parseRequestBody(req);
      const qualifyingSales = Number(input.qualifyingSales);
      const reason = typeof input.reason === "string" ? input.reason.trim() : "";
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId) || !Number.isInteger(qualifyingSales) || qualifyingSales < 0 || qualifyingSales > 3 || reason.length < 3 || reason.length > 1e3) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid facility, a counter between 0 and 3 and a bounded reason."));
        return true;
      }
      const result = await repository.correctFacilitySalesCounter({ authUserId, facilityId, qualifyingSales, reason, correlationId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/public/facilities" && url.searchParams.get("action") === "operator-import-batch") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized Omni operator before importing public facilities."));
        return true;
      }
      const input = await parseRequestBody(req);
      const provider = input.provider === "openstreetmap" ? "openstreetmap" : "";
      const attribution = typeof input.attribution === "string" ? input.attribution.trim() : "";
      const items = Array.isArray(input.items) ? input.items : [];
      if (provider !== "openstreetmap" || !attribution || items.length === 0 || items.length > 100) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide OpenStreetMap attribution and between 1 and 100 bounded facilities."));
        return true;
      }
      const normalized = items.map((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) throw new ApiInputError("Each batch facility must be an object.");
        const value = item;
        const sourceRef = typeof value.sourceRef === "string" ? value.sourceRef.trim() : "";
        const name = typeof value.name === "string" ? value.name.trim() : "";
        const category = value.category === null || value.category === void 0 ? null : String(value.category).trim() || null;
        const address = value.address === null || value.address === void 0 ? null : String(value.address).trim() || null;
        const latitude = Number(value.latitude);
        const longitude = Number(value.longitude);
        if (!sourceRef || !name || !Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180 || sourceRef.length > 180 || name.length > 180) {
          throw new ApiInputError("Each batch facility needs a bounded source reference, name and valid coordinates.");
        }
        return { sourceRef, name, category, address, latitude, longitude };
      });
      const scope = parseIntakeScope(url.searchParams.get("scope"));
      const admission = admitIntakeBatch(normalized, scope, isInsidePilotZone);
      const results = [];
      for (const item of admission.admitted) {
        results.push(await repository.createPublicFacilityImport({ authUserId, provider, attribution, ...item, correlationId }));
      }
      json(res, 200, { ok: true, correlationId, data: { imported: results.length, created: results.filter((result) => result.created).length, existing: results.filter((result) => !result.created).length, skippedOutOfZone: admission.skippedOutOfZone, skippedQuarantine: admission.skippedQuarantine, results } });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/notifications/push" && url.searchParams.get("action") === "subscribe") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before enabling device notifications."));
        return true;
      }
      const input = await parseRequestBody(req);
      const endpoint = typeof input.endpoint === "string" ? input.endpoint.trim() : "";
      const keys = input.keys && typeof input.keys === "object" && !Array.isArray(input.keys) ? input.keys : {};
      const p256dh = typeof keys.p256dh === "string" ? keys.p256dh.trim() : "";
      const auth = typeof keys.auth === "string" ? keys.auth.trim() : "";
      const userAgent = typeof input.userAgent === "string" ? input.userAgent.trim() || null : null;
      if (!endpoint || !p256dh || !auth || endpoint.length > 2048 || userAgent && userAgent.length > 512) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid browser Push subscription."));
        return true;
      }
      const result = await repository.upsertWebPushSubscription({ authUserId, endpoint, p256dh, auth, userAgent });
      json(res, result.created ? 201 : 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/notifications/push" && url.searchParams.get("action") === "revoke") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before changing device notifications."));
        return true;
      }
      const input = await parseRequestBody(req);
      const endpoint = typeof input.endpoint === "string" ? input.endpoint.trim() : "";
      if (!endpoint) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide the subscription endpoint to revoke."));
        return true;
      }
      const result = await repository.revokeWebPushSubscription({ authUserId, endpoint });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/notifications/push" && url.searchParams.get("status") === "1") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before reading device notification status."));
        return true;
      }
      const result = await repository.listWebPushSubscriptionStatus({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/public/facilities" && url.searchParams.get("operator") === "runs") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized Omni operator to view field runs."));
        return true;
      }
      const result = await repository.listOperatorRuns({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/public/facilities" && url.searchParams.get("reviewer") === "queue") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized Omni reviewer to view the review queue."));
        return true;
      }
      const result = await repository.listReviewQueue({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/public/facilities" && url.searchParams.get("reviewer") === "demand-signals") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized Omni team member to view demand signals."));
        return true;
      }
      const result = await repository.listDemandSignals({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/buyer/offer-reports") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before reporting an offer."));
        return true;
      }
      const input = await parseRequestBody(req);
      const validated = validateOfferReportCreate(input);
      try {
        const result = await repository.createOfferReport({ authUserId, productId: validated.productId, motif: validated.motif, detail: validated.detail, correlationId });
        json(res, 201, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, "INVALID_INPUT", error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/public/facilities" && url.searchParams.get("reviewer") === "offer-reports") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized Omni team member to view offer reports."));
        return true;
      }
      const result = await repository.listOfferReports({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "decide-report") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized Omni team member before deciding a report."));
        return true;
      }
      const reportId = pathname.slice("/api/v2/facilities/".length).split("?")[0];
      const input = await parseRequestBody(req);
      const validated = validateOfferReportDecision(input, reportId);
      try {
        const result = await repository.decideOfferReport({ authUserId, reportId: validated.reportId, outcome: validated.outcome, reason: validated.reason, correlationId });
        json(res, 200, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, "INVALID_INPUT", error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/public/facilities" && url.searchParams.get("reviewer") === "acquisition-objectives") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized Omni team member to view acquisition objectives."));
        return true;
      }
      const result = await repository.listAcquisitionObjectives({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/public/facilities" && url.searchParams.get("action") === "acquisition-objective") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized Omni team member before creating an acquisition objective."));
        return true;
      }
      const input = await parseRequestBody(req);
      const validated = validateAcquisitionObjectiveCreate(input);
      try {
        const result = await repository.createAcquisitionObjective({ authUserId, query: validated.query, zone: validated.zone, seekersSnapshot: validated.seekersSnapshot, correlationId });
        json(res, 201, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, "INVALID_INPUT", error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "acquisition-objective-state") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized Omni team member before updating an acquisition objective."));
        return true;
      }
      const objectiveId = pathname.slice("/api/v2/facilities/".length).split("?")[0];
      const input = await parseRequestBody(req);
      const validated = validateAcquisitionObjectiveState(input, objectiveId);
      try {
        const result = await repository.setAcquisitionObjectiveState({ authUserId, objectiveId: validated.objectiveId, state: validated.state, correlationId });
        json(res, 200, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, "INVALID_INPUT", error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/admin/field-visits") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an Omni admin before planning a field visit."));
        return true;
      }
      const input = await parseRequestBody(req);
      const validated = validateFieldVisitCreate(input);
      try {
        const result = await repository.createFieldVisit({ authUserId, subjectType: validated.subjectType, subjectId: validated.subjectId, zone: validated.zone, correlationId });
        json(res, 201, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, "INVALID_INPUT", error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/public/facilities" && url.searchParams.get("reviewer") === "field-visits") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized Omni team member to view the field tour."));
        return true;
      }
      const result = await repository.listVisitQueue({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/public/facilities" && url.searchParams.get("reviewer") === "op-side") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized Omni team member to view the entity side."));
        return true;
      }
      const visitId = url.searchParams.get("visit") ?? "";
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(visitId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "A valid visit id is required."));
        return true;
      }
      const result = await repository.getOperatorEntitySide({ authUserId, visitId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "visit-claim") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized Omni team member before taking a dossier."));
        return true;
      }
      const visitId = pathname.slice("/api/v2/facilities/".length).split("?")[0];
      const input = await parseRequestBody(req);
      const validated = validateVisitClaim(input, visitId);
      try {
        const result = await repository.claimVisit({ authUserId, visitId: validated.visitId, correlationId });
        json(res, 200, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, "INVALID_INPUT", error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "visit-report") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized Omni team member before transmitting a constat."));
        return true;
      }
      const visitId = pathname.slice("/api/v2/facilities/".length).split("?")[0];
      const input = await parseRequestBody(req);
      const validated = validateVisitReportSubmit(input, visitId);
      try {
        const result = await repository.submitVisitReport({ authUserId, visitId: validated.visitId, lieuOk: validated.lieuOk, activite: validated.activite, contactOk: validated.contactOk, reserve: validated.reserve, photoRefs: validated.photoRefs, latitude: validated.latitude, longitude: validated.longitude, correlationId });
        json(res, 200, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, "INVALID_INPUT", error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "visit-reprogram") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized Omni team member before reprogramming a visit."));
        return true;
      }
      const visitId = pathname.slice("/api/v2/facilities/".length).split("?")[0];
      const input = await parseRequestBody(req);
      const validated = validateVisitReprogram(input, visitId);
      try {
        const result = await repository.reprogramVisit({ authUserId, visitId: validated.visitId, reason: validated.reason, correlationId });
        json(res, 200, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, "INVALID_INPUT", error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "visit-upload") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized Omni team member before uploading visit evidence."));
        return true;
      }
      const visitId = pathname.slice("/api/v2/facilities/".length).split("?")[0];
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(visitId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid field visit."));
        return true;
      }
      const body = await parseRequestBody(req);
      const result = await handleVisitEvidenceUpload({ body, headers: req.headers, url: url.toString(), visitId });
      json(res, 200, result);
      return true;
    }
    if (req.method === "GET" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "visit-evidence") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before reading private visit evidence."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/facilities/".length).split("?")[0];
      const visitId = url.searchParams.get("visitId") ?? "";
      const index = Number(url.searchParams.get("index") ?? "0");
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId) || !uuidPattern.test(visitId) || !Number.isInteger(index) || index < 0 || index >= 12) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid visit evidence reference."));
        return true;
      }
      const evidence = await repository.getVisitEvidenceForViewer({ authUserId, visitId, index });
      if (!evidence) {
        json(res, 404, errorBody(correlationId, "EVIDENCE_NOT_FOUND", "The private evidence is unavailable to this account."));
        return true;
      }
      const result = await readPrivateEvidence(evidence.objectKey);
      res.statusCode = 200;
      res.setHeader("Content-Type", result.contentType);
      res.setHeader("Content-Length", String(result.size));
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Content-Disposition", "inline");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.end(result.body);
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/public/facilities" && url.searchParams.get("inbox") === "1") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to view your Omni inbox."));
        return true;
      }
      const result = await repository.listNotificationInbox({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/facilities" && url.searchParams.get("action") === "claim-by-osm-ref") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Create or open your Omni account before starting a facility claim."));
        return true;
      }
      const input = await parseRequestBody(req);
      const validated = validateClaimByOsmRef(input);
      const scope = parseIntakeScope(url.searchParams.get("scope"));
      const verdict = classifyIntakePoint({ latitude: validated.latitude, longitude: validated.longitude, name: validated.name, address: validated.address }, isInsidePilotZone);
      if (verdict.tier === "quarantine") {
        json(res, 400, errorBody(correlationId, "QUARANTINED", `This place cannot be claimed (${verdict.reasons.join(", ")}).`));
        return true;
      }
      if (scope === "pilot" && verdict.tier !== "pilot") {
        json(res, 400, errorBody(correlationId, "OUT_OF_PILOT_ZONE", "This facility is outside the Omni pilot zone and cannot be claimed."));
        return true;
      }
      const result = await repository.createClaimDraftFromOsmRef({ authUserId, ...validated, intakeTier: verdict.tier });
      json(res, result.created ? 201 : 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "claim-request") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to view the claim request."));
        return true;
      }
      const requestId = pathname.slice("/api/v2/facilities/".length).split("?")[0];
      try {
        const result = await repository.getClaimRequest({ authUserId, requestId });
        if (!result) {
          json(res, 404, errorBody(correlationId, "EVIDENCE_NOT_FOUND", "This claim request is not available to this account."));
          return true;
        }
        json(res, 200, { ok: true, correlationId, data: result });
      } catch (error) {
        if (error instanceof FieldPilotPolicyError) {
          json(res, 400, errorBody(correlationId, "INVALID_INPUT", error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "claim") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Create or open your Omni account before starting a facility claim."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/facilities/".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid facility."));
        return true;
      }
      const result = await repository.createClaimDraft({ authUserId, facilityId });
      json(res, result.created ? 201 : 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "claim-storage-status") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before checking private claim storage."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/facilities/".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid facility."));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: { available: hasPrivateBlobConfiguration() } });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "claim-upload") {
      const requestId = pathname.slice("/api/v2/facilities/".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(requestId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid claim request."));
        return true;
      }
      const body = await parseRequestBody(req);
      const result = await handleClaimEvidenceUpload({ body, headers: req.headers, url: url.toString(), requestId });
      json(res, 200, result);
      return true;
    }
    if (req.method === "GET" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "claim-evidence") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before reading private claim evidence."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/facilities/".length);
      const requestId = url.searchParams.get("requestId") ?? "";
      const index = Number(url.searchParams.get("index") ?? "0");
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId) || !uuidPattern.test(requestId) || !Number.isInteger(index) || index < 0 || index >= 12) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid claim evidence reference."));
        return true;
      }
      const evidence = await repository.getClaimEvidenceForViewer({ authUserId, facilityId, requestId, index });
      if (!evidence) {
        json(res, 404, errorBody(correlationId, "EVIDENCE_NOT_FOUND", "The private evidence is unavailable to this account."));
        return true;
      }
      const result = await readPrivateEvidence(evidence.objectKey);
      res.statusCode = 200;
      res.setHeader("Content-Type", result.contentType);
      res.setHeader("Content-Length", String(result.size));
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Content-Disposition", "inline");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.end(result.body);
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "claim-submit") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before submitting private claim evidence."));
        return true;
      }
      const requestId = pathname.slice("/api/v2/facilities/".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const input = await parseRequestBody(req);
      const version = Number(input.version);
      const rawEvidence = Array.isArray(input.evidence) ? input.evidence : [];
      const allowedKinds = /* @__PURE__ */ new Set(["identity", "company", "facility", "product", "service", "location"]);
      const evidence = rawEvidence.map((item) => {
        const value = item && typeof item === "object" ? item : {};
        return { evidenceKind: typeof value.evidenceKind === "string" ? value.evidenceKind : "", objectKey: typeof value.objectKey === "string" ? value.objectKey : "", checksum: value.checksum === null || value.checksum === void 0 ? null : String(value.checksum) };
      });
      if (!uuidPattern.test(requestId) || !Number.isInteger(version) || version < 1 || evidence.length < 1 || evidence.length > 12 || evidence.some((item) => !allowedKinds.has(item.evidenceKind) || !/^private:\/\/omni\//.test(item.objectKey) || item.objectKey.length > 512 || /(?:https?:|data:|\s)/i.test(item.objectKey) || item.checksum !== null && item.checksum.length > 128)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid claim version and typed private evidence references."));
        return true;
      }
      const result = await repository.submitClaimEvidence({ authUserId, requestId, version, evidence, correlationId });
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "claim-cancel") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before cancelling your claim draft."));
        return true;
      }
      const requestId = pathname.slice("/api/v2/facilities/".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const input = await parseRequestBody(req);
      const version = Number(input.version);
      if (!uuidPattern.test(requestId) || !Number.isInteger(version) || version < 1) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid claim and version."));
        return true;
      }
      const result = await repository.cancelClaim({ authUserId, requestId, version, correlationId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "review") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized Omni reviewer before reviewing a claim."));
        return true;
      }
      const requestId = pathname.slice("/api/v2/facilities/".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const input = await parseRequestBody(req);
      const outcome = input.outcome === "certified" || input.outcome === "rejected" || input.outcome === "needs_more_evidence" ? input.outcome : "";
      const reason = typeof input.reason === "string" ? input.reason.trim() : "";
      if (!uuidPattern.test(requestId) || !outcome || reason.length < 3 || reason.length > 1e3) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid claim, review outcome and bounded reason."));
        return true;
      }
      const result = await repository.reviewFacilityClaim({ authUserId, requestId, outcome, reason, correlationId });
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "reviewer-seller-suspension") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized reviewer to change seller account status."));
        return true;
      }
      const accountId = pathname.slice("/api/v2/facilities/".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const input = await parseRequestBody(req);
      const suspended = input.suspended === true || input.suspended === false ? input.suspended : null;
      const reason = typeof input.reason === "string" ? input.reason.trim() : "";
      if (!uuidPattern.test(accountId) || suspended === null || reason.length < 3 || reason.length > 1e3) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid account status and bounded reason."));
        return true;
      }
      const result = await repository.setSellerAccountSuspension({ authUserId, accountId, suspended, reason, correlationId });
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "reviewer-seller-activation") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized reviewer to activate a seller account."));
        return true;
      }
      const accountId = pathname.slice("/api/v2/facilities/".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(accountId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid account identifier."));
        return true;
      }
      const result = await repository.activateSellerAccount({ authUserId, accountId, correlationId });
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/admin/seller-activations") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized reviewer to view seller activation candidates."));
        return true;
      }
      const result = await repository.listSellerActivationQueue({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/admin/seller-accounts/")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized reviewer to change seller account status."));
        return true;
      }
      const accountId = pathname.slice("/api/v2/admin/seller-accounts/".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const input = await parseRequestBody(req);
      const suspended = input.suspended === true || input.suspended === false ? input.suspended : null;
      const reason = typeof input.reason === "string" ? input.reason.trim() : "";
      if (!uuidPattern.test(accountId) || suspended === null || reason.length < 3 || reason.length > 1e3) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid account status and bounded reason."));
        return true;
      }
      const result = await repository.setSellerAccountSuspension({ authUserId, accountId, suspended, reason, correlationId });
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/admin/seller-activations/")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized reviewer to activate a seller account."));
        return true;
      }
      const accountId = pathname.slice("/api/v2/admin/seller-activations/".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(accountId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid account identifier."));
        return true;
      }
      const result = await repository.activateSellerAccount({ authUserId, accountId, correlationId });
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/facilities/") && url.searchParams.get("action") === "notification-seen") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to update your Omni inbox."));
        return true;
      }
      const notificationId = pathname.slice("/api/v2/facilities/".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(notificationId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid notification."));
        return true;
      }
      const result = await repository.markNotificationSeen({ authUserId, notificationId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/public/entities") {
      const rawChannel = url.searchParams.get("channel")?.trim();
      const channel = rawChannel === "physical" || rawChannel === "digital" || rawChannel === "service" ? rawChannel : "all";
      const entities = await repository.searchPublicEntities(url.searchParams.get("q") ?? void 0, channel);
      json(res, 200, { ok: true, correlationId, data: entities });
      return true;
    }
    if (req.method === "GET" && pathname.startsWith("/api/v2/public/entities/")) {
      const id = pathname.slice("/api/v2/public/entities/".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(id)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid entity."));
        return true;
      }
      const entity = await repository.getPublicEntity(id);
      if (!entity) json(res, 404, errorBody(correlationId, "NOT_FOUND", "Entity was not found."));
      else json(res, 200, { ok: true, correlationId, data: entity });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/public/stats") {
      const stats = await repository.getPublicStats();
      json(res, 200, { ok: true, correlationId, data: stats });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/public/facilities") {
      const hasBounds = ["west", "south", "east", "north"].every((key) => url.searchParams.has(key));
      const bounds = hasBounds ? [numberParam(url, "west", -180), numberParam(url, "south", -90), numberParam(url, "east", 180), numberParam(url, "north", 90)] : void 0;
      const category = url.searchParams.get("category")?.trim() || void 0;
      const hasBudget = url.searchParams.has("budget_max");
      const hasQuantity = url.searchParams.has("quantite_min");
      const hasRayon = url.searchParams.has("rayon_km");
      const hasOperational = url.searchParams.has("operational_state");
      const operationalState = hasOperational && url.searchParams.get("operational_state") === "ouvert" ? "ouvert" : void 0;
      const rawChannel = url.searchParams.get("channel")?.trim();
      const channel = rawChannel === "physical" || rawChannel === "digital" || rawChannel === "service" ? rawChannel : "all";
      const budgetCurrency = url.searchParams.get("budget_currency")?.trim().toUpperCase() || void 0;
      const hasRate = url.searchParams.has("budget_rate_per_usd_minor");
      const constraints = {
        budgetMaxMinor: hasBudget ? numberParam(url, "budget_max", 0) : void 0,
        budgetCurrency,
        budgetRatePerUsdMinor: hasRate ? numberParam(url, "budget_rate_per_usd_minor", 500) : void 0,
        quantiteMin: hasQuantity ? numberParam(url, "quantite_min", 0) : void 0,
        rayonKm: hasRayon ? numberParam(url, "rayon_km", 0) : void 0,
        operationalState,
        channel
      };
      const facilities = await repository.listPublicFacilities(bounds, url.searchParams.get("q") ?? void 0, category, constraints);
      json(res, 200, { ok: true, correlationId, data: facilities });
      return true;
    }
    if (req.method === "GET" && pathname.startsWith("/api/v2/facilities/")) {
      const id = pathname.slice("/api/v2/facilities/".length);
      const facility = await repository.getFacilityDetail(id);
      if (!facility) json(res, 404, errorBody(correlationId, "NOT_FOUND", "Facility was not found."));
      else json(res, 200, { ok: true, correlationId, data: facility });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/transaction-transitions" && url.searchParams.get("action") === "snapshot") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to view this transaction."));
        return true;
      }
      const transactionId = url.searchParams.get("transactionId")?.trim() ?? "";
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid transaction."));
        return true;
      }
      const result = await repository.getTransaction({ authUserId, transactionId });
      if (!result) {
        json(res, 404, errorBody(correlationId, "NOT_FOUND", "The transaction was not found for this account."));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if ((req.method === "GET" || req.method === "POST") && pathname === "/api/v2/transaction-messages") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to use the transaction chat."));
        return true;
      }
      const transactionId = url.searchParams.get("transactionId")?.trim() ?? "";
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid transaction."));
        return true;
      }
      if (req.method === "GET") {
        const result2 = await repository.listTransactionMessages({ authUserId, transactionId });
        if (!result2) {
          json(res, 404, errorBody(correlationId, "NOT_FOUND", "The transaction was not found for this account."));
          return true;
        }
        json(res, 200, { ok: true, correlationId, data: result2 });
        return true;
      }
      const input = await parseRequestBody(req);
      const body = typeof input.body === "string" ? input.body.trim() : "";
      if (!body || body.length > 2e3) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Message must contain between 1 and 2000 characters."));
        return true;
      }
      const result = await repository.createTransactionMessage({ authUserId, transactionId, body });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname.startsWith("/api/v2/transactions/")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to view this transaction."));
        return true;
      }
      const transactionId = pathname.slice("/api/v2/transactions/".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid transaction."));
        return true;
      }
      const result = await repository.getTransaction({ authUserId, transactionId });
      if (!result) {
        json(res, 404, errorBody(correlationId, "NOT_FOUND", "The transaction was not found for this account."));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/qr-verifications") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before verifying a transaction QR code."));
        return true;
      }
      const input = await parseRequestBody(req);
      const transactionId = typeof input.transactionId === "string" ? input.transactionId : "";
      const tokenHash = typeof input.tokenHash === "string" ? input.tokenHash : "";
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId) || tokenHash.length < 16 || tokenHash.length > 512) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid transaction and QR token."));
        return true;
      }
      const result = await repository.verifyQrToken({
        authUserId,
        transactionId,
        tokenHash,
        now: (/* @__PURE__ */ new Date()).toISOString()
      });
      if (!result.accepted) {
        json(res, 409, errorBody(correlationId, "CONFLICT", "The QR code is invalid, expired or already verified."));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/transaction-transitions") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before changing a transaction state."));
        return true;
      }
      const input = await parseRequestBody(req);
      const transactionId = typeof input.transactionId === "string" ? input.transactionId : "";
      const from = input.from;
      const to = input.to;
      const actorRole = input.actorRole;
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId) || !isTransactionState(from) || !isTransactionState(to) || actorRole !== "buyer" && actorRole !== "seller") {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid transaction, state transition and actor role."));
        return true;
      }
      const result = await repository.transitionTransaction({
        authUserId,
        transactionId,
        from,
        to,
        actorRole,
        correlationId,
        now: (/* @__PURE__ */ new Date()).toISOString()
      });
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/transaction-ratings") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before rating a transaction."));
        return true;
      }
      const input = await parseRequestBody(req);
      const transactionId = typeof input.transactionId === "string" ? input.transactionId : "";
      const score = typeof input.score === "number" ? input.score : Number.NaN;
      const note = typeof input.note === "string" ? input.note : "";
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId) || !Number.isInteger(score) || score < 1 || score > 5 || note.length > 500) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid transaction, a score from 1 to 5 and a note of 500 characters or fewer."));
        return true;
      }
      const result = await repository.submitTransactionRating({
        authUserId,
        transactionId,
        score,
        note,
        correlationId,
        now: (/* @__PURE__ */ new Date()).toISOString()
      });
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/external-payment-confirmations") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before confirming an external payment."));
        return true;
      }
      const input = await parseRequestBody(req);
      const transactionId = typeof input.transactionId === "string" ? input.transactionId : "";
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid transaction."));
        return true;
      }
      const result = await repository.confirmExternalPayment({
        authUserId,
        transactionId,
        correlationId,
        now: (/* @__PURE__ */ new Date()).toISOString()
      });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/external-payment-declarations") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before declaring an external payment."));
        return true;
      }
      const input = await parseRequestBody(req);
      const transactionId = typeof input.transactionId === "string" ? input.transactionId : "";
      const method = input.method;
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId) || !["cash", "mobile_money"].includes(method)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid transaction and supported external payment method."));
        return true;
      }
      const result = await repository.declareExternalPayment({
        authUserId,
        transactionId,
        method,
        correlationId,
        now: (/* @__PURE__ */ new Date()).toISOString()
      });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/admin/reconcile-recharges") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an Omni Admin to re-verify Wallet recharges."));
        return true;
      }
      let result;
      try {
        result = await repository.reconcilePendingRecharges({ authUserId, now: (/* @__PURE__ */ new Date()).toISOString() });
      } catch (reconcileError) {
        json(res, 500, errorBody(correlationId, "INTERNAL_RECOVERABLE", `Reconcile failed: ${reconcileError instanceof Error ? reconcileError.message : String(reconcileError)}`, true));
        return true;
      }
      if (!result.authorized) {
        json(res, 403, errorBody(correlationId, "FORBIDDEN", "An active Omni Admin role is required to re-verify Wallet recharges."));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: { rechecked: result.rechecked, credited: result.credited, unchanged: result.unchanged, skipped: result.skipped, errors: result.errors } });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/fedapay/webhook") {
      const rawBody = await readRawBody(req);
      const signature = typeof req.headers["x-fedapay-signature"] === "string" ? req.headers["x-fedapay-signature"] : null;
      if (!verifyFedaPayWebhookSignature(rawBody, signature)) {
        json(res, 400, errorBody(correlationId, "WEBHOOK_INVALID", "FedaPay webhook signature is invalid."));
        return true;
      }
      let payload;
      try {
        payload = JSON.parse(rawBody);
      } catch {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "FedaPay webhook body must be valid JSON."));
        return true;
      }
      const eventId = String(payload.id ?? payload.event_id ?? "").trim();
      const eventName = String(payload.name ?? payload.type ?? "").toLowerCase();
      const { transaction, metadata } = extractFedaPayTransaction(payload);
      const status = eventName.includes("approved") ? "approved" : eventName.includes("declined") ? "declined" : eventName.includes("canceled") || eventName.includes("cancelled") ? "canceled" : "pending";
      const result = await repository.reconcileWalletRecharge({
        providerTransactionId: String(transaction.id ?? transaction.reference ?? "").trim(),
        providerEventId: eventId || `${String(transaction.id ?? transaction.reference ?? "")}:${eventName}`,
        status,
        amountMinor: Math.round(Number(transaction.amount) * 100),
        currency: typeof transaction.currency === "string" ? transaction.currency : transaction.currency && typeof transaction.currency === "object" && !Array.isArray(transaction.currency) ? String(transaction.currency.iso ?? "") : "",
        omniRechargeId: metadata.omni_recharge_id ? String(metadata.omni_recharge_id) : metadata.deposit_id ? String(metadata.deposit_id) : null,
        now: (/* @__PURE__ */ new Date()).toISOString()
      });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/auth/webhook") {
      const rawBody = await readRawBody(req);
      try {
        const headers = readNeonWebhookHeaders(req.headers);
        await verifyNeonWebhookSignature({ rawBody, headers });
        const event = parseNeonWebhookBody(rawBody);
        if (headers.eventType && headers.eventType !== event.eventType) {
          throw new NeonWebhookError("EVENT_MISMATCH", "Neon webhook event type mismatch.");
        }
        const routed = routeNeonWebhookEvent(event);
        json(res, routed.status, { ok: routed.status === 200, correlationId, data: { code: routed.code, eventId: routed.audit.eventId, eventType: routed.audit.eventType } });
      } catch (error) {
        if (error instanceof NeonWebhookError) {
          const status = error.code === "DELIVERY_NOT_CONFIGURED" || error.code === "DELIVERY_NOT_IMPLEMENTED" || error.code === "SIGNUP_GATE_REFUSED" ? 500 : 400;
          json(res, status, errorBody(correlationId, error.code, error.message));
          return true;
        }
        throw error;
      }
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/wallet/recharges") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before recharging your Omni Wallet."));
        return true;
      }
      const idempotencyKey = String(req.headers["idempotency-key"] ?? "").trim();
      if (!idempotencyKey) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Idempotency-Key is required for Wallet recharge."));
        return true;
      }
      const input = await parseRequestBody(req);
      const customer = input.customer && typeof input.customer === "object" && !Array.isArray(input.customer) ? input.customer : {};
      const result = await repository.createWalletRecharge({
        authUserId,
        amountMinor: Number(input.amountMinor),
        currency: typeof input.currency === "string" ? input.currency : "",
        idempotencyKey,
        callbackUrl: typeof input.callbackUrl === "string" ? input.callbackUrl : "",
        customer: {
          email: typeof customer.email === "string" ? customer.email : null,
          firstName: typeof customer.firstName === "string" ? customer.firstName : null,
          lastName: typeof customer.lastName === "string" ? customer.lastName : null
        }
      });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/wallet/pro") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before activating Omni Pro."));
        return true;
      }
      const idempotencyKey = String(req.headers["idempotency-key"] ?? "").trim();
      const input = await parseRequestBody(req);
      const facilityId = typeof input.facilityId === "string" ? input.facilityId.trim() : "";
      const reference = typeof input.reference === "string" ? input.reference.trim() : idempotencyKey;
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId) || !reference || reference !== idempotencyKey) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "A valid facility and matching Idempotency-Key are required."));
        return true;
      }
      const result = await repository.activateFacilityPro({ authUserId, facilityId, reference, now: (/* @__PURE__ */ new Date()).toISOString() });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/wallet") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to view your Omni Wallet."));
        return true;
      }
      const result = await repository.getWalletOverview({ authUserId });
      if (!result) {
        json(res, 403, errorBody(correlationId, "FORBIDDEN", "Your account is not available for Wallet access."));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/saved-searches") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to view your saved searches."));
        return true;
      }
      const result = await repository.listSavedSearches({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/saved-searches") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to save a search."));
        return true;
      }
      const input = await parseRequestBody(req);
      const query = typeof input.query === "string" ? input.query : "";
      const constraints = typeof input.constraints === "object" && input.constraints !== null && !Array.isArray(input.constraints) ? input.constraints : {};
      const result = await repository.createSavedSearch({ authUserId, query, constraints });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    const savedSearchMatch = pathname.match(/^\/api\/v2\/saved-searches\/([0-9a-f-]{36})$/i);
    if (savedSearchMatch && req.method === "DELETE") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to manage your saved searches."));
        return true;
      }
      const result = await repository.deleteSavedSearch({ authUserId, searchId: savedSearchMatch[1] });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/seller/demo-rebind") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before activating the bounded Seller demonstration."));
        return true;
      }
      const result = await repository.rebindDemoSeller({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/seller/availability-requests") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized seller to view incoming requests."));
        return true;
      }
      const result = await repository.getSellerAvailabilityQueue({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    const sellerAvailabilityMatch = pathname.match(/^\/api\/v2\/seller\/catalogue\/([0-9a-f-]{36})\/availability$/i);
    if (sellerAvailabilityMatch && req.method === "POST") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized seller to set availability."));
        return true;
      }
      const input = await parseRequestBody(req);
      const to = typeof input.to === "string" && ["en_stock", "verifie", "a_valider", "bientot"].includes(input.to) ? input.to : null;
      const expiresInHours = input.expiresInHours === null || input.expiresInHours === void 0 ? null : Number(input.expiresInHours);
      if (!to || expiresInHours !== null && (!Number.isInteger(expiresInHours) || expiresInHours < 1 || expiresInHours > 720)) {
        throw new ApiInputError("A valid availability state and optional expiry (1-720h) are required.");
      }
      const result = await repository.setProductAvailability({ authUserId, productId: sellerAvailabilityMatch[1], to, expiresInHours });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    const sellerAutoAvailabilityMatch = pathname.match(/^\/api\/v2\/seller\/catalogue\/([0-9a-f-]{36})\/auto-availability$/i);
    if (sellerAutoAvailabilityMatch && req.method === "POST") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized seller to change availability automation."));
        return true;
      }
      const input = await parseRequestBody(req);
      if (typeof input.enabled !== "boolean") throw new ApiInputError("`enabled` (boolean) is required.");
      const result = await repository.setProductAutoAvailability({ authUserId, productId: sellerAutoAvailabilityMatch[1], enabled: input.enabled });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    const sellerAvailabilityRefreshMatch = pathname.match(/^\/api\/v2\/seller\/catalogue\/([0-9a-f-]{36})\/availability\/refresh$/i);
    if (sellerAvailabilityRefreshMatch && req.method === "POST") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized seller to refresh availability."));
        return true;
      }
      const result = await repository.refreshProductAvailability({ authUserId, productId: sellerAvailabilityRefreshMatch[1] });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    const sellerMediaUploadMatch = pathname.match(/^\/api\/v2\/seller\/catalogue\/([0-9a-f-]{36})\/media-upload$/i);
    if (sellerMediaUploadMatch && req.method === "GET") {
      json(res, 200, { ok: true, correlationId, data: { mode: offerMediaUploadMode() } });
      return true;
    }
    if (sellerMediaUploadMatch && req.method === "POST") {
      const body = await parseRequestBody(req);
      const result = await handleOfferMediaUpload({ body, headers: req.headers, url: url.toString(), productId: sellerMediaUploadMatch[1] });
      json(res, 200, result);
      return true;
    }
    const sellerMediaMatch = pathname.match(/^\/api\/v2\/seller\/catalogue\/([0-9a-f-]{36})\/media$/i);
    if (sellerMediaMatch && req.method === "POST") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized seller before attaching an offer visual."));
        return true;
      }
      const input = await parseRequestBody(req);
      const media = await verifyOfferMediaObjects(sellerMediaMatch[1], input.media);
      const result = await repository.setSellerProductMedia({ authUserId, productId: sellerMediaMatch[1], media });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    const sellerStockEventsMatch = pathname.match(/^\/api\/v2\/seller\/catalogue\/([0-9a-f-]{36})\/stock-events$/i);
    if (sellerStockEventsMatch && req.method === "GET") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized seller to view stock history."));
        return true;
      }
      const result = await repository.listProductStockEvents({ authUserId, productId: sellerStockEventsMatch[1] });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    const sellerProductMatch = pathname.match(/^\/api\/v2\/seller\/catalogue\/([0-9a-f-]{36})$/i);
    if (sellerProductMatch && (req.method === "PATCH" || req.method === "POST")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized seller before changing an offer."));
        return true;
      }
      const input = await parseRequestBody(req);
      const productId = sellerProductMatch[1];
      if (req.method === "POST") {
        const to = input.to === "published" || input.to === "draft" || input.to === "archived" ? input.to : null;
        if (!to) throw new ApiInputError("Choose a valid publication transition.");
        const result2 = await repository.transitionSellerProduct({ authUserId, productId, to, correlationId });
        if (to === "published") {
          await drainWebPushBestEffort(repository);
        }
        json(res, 200, { ok: true, correlationId, data: result2 });
        return true;
      }
      const name = typeof input.name === "string" ? input.name : "";
      const description = input.description === null || input.description === void 0 ? null : typeof input.description === "string" ? input.description : "";
      const unit = typeof input.unit === "string" ? input.unit : "unit";
      const currency = typeof input.currency === "string" ? input.currency : "";
      const prixOriginal = Number(input.prixOriginal);
      const pourcentageReduction = Number(input.pourcentageReduction);
      const stockLoueOmni = Number(input.stockLoueOmni);
      const positionKind = input.positionKind === void 0 ? void 0 : input.positionKind === null ? null : String(input.positionKind);
      const uniquenessKind = input.uniquenessKind === void 0 ? void 0 : input.uniquenessKind === null ? null : String(input.uniquenessKind);
      const handoverKind = input.handoverKind === void 0 ? void 0 : input.handoverKind === null ? null : String(input.handoverKind);
      const priceKind = input.priceKind === void 0 ? void 0 : input.priceKind === null ? null : String(input.priceKind);
      const conditionKind = input.conditionKind === void 0 ? void 0 : input.conditionKind === null ? null : String(input.conditionKind);
      if (!name.trim() || name.length > 180 || !currency || !Number.isInteger(prixOriginal) || prixOriginal <= 0 || !Number.isInteger(pourcentageReduction) || pourcentageReduction < 1 || pourcentageReduction > 100 || !Number.isInteger(stockLoueOmni) || stockLoueOmni < 0) throw new ApiInputError("A valid product name, currency, price and a mandatory percentage reduction (1 to 100%) are required.");
      const result = await repository.updateSellerProductDraft({ authUserId, productId, name, description, unit, prixOriginal, currency, pourcentageReduction, stockLoueOmni, positionKind, uniquenessKind, handoverKind, priceKind, conditionKind });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    const sellerEntityMatch = pathname.match(/^\/api\/v2\/seller\/entities\/([0-9a-f-]{36})$/i);
    if (sellerEntityMatch && req.method === "PATCH") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as the entity owner to update its profile."));
        return true;
      }
      const input = await parseRequestBody(req);
      const entityId = sellerEntityMatch[1];
      const result = await repository.updateSellerEntityProfile({
        authUserId,
        entityId,
        displayName: input.displayName === void 0 ? void 0 : String(input.displayName ?? ""),
        archetype: input.archetype === void 0 ? void 0 : input.archetype === null ? null : String(input.archetype),
        category: input.category === void 0 ? void 0 : input.category === null ? null : String(input.category),
        bio: input.bio === void 0 ? void 0 : input.bio === null ? null : String(input.bio),
        logoUrl: input.logoUrl === void 0 ? void 0 : input.logoUrl === null ? null : String(input.logoUrl),
        coverUrl: input.coverUrl === void 0 ? void 0 : input.coverUrl === null ? null : String(input.coverUrl),
        media: input.media,
        socialLinks: input.socialLinks,
        openingHours: input.openingHours,
        parentEntityId: input.parentEntityId === void 0 ? void 0 : input.parentEntityId === null ? null : String(input.parentEntityId)
      });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/seller/facilities") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized seller to create a facility."));
        return true;
      }
      const input = await parseRequestBody(req);
      const rawIdempotencyKey = req.headers["idempotency-key"];
      const idempotencyKey = Array.isArray(rawIdempotencyKey) ? rawIdempotencyKey[0] : rawIdempotencyKey ?? "";
      const validated = validateSellerFacilityCreate(input, idempotencyKey, authUserId);
      const result = await repository.createSellerFacility(validated);
      json(res, result.created ? 201 : 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/seller/slots") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to view your facility slots."));
        return true;
      }
      const result = await repository.getSellerSlotStanding({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/seller/slots") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to purchase a facility slot."));
        return true;
      }
      const rawIdempotencyKey = req.headers["idempotency-key"];
      const idempotencyKey = Array.isArray(rawIdempotencyKey) ? rawIdempotencyKey[0] : rawIdempotencyKey ?? "";
      if (typeof idempotencyKey !== "string" || idempotencyKey.length < 12 || idempotencyKey.length > 180) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "A valid idempotency key is required."));
        return true;
      }
      const result = await repository.purchaseFacilitySlot({ authUserId, idempotencyKey });
      json(res, result.purchased ? 201 : 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "PATCH" && pathname.startsWith("/api/v2/seller/facilities/") && pathname.endsWith("/contact")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as the facility owner to update its contact."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/seller/facilities/".length, -"/contact".length);
      const input = await parseRequestBody(req);
      const contactPhone = input.contactPhone === null || input.contactPhone === void 0 || input.contactPhone === "" ? null : typeof input.contactPhone === "string" ? input.contactPhone.trim() : void 0;
      const contactWhatsapp = input.contactWhatsapp === null || input.contactWhatsapp === void 0 || input.contactWhatsapp === "" ? null : typeof input.contactWhatsapp === "string" ? input.contactWhatsapp.trim() : void 0;
      if (contactPhone === void 0 || contactWhatsapp === void 0) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "contactPhone and contactWhatsapp must be strings (nullable)."));
        return true;
      }
      const validContact = (v) => v === null || v.length >= 5 && v.length <= 40;
      if (!validContact(contactPhone) || !validContact(contactWhatsapp)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Contact fields must each be 5-40 characters when set."));
        return true;
      }
      const result = await repository.updateSellerFacilityContact({ authUserId, facilityId, contactPhone, contactWhatsapp });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "PATCH" && pathname.startsWith("/api/v2/seller/facilities/") && pathname.endsWith("/payment-methods")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as the facility owner to declare payment methods."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/seller/facilities/".length, -"/payment-methods".length);
      const input = await parseRequestBody(req);
      const raw = input.methods;
      let methods;
      if (raw === null || raw === void 0) {
        methods = null;
      } else if (Array.isArray(raw) && raw.every((m) => typeof m === "string")) {
        methods = raw.map((m) => m.trim());
      } else {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "methods must be null or an array of strings (cash, mobile_money)."));
        return true;
      }
      const allowed = /* @__PURE__ */ new Set(["cash", "mobile_money"]);
      if (methods !== null && (methods.length === 0 || methods.length > 2 || !methods.every((m) => allowed.has(m)))) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "methods must be a non-empty subset of cash, mobile_money (or null)."));
        return true;
      }
      const result = await repository.updateSellerPaymentMethods({ authUserId, facilityId, methods });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/seller/facilities/") && pathname.endsWith("/position")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as the facility owner to declare its position."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/seller/facilities/".length, -"/position".length);
      const input = await parseRequestBody(req);
      const latitude = Number(input.latitude);
      const longitude = Number(input.longitude);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "A latitude and longitude are required."));
        return true;
      }
      const result = await repository.declareSellerFacilityPosition({ authUserId, facilityId, latitude, longitude });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/seller/catalogue") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized seller to create an offer."));
        return true;
      }
      const input = await parseRequestBody(req);
      const facilityId = typeof input.facilityId === "string" ? input.facilityId : "";
      const name = typeof input.name === "string" ? input.name : "";
      const description = input.description === null || input.description === void 0 ? null : typeof input.description === "string" ? input.description : "";
      const unit = typeof input.unit === "string" ? input.unit : "unit";
      const currency = typeof input.currency === "string" ? input.currency : "";
      const prixOriginal = Number(input.prixOriginal);
      const pourcentageReduction = Number(input.pourcentageReduction);
      const stockLoueOmni = Number(input.stockLoueOmni);
      const positionKind = input.positionKind === null || input.positionKind === void 0 ? null : String(input.positionKind);
      const uniquenessKind = input.uniquenessKind === null || input.uniquenessKind === void 0 ? null : String(input.uniquenessKind);
      const handoverKind = input.handoverKind === null || input.handoverKind === void 0 ? null : String(input.handoverKind);
      const priceKind = input.priceKind === null || input.priceKind === void 0 ? null : String(input.priceKind);
      const conditionKind = input.conditionKind === null || input.conditionKind === void 0 ? null : String(input.conditionKind);
      const idempotencyKey = req.headers["idempotency-key"];
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId) || !name.trim() || name.length > 180 || !currency || !Number.isInteger(prixOriginal) || prixOriginal <= 0 || !Number.isInteger(pourcentageReduction) || pourcentageReduction < 1 || pourcentageReduction > 100 || !Number.isInteger(stockLoueOmni) || stockLoueOmni < 0 || typeof idempotencyKey !== "string" || idempotencyKey.length < 12 || idempotencyKey.length > 180) {
        throw new ApiInputError("A valid facility, product, price, currency, mandatory reduction (1 to 100%) and idempotency key are required.");
      }
      const result = await repository.createSellerProductDraft({ authUserId, facilityId, name, description, unit, prixOriginal, currency, pourcentageReduction, stockLoueOmni, idempotencyKey, positionKind, uniquenessKind, handoverKind, priceKind, conditionKind });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/seller/catalogue") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized seller to view your catalogue."));
        return true;
      }
      const result = await repository.listSellerCatalogue({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/seller/facilities/") && pathname.endsWith("/operational-state")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as the owning seller to set a facility operational state."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/seller/facilities/".length, -"/operational-state".length);
      const input = await parseRequestBody(req);
      const state = typeof input.state === "string" ? input.state.trim() : "";
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId) || !["ouvert", "ferme", "temporairement_indisponible"].includes(state)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid facility and operational state."));
        return true;
      }
      const result = await repository.setSellerFacilityOperationalState({ authUserId, facilityId, state, correlationId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname.startsWith("/api/v2/seller/facilities/") && pathname.endsWith("/bonus")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as the owning seller to view the trust bonus."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/seller/facilities/".length, -"/bonus".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid facility."));
        return true;
      }
      const result = await repository.getFacilityBonusStatus({ authUserId, facilityId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname.startsWith("/api/v2/seller/facilities/") && pathname.endsWith("/verification")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as the owning seller to view your verification state."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/seller/facilities/".length, -"/verification".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid facility."));
        return true;
      }
      const result = await repository.getSellerVerification({ authUserId, facilityId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/seller/facilities/") && pathname.endsWith("/verification-draft")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Connectez-vous pour pr\xE9parer votre dossier de v\xE9rification."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/seller/facilities/".length, -"/verification-draft".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid facility."));
        return true;
      }
      const result = await repository.ensureSellerKycDraft({ authUserId, facilityId });
      json(res, result.created ? 201 : 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/seller/facilities/") && pathname.endsWith("/verification-submit")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Connectez-vous pour soumettre votre dossier."));
        return true;
      }
      const requestId = pathname.slice("/api/v2/seller/facilities/".length, -"/verification-submit".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const input = await parseRequestBody(req);
      const version = Number(input.version);
      const rawEvidence = Array.isArray(input.evidence) ? input.evidence : [];
      const allowedKinds = /* @__PURE__ */ new Set(["identity", "company", "facility", "product", "service", "location"]);
      const evidence = rawEvidence.map((item) => {
        const value = item && typeof item === "object" ? item : {};
        return {
          evidenceKind: typeof value.evidenceKind === "string" ? value.evidenceKind : "",
          objectKey: typeof value.objectKey === "string" ? value.objectKey : "",
          checksum: value.checksum === null || value.checksum === void 0 ? null : String(value.checksum)
        };
      });
      const declaredPhone = typeof input.declaredPhone === "string" ? input.declaredPhone.trim() : null;
      const note = typeof input.note === "string" ? input.note.trim() : null;
      if (!uuidPattern.test(requestId) || !Number.isInteger(version) || version < 1 || evidence.length < 1 || evidence.length > 12 || evidence.some((item) => !allowedKinds.has(item.evidenceKind) || !/^private:\/\/omni\//.test(item.objectKey) || item.objectKey.length > 512 || /(?:https?:|data:|\s)/i.test(item.objectKey))) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Joignez au moins un visuel ou document PDF valide."));
        return true;
      }
      const result = await repository.submitSellerKycEvidence({ authUserId, requestId, version, evidence, declaredPhone, note, correlationId });
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/seller/facilities/") && pathname.endsWith("/kyc-external")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Connectez-vous pour d\xE9marrer une v\xE9rification externe."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/seller/facilities/".length, -"/kyc-external".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid facility."));
        return true;
      }
      const draft = await repository.ensureSellerKycDraft({ authUserId, facilityId });
      const callbackUrl = `${getAppUrl(req.headers)}/?kyc=done`;
      const session = await createExternalKycSession({
        requestId: draft.requestId,
        facilityId,
        authUserId,
        callbackUrl
      });
      json(res, 200, { ok: true, correlationId, data: { ...session, requestId: draft.requestId } });
      return true;
    }
    if (req.method === "GET" && pathname.startsWith("/api/v2/seller/facilities/") && pathname.endsWith("/analytics")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as the owning seller to view performance analytics."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/seller/facilities/".length, -"/analytics".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid facility."));
        return true;
      }
      const result = await repository.getFacilityAnalytics({ authUserId, facilityId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname.startsWith("/api/v2/seller/facilities/") && pathname.endsWith("/campaigns")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as the owning seller to view ad campaigns."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/seller/facilities/".length, -"/campaigns".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid facility."));
        return true;
      }
      const result = await repository.listFacilityAdCampaigns({ authUserId, facilityId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/seller/facilities/") && pathname.endsWith("/campaigns")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as the owning seller to create an ad campaign."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/seller/facilities/".length, -"/campaigns".length);
      const idempotencyKey = typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"] : "";
      const input = await parseRequestBody(req);
      const validated = validateAdCampaignCreate(input, facilityId, idempotencyKey, authUserId);
      const result = await repository.createAdCampaign({ authUserId: validated.authUserId, facilityId: validated.facilityId, name: validated.name, budgetMinor: validated.budgetMinor, startsAt: validated.startsAt, endsAt: validated.endsAt });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/seller/facilities/") && pathname.endsWith("/bonus/unlock")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as the owning seller to unlock the trust bonus."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/seller/facilities/".length, -"/bonus/unlock".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid facility."));
        return true;
      }
      const result = await repository.unlockFacilityBonus({ authUserId, facilityId, now: (/* @__PURE__ */ new Date()).toISOString() });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname.startsWith("/api/v2/seller/facilities/") && pathname.endsWith("/pro/renewal-status")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as the owning seller to view the Pro renewal status."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/seller/facilities/".length, -"/pro/renewal-status".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid facility."));
        return true;
      }
      const result = await repository.getFacilityRenewalStatus({ authUserId, facilityId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/seller/facilities/") && pathname.endsWith("/pro/renewal-opt-in")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as the owning seller to set Pro auto-renewal."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/seller/facilities/".length, -"/pro/renewal-opt-in".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid facility."));
        return true;
      }
      const input = await parseRequestBody(req);
      const optIn = input.optIn === true || input.optIn === "true";
      const result = await repository.setFacilityRenewalOptIn({ authUserId, facilityId, optIn });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname.startsWith("/api/v2/seller/facilities/") && pathname.endsWith("/pro/renew")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as the owning seller to run the Pro renewal."));
        return true;
      }
      const facilityId = pathname.slice("/api/v2/seller/facilities/".length, -"/pro/renew".length);
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Provide a valid facility."));
        return true;
      }
      const result = await repository.renewFacilityPro({ authUserId, facilityId, now: (/* @__PURE__ */ new Date()).toISOString() });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/availability-responses") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to view availability responses."));
        return true;
      }
      const requestId = url.searchParams.get("requestId")?.trim() ?? "";
      if (!requestId) {
        const result2 = await repository.getBuyerAvailabilityRequests({ authUserId });
        json(res, 200, { ok: true, correlationId, data: result2 });
        return true;
      }
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(requestId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid availability request."));
        return true;
      }
      const result = await repository.getAvailabilityResponses({ authUserId, requestId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/buyer/credit-packs") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to view bulk credit packs."));
        return true;
      }
      const packs = await repository.getBulkPacks();
      json(res, 200, { ok: true, correlationId, data: packs });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/buyer/credit-packs") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before purchasing bulk credit packs."));
        return true;
      }
      const idempotencyKey = String(req.headers["idempotency-key"] ?? "").trim();
      if (!idempotencyKey || idempotencyKey.length < 8) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "A valid Idempotency-Key is required to purchase a bulk pack."));
        return true;
      }
      const input = await parseRequestBody(req);
      const packId = typeof input.packId === "string" ? input.packId.trim() : "";
      if (!packId) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "A pack id is required to purchase a bulk pack."));
        return true;
      }
      const customer = input.customer && typeof input.customer === "object" && !Array.isArray(input.customer) ? input.customer : {};
      const result = await repository.createBulkPackRecharge({
        authUserId,
        packId,
        idempotencyKey,
        callbackUrl: typeof input.callbackUrl === "string" ? input.callbackUrl : "",
        customer: {
          email: typeof customer.email === "string" ? customer.email : null,
          firstName: typeof customer.firstName === "string" ? customer.firstName : null,
          lastName: typeof customer.lastName === "string" ? customer.lastName : null
        }
      });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && (pathname === "/api/v2/transactions" || pathname === "/api/v2/buyer/transactions")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to view your transactions."));
        return true;
      }
      const result = await repository.listOpenTransactions({ authUserId });
      void repository.sweepExpiredIntents({ now: (/* @__PURE__ */ new Date()).toISOString(), correlationId }).catch(() => void 0);
      void repository.sweepStalledLockedTransactions({ now: (/* @__PURE__ */ new Date()).toISOString(), correlationId }).catch(() => void 0);
      void drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && (pathname === "/api/v2/transactions/closed" || pathname === "/api/v2/buyer/transactions/closed")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to view your transaction history."));
        return true;
      }
      const result = await repository.listClosedTransactions({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/buyer/credits") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to view your bulk credits."));
        return true;
      }
      const result = await repository.getBuyerCreditSummary({ authUserId });
      if (!result) {
        json(res, 404, errorBody(correlationId, "NOT_FOUND", "No bulk credit account yet. Send a first availability request to create it."));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/buyer/pro-status") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to view your Buyer Pro plan."));
        return true;
      }
      const result = await repository.getBuyerProStatus({ authUserId });
      if (!result) {
        json(res, 403, errorBody(correlationId, "ACCOUNT_UNAVAILABLE", "Your Omni account context is not available yet."));
        return true;
      }
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/buyer/pro") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before activating Buyer Pro."));
        return true;
      }
      const idempotencyKey = String(req.headers["idempotency-key"] ?? "").trim();
      const input = await parseRequestBody(req);
      const reference = typeof input.reference === "string" ? input.reference.trim() : idempotencyKey;
      if (!reference || reference !== idempotencyKey || !idempotencyKey || idempotencyKey.length < 8) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "A matching Idempotency-Key is required to activate Buyer Pro."));
        return true;
      }
      const result = await repository.activateBuyerPro({ authUserId, now: (/* @__PURE__ */ new Date()).toISOString() });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/buyer/favorites") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to view your favorite establishments."));
        return true;
      }
      const result = await repository.listFavorites({ authUserId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/buyer/favorites") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to save a favorite establishment."));
        return true;
      }
      const input = await parseRequestBody(req);
      const facilityId = typeof input.facilityId === "string" ? input.facilityId.trim() : "";
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(facilityId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid establishment."));
        return true;
      }
      const result = await repository.addFavorite({ authUserId, facilityId });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    const favoriteFacilityMatch = pathname.match(/^\/api\/v2\/buyer\/favorites\/([0-9a-f-]{36})$/i);
    if (favoriteFacilityMatch && req.method === "DELETE") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to manage your favorite establishments."));
        return true;
      }
      const result = await repository.removeFavorite({ authUserId, facilityId: favoriteFacilityMatch[1] });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/buyer/pro/renewal-opt-in") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to update Buyer Pro auto-renewal."));
        return true;
      }
      const input = await parseRequestBody(req);
      const optIn = input.optIn === true || input.optIn === "true";
      const result = await repository.setBuyerProRenewalOptIn({ authUserId, optIn });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/buyer/pro/renew") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to renew Buyer Pro."));
        return true;
      }
      const result = await repository.renewBuyerPro({ authUserId, now: (/* @__PURE__ */ new Date()).toISOString() });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/availability-responses") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized seller before responding to availability."));
        return true;
      }
      const input = await parseRequestBody(req);
      const requestId = typeof input.requestId === "string" ? input.requestId : "";
      const facilityId = typeof input.facilityId === "string" ? input.facilityId : "";
      const productId = typeof input.productId === "string" ? input.productId : "";
      const status = input.status;
      const rawQuantity = input.quantityAvailable;
      const quantityAvailable = rawQuantity === null || rawQuantity === void 0 ? null : Number(rawQuantity);
      const rawPrice = input.priceMinor;
      const priceMinor = rawPrice === null || rawPrice === void 0 ? null : Number(rawPrice);
      const sellerMessage = input.sellerMessage === null || input.sellerMessage === void 0 ? null : input.sellerMessage;
      const idempotencyKey = req.headers["idempotency-key"] ?? input.idempotencyKey;
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(requestId) || !uuidPattern.test(facilityId) || !uuidPattern.test(productId) || status !== "available" && status !== "partial" && status !== "unavailable") {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid request, facility, product and response status."));
        return true;
      }
      if (quantityAvailable !== null && !Number.isInteger(quantityAvailable) || priceMinor !== null && !Number.isInteger(priceMinor)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Quantity and price must be whole numbers when provided."));
        return true;
      }
      if (sellerMessage !== null && typeof sellerMessage !== "string") {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Seller message must be text."));
        return true;
      }
      if (typeof idempotencyKey !== "string" || idempotencyKey.length < 8) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "A stable idempotency key is required."));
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
        correlationId
      });
      await drainWebPushBestEffort(repository);
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && (pathname === "/api/v2/buyer-qr-issuances" || pathname === "/api/v2/qr-issuances" && url.searchParams.get("actor") === "buyer")) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as the Buyer before showing a transaction QR code."));
        return true;
      }
      const input = await parseRequestBody(req);
      const transactionId = typeof input.transactionId === "string" ? input.transactionId : "";
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid transaction."));
        return true;
      }
      const result = await repository.issueBuyerQrToken({
        authUserId,
        transactionId,
        correlationId,
        // FF-5 — TTL paramétrable (minutes) ; borné par le repo (1..60, défaut 10).
        ttlMinutes: typeof input.ttlMinutes === "number" ? input.ttlMinutes : void 0
      });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/qr-revocations") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before revoking a transaction QR code."));
        return true;
      }
      const input = await parseRequestBody(req);
      const transactionId = typeof input.transactionId === "string" ? input.transactionId : "";
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid transaction."));
        return true;
      }
      const result = await repository.revokeQrToken({ authUserId, transactionId, correlationId });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/qr-issuances") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in as an authorized seller before showing a transaction QR code."));
        return true;
      }
      const input = await parseRequestBody(req);
      const transactionId = typeof input.transactionId === "string" ? input.transactionId : "";
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(transactionId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid transaction."));
        return true;
      }
      const result = await repository.issueQrToken({ authUserId, transactionId, correlationId });
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/purchase-intents") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in before choosing an offer."));
        return true;
      }
      const input = await parseRequestBody(req);
      const responseId = typeof input.responseId === "string" ? input.responseId : "";
      const idempotencyKey = req.headers["idempotency-key"] ?? input.idempotencyKey;
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(responseId)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Choose a valid availability response."));
        return true;
      }
      if (typeof idempotencyKey !== "string" || idempotencyKey.length < 8) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "A stable idempotency key is required."));
        return true;
      }
      const result = await repository.createPurchaseIntent({ authUserId, responseId, idempotencyKey, correlationId });
      await drainWebPushBestEffort(repository);
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/availability") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Create your account or sign in to verify availability."));
        return true;
      }
      const input = await parseRequestBody(req);
      const rawIdempotencyKey = req.headers["idempotency-key"] ?? input.idempotencyKey;
      const idempotencyKey = typeof rawIdempotencyKey === "string" ? rawIdempotencyKey : "";
      const validated = validateAvailabilityRequestCreate(input, idempotencyKey, authUserId);
      const result = await repository.createAvailabilityRequest({ ...validated, correlationId });
      try {
        await repository.respondAvailabilityAutomatically({
          requestId: result.requestId,
          correlationId
        });
      } catch {
      }
      await drainWebPushBestEffort(repository);
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/cron/expire-intents") {
      const cronSecret = process.env.CRON_SECRET?.trim();
      const authorization = String(req.headers.authorization ?? "");
      if (!cronSecret || authorization !== `Bearer ${cronSecret}`) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Cron authorization is required."));
        return true;
      }
      const result = await repository.sweepExpiredIntents({ now: (/* @__PURE__ */ new Date()).toISOString(), correlationId });
      const lockedResult = await repository.sweepStalledLockedTransactions({ now: (/* @__PURE__ */ new Date()).toISOString(), correlationId }).catch(() => ({ expired: 0, transactionIds: [] }));
      await pruneRouteRequests().catch(() => void 0);
      await drainWebPushBestEffort(repository);
      json(res, 200, { ok: true, correlationId, data: { ...result, lockedExpired: lockedResult.expired } });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/notifications/push-key") {
      const publicKey = vapidConfig()?.publicKey ?? null;
      json(res, 200, { ok: true, correlationId, data: { publicKey, configured: isWebPushConfigured() } });
      return true;
    }
    const availabilityCancelMatch = pathname.match(/^\/api\/v2\/buyer\/availability-requests\/([0-9a-f-]{36})\/cancel$/i);
    if (req.method === "POST" && availabilityCancelMatch) {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Sign in to cancel your availability request."));
        return true;
      }
      const result = await repository.cancelAvailabilityRequest({ authUserId, requestId: availabilityCancelMatch[1] });
      json(res, 200, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/bulk-availability") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Create your account or sign in to verify bulk availability."));
        return true;
      }
      const input = await parseRequestBody(req);
      const rawIdempotencyKey = req.headers["idempotency-key"] ?? input.idempotencyKey;
      const idempotencyKey = typeof rawIdempotencyKey === "string" ? rawIdempotencyKey : "";
      const validated = validateBulkAvailabilityRequestCreate(input, idempotencyKey, authUserId);
      const result = await repository.createBulkAvailabilityRequest({ ...validated, correlationId });
      await drainWebPushBestEffort(repository);
      json(res, 201, { ok: true, correlationId, data: result });
      return true;
    }
    if (req.method === "POST" && (pathname === "/api/v2/search/multimodal" || pathname === "/api/v2/ai/search_and_verify_supply")) {
      const input = await parseRequestBody(req);
      const modeRaw = typeof input.mode === "string" ? input.mode.trim() : "text";
      const mode = modeRaw === "image" || modeRaw === "video" || modeRaw === "audio" ? modeRaw : "text";
      const rawQuery = typeof input.query === "string" ? input.query.trim().slice(0, 240) : "";
      const mediaName = typeof input.mediaName === "string" ? input.mediaName.normalize("NFKC").replace(/[^a-zA-Z0-9._\s-]+/g, " ").trim().slice(0, 120) : "";
      const mimeType = typeof input.mimeType === "string" ? input.mimeType.trim().toLowerCase() : "";
      if (mimeType && !/^(image|video|audio)\/[a-z0-9.+-]+$/.test(mimeType)) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Type de m\xE9dia non pris en charge (image, vid\xE9o ou audio uniquement)."));
        return true;
      }
      const fallbackToken = mediaName.replace(/\.(jpg|jpeg|png|webp|mp4|webm|mov|mp3|wav|ogg|m4a)$/i, "").replace(/[-_]+/g, " ").trim();
      const resolvedQuery = rawQuery || fallbackToken || "riz";
      const quantiteMin = typeof input.quantity === "number" && Number.isFinite(input.quantity) && input.quantity > 0 ? Math.floor(input.quantity) : void 0;
      const budgetMaxMinor = typeof input.budgetMaxMinor === "number" && Number.isFinite(input.budgetMaxMinor) && input.budgetMaxMinor > 0 ? Math.floor(input.budgetMaxMinor) : void 0;
      const facilities = await repository.listPublicFacilities(void 0, resolvedQuery, void 0, { quantiteMin, budgetMaxMinor });
      const calibration = calibrateBulkCredits(facilities.length, 100);
      const summary = mode === "image" ? `Analyse photo (${mediaName || "visuel"}) : recherche de \xAB ${resolvedQuery} \xBB (${facilities.length} lieu${facilities.length > 1 ? "x" : ""}).` : mode === "video" ? `Analyse vid\xE9o (${mediaName || "clip"}) : recherche de \xAB ${resolvedQuery} \xBB (${facilities.length} lieu${facilities.length > 1 ? "x" : ""}).` : mode === "audio" ? `Commande vocale transcrite : \xAB ${resolvedQuery} \xBB (${facilities.length} lieu${facilities.length > 1 ? "x" : ""}).` : `Recherche v\xE9rifi\xE9e : \xAB ${resolvedQuery} \xBB (${facilities.length} lieu${facilities.length > 1 ? "x" : ""}).`;
      json(res, 200, { ok: true, correlationId, data: { mode, resolvedQuery, summary, calibration, facilities } });
      return true;
    }
    const sharedAssetMatch = pathname.match(/^\/api\/v2\/public\/shared-assets\/([^/]+)$/);
    if (req.method === "GET" && sharedAssetMatch) {
      const facilityId = decodeURIComponent(sharedAssetMatch[1] ?? "");
      const facility = await repository.getFacilityDetail(facilityId);
      if (!facility) {
        json(res, 404, errorBody(correlationId, "NOT_FOUND", "Actif ou facilit\xE9 introuvable."));
        return true;
      }
      const leadProduct = facility.products[0];
      const basePrice = leadProduct?.prixReduit ?? 15e4;
      const currency = leadProduct?.currency ?? "XOF";
      const assetKey = computeSharedAssetFingerprint({
        category: facility.category,
        lat: facility.latitude,
        lng: facility.longitude
      });
      const candidateListings = [
        {
          id: `${facility.id}-primary`,
          assetKey,
          title: leadProduct?.name ?? facility.name,
          role: facility.trust === "confirmed" ? "owner_verified" : "unconfirmed_announcer",
          sellerName: facility.name,
          verificationTier: facility.trust === "confirmed" ? 4 : facility.trust === "unconfirmed" ? 2 : 0,
          priceMinor: basePrice,
          currency,
          mandateInfo: null,
          benefitLabel: leadProduct?.pourcentageReduction ? `-${leadProduct.pourcentageReduction} % via Code Omni` : "Avantage Omni garanti"
        }
      ];
      const catLower = (facility.category ?? "").toLowerCase();
      if (catLower.includes("immo") || catLower.includes("v\xE9h") || catLower.includes("auto") || catLower.includes("moto") || leadProduct?.uniquenessKind === "piece_unique") {
        candidateListings.push({
          id: `${facility.id}-agent`,
          assetKey,
          title: leadProduct?.name ?? facility.name,
          role: "mandated_agent",
          sellerName: "Interm\xE9diaire mandat\xE9 \xB7 Lom\xE9",
          verificationTier: 3,
          priceMinor: Math.round(basePrice * 1.03),
          currency,
          mandateInfo: "Mandat v\xE9rifi\xE9 \xB7 commission affich\xE9e 3 %",
          benefitLabel: "Frais de dossier r\xE9duits (-2 %) via Code Omni"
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
        benefitLabel: item.benefitLabel
      }));
      json(res, 200, { ok: true, correlationId, data: { facilityId: facility.id, assetKey, dedupMethod: "geo_hash", listings: ranked } });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/shared-assets/reclaim") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Connectez-vous pour revendiquer la propri\xE9t\xE9 directe de ce bien."));
        return true;
      }
      const input = await parseRequestBody(req);
      const facilityId = typeof input.facilityId === "string" ? input.facilityId.trim() : "";
      const assetKey = typeof input.assetKey === "string" ? input.assetKey.trim().slice(0, 80) : "";
      const justification = typeof input.justification === "string" ? input.justification.trim().slice(0, 500) : "";
      if (!facilityId || !assetKey || justification.length < 5) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Pr\xE9cisez votre justificatif de propri\xE9t\xE9 ou titre (5 caract\xE8res minimum)."));
        return true;
      }
      const reclaim = {
        reclaimId: crypto.randomUUID(),
        facilityId,
        assetKey,
        accountId: authUserId,
        justification,
        createdAt: (/* @__PURE__ */ new Date()).toISOString()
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
          priority: "owner_priority",
          status: "submitted",
          createdAt: reclaim.createdAt
        }
      });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/seller/rooms/lookup") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Connectez-vous comme vendeur pour rechercher ou valider un Code Omni."));
        return true;
      }
      const input = await parseRequestBody(req);
      const rawCode = typeof input.code === "string" ? input.code : "";
      const consume = input.consume === true;
      const normalized = normalizeOmniCode(rawCode);
      if (!normalized) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Saisissez un Code Omni valide (ex. OMN-7K4M-9P2X)."));
        return true;
      }
      const alreadyConsumed = consumedOmniCodes.has(normalized);
      const check = validateOmniCodeReplay({ code: normalized, status: alreadyConsumed ? "consumed" : "active" });
      if (!check.valid) {
        json(res, 409, errorBody(correlationId, "REPLAY_BLOCKED", "Ce Code Omni a d\xE9j\xE0 \xE9t\xE9 utilis\xE9 : validation en double bloqu\xE9e."));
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
          productName: matched?.productName ?? "Offre Omni confirm\xE9e",
          facilityName: matched?.facilityName ?? "Votre point de remise",
          buyerLabel: matched ? `Acheteur \xB7 ${matched.quantity} unit\xE9(s)` : "Client porteur du Code Omni",
          benefitLabel: "Avantage Omni actif (-1 % minimum garanti)",
          status: consume ? "consumed" : "active",
          antiReplayLocked: consume
        }
      });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/admin/ledger") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Connectez-vous avec un r\xF4le \xE9quipe pour consulter le graphe de donn\xE9es."));
        return true;
      }
      const consoleStatus = await repository.getAdminConsole({ authUserId });
      if (!consoleStatus.authorized) {
        json(res, 403, errorBody(correlationId, "FORBIDDEN", "R\xF4le \xE9quipe actif requis pour consulter le journal agr\xE9g\xE9."));
        return true;
      }
      const facilities = await repository.listPublicFacilities();
      const byCategory = /* @__PURE__ */ new Map();
      for (const f of facilities) {
        const key = f.category || "Divers";
        const prev = byCategory.get(key) ?? { count: 0, totalOffers: 0 };
        prev.count += 1;
        prev.totalOffers += Math.max(1, f.productCount || 1);
        byCategory.set(key, prev);
      }
      const windowLabel = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
      const rows = Array.from(byCategory.entries()).map(
        ([category, info]) => anonymizeLedgerRow(
          {
            actorKind: "vendeurs actifs",
            category,
            windowLabel,
            zoneLabel: "Grand Lom\xE9",
            quantity: info.totalOffers,
            cohortSize: info.count
          },
          5
        )
      );
      json(res, 200, { ok: true, correlationId, data: { authorized: true, kThreshold: 5, rows } });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/kyc/status") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Connectez-vous pour consulter les options de v\xE9rification."));
        return true;
      }
      json(res, 200, {
        ok: true,
        correlationId,
        data: {
          externalKyc: getExternalKycStatus(),
          privateStorageAvailable: hasPrivateBlobConfiguration()
        }
      });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/kyc/didit-webhook") {
      const rawBody = await readRawBody(req);
      const sig = typeof req.headers["x-signature"] === "string" ? req.headers["x-signature"] : void 0;
      if (!verifyDiditWebhookSignature(rawBody, sig)) {
        json(res, 401, errorBody(correlationId, "INVALID_SIGNATURE", "Signature non valide."));
        return true;
      }
      const parsed = rawBody ? JSON.parse(rawBody) : {};
      const evt = parseDiditWebhookEvent(parsed);
      if (evt.requestId) {
        await repository.recordExternalKycOutcome({
          requestId: evt.requestId,
          facilityId: evt.facilityId,
          sessionId: evt.sessionId,
          status: evt.status,
          correlationId
        });
      }
      json(res, 200, { ok: true, correlationId, data: { received: true } });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/oauth/video/status") {
      const cookies = parseCookies(req.headers.cookie);
      const statusData = Object.fromEntries(
        VIDEO_OAUTH_PROVIDERS.map((p) => [
          p,
          {
            configured: providerConfigured(p),
            connected: Boolean(getOAuthSessionToken(cookies[sessionCookieName(p)], p))
          }
        ])
      );
      json(res, 200, {
        ok: true,
        correlationId,
        data: statusData
      });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/oauth/video/url") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Connectez-vous \xE0 votre compte vendeur pour importer vos m\xE9dias."));
        return true;
      }
      const provider = parseVideoOAuthProvider(url.searchParams.get("provider"));
      if (!provider) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Plateforme sociale invalide."));
        return true;
      }
      if (!providerConfigured(provider)) {
        json(res, 409, errorBody(correlationId, "OAUTH_NOT_CONFIGURED", "La connexion directe pour cette plateforme n\u2019est pas configur\xE9e ici : utilisez l\u2019import par lien public ou l\u2019ajout manuel."));
        return true;
      }
      const { url: authUrl, nonce } = createOAuthAuthorization(provider, req.headers);
      res.setHeader(
        "Set-Cookie",
        serializeCookie(OAUTH_STATE_COOKIE_NAME, nonce, {
          path: "/auth/callback",
          maxAge: 600,
          httpOnly: true,
          secure: true,
          sameSite: "None"
        })
      );
      json(res, 200, { ok: true, correlationId, data: { url: authUrl, provider } });
      return true;
    }
    if (req.method === "GET" && pathname === "/api/v2/oauth/video/list") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Connectez-vous pour lister vos m\xE9dias."));
        return true;
      }
      const provider = parseVideoOAuthProvider(url.searchParams.get("provider"));
      if (!provider) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Plateforme sociale invalide."));
        return true;
      }
      const cookies = parseCookies(req.headers.cookie);
      const token = getOAuthSessionToken(cookies[sessionCookieName(provider)], provider);
      if (!token) {
        json(res, 401, errorBody(correlationId, "OAUTH_SESSION_REQUIRED", "Connectez d\u2019abord votre compte via la fen\xEAtre s\xE9curis\xE9e."));
        return true;
      }
      const data = await listConnectedProviderData(provider, token);
      json(res, 200, { ok: true, correlationId, data: { provider, videos: data.items, profile: data.profile } });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/oauth/video/logout") {
      if (!isAllowedRequestOrigin(typeof req.headers.origin === "string" ? req.headers.origin : void 0, req.headers)) {
        json(res, 403, errorBody(correlationId, "FORBIDDEN_ORIGIN", "Origine de requ\xEAte non autoris\xE9e."));
        return true;
      }
      const input = await parseRequestBody(req);
      const provider = parseVideoOAuthProvider(typeof input.provider === "string" ? input.provider : "");
      if (!provider) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Plateforme sociale invalide."));
        return true;
      }
      const cookies = parseCookies(req.headers.cookie);
      const cookieName = sessionCookieName(provider);
      deleteOAuthSession(cookies[cookieName]);
      res.setHeader(
        "Set-Cookie",
        serializeCookie(cookieName, "", { path: "/", maxAge: 0, httpOnly: true, secure: true, sameSite: "None" })
      );
      json(res, 200, { ok: true, correlationId, data: { disconnected: true, provider } });
      return true;
    }
    if (req.method === "POST" && pathname === "/api/v2/media/channel-import") {
      const authUserId = await getAuthUserId(req.headers);
      if (!authUserId) {
        json(res, 401, errorBody(correlationId, "AUTH_REQUIRED", "Connectez-vous pour importer des vid\xE9os publiques."));
        return true;
      }
      const input = await parseRequestBody(req);
      const link = typeof input.url === "string" ? input.url.trim() : "";
      if (!link) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", "Collez un lien public YouTube ou TikTok valide."));
        return true;
      }
      try {
        const videos = await importVideosFromPublicLink(link);
        json(res, 200, { ok: true, correlationId, data: { videos } });
      } catch (err) {
        json(res, 400, errorBody(correlationId, "INVALID_INPUT", err instanceof Error ? err.message : "Impossible d\u2019extraire les vid\xE9os de ce lien."));
      }
      return true;
    }
    json(res, 404, errorBody(correlationId, "NOT_FOUND", "V2 API route was not found."));
    return true;
  } catch (error) {
    const errorName = error instanceof Error ? error.name : typeof error;
    const errorRecord = typeof error === "object" && error !== null ? error : null;
    const errorCode = String(errorRecord?.code ?? "").slice(0, 32) || void 0;
    const errorMessage = String(errorRecord?.message ?? "").replace(/[0-9a-f]{8,}/gi, "[redacted]").replace(/Bearer\s+\S+/gi, "[redacted]").slice(0, 180) || void 0;
    const errorFields = {
      detail: String(errorRecord?.detail ?? "").slice(0, 120) || void 0,
      hint: String(errorRecord?.hint ?? "").slice(0, 120) || void 0,
      position: String(errorRecord?.position ?? "").slice(0, 32) || void 0,
      table: String(errorRecord?.table ?? "").slice(0, 80) || void 0,
      column: String(errorRecord?.column ?? "").slice(0, 80) || void 0,
      constraint: String(errorRecord?.constraint ?? "").slice(0, 80) || void 0
    };
    console.error("v2_api_error", { pathname, errorName, errorCode, errorMessage, ...errorFields });
    const failure = toApiErrorResponse(correlationId, error);
    json(res, failure.status, failure.body);
    return true;
  }
}

// src/server/vercel-handlers.ts
function requestUrl(req, fallbackPath) {
  const protocol = String(req.headers?.["x-forwarded-proto"] ?? "https");
  const host = String(req.headers?.host ?? "localhost");
  return new URL(String(req.url ?? fallbackPath), `${protocol}://${host}`);
}
async function sellerCatalogueHandler(req, res) {
  const url = requestUrl(req, "/api/v2/seller/catalogue");
  const action = url.searchParams.get("omni_action");
  const demoRebind = action === "demo-rebind";
  const walletOverview = action === "wallet";
  const walletRecharge = action === "wallet-recharge";
  const walletPro = action === "wallet-pro";
  const fedapayWebhook = action === "fedapay-webhook";
  const transactionMessages = action === "transaction-messages";
  const productId = typeof req.query?.id === "string" ? req.query.id : url.searchParams.get("id");
  const pathname = demoRebind ? "/api/v2/seller/demo-rebind" : walletOverview ? "/api/v2/wallet" : walletRecharge ? "/api/v2/wallet/recharges" : walletPro ? "/api/v2/wallet/pro" : transactionMessages ? "/api/v2/transaction-messages" : fedapayWebhook ? "/api/v2/fedapay/webhook" : productId ? `/api/v2/seller/catalogue/${productId}` : "/api/v2/seller/catalogue";
  await handleApi(req, res, pathname, url);
}

// src/server/vercel/seller-catalogue.ts
var seller_catalogue_default = sellerCatalogueHandler;
export {
  seller_catalogue_default as default
};
