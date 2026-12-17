// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_USER_SETTINGS,
  SEED_FEED_PAYLOAD,
  SEED_PRECEDENTS,
  type BookmarkEntry,
} from '../../core/index.ts';
import { exportLibraryBackup, importLibraryBackup } from '../backup.ts';
import { createLawmateStore } from '../db.ts';

function makeEntry(index: number, overrides: Partial<BookmarkEntry> = {}): BookmarkEntry {
  const precedent = SEED_PRECEDENTS[index]!;
  return {
    precedentId: precedent.id,
    folder: '중요 판례',
    note: `${precedent.caseNumber} 메모`,
    savedAt: '2025-12-18T09:00:00Z',
    snapshot: precedent,
    ...overrides,
  };
}

describe('storage/backup: exportLibraryBackup & importLibraryBackup', () => {
  it('round-trips bookmarks, readIds, and settings in replace mode while preserving cachedFeed', async () => {
    const idb = new IDBFactory();
    const sourceStore = createLawmateStore({ dbName: 'backup-src', indexedDB: idb });
    const entry1 = makeEntry(0);
    const entry2 = makeEntry(1, { folder: '형사', savedAt: '2025-12-19T08:00:00Z' });
    const settings = { ...DEFAULT_USER_SETTINGS, theme: 'dark' as const, fontSize: 'large' as const };

    await sourceStore.putBookmark(entry1);
    await sourceStore.putBookmark(entry2);
    await sourceStore.markRead(entry1.precedentId, '2025-12-18T09:00:00Z');
    await sourceStore.saveSettings(settings);

    const exportedJson = exportLibraryBackup({
      settings: (await sourceStore.getSettings()) ?? DEFAULT_USER_SETTINGS,
      bookmarks: await sourceStore.getBookmarks(),
      readIds: await sourceStore.getReadIds(),
      exportedAt: '2025-12-19T12:00:00Z',
    });

    const targetStore = createLawmateStore({ dbName: 'backup-dst', indexedDB: idb });
    await targetStore.saveCachedFeed(SEED_FEED_PAYLOAD);
    await targetStore.putBookmark(makeEntry(5));
    await targetStore.markRead('stale-read-id', '2025-12-01T00:00:00Z');

    const result = await importLibraryBackup(exportedJson, targetStore, 'replace');
    expect(result).toEqual({
      ok: true,
      mode: 'replace',
      importedBookmarks: 2,
      importedReadIds: 1,
      settings,
    });

    expect((await targetStore.getBookmarks()).map((b) => b.precedentId)).toEqual([
      entry2.precedentId,
      entry1.precedentId,
    ]);
    expect(await targetStore.getReadIds()).toEqual([entry1.precedentId]);
    expect(await targetStore.getSettings()).toEqual(settings);
    expect(await targetStore.getCachedFeed()).toEqual(SEED_FEED_PAYLOAD);

    await sourceStore.close();
    await targetStore.close();
  });

  it('merges bookmarks by newest savedAt and preserves existing readIds/settings in merge mode', async () => {
    const idb = new IDBFactory();
    const store = createLawmateStore({ dbName: 'backup-merge', indexedDB: idb });

    const existingNewer = makeEntry(0, {
      folder: '내 폴더',
      note: '최신 메모',
      savedAt: '2025-12-20T10:00:00Z',
    });
    const existingOlder = makeEntry(1, {
      folder: '이전 폴더',
      note: '',
      savedAt: '2025-12-10T10:00:00Z',
    });
    await store.putBookmark(existingNewer);
    await store.putBookmark(existingOlder);
    await store.markRead('existing-read', '2025-12-10T10:00:00Z');
    await store.saveSettings({ ...DEFAULT_USER_SETTINGS, speechRate: 0.9 });

    const incomingJson = exportLibraryBackup({
      settings: { theme: 'dark' },
      bookmarks: [
        // Older than existingNewer -> existing note/savedAt must win
        makeEntry(0, { folder: '구버전', note: '오래된 메모', savedAt: '2025-12-11T00:00:00Z' }),
        // Newer than existingOlder -> incoming folder/note/savedAt must win
        makeEntry(1, { folder: '업데이트 폴더', note: '새 메모', savedAt: '2025-12-19T00:00:00Z' }),
        // Brand-new entry
        makeEntry(2, { savedAt: '2025-12-18T00:00:00Z' }),
      ],
      readIds: ['existing-read', 'imported-read'],
      exportedAt: '2025-12-20T12:00:00Z',
    });

    const result = await importLibraryBackup(incomingJson, store, 'merge');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.importedBookmarks).toBe(3);
      expect(result.importedReadIds).toBe(2);
    }

    const bookmarks = await store.getBookmarks();
    const byId = new Map(bookmarks.map((b) => [b.precedentId, b]));
    expect(byId.get(existingNewer.precedentId)?.note).toBe('최신 메모');
    expect(byId.get(existingOlder.precedentId)?.note).toBe('새 메모');
    expect(byId.get(SEED_PRECEDENTS[2]!.id)).toBeDefined();

    const readIds = await store.getReadIds();
    expect(new Set(readIds)).toEqual(new Set(['existing-read', 'imported-read']));
    expect(await store.getSettings()).toEqual({
      ...DEFAULT_USER_SETTINGS,
      speechRate: 0.9,
      theme: 'dark',
    });

    await store.close();
  });

  it('fails closed on malformed JSON, invalid schema, or XSS payloads without mutating store', async () => {
    const idb = new IDBFactory();
    const store = createLawmateStore({ dbName: 'backup-fail-closed', indexedDB: idb });
    const existing = makeEntry(0);
    await store.putBookmark(existing);

    const invalidInputs: unknown[] = [
      '',
      '   ',
      '{broken-json',
      123,
      null,
      JSON.stringify({ version: 99, exportedAt: '2025-12-18T00:00:00Z', bookmarks: [], readIds: [] }),
      JSON.stringify({ version: 1, exportedAt: '2025-02-30T00:00:00Z', bookmarks: [], readIds: [] }),
      JSON.stringify({
        version: 1,
        exportedAt: '2025-12-18T00:00:00Z',
        bookmarks: [{ precedentId: 'p1', savedAt: '2025-12-18T00:00:00Z', snapshot: { id: 'wrong' } }],
        readIds: [],
      }),
      JSON.stringify({
        version: 1,
        exportedAt: '2025-12-18T00:00:00Z',
        bookmarks: [],
        readIds: [123],
      }),
    ];

    for (const badInput of invalidInputs) {
      const res = await importLibraryBackup(badInput, store, 'replace');
      expect(res.ok).toBe(false);
    }

    // Store must remain completely untouched
    expect(await store.getBookmarks()).toEqual([existing]);

    // Valid backup with unsafe javascript: snapshot URL sanitizes sourceUrl to ''
    const xssPayload = JSON.stringify({
      version: 1,
      exportedAt: '2025-12-18T00:00:00Z',
      bookmarks: [
        {
          precedentId: SEED_PRECEDENTS[0]!.id,
          folder: '보안',
          note: '검증',
          savedAt: '2025-12-18T00:00:00Z',
          snapshot: {
            ...SEED_PRECEDENTS[0]!,
            sourceUrl: 'javascript:alert(1)',
          },
        },
      ],
      readIds: [],
    });

    const xssResult = await importLibraryBackup(xssPayload, store, 'replace');
    expect(xssResult.ok).toBe(true);
    const stored = await store.getBookmarks();
    expect(stored[0]?.snapshot?.sourceUrl).toBe('');

    await store.close();
  });
});
