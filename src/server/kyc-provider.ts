import crypto from 'node:crypto';

export class ExternalKycPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExternalKycPolicyError';
  }
}

export interface ExternalKycStatus {
  configured: boolean;
  provider: 'didit' | null;
  providerLabel: string | null;
}

export interface ExternalKycSessionResult {
  provider: 'didit';
  sessionId: string;
  verificationUrl: string;
}

function diditConfig(): { apiKey: string; workflowId: string; baseUrl: string; webhookSecret: string | null } | null {
  const apiKey = process.env['DIDIT_API_KEY']?.trim() || '';
  const workflowId = process.env['DIDIT_WORKFLOW_ID']?.trim() || '';
  if (!apiKey || !workflowId) return null;
  const rawBase = process.env['DIDIT_BASE_URL']?.trim() || 'https://verification.didit.me';
  const baseUrl = rawBase.replace(/\/+$/, '');
  const webhookSecret = process.env['DIDIT_WEBHOOK_SECRET']?.trim() || null;
  return { apiKey, workflowId, baseUrl, webhookSecret };
}

export function getExternalKycStatus(): ExternalKycStatus {
  const cfg = diditConfig();
  if (!cfg) {
    return { configured: false, provider: null, providerLabel: null };
  }
  return {
    configured: true,
    provider: 'didit',
    providerLabel: 'Vérification d’identité express (Didit)',
  };
}

export async function createExternalKycSession(input: {
  requestId: string;
  facilityId: string;
  authUserId: string;
  callbackUrl: string;
}): Promise<ExternalKycSessionResult> {
  const cfg = diditConfig();
  if (!cfg) {
    throw new ExternalKycPolicyError('La vérification externe express n’est pas activée dans cet environnement ; utilisez le dépôt de pièces ci-dessous.');
  }
  const resp = await fetch(`${cfg.baseUrl}/v2/session/`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'x-api-key': cfg.apiKey,
    },
    body: JSON.stringify({
      workflow_id: cfg.workflowId,
      vendor_data: `${input.requestId}:${input.facilityId}`,
      callback: input.callbackUrl,
      metadata: {
        requestId: input.requestId,
        facilityId: input.facilityId,
      },
    }),
  });
  const payload = (await resp.json().catch(() => ({}))) as {
    session_id?: string;
    url?: string;
    verification_url?: string;
    detail?: string;
    message?: string;
  };
  const verificationUrl = payload.url || payload.verification_url || '';
  const sessionId = payload.session_id || '';
  if (!resp.ok || !verificationUrl || !sessionId) {
    throw new ExternalKycPolicyError(payload.detail || payload.message || 'Impossible d’ouvrir la session de vérification externe.');
  }
  return {
    provider: 'didit',
    sessionId,
    verificationUrl,
  };
}

export function verifyDiditWebhookSignature(rawBody: string, signatureHeader: string | undefined): boolean {
  const secret = process.env['DIDIT_WEBHOOK_SECRET']?.trim();
  if (!secret || !signatureHeader) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  const provided = signatureHeader.replace(/^sha256=/i, '').trim();
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function parseDiditWebhookEvent(body: unknown): {
  requestId: string | null;
  facilityId: string | null;
  sessionId: string | null;
  status: 'approved' | 'declined' | 'pending';
} {
  const data = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const vendorData = typeof data['vendor_data'] === 'string' ? data['vendor_data'] : '';
  const [reqPart, facPart] = vendorData.split(':');
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const rawStatus = String(data['status'] ?? '').toLowerCase();
  const status = rawStatus === 'approved' || rawStatus === 'verified'
    ? 'approved'
    : rawStatus === 'declined' || rawStatus === 'rejected'
      ? 'declined'
      : 'pending';
  return {
    requestId: reqPart && uuidPattern.test(reqPart) ? reqPart : null,
    facilityId: facPart && uuidPattern.test(facPart) ? facPart : null,
    sessionId: typeof data['session_id'] === 'string' ? data['session_id'] : null,
    status,
  };
}
