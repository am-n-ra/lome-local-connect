import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Endpoints requiring strict origin matching, non-wildcard CORS, and tighter
 * rate limits (OWASP API hardening for Omni's Admin & privileged routes).
 */
export function isPrivilegedApiPath(pathname: string): boolean {
  return (
    pathname.startsWith('/api/v2/admin/') ||
    pathname.startsWith('/api/v2/admin') ||
    pathname.startsWith('/api/v2/seller/') ||
    pathname.startsWith('/api/v2/wallet/') ||
    pathname.startsWith('/api/v2/v25/organizations')
  );
}

export function isAdminApiPath(pathname: string): boolean {
  return pathname === '/api/v2/admin' || pathname.startsWith('/api/v2/admin/');
}

/**
 * Resolves a safe CORS origin header: never emits wildcard `*` for admin or
 * privileged endpoints, and reflects only same-host or explicitly allowlisted origins.
 */
export function resolveCorsOrigin(
  req: IncomingMessage,
  pathname: string,
  allowedOriginEnv = process.env.ALLOWED_ORIGIN,
): string | null {
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const privileged = isPrivilegedApiPath(pathname);

  if (!originHeader) {
    if (privileged) return null;
    return allowedOriginEnv?.trim() || null;
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return null;
  }

  const forwardedHost = typeof req.headers['x-forwarded-host'] === 'string'
    ? req.headers['x-forwarded-host'].split(',')[0].trim()
    : '';
  const hostHeader = (forwardedHost || req.headers.host || '').trim();
  if (hostHeader && parsedOrigin.host === hostHeader) {
    return parsedOrigin.origin;
  }

  if (allowedOriginEnv) {
    const allowed = allowedOriginEnv.split(',').map((s) => s.trim()).filter(Boolean);
    if (allowed.includes(parsedOrigin.origin)) {
      return parsedOrigin.origin;
    }
  }

  return privileged ? null : null;
}

export function applyApiCorsHeaders(req: IncomingMessage, res: ServerResponse, pathname: string): void {
  const safeOrigin = resolveCorsOrigin(req, pathname);
  if (safeOrigin) {
    res.setHeader('Access-Control-Allow-Origin', safeOrigin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.removeHeader('Access-Control-Allow-Origin');
  }
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key, X-Requested-With');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Cache-Control', isPrivilegedApiPath(pathname) ? 'no-store, private' : 'no-cache');
}

/**
 * Generates a tamper-evident SHA-384 chained audit digest tagged for hybrid
 * post-quantum signature upgrade (ML-DSA / Dilithium envelope ready).
 */
export function buildPqcReadyAuditDigest(payload: {
  actorId: string;
  action: string;
  target: string;
  timestampIso: string;
  previousDigest?: string | null;
}): {
  scheme: 'sha384-chain+ml-dsa-ready';
  digest: string;
  previousDigest: string | null;
} {
  const prev = payload.previousDigest ?? null;
  const canonical = JSON.stringify({
    prev,
    actorId: payload.actorId,
    action: payload.action,
    target: payload.target,
    timestampIso: payload.timestampIso,
  });
  const digest = createHash('sha384').update(canonical).digest('hex');
  return {
    scheme: 'sha384-chain+ml-dsa-ready',
    digest,
    previousDigest: prev,
  };
}
