// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import {
  SCHEMA_VERSION,
  SEED_FEED_PAYLOAD,
  SEED_PRECEDENTS,
  type FeedPayload,
} from '../../core/index.ts';
import { createLawmateStore, type LawmateStore } from '../../storage/db.ts';
import { createFeedLoader, type FeedLoadSnapshot } from '../feedLoader.ts';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeLiveFeed(generatedAt: string, count = 2): FeedPayload {
  return {
    version: SCHEMA_VERSION,
    generatedAt,
    source: 'law.go.kr',
    precedents: SEED_PRECEDENTS.slice(0, count),
  };
}

describe('services/feedLoader: baseline, caching, concurrency races & fallbacks', () => {
  it('provides instant 0ms seed baseline, hydrates cached feed, and upgrades to live network feed', async () => {
    const idb = new IDBFactory();
    const store = createLawmateStore({ dbName: 'feed-loader-happy', indexedDB: idb });

    const olderCached = makeLiveFeed('2026-12-16T07:00:00Z', 1);
    await store.saveCachedFeed(olderCached);

    const newerLive = makeLiveFeed('2026-12-17T07:00:00Z', 3);
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => newerLive,
    })) as unknown as typeof fetch;

    const updates: FeedLoadSnapshot[] = [];
    const loader = createFeedLoader({
      store,
      fetchImpl: fetchMock,
      feedUrl: '/feeds/latest.json',
      onUpdate: (snap) => updates.push(snap),
    });

    expect(loader.getBaseline()).toEqual({
      feed: SEED_FEED_PAYLOAD,
      status: 'seed',
    });

    const result = await loader.load();
    expect(result.status).toBe('live');
    expect(result.feed).toEqual(newerLive);
    expect(await store.getCachedFeed()).toEqual(newerLive);
    expect(updates.length).toBeGreaterThanOrEqual(1);

    loader.dispose();
    await store.close();
  });

  it('prevents slow earlier network load() from overwriting a newer load() refresh via gen++ and AbortController', async () => {
    const store = createLawmateStore({ indexedDB: null });
    const firstFetch = createDeferred<Response>();
    const abortedSignals: boolean[] = [];

    const staleFeed = makeLiveFeed('2026-12-15T07:00:00Z', 1);
    const freshFeed = makeLiveFeed('2026-12-17T07:00:00Z', 4);

    let callIndex = 0;
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      callIndex += 1;
      const idx = callIndex;
      init?.signal?.addEventListener('abort', () => {
        abortedSignals.push(true);
      });
      if (idx === 1) {
        return firstFetch.promise;
      }
      return {
        ok: true,
        json: async () => freshFeed,
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const updates: FeedLoadSnapshot[] = [];
    const loader = createFeedLoader({
      store,
      fetchImpl: fetchMock,
      onUpdate: (snap) => updates.push(snap),
    });

    // Launch slow load #1
    const load1 = loader.load();
    // Launch newer load #2 before #1 resolves
    const load2 = loader.load();
    const res2 = await load2;

    expect(abortedSignals).toHaveLength(1);
    expect(res2.feed).toEqual(freshFeed);
    expect(res2.status).toBe('live');

    // Even if stale fetch #1 resolves late ignoring AbortSignal, it must be discarded
    firstFetch.resolve({
      ok: true,
      json: async () => staleFeed,
    } as unknown as Response);
    await load1;

    expect(loader.getCurrent().feed).toEqual(freshFeed);
    expect(await store.getCachedFeed()).toEqual(freshFeed);
    expect(updates[updates.length - 1]?.feed).toEqual(freshFeed);

    loader.dispose();
  });

  it('prevents slow IndexedDB cache-hit from overwriting a faster live network fetch', async () => {
    const delayedCache = createDeferred<FeedPayload | null>();
    const staleCached = makeLiveFeed('2026-12-16T07:00:00Z', 1);
    const fastLive = makeLiveFeed('2026-12-17T07:00:00Z', 3);

    const store: LawmateStore = {
      ...createLawmateStore({ indexedDB: null }),
      getCachedFeed: () => delayedCache.promise,
    };

    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => fastLive,
    })) as unknown as typeof fetch;

    const updates: FeedLoadSnapshot[] = [];
    const loader = createFeedLoader({
      store,
      fetchImpl: fetchMock,
      onUpdate: (snap) => updates.push(snap),
    });

    const loadPromise = loader.load();
    // Wait a microtask so fast fetch completes first, then resolve delayed cache
    await Promise.resolve();
    await Promise.resolve();
    delayedCache.resolve(staleCached);

    const finalSnapshot = await loadPromise;
    expect(finalSnapshot.status).toBe('live');
    expect(finalSnapshot.feed).toEqual(fastLive);
    expect(updates).toHaveLength(1);
    expect(updates[0]?.status).toBe('live');

    loader.dispose();
  });

  it('never downgrades a fresher cached law.go.kr feed with a seed or older network feed', async () => {
    const idb = new IDBFactory();
    const store = createLawmateStore({ dbName: 'feed-loader-no-downgrade', indexedDB: idb });
    const cachedLive = makeLiveFeed('2026-12-17T07:00:00Z', 3);
    await store.saveCachedFeed(cachedLive);

    const fetchSeed = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        ...SEED_FEED_PAYLOAD,
        generatedAt: '2026-12-18T00:00:00Z',
      }),
    })) as unknown as typeof fetch;

    const loader = createFeedLoader({
      store,
      fetchImpl: fetchSeed,
    });

    const snapshot = await loader.load();
    expect(snapshot.status).toBe('cached');
    expect(snapshot.feed).toEqual(cachedLive);

    loader.dispose();
    await store.close();
  });

  it('aborts in-flight fetch on dispose() and degrades gracefully on HTTP 500 or corrupt JSON', async () => {
    const store = createLawmateStore({ indexedDB: null });
    const pendingFetch = createDeferred<Response>();
    let aborted = false;

    const abortAwareFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      init?.signal?.addEventListener('abort', () => {
        aborted = true;
      });
      return pendingFetch.promise;
    }) as unknown as typeof fetch;

    const updates: FeedLoadSnapshot[] = [];
    const loader1 = createFeedLoader({
      store,
      fetchImpl: abortAwareFetch,
      onUpdate: (s) => updates.push(s),
    });

    const p1 = loader1.load();
    loader1.dispose();
    expect(aborted).toBe(true);
    pendingFetch.resolve({
      ok: true,
      json: async () => makeLiveFeed('2026-12-17T07:00:00Z'),
    } as unknown as Response);
    await p1;
    expect(updates).toHaveLength(0);

    // Offline / 500 / corrupt JSON fallback
    const badFetch = vi.fn(async () => ({
      ok: false,
      status: 500,
      json: async () => ({ broken: true }),
    })) as unknown as typeof fetch;

    const loader2 = createFeedLoader({
      store,
      fetchImpl: badFetch,
    });
    const offlineSnap = await loader2.load();
    expect(offlineSnap.status).toBe('offline');
    expect(offlineSnap.feed).toEqual(SEED_FEED_PAYLOAD);
    loader2.dispose();

    // When navigator.onLine is false, Service Worker precache hits still surface offline status
    const origOnLine = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    try {
      const precacheHitFetch = vi.fn(async () => ({
        ok: true,
        json: async () => SEED_FEED_PAYLOAD,
      })) as unknown as typeof fetch;
      const loader3 = createFeedLoader({ store, fetchImpl: precacheHitFetch });
      const swOfflineSnap = await loader3.load();
      expect(swOfflineSnap.status).toBe('offline');
      expect(precacheHitFetch).not.toHaveBeenCalled();
      loader3.dispose();
    } finally {
      if (origOnLine) {
        Object.defineProperty(Navigator.prototype, 'onLine', origOnLine);
      } else {
        delete (navigator as { onLine?: boolean }).onLine;
      }
    }
  });
});
