import { describe, expect, it, vi } from 'vitest';
import { SwrCache } from './swr-cache';

describe('SwrCache', () => {
  it('returns cached data immediately while fresh', async () => {
    const cache = new SwrCache(10);
    const loader = vi.fn(async () => ({ ok: true, data: 'hello' }));

    const first = await cache.fetch('entity:1', loader, { freshMs: 10_000, maxAgeMs: 60_000 });
    const second = await cache.fetch('entity:1', loader, { freshMs: 10_000, maxAgeMs: 60_000 });

    expect(first.data).toBe('hello');
    expect(second.data).toBe('hello');
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('deduplicates concurrent cold requests to the same key', async () => {
    const cache = new SwrCache(10);
    let resolve!: (v: string) => void;
    const loader = vi.fn(() => new Promise<string>((r) => { resolve = r; }));

    const p1 = cache.fetch('fac:1', loader);
    const p2 = cache.fetch('fac:1', loader);
    resolve('resolved-value');

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe('resolved-value');
    expect(r2).toBe('resolved-value');
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('returns stale data immediately and revalidates in the background', async () => {
    const cache = new SwrCache(10);
    cache.set('entity:2', 'old', 0, 60_000, Date.now() - 5_000);
    const onBg = vi.fn();
    const loader = vi.fn(async () => 'new');

    const immediate = await cache.fetch('entity:2', loader, {
      freshMs: 10_000,
      maxAgeMs: 60_000,
      onBackgroundUpdate: onBg,
    });
    expect(immediate).toBe('old');

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(loader).toHaveBeenCalledTimes(1);
    expect(onBg).toHaveBeenCalledWith('new');
    expect(cache.getFresh('entity:2')).toBe('new');
  });

  it('does not cache failed results when predicate returns false', async () => {
    const cache = new SwrCache(10);
    const loader = vi.fn(async () => ({ ok: false, error: 'boom' }));

    await cache.fetch('bad', loader, {}, (r) => r.ok);
    expect(cache.getFresh('bad')).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it('invalidates by prefix cleanly', () => {
    const cache = new SwrCache(10);
    cache.set('entity:1', 1);
    cache.set('entity:2', 2);
    cache.set('fac:1', 3);

    cache.invalidate('entity:');
    expect(cache.getFresh('entity:1')).toBeUndefined();
    expect(cache.getFresh('entity:2')).toBeUndefined();
    expect(cache.getFresh('fac:1')).toBe(3);
  });
});
