import { describe, expect, it } from 'vitest';
import {
  defaultOpeningHours,
  formatOpeningHoursSummary,
  normalizeEntityArchetype,
  normalizeEntityMedia,
  normalizeOpeningHours,
  normalizeSocialLinks,
  parseVideoEmbed,
  sanitizeExternalUrl,
} from './entity-media';

describe('entity-media — digital identity & safe embed guardrails', () => {
  it('accepts only strict https: URLs and rejects unsafe schemes', () => {
    expect(sanitizeExternalUrl('https://example.com/photo.jpg')).toBe('https://example.com/photo.jpg');
    expect(sanitizeExternalUrl('http://example.com/photo.jpg')).toBeNull();
    expect(sanitizeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeExternalUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizeExternalUrl('')).toBeNull();
  });

  it('parses allowlisted video providers into safe embed URLs and rejects unknown hosts', () => {
    const yt = parseVideoEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(yt).toMatchObject({
      provider: 'youtube',
      embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    });

    const ytShort = parseVideoEmbed('https://youtu.be/dQw4w9WgXcQ');
    expect(ytShort?.provider).toBe('youtube');

    const vimeo = parseVideoEmbed('https://vimeo.com/123456789');
    expect(vimeo).toMatchObject({
      provider: 'vimeo',
      embedUrl: 'https://player.vimeo.com/video/123456789',
    });

    const tt = parseVideoEmbed('https://www.tiktok.com/@omni/video/7123456789012345678');
    expect(tt).toMatchObject({
      provider: 'tiktok',
      embedUrl: 'https://www.tiktok.com/embed/v2/7123456789012345678',
    });

    const ig = parseVideoEmbed('https://www.instagram.com/reel/AbCdEf12345/');
    expect(ig).toMatchObject({
      provider: 'instagram',
      embedUrl: 'https://www.instagram.com/reel/AbCdEf12345/embed',
    });

    const fb = parseVideoEmbed('https://www.facebook.com/watch/?v=1234567890123');
    expect(fb).toMatchObject({
      provider: 'facebook',
      embedUrl: 'https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Fwatch%2F%3Fv%3D1234567890123&show_text=false',
    });

    const li = parseVideoEmbed('https://www.linkedin.com/feed/update/urn:li:activity:7123456789012345678/');
    expect(li).toMatchObject({
      provider: 'linkedin',
      embedUrl: 'https://www.linkedin.com/embed/feed/update/urn:li:activity:7123456789012345678',
    });

    expect(parseVideoEmbed('https://evil.example/embed/video')).toBeNull();
    expect(parseVideoEmbed('javascript:alert(1)')).toBeNull();
  });

  it('normalizes entity media galleries and strips invalid entries', () => {
    const media = normalizeEntityMedia([
      { kind: 'image', url: 'https://cdn.example.com/a.webp', caption: 'Boutique' },
      { kind: 'image', url: 'javascript:alert(1)' },
      { kind: 'video_embed', url: 'https://youtu.be/dQw4w9WgXcQ', caption: 'Visite' },
      { kind: 'video_embed', url: 'https://unknown.host/v/123' },
    ]);
    expect(media).toHaveLength(2);
    expect(media[0]?.kind).toBe('image');
    expect(media[1]).toMatchObject({ kind: 'video_embed', provider: 'youtube', caption: 'Visite' });
  });

  it('normalizes social links and opening hours safely', () => {
    const links = normalizeSocialLinks({
      website: 'https://monshop.tg',
      instagram: 'http://insecure.example',
      facebook: 'https://facebook.com/monshop',
      linkedin: 'https://www.linkedin.com/company/monshop',
    });
    expect(links).toEqual({
      website: 'https://monshop.tg/',
      facebook: 'https://facebook.com/monshop',
      linkedin: 'https://www.linkedin.com/company/monshop',
    });

    const base = defaultOpeningHours();
    const hours = normalizeOpeningHours({ ...base, note: 'Ouvert le 24 déc.' });
    expect(hours?.mode).toBe('weekly');
    expect(formatOpeningHoursSummary(hours)).toContain('j / 7');
    expect(formatOpeningHoursSummary({ ...base, mode: 'always_open' })).toBe('Ouvert 24 h / 24 · 7 j / 7');
    expect(formatOpeningHoursSummary({ ...base, mode: 'by_appointment' })).toBe('Sur rendez-vous');
  });

  it('validates universal entity archetypes', () => {
    expect(normalizeEntityArchetype('entreprise')).toBe('entreprise');
    expect(normalizeEntityArchetype('informel')).toBe('informel');
    expect(normalizeEntityArchetype('independant')).toBe('independant');
    expect(normalizeEntityArchetype('particulier')).toBe('particulier');
    expect(normalizeEntityArchetype('invalid')).toBeNull();
  });
});
