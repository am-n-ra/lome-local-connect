import { afterEach, describe, expect, it } from 'vitest';
import {
  consumeOAuthState,
  createOAuthAuthorization,
  parseVideoOAuthProvider,
  providerConfigured,
  renderOAuthCallbackHtml,
  VIDEO_OAUTH_PROVIDERS,
} from './oauth-media';

describe('oauth-media — 5 social OAuth providers & state guardrails', () => {
  const envBackup = { ...process.env };

  afterEach(() => {
    process.env = { ...envBackup };
  });

  it('validates all 5 supported providers and rejects unknown ones', () => {
    expect(VIDEO_OAUTH_PROVIDERS).toEqual(['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin']);
    for (const p of VIDEO_OAUTH_PROVIDERS) {
      expect(parseVideoOAuthProvider(p)).toBe(p);
    }
    expect(parseVideoOAuthProvider('unknown')).toBeNull();
    expect(parseVideoOAuthProvider(null)).toBeNull();
  });

  it('detects configuration for Instagram, Facebook, and LinkedIn cleanly', () => {
    process.env['INSTAGRAM_CLIENT_ID'] = 'ig-id';
    process.env['INSTAGRAM_CLIENT_SECRET'] = 'ig-sec';
    process.env['FACEBOOK_CLIENT_ID'] = 'fb-id';
    process.env['FACEBOOK_CLIENT_SECRET'] = 'fb-sec';
    process.env['LINKEDIN_CLIENT_ID'] = 'li-id';
    process.env['LINKEDIN_CLIENT_SECRET'] = 'li-sec';

    expect(providerConfigured('instagram')).toBe(true);
    expect(providerConfigured('facebook')).toBe(true);
    expect(providerConfigured('linkedin')).toBe(true);
  });

  it('generates valid authorization URLs and verifies single-use CSRF state', () => {
    process.env['APP_URL'] = 'https://app.example.test';
    process.env['INSTAGRAM_CLIENT_ID'] = 'ig-id';
    process.env['FACEBOOK_CLIENT_ID'] = 'fb-id';
    process.env['LINKEDIN_CLIENT_ID'] = 'li-id';

    const ig = createOAuthAuthorization('instagram');
    expect(ig.url).toContain('https://www.instagram.com/oauth/authorize?');
    expect(ig.url).toContain(encodeURIComponent('https://app.example.test/auth/callback'));
    const igState = new URL(ig.url).searchParams.get('state') || undefined;
    expect(consumeOAuthState(igState, 'wrong-nonce')).toBeNull();
    expect(consumeOAuthState(igState, ig.nonce)).toBeNull();

    const fb = createOAuthAuthorization('facebook');
    expect(fb.url).toContain('https://www.facebook.com/v20.0/dialog/oauth?');
    const fbState = new URL(fb.url).searchParams.get('state') || undefined;
    expect(consumeOAuthState(fbState, fb.nonce)?.provider).toBe('facebook');

    const li = createOAuthAuthorization('linkedin');
    expect(li.url).toContain('https://www.linkedin.com/oauth/v2/authorization?');
    expect(li.url).toContain('scope=openid+profile+email');
    const liState = new URL(li.url).searchParams.get('state') || undefined;
    expect(consumeOAuthState(liState, li.nonce)?.provider).toBe('linkedin');
  });

  it('emits matching OAUTH_AUTH_SUCCESS / OAUTH_AUTH_ERROR postMessage payloads', () => {
    const okHtml = renderOAuthCallbackHtml(true, 'instagram');
    expect(okHtml).toContain('OAUTH_AUTH_SUCCESS');
    expect(okHtml).toContain('"provider":"instagram"');

    const errHtml = renderOAuthCallbackHtml(false, 'linkedin', 'Denied');
    expect(errHtml).toContain('OAUTH_AUTH_ERROR');
    expect(errHtml).toContain('"provider":"linkedin"');
  });
});
