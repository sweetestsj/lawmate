import {
  SEED_FEED_PAYLOAD,
  createGenerationGuard,
  parseFeedPayload,
  type FeedPayload,
} from '../core/index.ts';
import { lawmateStore, type LawmateStore } from '../storage/index.ts';

export type FeedStatus = 'seed' | 'cached' | 'live' | 'offline';

export interface FeedLoadSnapshot {
  feed: FeedPayload;
  status: FeedStatus;
}

export interface FeedLoaderOptions {
  store?: LawmateStore;
  fetchImpl?: typeof fetch;
  feedUrl?: string;
  onUpdate?: (snapshot: FeedLoadSnapshot) => void;
}

export interface FeedLoader {
  getBaseline(): FeedLoadSnapshot;
  getCurrent(): FeedLoadSnapshot;
  load(): Promise<FeedLoadSnapshot>;
  dispose(): void;
}

function resolveDefaultFeedUrl(): string {
  try {
    const base =
      typeof import.meta !== 'undefined' &&
      import.meta.env &&
      typeof import.meta.env.BASE_URL === 'string'
        ? import.meta.env.BASE_URL
        : '/';
    const normalizedBase = base.endsWith('/') ? base : `${base}/`;
    return `${normalizedBase}feeds/latest.json`;
  } catch {
    return '/feeds/latest.json';
  }
}

function resolveDefaultFetch(): typeof fetch | undefined {
  try {
    return typeof fetch === 'function' ? fetch.bind(globalThis) : undefined;
  } catch {
    return undefined;
  }
}

function shouldUpgradeFeed(
  current: FeedPayload,
  candidate: FeedPayload,
  fromNetwork: boolean,
): boolean {
  if (candidate.precedents.length === 0) {
    return false;
  }
  if (current.source === 'seed' && candidate.source === 'law.go.kr') {
    return true;
  }
  if (current.source === 'law.go.kr' && candidate.source === 'seed') {
    return false;
  }
  if (fromNetwork && candidate.source === 'law.go.kr') {
    return candidate.generatedAt >= current.generatedAt;
  }
  return candidate.generatedAt > current.generatedAt;
}

function isNavigatorOffline(): boolean {
  try {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  } catch {
    return false;
  }
}

function cloneSnapshot(snapshot: FeedLoadSnapshot): FeedLoadSnapshot {
  return {
    feed: snapshot.feed,
    status: snapshot.status,
  };
}

/**
 * Creates a race-safe feed loader delivering an instant `0 ms` bundled seed baseline
 * followed by concurrent IndexedDB cache hydration and abortable `feeds/latest.json`
 * upgrades guarded by a monotonic `gen++` counter.
 */
export function createFeedLoader(options: FeedLoaderOptions = {}): FeedLoader {
  const store = options.store ?? lawmateStore;
  const fetchFn = options.fetchImpl ?? resolveDefaultFetch();
  const feedUrl = options.feedUrl ?? resolveDefaultFeedUrl();
  const onUpdate = options.onUpdate;

  const guard = createGenerationGuard();
  let disposed = false;
  let activeAbortController: AbortController | null = null;
  let current: FeedLoadSnapshot = {
    feed: SEED_FEED_PAYLOAD,
    status: 'seed',
  };

  function emit(snapshot: FeedLoadSnapshot): void {
    if (disposed || typeof onUpdate !== 'function') {
      return;
    }
    try {
      onUpdate(cloneSnapshot(snapshot));
    } catch {
      // Isolate listener errors
    }
  }

  return {
    getBaseline(): FeedLoadSnapshot {
      return {
        feed: SEED_FEED_PAYLOAD,
        status: 'seed',
      };
    },

    getCurrent(): FeedLoadSnapshot {
      return cloneSnapshot(current);
    },

    async load(): Promise<FeedLoadSnapshot> {
      if (disposed) {
        return cloneSnapshot(current);
      }

      if (activeAbortController) {
        try {
          activeAbortController.abort();
        } catch {
          // Ignore abort errors
        }
      }

      const abortController =
        typeof AbortController === 'function' ? new AbortController() : null;
      activeAbortController = abortController;
      const gen = guard.next();
      let networkSucceeded = false;

      const cacheTask = (async () => {
        try {
          const cached = await store.getCachedFeed();
          if (disposed || !guard.isCurrent(gen) || !cached) {
            return;
          }
          if (shouldUpgradeFeed(current.feed, cached, false)) {
            current = {
              feed: cached,
              status: isNavigatorOffline() ? 'offline' : 'cached',
            };
            emit(current);
          }
        } catch {
          // Ignore IndexedDB read failures
        }
      })();

      const networkTask = (async () => {
        if (typeof fetchFn !== 'function' || isNavigatorOffline()) {
          return;
        }
        try {
          const response = await fetchFn(
            feedUrl,
            abortController ? { signal: abortController.signal } : undefined,
          );
          if (!response || !response.ok) {
            return;
          }
          const rawJson: unknown = await response.json();
          const parsed = parseFeedPayload(rawJson);
          if (!parsed || parsed.precedents.length === 0) {
            return;
          }
          if (disposed || !guard.isCurrent(gen)) {
            return;
          }
          networkSucceeded = true;
          if (shouldUpgradeFeed(current.feed, parsed, true)) {
            const nextStatus: FeedStatus = parsed.source === 'law.go.kr' ? 'live' : 'seed';
            current = { feed: parsed, status: nextStatus };
            emit(current);
            await store.saveCachedFeed(parsed);
          }
        } catch {
          // Network/offline/abort/corrupt JSON — preserve current baseline/cache
        }
      })();

      await Promise.all([cacheTask, networkTask]);

      if (!disposed && guard.isCurrent(gen)) {
        if (activeAbortController === abortController) {
          activeAbortController = null;
        }
        if (isNavigatorOffline() || (!networkSucceeded && current.status === 'seed')) {
          if (current.status !== 'offline') {
            current = { feed: current.feed, status: 'offline' };
            emit(current);
          }
        }
      }

      return cloneSnapshot(current);
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      guard.invalidate();
      if (activeAbortController) {
        try {
          activeAbortController.abort();
        } catch {
          // Ignore abort errors
        }
        activeAbortController = null;
      }
    },
  };
}
