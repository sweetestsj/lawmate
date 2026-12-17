import {
  DEFAULT_USER_SETTINGS,
  normalizeIsoTimestamp,
  parseBookmarkEntry,
  parseFeedPayload,
  parseUserSettings,
  type BookmarkEntry,
  type FeedPayload,
  type UserSettings,
} from '../core/index.ts';

export const LAWMATE_DB_NAME = 'lawmate-db';
export const LAWMATE_DB_VERSION = 1;

export const STORE_BOOKMARKS = 'bookmarks';
export const STORE_READ_STATE = 'readState';
export const STORE_META = 'meta';

const META_KEY_SETTINGS = 'settings';
const META_KEY_CACHED_FEED = 'cachedFeed';

interface ReadStateRecord {
  precedentId: string;
  readAt: string;
}

interface MetaRecord {
  key: string;
  value: unknown;
}

export interface LawmateStoreOptions {
  dbName?: string;
  version?: number;
  indexedDB?: IDBFactory | null;
}

export interface ReplaceAllStoreData {
  settings?: Partial<UserSettings>;
  bookmarks: readonly BookmarkEntry[];
  readIds: readonly string[];
}

export interface LawmateStore {
  getSettings(): Promise<UserSettings | null>;
  saveSettings(settings: UserSettings): Promise<void>;
  getBookmarks(): Promise<BookmarkEntry[]>;
  putBookmark(entry: BookmarkEntry): Promise<BookmarkEntry | null>;
  deleteBookmark(precedentId: string): Promise<void>;
  getReadIds(): Promise<string[]>;
  markRead(precedentId: string, readAt?: string): Promise<void>;
  unmarkRead(precedentId: string): Promise<void>;
  getCachedFeed(): Promise<FeedPayload | null>;
  saveCachedFeed(feed: FeedPayload): Promise<boolean>;
  replaceAllData(data: ReplaceAllStoreData): Promise<void>;
  isUsingFallback(): boolean;
  close(): Promise<void>;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function sortBookmarksDeterministic(entries: BookmarkEntry[]): BookmarkEntry[] {
  return [...entries].sort((a, b) => {
    if (a.savedAt !== b.savedAt) {
      return a.savedAt > b.savedAt ? -1 : 1;
    }
    if (a.precedentId !== b.precedentId) {
      return a.precedentId < b.precedentId ? -1 : 1;
    }
    return 0;
  });
}

function normalizeReadIds(readIds: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const rawId of readIds) {
    if (typeof rawId !== 'string') {
      continue;
    }
    const trimmed = rawId.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

/**
 * Creates a fail-safe IndexedDB store for Lawmate (`lawmate-db`, v1) with automatic
 * in-memory fallback when IndexedDB is unavailable, blocked, or throws.
 */
export function createLawmateStore(options: LawmateStoreOptions = {}): LawmateStore {
  const dbName = options.dbName ?? LAWMATE_DB_NAME;
  const version = options.version ?? LAWMATE_DB_VERSION;
  const explicitFactory = options.indexedDB;

  let usingFallback = false;
  let dbPromise: Promise<IDBDatabase | null> | null = null;
  let openDbInstance: IDBDatabase | null = null;
  let closed = false;

  // In-memory fallback backing store (isolated per store instance)
  let memorySettings: UserSettings | null = null;
  let memoryCachedFeed: FeedPayload | null = null;
  const memoryBookmarks = new Map<string, BookmarkEntry>();
  const memoryReadState = new Map<string, ReadStateRecord>();

  function resolveIndexedDBFactory(): IDBFactory | null {
    if (explicitFactory !== undefined) {
      return explicitFactory;
    }
    try {
      if (typeof globalThis !== 'undefined' && 'indexedDB' in globalThis) {
        return globalThis.indexedDB ?? null;
      }
      return null;
    } catch {
      return null;
    }
  }

  function switchToFallback(): null {
    usingFallback = true;
    dbPromise = null;
    openDbInstance = null;
    return null;
  }

  async function getDatabase(): Promise<IDBDatabase | null> {
    if (closed || usingFallback) {
      return null;
    }
    if (dbPromise) {
      return dbPromise;
    }

    const factory = resolveIndexedDBFactory();
    if (!factory || typeof factory.open !== 'function') {
      return switchToFallback();
    }

    dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const request = factory.open(dbName, version);

        request.onupgradeneeded = () => {
          try {
            const db = request.result;
            if (!db.objectStoreNames.contains(STORE_BOOKMARKS)) {
              db.createObjectStore(STORE_BOOKMARKS, { keyPath: 'precedentId' });
            }
            if (!db.objectStoreNames.contains(STORE_READ_STATE)) {
              db.createObjectStore(STORE_READ_STATE, { keyPath: 'precedentId' });
            }
            if (!db.objectStoreNames.contains(STORE_META)) {
              db.createObjectStore(STORE_META, { keyPath: 'key' });
            }
          } catch {
            // Handled via transaction error / open fallback
          }
        };

        request.onsuccess = () => {
          const db = request.result;
          if (closed) {
            try {
              db.close();
            } catch {
              // Ignore close errors
            }
            resolve(null);
            return;
          }
          db.onversionchange = () => {
            try {
              db.close();
            } catch {
              // Ignore close errors
            }
            if (openDbInstance === db) {
              openDbInstance = null;
            }
            dbPromise = null;
          };
          openDbInstance = db;
          resolve(db);
        };

        request.onerror = () => {
          resolve(switchToFallback());
        };

        request.onblocked = () => {
          resolve(switchToFallback());
        };
      } catch {
        resolve(switchToFallback());
      }
    });

    return dbPromise;
  }

  return {
    isUsingFallback(): boolean {
      return usingFallback;
    },

    async getSettings(): Promise<UserSettings | null> {
      try {
        const db = await getDatabase();
        if (!db) {
          return memorySettings ? { ...memorySettings } : null;
        }
        const tx = db.transaction(STORE_META, 'readonly');
        const store = tx.objectStore(STORE_META);
        const record = (await requestToPromise(store.get(META_KEY_SETTINGS))) as
          | MetaRecord
          | undefined;
        await transactionDone(tx);
        if (!record || record.value === undefined || record.value === null) {
          memorySettings = null;
          return null;
        }
        const parsed = parseUserSettings(record.value);
        memorySettings = { ...parsed };
        return parsed;
      } catch {
        switchToFallback();
        return memorySettings ? { ...memorySettings } : null;
      }
    },

    async saveSettings(settings: UserSettings): Promise<void> {
      const normalized = parseUserSettings(settings);
      memorySettings = { ...normalized };
      try {
        const db = await getDatabase();
        if (!db) {
          return;
        }
        const tx = db.transaction(STORE_META, 'readwrite');
        tx.objectStore(STORE_META).put({ key: META_KEY_SETTINGS, value: normalized });
        await transactionDone(tx);
      } catch {
        switchToFallback();
      }
    },

    async getBookmarks(): Promise<BookmarkEntry[]> {
      try {
        const db = await getDatabase();
        if (!db) {
          return sortBookmarksDeterministic(Array.from(memoryBookmarks.values()));
        }
        const tx = db.transaction(STORE_BOOKMARKS, 'readonly');
        const rawList = (await requestToPromise(
          tx.objectStore(STORE_BOOKMARKS).getAll(),
        )) as unknown[];
        await transactionDone(tx);

        const parsed: BookmarkEntry[] = [];
        memoryBookmarks.clear();
        for (const item of rawList) {
          const entry = parseBookmarkEntry(item);
          if (entry) {
            parsed.push(entry);
            memoryBookmarks.set(entry.precedentId, entry);
          }
        }
        return sortBookmarksDeterministic(parsed);
      } catch {
        switchToFallback();
        return sortBookmarksDeterministic(Array.from(memoryBookmarks.values()));
      }
    },

    async putBookmark(entry: BookmarkEntry): Promise<BookmarkEntry | null> {
      const parsed = parseBookmarkEntry(entry);
      if (!parsed) {
        return null;
      }
      memoryBookmarks.set(parsed.precedentId, parsed);
      try {
        const db = await getDatabase();
        if (!db) {
          return parsed;
        }
        const tx = db.transaction(STORE_BOOKMARKS, 'readwrite');
        tx.objectStore(STORE_BOOKMARKS).put(parsed);
        await transactionDone(tx);
        return parsed;
      } catch {
        switchToFallback();
        return parsed;
      }
    },

    async deleteBookmark(precedentId: string): Promise<void> {
      if (typeof precedentId !== 'string' || precedentId.trim().length === 0) {
        return;
      }
      const trimmed = precedentId.trim();
      memoryBookmarks.delete(trimmed);
      try {
        const db = await getDatabase();
        if (!db) {
          return;
        }
        const tx = db.transaction(STORE_BOOKMARKS, 'readwrite');
        tx.objectStore(STORE_BOOKMARKS).delete(trimmed);
        await transactionDone(tx);
      } catch {
        switchToFallback();
      }
    },

    async getReadIds(): Promise<string[]> {
      try {
        const db = await getDatabase();
        if (!db) {
          return Array.from(memoryReadState.keys());
        }
        const tx = db.transaction(STORE_READ_STATE, 'readonly');
        const rawList = (await requestToPromise(
          tx.objectStore(STORE_READ_STATE).getAll(),
        )) as unknown[];
        await transactionDone(tx);

        const ids: string[] = [];
        memoryReadState.clear();
        for (const item of rawList) {
          if (
            item &&
            typeof item === 'object' &&
            'precedentId' in item &&
            typeof item.precedentId === 'string'
          ) {
            const trimmedId = item.precedentId.trim();
            if (trimmedId.length > 0) {
              ids.push(trimmedId);
              const readAt =
                'readAt' in item && typeof item.readAt === 'string' ? item.readAt : '';
              memoryReadState.set(trimmedId, { precedentId: trimmedId, readAt });
            }
          }
        }
        return normalizeReadIds(ids);
      } catch {
        switchToFallback();
        return Array.from(memoryReadState.keys());
      }
    },

    async markRead(precedentId: string, readAt?: string): Promise<void> {
      if (typeof precedentId !== 'string' || precedentId.trim().length === 0) {
        return;
      }
      const trimmed = precedentId.trim();
      const timestamp = normalizeIsoTimestamp(readAt) ?? new Date().toISOString();
      const record: ReadStateRecord = { precedentId: trimmed, readAt: timestamp };
      memoryReadState.set(trimmed, record);
      try {
        const db = await getDatabase();
        if (!db) {
          return;
        }
        const tx = db.transaction(STORE_READ_STATE, 'readwrite');
        tx.objectStore(STORE_READ_STATE).put(record);
        await transactionDone(tx);
      } catch {
        switchToFallback();
      }
    },

    async unmarkRead(precedentId: string): Promise<void> {
      if (typeof precedentId !== 'string' || precedentId.trim().length === 0) {
        return;
      }
      const trimmed = precedentId.trim();
      memoryReadState.delete(trimmed);
      try {
        const db = await getDatabase();
        if (!db) {
          return;
        }
        const tx = db.transaction(STORE_READ_STATE, 'readwrite');
        tx.objectStore(STORE_READ_STATE).delete(trimmed);
        await transactionDone(tx);
      } catch {
        switchToFallback();
      }
    },

    async getCachedFeed(): Promise<FeedPayload | null> {
      try {
        const db = await getDatabase();
        if (!db) {
          return memoryCachedFeed ? parseFeedPayload(memoryCachedFeed) : null;
        }
        const tx = db.transaction(STORE_META, 'readonly');
        const record = (await requestToPromise(
          tx.objectStore(STORE_META).get(META_KEY_CACHED_FEED),
        )) as MetaRecord | undefined;
        await transactionDone(tx);
        if (!record || record.value === undefined) {
          memoryCachedFeed = null;
          return null;
        }
        const parsed = parseFeedPayload(record.value);
        memoryCachedFeed = parsed;
        return parsed;
      } catch {
        switchToFallback();
        return memoryCachedFeed ? parseFeedPayload(memoryCachedFeed) : null;
      }
    },

    async saveCachedFeed(feed: FeedPayload): Promise<boolean> {
      const parsed = parseFeedPayload(feed);
      if (!parsed) {
        return false;
      }
      memoryCachedFeed = parsed;
      try {
        const db = await getDatabase();
        if (!db) {
          return true;
        }
        const tx = db.transaction(STORE_META, 'readwrite');
        tx.objectStore(STORE_META).put({ key: META_KEY_CACHED_FEED, value: parsed });
        await transactionDone(tx);
        return true;
      } catch {
        switchToFallback();
        return true;
      }
    },

    async replaceAllData(data: ReplaceAllStoreData): Promise<void> {
      if (!data || typeof data !== 'object') {
        return;
      }
      const rawBookmarks = Array.isArray(data.bookmarks) ? data.bookmarks : [];
      const rawReadIds = Array.isArray(data.readIds) ? data.readIds : [];

      const validBookmarks: BookmarkEntry[] = [];
      const seenBookmarkIds = new Set<string>();
      for (const rawEntry of rawBookmarks) {
        const parsed = parseBookmarkEntry(rawEntry);
        if (parsed && !seenBookmarkIds.has(parsed.precedentId)) {
          seenBookmarkIds.add(parsed.precedentId);
          validBookmarks.push(parsed);
        }
      }
      const validReadIds = normalizeReadIds(rawReadIds);
      const timestamp = new Date().toISOString();

      memoryBookmarks.clear();
      for (const entry of validBookmarks) {
        memoryBookmarks.set(entry.precedentId, entry);
      }
      memoryReadState.clear();
      for (const id of validReadIds) {
        memoryReadState.set(id, { precedentId: id, readAt: timestamp });
      }
      if (data.settings !== undefined) {
        memorySettings = parseUserSettings({
          ...(memorySettings ?? DEFAULT_USER_SETTINGS),
          ...data.settings,
        });
      }

      try {
        const db = await getDatabase();
        if (!db) {
          return;
        }
        const tx = db.transaction(
          [STORE_BOOKMARKS, STORE_READ_STATE, STORE_META],
          'readwrite',
        );
        const bookmarksStore = tx.objectStore(STORE_BOOKMARKS);
        const readStore = tx.objectStore(STORE_READ_STATE);
        const metaStore = tx.objectStore(STORE_META);

        bookmarksStore.clear();
        for (const entry of validBookmarks) {
          bookmarksStore.put(entry);
        }

        readStore.clear();
        for (const id of validReadIds) {
          readStore.put({ precedentId: id, readAt: timestamp });
        }

        if (data.settings !== undefined) {
          const settingsPatch = data.settings;
          const existingReq = metaStore.get(META_KEY_SETTINGS);
          existingReq.onsuccess = () => {
            const existingRecord = existingReq.result as MetaRecord | undefined;
            const existingBase =
              existingRecord && existingRecord.value !== undefined
                ? parseUserSettings(existingRecord.value)
                : DEFAULT_USER_SETTINGS;
            const merged = parseUserSettings({
              ...existingBase,
              ...settingsPatch,
            });
            memorySettings = { ...merged };
            metaStore.put({ key: META_KEY_SETTINGS, value: merged });
          };
        }

        await transactionDone(tx);
      } catch {
        switchToFallback();
      }
    },

    async close(): Promise<void> {
      closed = true;
      const pending = dbPromise;
      dbPromise = null;
      if (openDbInstance) {
        try {
          openDbInstance.close();
        } catch {
          // Ignore close errors
        }
        openDbInstance = null;
      }
      if (pending) {
        try {
          const db = await pending;
          if (db) {
            db.close();
          }
        } catch {
          // Ignore close errors
        }
      }
    },
  };
}

export const lawmateStore: LawmateStore = createLawmateStore();
