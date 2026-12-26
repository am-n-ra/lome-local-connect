import crypto from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { parseVideoEmbed, sanitizeExternalUrl } from '../domain/entity-media';

export type VideoOAuthProvider = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'linkedin';

export const VIDEO_OAUTH_PROVIDERS: readonly VideoOAuthProvider[] = [
  'youtube',
  'tiktok',
  'instagram',
  'facebook',
  'linkedin',
];

export function parseVideoOAuthProvider(raw: unknown): VideoOAuthProvider | null {
  if (typeof raw !== 'string') return null;
  return (VIDEO_OAUTH_PROVIDERS as readonly string[]).includes(raw) ? (raw as VideoOAuthProvider) : null;
}

export interface ImportedVideoCandidate {
  id: string;
  provider: VideoOAuthProvider;
  kind?: 'video_embed' | 'image';
  title: string;
  url: string;
  thumbnailUrl: string | null;
  publishedAt: string | null;
}

export interface ImportedAccountProfile {
  provider: VideoOAuthProvider;
  displayName?: string | null;
  username?: string | null;
  profileUrl?: string | null;
  avatarUrl?: string | null;
  bio?: string | null;
}

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 5000;

interface PendingOAuthState {
  provider: VideoOAuthProvider;
  nonceHash: string;
  codeVerifier?: string;
  expiresAt: number;
}

interface OAuthSessionEntry {
  provider: VideoOAuthProvider;
  accessToken: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __omniVideoOAuthStates?: Map<string, PendingOAuthState>;
  __omniVideoOAuthSessions?: Map<string, OAuthSessionEntry>;
};

const pendingStates = (globalStore.__omniVideoOAuthStates ??= new Map());
const sessions = (globalStore.__omniVideoOAuthSessions ??= new Map());

export const OAUTH_STATE_COOKIE_NAME = 'oauth_state_nonce';
export const OAUTH_SESSION_COOKIE_PREFIX = 'omni_media_oauth_';

export function sessionCookieName(provider: VideoOAuthProvider): string {
  return `${OAUTH_SESSION_COOKIE_PREFIX}${provider}`;
}

export function getAppUrl(headers?: IncomingHttpHeaders): string {
  const configured = process.env['APP_URL']?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  const protoRaw = headers?.['x-forwarded-proto'];
  const hostRaw = headers?.['x-forwarded-host'] ?? headers?.['host'];
  const proto = Array.isArray(protoRaw) ? protoRaw[0] : protoRaw?.split(',')[0]?.trim();
  const host = Array.isArray(hostRaw) ? hostRaw[0] : hostRaw?.split(',')[0]?.trim();
  if (host) {
    const scheme = proto === 'https' || proto === 'http' ? proto : host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https';
    return `${scheme}://${host}`.replace(/\/+$/, '');
  }
  return 'http://localhost:3000';
}

export function getExpectedOrigin(headers?: IncomingHttpHeaders): string {
  return new URL(getAppUrl(headers)).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined, headers?: IncomingHttpHeaders): boolean {
  return Boolean(originHeader && originHeader === getExpectedOrigin(headers));
}

export function getRedirectUri(headers?: IncomingHttpHeaders): string {
  return `${getAppUrl(headers)}/auth/callback`;
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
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

export function serializeCookie(
  name: string,
  value: string,
  opts: { path?: string; maxAge?: number; httpOnly?: boolean; secure?: boolean; sameSite?: 'None' | 'Lax' | 'Strict' },
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${opts.path ?? '/'}`);
  if (typeof opts.maxAge === 'number') parts.push(`Max-Age=${Math.max(0, Math.floor(opts.maxAge))}`);
  if (opts.httpOnly) parts.push('HttpOnly');
  if (opts.secure) parts.push('Secure');
  if (opts.sameSite) parts.push(`SameSite=${opts.sameSite}`);
  return parts.join('; ');
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function sha256Base64Url(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('base64url');
}

export function providerConfigured(provider: VideoOAuthProvider): boolean {
  switch (provider) {
    case 'youtube':
      return Boolean(process.env['YOUTUBE_CLIENT_ID']?.trim() && process.env['YOUTUBE_CLIENT_SECRET']?.trim());
    case 'tiktok':
      return Boolean(process.env['TIKTOK_CLIENT_KEY']?.trim() && process.env['TIKTOK_CLIENT_SECRET']?.trim());
    case 'instagram':
      return Boolean(process.env['INSTAGRAM_CLIENT_ID']?.trim() && process.env['INSTAGRAM_CLIENT_SECRET']?.trim());
    case 'facebook':
      return Boolean(process.env['FACEBOOK_CLIENT_ID']?.trim() && process.env['FACEBOOK_CLIENT_SECRET']?.trim());
    case 'linkedin':
      return Boolean(process.env['LINKEDIN_CLIENT_ID']?.trim() && process.env['LINKEDIN_CLIENT_SECRET']?.trim());
  }
}

export function createOAuthAuthorization(provider: VideoOAuthProvider, headers?: IncomingHttpHeaders): {
  url: string;
  nonce: string;
} {
  const now = Date.now();
  for (const [k, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  pendingStates.set(state, {
    provider,
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS,
  });

  const redirectUri = getRedirectUri(headers);
  if (provider === 'youtube') {
    const clientId = process.env['YOUTUBE_CLIENT_ID']?.trim() || '';
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/youtube.readonly',
      access_type: 'online',
      include_granted_scopes: 'true',
      prompt: 'consent',
      state,
    });
    return { url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`, nonce };
  }

  if (provider === 'instagram') {
    const clientId = process.env['INSTAGRAM_CLIENT_ID']?.trim() || '';
    const params = new URLSearchParams({
      enable_fb_login: '0',
      force_authentication: '1',
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'instagram_business_basic',
      state,
    });
    return { url: `https://www.instagram.com/oauth/authorize?${params.toString()}`, nonce };
  }

  if (provider === 'facebook') {
    const clientId = process.env['FACEBOOK_CLIENT_ID']?.trim() || '';
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'public_profile,pages_show_list,pages_read_engagement',
      state,
    });
    return { url: `https://www.facebook.com/v20.0/dialog/oauth?${params.toString()}`, nonce };
  }

  if (provider === 'linkedin') {
    const clientId = process.env['LINKEDIN_CLIENT_ID']?.trim() || '';
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
      scope: 'openid profile email',
    });
    return { url: `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`, nonce };
  }

  const clientKey = process.env['TIKTOK_CLIENT_KEY']?.trim() || '';
  const params = new URLSearchParams({
    client_key: clientKey,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'user.info.basic,video.list',
    state,
    code_challenge: sha256Base64Url(codeVerifier),
    code_challenge_method: 'S256',
  });
  return { url: `https://www.tiktok.com/v2/auth/authorize/?${params.toString()}`, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): PendingOAuthState | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return null;
  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    return null;
  }
  return entry;
}

export async function exchangeOAuthCode(input: {
  provider: VideoOAuthProvider;
  code: string;
  codeVerifier?: string;
  headers?: IncomingHttpHeaders;
}): Promise<string> {
  const redirectUri = getRedirectUri(input.headers);
  if (input.provider === 'youtube') {
    const resp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: process.env['YOUTUBE_CLIENT_ID']?.trim() || '',
        client_secret: process.env['YOUTUBE_CLIENT_SECRET']?.trim() || '',
        code: input.code,
        redirect_uri: redirectUri,
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as { access_token?: string; error?: string };
    if (!resp.ok || !data.access_token) throw new Error(data.error || 'YouTube token exchange failed');
    return data.access_token;
  }

  if (input.provider === 'instagram') {
    const resp = await fetch('https://api.instagram.com/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env['INSTAGRAM_CLIENT_ID']?.trim() || '',
        client_secret: process.env['INSTAGRAM_CLIENT_SECRET']?.trim() || '',
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        code: input.code,
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as { access_token?: string; error_message?: string; error?: string };
    if (!resp.ok || !data.access_token) throw new Error(data.error_message || data.error || 'Instagram token exchange failed');
    return data.access_token;
  }

  if (input.provider === 'facebook') {
    const params = new URLSearchParams({
      client_id: process.env['FACEBOOK_CLIENT_ID']?.trim() || '',
      client_secret: process.env['FACEBOOK_CLIENT_SECRET']?.trim() || '',
      redirect_uri: redirectUri,
      code: input.code,
    });
    const resp = await fetch(`https://graph.facebook.com/v20.0/oauth/access_token?${params.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    const data = (await resp.json().catch(() => ({}))) as { access_token?: string; error?: { message?: string } };
    if (!resp.ok || !data.access_token) throw new Error(data.error?.message || 'Facebook token exchange failed');
    return data.access_token;
  }

  if (input.provider === 'linkedin') {
    const resp = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: input.code,
        redirect_uri: redirectUri,
        client_id: process.env['LINKEDIN_CLIENT_ID']?.trim() || '',
        client_secret: process.env['LINKEDIN_CLIENT_SECRET']?.trim() || '',
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as { access_token?: string; error_description?: string; error?: string };
    if (!resp.ok || !data.access_token) throw new Error(data.error_description || data.error || 'LinkedIn token exchange failed');
    return data.access_token;
  }

  const resp = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_key: process.env['TIKTOK_CLIENT_KEY']?.trim() || '',
      client_secret: process.env['TIKTOK_CLIENT_SECRET']?.trim() || '',
      code: input.code,
      redirect_uri: redirectUri,
      code_verifier: input.codeVerifier ?? '',
    }),
  });
  const data = (await resp.json().catch(() => ({}))) as { access_token?: string; error?: string; error_description?: string };
  if (!resp.ok || !data.access_token) throw new Error(data.error_description || data.error || 'TikTok token exchange failed');
  return data.access_token;
}

export function saveOAuthSession(provider: VideoOAuthProvider, accessToken: string): string {
  const now = Date.now();
  for (const [k, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(k);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (!oldest) break;
    sessions.delete(oldest);
  }
  const sid = crypto.randomBytes(32).toString('hex');
  sessions.set(sid, { provider, accessToken, expiresAt: now + SESSION_TTL_MS });
  return sid;
}

export function getOAuthSessionToken(sid: string | undefined, provider: VideoOAuthProvider): string | null {
  if (!sid) return null;
  const entry = sessions.get(sid);
  if (!entry || entry.provider !== provider) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sid);
    return null;
  }
  return entry.accessToken;
}

export function deleteOAuthSession(sid: string | undefined): void {
  if (sid) sessions.delete(sid);
}

export function renderOAuthCallbackHtml(
  success: boolean,
  provider?: VideoOAuthProvider,
  errorMessage?: string,
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider: provider ?? null }
    : { type: 'OAUTH_AUTH_ERROR', provider: provider ?? null, error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Connexion réussie. Cette fenêtre va se fermer automatiquement.'
    : 'Connexion non aboutie. Vous pouvez fermer cette fenêtre et réessayer.';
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

export async function listConnectedProviderData(
  provider: VideoOAuthProvider,
  accessToken: string,
): Promise<{ items: ImportedVideoCandidate[]; profile: ImportedAccountProfile | null }> {
  if (provider === 'youtube') {
    const chResp = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails&mine=true', {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });
    const chData = (await chResp.json().catch(() => ({}))) as {
      items?: Array<{
        id?: string;
        snippet?: {
          title?: string;
          description?: string;
          customUrl?: string;
          thumbnails?: { high?: { url?: string }; medium?: { url?: string }; default?: { url?: string } };
        };
        contentDetails?: { relatedPlaylists?: { uploads?: string } };
      }>;
    };
    const ch = chData.items?.[0];
    const custom = ch?.snippet?.customUrl?.trim();
    const profileUrl = custom
      ? sanitizeExternalUrl(`https://www.youtube.com/${custom.startsWith('@') ? custom : `@${custom}`}`)
      : ch?.id
        ? sanitizeExternalUrl(`https://www.youtube.com/channel/${ch.id}`)
        : null;
    const profile: ImportedAccountProfile | null = ch
      ? {
          provider: 'youtube',
          displayName: ch.snippet?.title ?? null,
          username: custom ?? null,
          profileUrl,
          avatarUrl: sanitizeExternalUrl(
            ch.snippet?.thumbnails?.high?.url ?? ch.snippet?.thumbnails?.medium?.url ?? ch.snippet?.thumbnails?.default?.url,
          ),
          bio: ch.snippet?.description?.trim().slice(0, 600) || null,
        }
      : null;

    const uploadsId = ch?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploadsId) return { items: [], profile };
    const plResp = await fetch(`https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=15&playlistId=${encodeURIComponent(uploadsId)}`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });
    const plData = (await plResp.json().catch(() => ({}))) as {
      items?: Array<{
        snippet?: {
          title?: string;
          publishedAt?: string;
          resourceId?: { videoId?: string };
          thumbnails?: { medium?: { url?: string }; default?: { url?: string } };
        };
      }>;
    };
    const items = (plData.items ?? [])
      .map((item): ImportedVideoCandidate | null => {
        const videoId = item.snippet?.resourceId?.videoId;
        if (!videoId) return null;
        return {
          id: videoId,
          provider: 'youtube',
          kind: 'video_embed',
          title: item.snippet?.title || `Vidéo YouTube ${videoId}`,
          url: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
          thumbnailUrl: item.snippet?.thumbnails?.medium?.url ?? item.snippet?.thumbnails?.default?.url ?? null,
          publishedAt: item.snippet?.publishedAt ?? null,
        };
      })
      .filter((item): item is ImportedVideoCandidate => item !== null);
    return { items, profile };
  }

  if (provider === 'instagram') {
    const meResp = await fetch(
      `https://graph.instagram.com/me?fields=user_id,username,name,profile_picture_url,biography&access_token=${encodeURIComponent(accessToken)}`,
      { headers: { Accept: 'application/json' } },
    );
    const meData = (await meResp.json().catch(() => ({}))) as {
      user_id?: string;
      id?: string;
      username?: string;
      name?: string;
      profile_picture_url?: string;
      biography?: string;
    };
    const igUser = meData.username?.trim();
    const profile: ImportedAccountProfile | null = igUser || meData.name || meData.user_id || meData.id
      ? {
          provider: 'instagram',
          displayName: meData.name ?? igUser ?? null,
          username: igUser ?? null,
          profileUrl: igUser ? sanitizeExternalUrl(`https://www.instagram.com/${encodeURIComponent(igUser)}/`) : null,
          avatarUrl: sanitizeExternalUrl(meData.profile_picture_url),
          bio: meData.biography?.trim().slice(0, 600) || null,
        }
      : null;

    const mediaResp = await fetch(
      `https://graph.instagram.com/me/media?fields=id,caption,media_type,media_url,thumbnail_url,permalink,timestamp&limit=15&access_token=${encodeURIComponent(accessToken)}`,
      { headers: { Accept: 'application/json' } },
    );
    const mediaData = (await mediaResp.json().catch(() => ({}))) as {
      data?: Array<{
        id?: string;
        caption?: string;
        media_type?: string;
        media_url?: string;
        thumbnail_url?: string;
        permalink?: string;
        timestamp?: string;
      }>;
    };
    const items = (mediaData.data ?? [])
      .map((m): ImportedVideoCandidate | null => {
        if (!m.id) return null;
        const isVideo = m.media_type === 'VIDEO' || m.media_type === 'REELS';
        const permalink = sanitizeExternalUrl(m.permalink);
        const mediaUrl = sanitizeExternalUrl(m.media_url);
        const thumbUrl = sanitizeExternalUrl(m.thumbnail_url) ?? mediaUrl;
        if (isVideo && permalink && parseVideoEmbed(permalink)) {
          return {
            id: m.id,
            provider: 'instagram',
            kind: 'video_embed',
            title: m.caption?.trim().slice(0, 100) || `Vidéo Instagram ${m.id}`,
            url: permalink,
            thumbnailUrl: thumbUrl,
            publishedAt: m.timestamp ?? null,
          };
        }
        if (mediaUrl) {
          return {
            id: m.id,
            provider: 'instagram',
            kind: 'image',
            title: m.caption?.trim().slice(0, 100) || `Publication Instagram ${m.id}`,
            url: mediaUrl,
            thumbnailUrl: mediaUrl,
            publishedAt: m.timestamp ?? null,
          };
        }
        return null;
      })
      .filter((item): item is ImportedVideoCandidate => item !== null);
    return { items, profile };
  }

  if (provider === 'facebook') {
    const meResp = await fetch(
      `https://graph.facebook.com/v20.0/me?fields=id,name,link,picture.type(large)&access_token=${encodeURIComponent(accessToken)}`,
      { headers: { Accept: 'application/json' } },
    );
    const meData = (await meResp.json().catch(() => ({}))) as {
      id?: string;
      name?: string;
      link?: string;
      picture?: { data?: { url?: string } };
    };

    const pagesResp = await fetch(
      `https://graph.facebook.com/v20.0/me/accounts?fields=id,name,link,about,picture{url},access_token&limit=5&access_token=${encodeURIComponent(accessToken)}`,
      { headers: { Accept: 'application/json' } },
    );
    const pagesData = (await pagesResp.json().catch(() => ({}))) as {
      data?: Array<{
        id?: string;
        name?: string;
        link?: string;
        about?: string;
        picture?: { data?: { url?: string } };
        access_token?: string;
      }>;
    };
    const firstPage = pagesData.data?.[0];
    const targetId = firstPage?.id ?? 'me';
    const targetToken = firstPage?.access_token ?? accessToken;

    const profile: ImportedAccountProfile | null = firstPage
      ? {
          provider: 'facebook',
          displayName: firstPage.name ?? meData.name ?? null,
          profileUrl: sanitizeExternalUrl(firstPage.link) ?? (firstPage.id ? `https://www.facebook.com/${firstPage.id}` : sanitizeExternalUrl(meData.link)),
          avatarUrl: sanitizeExternalUrl(firstPage.picture?.data?.url) ?? sanitizeExternalUrl(meData.picture?.data?.url),
          bio: firstPage.about?.trim().slice(0, 600) || null,
        }
      : meData.name || meData.id
        ? {
            provider: 'facebook',
            displayName: meData.name ?? null,
            profileUrl: sanitizeExternalUrl(meData.link),
            avatarUrl: sanitizeExternalUrl(meData.picture?.data?.url),
            bio: null,
          }
        : null;

    const [vidResp, photoResp] = await Promise.all([
      fetch(
        `https://graph.facebook.com/v20.0/${encodeURIComponent(targetId)}/videos?fields=id,title,description,permalink_url,picture,created_time&limit=10&access_token=${encodeURIComponent(targetToken)}`,
        { headers: { Accept: 'application/json' } },
      ),
      fetch(
        `https://graph.facebook.com/v20.0/${encodeURIComponent(targetId)}/photos?type=uploaded&fields=id,name,images,created_time&limit=10&access_token=${encodeURIComponent(targetToken)}`,
        { headers: { Accept: 'application/json' } },
      ),
    ]);
    const vidData = (await vidResp.json().catch(() => ({}))) as {
      data?: Array<{
        id?: string;
        title?: string;
        description?: string;
        permalink_url?: string;
        picture?: string;
        created_time?: string;
      }>;
    };
    const photoData = (await photoResp.json().catch(() => ({}))) as {
      data?: Array<{
        id?: string;
        name?: string;
        images?: Array<{ source?: string }>;
        created_time?: string;
      }>;
    };

    const items: ImportedVideoCandidate[] = [];
    for (const v of vidData.data ?? []) {
      if (!v.id) continue;
      const rawPermalink = v.permalink_url?.startsWith('/')
        ? `https://www.facebook.com${v.permalink_url}`
        : v.permalink_url || `https://www.facebook.com/watch/?v=${encodeURIComponent(v.id)}`;
      const safeUrl = sanitizeExternalUrl(rawPermalink);
      if (!safeUrl) continue;
      items.push({
        id: `fb-v-${v.id}`,
        provider: 'facebook',
        kind: 'video_embed',
        title: (v.title || v.description || `Vidéo Facebook ${v.id}`).slice(0, 100),
        url: safeUrl,
        thumbnailUrl: sanitizeExternalUrl(v.picture),
        publishedAt: v.created_time ?? null,
      });
    }
    for (const ph of photoData.data ?? []) {
      if (!ph.id) continue;
      const imgUrl = sanitizeExternalUrl(ph.images?.[0]?.source);
      if (!imgUrl) continue;
      items.push({
        id: `fb-p-${ph.id}`,
        provider: 'facebook',
        kind: 'image',
        title: (ph.name || `Photo Facebook ${ph.id}`).slice(0, 100),
        url: imgUrl,
        thumbnailUrl: imgUrl,
        publishedAt: ph.created_time ?? null,
      });
    }
    return { items, profile };
  }

  if (provider === 'linkedin') {
    const userResp = await fetch('https://api.linkedin.com/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });
    const userData = (await userResp.json().catch(() => ({}))) as {
      sub?: string;
      name?: string;
      given_name?: string;
      family_name?: string;
      picture?: string;
    };
    const avatarUrl = sanitizeExternalUrl(userData.picture);
    const displayName = userData.name || [userData.given_name, userData.family_name].filter(Boolean).join(' ') || null;
    const profile: ImportedAccountProfile | null = displayName || avatarUrl || userData.sub
      ? {
          provider: 'linkedin',
          displayName,
          avatarUrl,
          profileUrl: null,
          bio: null,
        }
      : null;
    const items: ImportedVideoCandidate[] = avatarUrl
      ? [{
          id: `li-avatar-${userData.sub ?? 'me'}`,
          provider: 'linkedin',
          kind: 'image',
          title: displayName ? `Photo LinkedIn · ${displayName}` : 'Photo de profil LinkedIn',
          url: avatarUrl,
          thumbnailUrl: avatarUrl,
          publishedAt: null,
        }]
      : [];
    return { items, profile };
  }

  const [tkResp, userResp] = await Promise.all([
    fetch('https://open.tiktokapis.com/v2/video/list/?fields=id,title,cover_image_url,share_url,create_time', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ max_count: 15 }),
    }),
    fetch('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url,bio_description,profile_deep_link', {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    }),
  ]);
  const tkData = (await tkResp.json().catch(() => ({}))) as {
    data?: {
      videos?: Array<{
        id?: string;
        title?: string;
        cover_image_url?: string;
        share_url?: string;
        create_time?: number;
      }>;
    };
  };
  const tkUser = (await userResp.json().catch(() => ({}))) as {
    data?: {
      user?: {
        display_name?: string;
        avatar_url?: string;
        bio_description?: string;
        profile_deep_link?: string;
      };
    };
  };
  const uInfo = tkUser.data?.user;
  const profile: ImportedAccountProfile | null = uInfo
    ? {
        provider: 'tiktok',
        displayName: uInfo.display_name ?? null,
        profileUrl: sanitizeExternalUrl(uInfo.profile_deep_link),
        avatarUrl: sanitizeExternalUrl(uInfo.avatar_url),
        bio: uInfo.bio_description?.trim().slice(0, 600) || null,
      }
    : null;
  const items = (tkData.data?.videos ?? [])
    .map((v): ImportedVideoCandidate | null => {
      const shareUrl = v.share_url ? sanitizeExternalUrl(v.share_url) : null;
      if (!v.id || !shareUrl) return null;
      return {
        id: v.id,
        provider: 'tiktok',
        kind: 'video_embed',
        title: v.title || `Vidéo TikTok ${v.id}`,
        url: shareUrl,
        thumbnailUrl: v.cover_image_url ? sanitizeExternalUrl(v.cover_image_url) : null,
        publishedAt: typeof v.create_time === 'number' ? new Date(v.create_time * 1000).toISOString() : null,
      };
    })
    .filter((item): item is ImportedVideoCandidate => item !== null);
  return { items, profile };
}

export async function listConnectedProviderVideos(provider: VideoOAuthProvider, accessToken: string): Promise<ImportedVideoCandidate[]> {
  const { items } = await listConnectedProviderData(provider, accessToken);
  return items;
}

function extractXmlTag(block: string, tag: string): string | null {
  const match = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return match ? match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() : null;
}

export async function importVideosFromPublicLink(rawUrl: string): Promise<ImportedVideoCandidate[]> {
  const safe = sanitizeExternalUrl(rawUrl);
  if (!safe) throw new Error('Adresse https:// invalide.');
  const u = new URL(safe);
  const host = u.hostname.toLowerCase();

  // YouTube playlist or channel
  if (host.includes('youtube.com') || host.includes('youtu.be')) {
    const playlistId = u.searchParams.get('list');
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
      // Discover canonical channelId cleanly from the public YouTube handle page HTML
      const pageRes = await fetch(`https://www.youtube.com/${encodeURIComponent(handleMatch[1])}`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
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
    // Single YouTube video oEmbed fallback
    const oembed = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(safe)}`);
    if (oembed.ok) {
      const meta = (await oembed.json().catch(() => ({}))) as { title?: string; thumbnail_url?: string };
      return [{
        id: u.searchParams.get('v') || u.pathname.split('/').pop() || 'yt',
        provider: 'youtube',
        kind: 'video_embed',
        title: meta.title || 'Vidéo YouTube',
        url: safe,
        thumbnailUrl: meta.thumbnail_url ? sanitizeExternalUrl(meta.thumbnail_url) : null,
        publishedAt: null,
      }];
    }
  }

  // TikTok single video or creator oEmbed metadata
  if (host.includes('tiktok.com')) {
    const oembed = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(safe)}`);
    if (oembed.ok) {
      const meta = (await oembed.json().catch(() => ({}))) as { title?: string; thumbnail_url?: string; author_name?: string };
      return [{
        id: u.pathname.split('/').filter(Boolean).pop() || 'tt',
        provider: 'tiktok',
        kind: 'video_embed',
        title: meta.title || (meta.author_name ? `Vidéo de ${meta.author_name}` : 'Vidéo TikTok'),
        url: safe,
        thumbnailUrl: meta.thumbnail_url ? sanitizeExternalUrl(meta.thumbnail_url) : null,
        publishedAt: null,
      }];
    }
    throw new Error('Pour importer plusieurs vidéos d’un profil TikTok, connectez votre compte TikTok (mode 1) ou collez le lien direct d’une vidéo TikTok.');
  }

  // Instagram Reel / Post link
  if (host.includes('instagram.com')) {
    const parsed = parseVideoEmbed(safe);
    if (parsed && parsed.provider === 'instagram') {
      return [{
        id: u.pathname.split('/').filter(Boolean).pop() || 'ig',
        provider: 'instagram',
        kind: 'video_embed',
        title: 'Publication / Reel Instagram',
        url: parsed.canonicalUrl,
        thumbnailUrl: null,
        publishedAt: null,
      }];
    }
    throw new Error('Connectez votre compte Instagram (mode 1) pour importer tout votre flux, ou collez le lien direct d’un Reel / post (/reel/... ou /p/...).');
  }

  // Facebook video / reel link
  if (host.includes('facebook.com') || host.includes('fb.watch')) {
    const parsed = parseVideoEmbed(safe);
    if (parsed && parsed.provider === 'facebook') {
      return [{
        id: u.pathname.split('/').filter(Boolean).pop() || u.searchParams.get('v') || 'fb',
        provider: 'facebook',
        kind: 'video_embed',
        title: 'Vidéo / Reel Facebook',
        url: parsed.canonicalUrl,
        thumbnailUrl: null,
        publishedAt: null,
      }];
    }
    throw new Error('Connectez votre page Facebook (mode 1) pour importer vos photos et vidéos, ou collez le lien direct d’une vidéo / Reel Facebook.');
  }

  // LinkedIn post link
  if (host.includes('linkedin.com')) {
    const parsed = parseVideoEmbed(safe);
    if (parsed && parsed.provider === 'linkedin') {
      return [{
        id: u.pathname.split('/').filter(Boolean).pop() || 'li',
        provider: 'linkedin',
        kind: 'video_embed',
        title: 'Publication LinkedIn',
        url: parsed.canonicalUrl,
        thumbnailUrl: null,
        publishedAt: null,
      }];
    }
    throw new Error('Collez le lien direct d’une publication LinkedIn contenant son identifiant de post (/posts/... ou urn:li:...).');
  }

  throw new Error('Lien non reconnu comme chaîne/playlist YouTube ou publication TikTok, Instagram, Facebook ou LinkedIn.');
}

function parseYoutubeFeedXml(xml: string): ImportedVideoCandidate[] {
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/gi) ?? [];
  const items: ImportedVideoCandidate[] = [];
  for (const entry of entries.slice(0, 15)) {
    const vid = extractXmlTag(entry, 'yt:videoId');
    const title = extractXmlTag(entry, 'title') ?? 'Vidéo YouTube';
    const published = extractXmlTag(entry, 'published');
    const thumbMatch = entry.match(/<media:thumbnail[^>]+url=["']([^"']+)["']/i);
    if (!vid) continue;
    items.push({
      id: vid,
      provider: 'youtube',
      title: decodeHtmlEntities(title),
      url: `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`,
      thumbnailUrl: thumbMatch ? sanitizeExternalUrl(thumbMatch[1]) : null,
      publishedAt: published,
    });
  }
  return items;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}
