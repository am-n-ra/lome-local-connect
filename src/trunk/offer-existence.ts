import type { ProductMediaItem } from './types';

export function normalizeProductMedia(raw: unknown): ProductMediaItem[] {
  if (!Array.isArray(raw)) return [];
  const items: ProductMediaItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const url = typeof record.url === 'string' ? record.url.trim() : '';
    if (!url) continue;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
    } catch {
      if (!url.startsWith('/')) continue;
    }
    items.push({ url, kind: 'image' });
    if (items.length >= 4) break;
  }
  return items;
}
