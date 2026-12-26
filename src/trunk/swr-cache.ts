/**
 * Lightweight in-memory Stale-While-Revalidate (SWR) cache with inflight
 * request deduplication for Omni public reads. Keeps navigation instantaneous
 * while refreshing fresh server data silently in the background.
 */

export interface CacheEntry<T> {
  value: T;
  fetchedAt: number;
  freshMs: number;
  maxAgeMs: number;
}

export interface SwrFetchOptions {
  /** Duration in ms where cached data is served without background refresh. */
  freshMs?: number;
  /** Duration in ms before cached data is considered completely expired. */
  maxAgeMs?: number;
  /** Force a fresh network call even when cached data is fresh. */
  force?: boolean;
  /** Optional callback triggered when a background refresh returns new data. */
  onBackgroundUpdate?: (value: unknown) => void;
}

export class SwrCache {
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly maxEntries: number;

  constructor(maxEntries = 120) {
    this.maxEntries = maxEntries;
  }

  getFresh<T>(key: string, now = Date.now()): T | undefined {
    const entry = this.store.get(key) as CacheEntry<T> | undefined;
    if (!entry) return undefined;
    if (now - entry.fetchedAt > entry.maxAgeMs) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  isFresh(key: string, now = Date.now()): boolean {
    const entry = this.store.get(key);
    if (!entry) return false;
    return now - entry.fetchedAt <= entry.freshMs;
  }

  set<T>(key: string, value: T, freshMs = 30_000, maxAgeMs = 300_000, now = Date.now()): void {
    if (this.store.size >= this.maxEntries && !this.store.has(key)) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    // Re-insert so Map iteration stays roughly LRU.
    this.store.delete(key);
    this.store.set(key, { value, fetchedAt: now, freshMs, maxAgeMs });
  }

  invalidate(prefix?: string): void {
    if (!prefix) {
      this.store.clear();
      return;
    }
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) this.store.delete(key);
    }
  }

  /**
   * Returns fresh cached data immediately, returns stale data immediately while
   * revalidating in the background, or shares a single inflight promise when cold.
   */
  async fetch<T>(
    key: string,
    loader: () => Promise<T>,
    options: SwrFetchOptions = {},
    shouldCache: (value: T) => boolean = () => true,
  ): Promise<T> {
    const freshMs = options.freshMs ?? 30_000;
    const maxAgeMs = options.maxAgeMs ?? 300_000;
    const now = Date.now();

    if (!options.force) {
      const cached = this.getFresh<T>(key, now);
      if (cached !== undefined) {
        if (!this.isFresh(key, now) && !this.inflight.has(key)) {
          const bg = this.dedupe(key, loader, freshMs, maxAgeMs, shouldCache)
            .then((next) => {
              if (options.onBackgroundUpdate && shouldCache(next)) {
                options.onBackgroundUpdate(next);
              }
              return next;
            })
            .catch(() => cached);
          void bg;
        }
        return cached;
      }
    }

    return this.dedupe(key, loader, freshMs, maxAgeMs, shouldCache);
  }

  private dedupe<T>(
    key: string,
    loader: () => Promise<T>,
    freshMs: number,
    maxAgeMs: number,
    shouldCache: (value: T) => boolean,
  ): Promise<T> {
    const existing = this.inflight.get(key) as Promise<T> | undefined;
    if (existing) return existing;

    const promise = loader()
      .then((value) => {
        if (shouldCache(value)) {
          this.set(key, value, freshMs, maxAgeMs);
        }
        return value;
      })
      .finally(() => {
        this.inflight.delete(key);
      });

    this.inflight.set(key, promise);
    return promise;
  }

  get size(): number {
    return this.store.size;
  }
}

export const publicSwrCache = new SwrCache(150);
