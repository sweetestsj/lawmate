// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_USER_SETTINGS,
  SEED_FEED_PAYLOAD,
  SEED_PRECEDENTS,
  type BookmarkEntry,
  type FeedPayload,
} from '../../core/index.ts';
import { createLawmateStore } from '../db.ts';

function makeBookmark(index = 0, overrides: Partial<BookmarkEntry> = {}): BookmarkEntry {
  const precedent = SEED_PRECEDENTS[index]!;
  return {
    precedentId: precedent.id,
    folder: '전원합의체',
    note: '핵심 판례 메모',
    savedAt: '2025-12-18T09:00:00Z',
    snapshot: precedent,
    ...overrides,
  };
}

describe('storage/db: IndexedDB persistence and reload round-trip', () => {
  it('persists bookmarks, readIds, settings, and cachedFeed across store reopenings', async () => {
    const idb = new IDBFactory();
    const dbName = 'lawmate-test-persist';

    const store1 = createLawmateStore({ dbName, indexedDB: idb });
    expect(store1.isUsingFallback()).toBe(false);

    const b1 = makeBookmark(0);
    const b2 = makeBookmark(1, { savedAt: '2025-12-19T10:00:00Z', folder: '형사' });
    expect(await store1.putBookmark(b1)).toEqual(b1);
    expect(await store1.putBookmark(b2)).toEqual(b2);
    await store1.markRead(b1.precedentId, '2025-12-18T10:00:00Z');
    await store1.markRead(b2.precedentId, '2025-12-18T11:00:00Z');
    await store1.unmarkRead(b2.precedentId);

    const customSettings = {
      ...DEFAULT_USER_SETTINGS,
      theme: 'dark' as const,
      fontSize: 'xlarge' as const,
    };
    await store1.saveSettings(customSettings);
    expect(await store1.saveCachedFeed(SEED_FEED_PAYLOAD)).toBe(true);
    await store1.close();

    // Simulate reload with a brand-new store instance against the same IndexedDB
    const store2 = createLawmateStore({ dbName, indexedDB: idb });
    const bookmarks = await store2.getBookmarks();
    expect(bookmarks.map((b) => b.precedentId)).toEqual([b2.precedentId, b1.precedentId]);
    expect(bookmarks[0]?.snapshot?.title).toBe(b2.snapshot?.title);
    expect(await store2.getReadIds()).toEqual([b1.precedentId]);
    expect(await store2.getSettings()).toEqual(customSettings);
    expect(await store2.getCachedFeed()).toEqual(SEED_FEED_PAYLOAD);

    await store2.deleteBookmark(b1.precedentId);
    expect((await store2.getBookmarks()).map((b) => b.precedentId)).toEqual([b2.precedentId]);
    await store2.close();
  });

  it('fails closed on invalid bookmark or feed inputs without corrupting store', async () => {
    const idb = new IDBFactory();
    const store = createLawmateStore({ dbName: 'lawmate-test-invalid', indexedDB: idb });

    expect(
      await store.putBookmark({
        precedentId: '',
        folder: '기본',
        note: '',
        savedAt: '2025-12-18T00:00:00Z',
      }),
    ).toBeNull();
    expect(
      await store.putBookmark(
        makeBookmark(0, {
          precedentId: 'different-id',
          snapshot: SEED_PRECEDENTS[0]!,
        }),
      ),
    ).toBeNull();
    expect(await store.getBookmarks()).toEqual([]);

    expect(await store.saveCachedFeed({ bad: true } as unknown as FeedPayload)).toBe(false);
    expect(await store.getCachedFeed()).toBeNull();
    await store.close();
  });

  it('replaceAllData atomically replaces bookmarks/readIds/settings while preserving cachedFeed', async () => {
    const idb = new IDBFactory();
    const store = createLawmateStore({ dbName: 'lawmate-test-replace', indexedDB: idb });

    await store.saveCachedFeed(SEED_FEED_PAYLOAD);
    await store.saveSettings({ ...DEFAULT_USER_SETTINGS, speechRate: 0.9 });
    await store.putBookmark(makeBookmark(0));
    await store.markRead('old-read-id', '2025-12-18T00:00:00Z');

    const replacement = makeBookmark(2, { savedAt: '2025-12-20T00:00:00Z' });
    await store.replaceAllData({
      settings: { theme: 'dark' },
      bookmarks: [replacement],
      readIds: ['new-read-1', 'new-read-2'],
    });

    expect((await store.getBookmarks()).map((b) => b.precedentId)).toEqual([replacement.precedentId]);
    expect(await store.getReadIds()).toEqual(['new-read-1', 'new-read-2']);
    expect(await store.getSettings()).toEqual({
      ...DEFAULT_USER_SETTINGS,
      speechRate: 0.9,
      theme: 'dark',
    });
    expect(await store.getCachedFeed()).toEqual(SEED_FEED_PAYLOAD);
    await store.close();
  });
});

describe('storage/db: graceful in-memory fallback', () => {
  it('falls back cleanly when indexedDB is missing or throws SecurityError', async () => {
    const throwingFactory = {
      open() {
        throw new DOMException('Blocked in private browsing', 'SecurityError');
      },
    } as unknown as IDBFactory;

    const noIdbStore = createLawmateStore({ indexedDB: null });
    const blockedStore = createLawmateStore({ dbName: 'blocked-db', indexedDB: throwingFactory });

    for (const store of [noIdbStore, blockedStore]) {
      expect(await store.getSettings()).toBeNull();
      expect(store.isUsingFallback()).toBe(true);

      const entry = makeBookmark(0);
      expect(await store.putBookmark(entry)).toEqual(entry);
      expect(await store.getBookmarks()).toEqual([entry]);
      await store.markRead(entry.precedentId, '2025-12-18T00:00:00Z');
      expect(await store.getReadIds()).toEqual([entry.precedentId]);

      await store.saveSettings({ ...DEFAULT_USER_SETTINGS, fontSize: 'large' });
      expect((await store.getSettings())?.fontSize).toBe('large');
      expect(await store.saveCachedFeed(SEED_FEED_PAYLOAD)).toBe(true);
      expect(await store.getCachedFeed()).toEqual(SEED_FEED_PAYLOAD);
      await store.close();
    }
  });

  it('falls back cleanly when IDBOpenDBRequest fires onerror asynchronously', async () => {
    const asyncErrorFactory = {
      open() {
        const req: Partial<IDBOpenDBRequest> & {
          onerror: ((ev: Event) => void) | null;
          onsuccess: ((ev: Event) => void) | null;
        } = {
          onerror: null,
          onsuccess: null,
          onupgradeneeded: null,
          onblocked: null,
        };
        queueMicrotask(() => {
          req.onerror?.(new Event('error'));
        });
        return req as unknown as IDBOpenDBRequest;
      },
    } as unknown as IDBFactory;

    const store = createLawmateStore({ dbName: 'async-err-db', indexedDB: asyncErrorFactory });
    expect(await store.getBookmarks()).toEqual([]);
    expect(store.isUsingFallback()).toBe(true);
    await store.putBookmark(makeBookmark(0));
    expect(await store.getBookmarks()).toHaveLength(1);
    await store.close();
  });

  it('regression: mid-session IndexedDB failure retains previously read bookmarks, readIds, settings, and cachedFeed', async () => {
    const idb = new IDBFactory();
    const dbName = 'lawmate-mid-session-fail';
    const seedStore = createLawmateStore({ dbName, indexedDB: idb });
    const entry = makeBookmark(0);
    const customSettings = { ...DEFAULT_USER_SETTINGS, theme: 'dark' as const };

    await seedStore.putBookmark(entry);
    await seedStore.markRead(entry.precedentId, '2025-12-18T10:00:00Z');
    await seedStore.saveSettings(customSettings);
    await seedStore.saveCachedFeed(SEED_FEED_PAYLOAD);
    await seedStore.close();

    let failTransactions = false;
    const flakyFactory = {
      open(name: string, version?: number) {
        const req = idb.open(name, version);
        const origOnSuccess = req.onsuccess;
        req.onsuccess = null;
        req.addEventListener('success', () => {
          const db = req.result;
          const origTx = db.transaction.bind(db);
          db.transaction = ((storeNames: string | string[], mode?: IDBTransactionMode) => {
            if (failTransactions) {
              throw new DOMException('Simulated mid-session IDB error', 'UnknownError');
            }
            return origTx(storeNames, mode);
          }) as typeof db.transaction;
          if (origOnSuccess) {
            origOnSuccess.call(req, new Event('success'));
          }
        });
        return req;
      },
    } as unknown as IDBFactory;

    const store = createLawmateStore({ dbName, indexedDB: flakyFactory });

    // Initial reads populate from real IndexedDB
    expect(await store.getBookmarks()).toEqual([entry]);
    expect(await store.getReadIds()).toEqual([entry.precedentId]);
    expect(await store.getSettings()).toEqual(customSettings);
    expect(await store.getCachedFeed()).toEqual(SEED_FEED_PAYLOAD);
    expect(store.isUsingFallback()).toBe(false);

    // Simulate mid-session IndexedDB failure
    failTransactions = true;

    expect(await store.getBookmarks()).toEqual([entry]);
    expect(store.isUsingFallback()).toBe(true);
    expect(await store.getReadIds()).toEqual([entry.precedentId]);
    expect(await store.getSettings()).toEqual(customSettings);
    expect(await store.getCachedFeed()).toEqual(SEED_FEED_PAYLOAD);

    await store.close();
  });
});
