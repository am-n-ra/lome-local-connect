/**
 * Shared pure helpers for an entity's digital identity:
 * - Archetype (entreprise, informel, independant, particulier)
 * - Opening hours (WhatsApp Business style: always open, by appointment, weekly)
 * - Safe external media & video embed allowlist (https: only, zero raw HTML)
 * - Social links normalization
 *
 * Pure: no DB, no I/O, no React. Safe for both server and client bundles.
 */

export type EntityArchetype = 'entreprise' | 'informel' | 'independant' | 'particulier';

export const ENTITY_ARCHETYPES: readonly EntityArchetype[] = [
  'entreprise',
  'informel',
  'independant',
  'particulier',
];

export const ENTITY_ARCHETYPE_LABEL: Record<EntityArchetype, string> = {
  entreprise: 'Entreprise déclarée',
  informel: 'Commerce / activité locale',
  independant: 'Indépendant / prestataire',
  particulier: 'Particulier',
};

export type WeekdayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export const WEEKDAY_ORDER: readonly WeekdayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export const WEEKDAY_LABEL: Record<WeekdayKey, string> = {
  mon: 'Lun',
  tue: 'Mar',
  wed: 'Mer',
  thu: 'Jeu',
  fri: 'Ven',
  sat: 'Sam',
  sun: 'Dim',
};

export interface DaySchedule {
  open: boolean;
  start: string;
  end: string;
}

export interface OpeningHoursConfig {
  mode: 'always_open' | 'by_appointment' | 'weekly';
  days: Record<WeekdayKey, DaySchedule>;
  note?: string | null;
}

export type VideoEmbedProvider = 'youtube' | 'vimeo' | 'tiktok' | 'instagram' | 'facebook' | 'linkedin';

export interface EntityMediaItem {
  kind: 'image' | 'video_embed';
  url: string;
  provider?: VideoEmbedProvider;
  embedUrl?: string;
  caption?: string | null;
  alt?: string | null;
}

export interface SocialLinks {
  website?: string | null;
  instagram?: string | null;
  facebook?: string | null;
  tiktok?: string | null;
  youtube?: string | null;
  linkedin?: string | null;
}

export function defaultOpeningHours(): OpeningHoursConfig {
  return {
    mode: 'weekly',
    days: {
      mon: { open: true, start: '08:00', end: '18:00' },
      tue: { open: true, start: '08:00', end: '18:00' },
      wed: { open: true, start: '08:00', end: '18:00' },
      thu: { open: true, start: '08:00', end: '18:00' },
      fri: { open: true, start: '08:00', end: '18:00' },
      sat: { open: true, start: '09:00', end: '16:00' },
      sun: { open: false, start: '09:00', end: '13:00' },
    },
    note: null,
  };
}

/**
 * Accepts only well-formed https: URLs (rejects javascript:, data:, http:, etc.).
 * Returns trimmed normalized URL or null.
 */
export function sanitizeExternalUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (!parsed.hostname || parsed.hostname.includes(' ')) return null;
  return parsed.toString();
}

export function parseVideoEmbed(rawUrl: unknown): { provider: VideoEmbedProvider; embedUrl: string; canonicalUrl: string } | null {
  const canonicalUrl = sanitizeExternalUrl(rawUrl);
  if (!canonicalUrl) return null;
  let parsed: URL;
  try {
    parsed = new URL(canonicalUrl);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  const path = parsed.pathname;

  // YouTube
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const watchId = parsed.searchParams.get('v');
    if (watchId && /^[a-zA-Z0-9_-]{6,20}$/.test(watchId)) {
      return {
        provider: 'youtube',
        embedUrl: `https://www.youtube-nocookie.com/embed/${watchId}`,
        canonicalUrl,
      };
    }
    const shortsMatch = path.match(/^\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{6,20})/);
    if (shortsMatch) {
      return {
        provider: 'youtube',
        embedUrl: `https://www.youtube-nocookie.com/embed/${shortsMatch[1]}`,
        canonicalUrl,
      };
    }
    return null;
  }
  if (host === 'youtu.be') {
    const idMatch = path.match(/^\/([a-zA-Z0-9_-]{6,20})/);
    if (idMatch) {
      return {
        provider: 'youtube',
        embedUrl: `https://www.youtube-nocookie.com/embed/${idMatch[1]}`,
        canonicalUrl,
      };
    }
    return null;
  }

  // Vimeo
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const vimeoMatch = path.match(/^\/(?:video\/)?(\d{5,15})/);
    if (vimeoMatch) {
      return {
        provider: 'vimeo',
        embedUrl: `https://player.vimeo.com/video/${vimeoMatch[1]}`,
        canonicalUrl,
      };
    }
    return null;
  }

  // TikTok
  if (host === 'tiktok.com') {
    const ttMatch = path.match(/\/video\/(\d{6,25})/);
    if (ttMatch) {
      return {
        provider: 'tiktok',
        embedUrl: `https://www.tiktok.com/embed/v2/${ttMatch[1]}`,
        canonicalUrl,
      };
    }
    return null;
  }

  // Instagram
  if (host === 'instagram.com') {
    const igMatch = path.match(/^\/(p|reel|tv)\/([a-zA-Z0-9_-]{5,30})/);
    if (igMatch) {
      return {
        provider: 'instagram',
        embedUrl: `https://www.instagram.com/${igMatch[1]}/${igMatch[2]}/embed`,
        canonicalUrl,
      };
    }
    return null;
  }

  // Facebook videos & reels
  if (host === 'facebook.com' || host === 'web.facebook.com' || host === 'fb.watch') {
    const isFbVideo =
      host === 'fb.watch' ||
      /\/(?:videos|reel|watch)\b/i.test(path) ||
      /\/share\/(?:r|v)\//i.test(path) ||
      Boolean(parsed.searchParams.get('v'));
    if (isFbVideo && path.length > 1) {
      return {
        provider: 'facebook',
        embedUrl: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(canonicalUrl)}&show_text=false`,
        canonicalUrl,
      };
    }
    return null;
  }

  // LinkedIn posts / updates
  if (host === 'linkedin.com') {
    const urnMatch = canonicalUrl.match(/(urn:li:(?:activity|ugcPost|share):\d{8,25})/);
    if (urnMatch) {
      return {
        provider: 'linkedin',
        embedUrl: `https://www.linkedin.com/embed/feed/update/${urnMatch[1]}`,
        canonicalUrl,
      };
    }
    const postIdMatch = path.match(/\/posts\/[^/]+-(?:activity|ugcPost)-(\d{8,25})/);
    if (postIdMatch) {
      return {
        provider: 'linkedin',
        embedUrl: `https://www.linkedin.com/embed/feed/update/urn:li:activity:${postIdMatch[1]}`,
        canonicalUrl,
      };
    }
    return null;
  }

  return null;
}

export function normalizeEntityMedia(raw: unknown, maxItems = 12): EntityMediaItem[] {
  if (!Array.isArray(raw)) return [];
  const out: EntityMediaItem[] = [];
  for (const item of raw) {
    if (out.length >= maxItems) break;
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const kind = record.kind === 'video_embed' ? 'video_embed' : record.kind === 'image' ? 'image' : null;
    if (!kind) continue;
    const caption = typeof record.caption === 'string' && record.caption.trim() ? record.caption.trim().slice(0, 140) : null;
    const alt = typeof record.alt === 'string' && record.alt.trim() ? record.alt.trim().slice(0, 140) : null;
    if (kind === 'image') {
      const url = sanitizeExternalUrl(record.url);
      if (!url) continue;
      out.push({ kind: 'image', url, caption, alt });
    } else {
      const parsed = parseVideoEmbed(record.url);
      if (!parsed) continue;
      out.push({
        kind: 'video_embed',
        url: parsed.canonicalUrl,
        provider: parsed.provider,
        embedUrl: parsed.embedUrl,
        caption,
        alt,
      });
    }
  }
  return out;
}

export function normalizeSocialLinks(raw: unknown): SocialLinks {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const record = raw as Record<string, unknown>;
  const out: SocialLinks = {};
  (['website', 'instagram', 'facebook', 'tiktok', 'youtube', 'linkedin'] as const).forEach((key) => {
    const clean = sanitizeExternalUrl(record[key]);
    if (clean) out[key] = clean;
  });
  return out;
}

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function normalizeOpeningHours(raw: unknown): OpeningHoursConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const mode = record.mode === 'always_open' || record.mode === 'by_appointment' || record.mode === 'weekly'
    ? record.mode
    : null;
  if (!mode) return null;
  const base = defaultOpeningHours();
  const rawDays = record.days && typeof record.days === 'object' && !Array.isArray(record.days)
    ? record.days as Record<string, unknown>
    : {};
  const days = { ...base.days };
  for (const key of WEEKDAY_ORDER) {
    const entry = rawDays[key];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const e = entry as Record<string, unknown>;
    const open = e.open === true;
    const start = typeof e.start === 'string' && TIME_PATTERN.test(e.start) ? e.start : base.days[key].start;
    const end = typeof e.end === 'string' && TIME_PATTERN.test(e.end) ? e.end : base.days[key].end;
    days[key] = { open, start, end };
  }
  const note = typeof record.note === 'string' && record.note.trim() ? record.note.trim().slice(0, 180) : null;
  return { mode, days, note };
}

export function normalizeEntityArchetype(raw: unknown): EntityArchetype | null {
  if (typeof raw !== 'string') return null;
  return (ENTITY_ARCHETYPES as readonly string[]).includes(raw) ? raw as EntityArchetype : null;
}

export function formatOpeningHoursSummary(hours: OpeningHoursConfig | null | undefined): string {
  if (!hours) return 'Horaires non renseignés';
  if (hours.mode === 'always_open') return 'Ouvert 24 h / 24 · 7 j / 7';
  if (hours.mode === 'by_appointment') return 'Sur rendez-vous';
  const openDays = WEEKDAY_ORDER.filter((d) => hours.days[d]?.open);
  if (openDays.length === 0) return 'Horaires non renseignés';
  if (openDays.length === 7) {
    const first = hours.days[openDays[0]];
    const sameAll = openDays.every((d) => hours.days[d].start === first.start && hours.days[d].end === first.end);
    if (sameAll) return `7 j / 7 · ${first.start} à ${first.end}`;
  }
  const firstKey = openDays[0];
  const lastKey = openDays[openDays.length - 1];
  const first = hours.days[firstKey];
  const sameRange = openDays.every((d) => hours.days[d].start === first.start && hours.days[d].end === first.end);
  if (sameRange) {
    return `${WEEKDAY_LABEL[firstKey]} à ${WEEKDAY_LABEL[lastKey]} · ${first.start} à ${first.end}`;
  }
  return `${openDays.length} j / 7 · dès ${first.start}`;
}

export function videoProviderLabel(provider?: VideoEmbedProvider): string {
  switch (provider) {
    case 'youtube': return 'YouTube';
    case 'vimeo': return 'Vimeo';
    case 'tiktok': return 'TikTok';
    case 'instagram': return 'Instagram';
    case 'facebook': return 'Facebook';
    case 'linkedin': return 'LinkedIn';
    default: return 'Vidéo';
  }
}
