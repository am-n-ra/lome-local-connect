import type { AccountFavorite, PublicFacility } from './types';

export const OFFLINE_FACILITIES_KEY = 'omni-offline-facilities-v1';
export const OFFLINE_LAST_SEARCH_KEY = 'omni-offline-last-search-v1';
export const OFFLINE_FAVORITES_KEY = 'omni-offline-favorites-v1';

const MAX_CACHED_FACILITIES = 250;

export interface CachedSnapshot<T> {
  savedAt: string;
  data: T;
}

export interface CachedSearchPayload {
  query: string;
  results: PublicFacility[];
}

function safeStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function writeSnapshot<T>(key: string, data: T): void {
  const storage = safeStorage();
  if (!storage) return;
  try {
    const payload: CachedSnapshot<T> = { savedAt: new Date().toISOString(), data };
    storage.setItem(key, JSON.stringify(payload));
  } catch {
    // Quota plein ou navigation privée : on échoue silencieusement.
  }
}

function readSnapshot<T>(key: string): CachedSnapshot<T> | null {
  const storage = safeStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedSnapshot<T>>;
    if (!parsed || typeof parsed.savedAt !== 'string' || parsed.data === undefined) return null;
    return { savedAt: parsed.savedAt, data: parsed.data };
  } catch {
    return null;
  }
}

export function saveCachedFacilities(facilities: readonly PublicFacility[]): void {
  if (!facilities.length) return;
  writeSnapshot(OFFLINE_FACILITIES_KEY, facilities.slice(0, MAX_CACHED_FACILITIES));
}

export function loadCachedFacilities(): CachedSnapshot<PublicFacility[]> | null {
  const snap = readSnapshot<PublicFacility[]>(OFFLINE_FACILITIES_KEY);
  if (!snap || !Array.isArray(snap.data) || snap.data.length === 0) return null;
  return snap;
}

export function saveCachedSearch(query: string, results: readonly PublicFacility[]): void {
  const trimmed = query.trim();
  if (!trimmed || !results.length) return;
  writeSnapshot<CachedSearchPayload>(OFFLINE_LAST_SEARCH_KEY, {
    query: trimmed,
    results: results.slice(0, 60),
  });
}

export function loadCachedSearch(): CachedSnapshot<CachedSearchPayload> | null {
  const snap = readSnapshot<CachedSearchPayload>(OFFLINE_LAST_SEARCH_KEY);
  if (!snap || !snap.data || typeof snap.data.query !== 'string' || !Array.isArray(snap.data.results)) return null;
  return snap;
}

export function saveCachedFavorites(favorites: readonly AccountFavorite[]): void {
  writeSnapshot(OFFLINE_FAVORITES_KEY, favorites.slice(0, 100));
}

export function loadCachedFavorites(): CachedSnapshot<AccountFavorite[]> | null {
  const snap = readSnapshot<AccountFavorite[]>(OFFLINE_FAVORITES_KEY);
  if (!snap || !Array.isArray(snap.data)) return null;
  return snap;
}

export function formatCacheAge(iso: string | null | undefined, nowMs = Date.now()): string {
  if (!iso) return 'sauvegarde récente';
  const savedMs = Date.parse(iso);
  if (!Number.isFinite(savedMs)) return 'sauvegarde récente';
  const minutes = Math.max(0, Math.round((nowMs - savedMs) / 60_000));
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  const days = Math.round(hours / 24);
  return `il y a ${days} j`;
}
