import {
  DEFAULT_USER_SETTINGS,
  SCHEMA_VERSION,
  normalizeIsoTimestamp,
  parseBookmarkEntry,
  parseLibraryBackup,
  parsePartialUserSettings,
  parseUserSettings,
  type BookmarkEntry,
  type LibraryBackup,
  type UserSettings,
} from '../core/index.ts';
import type { LawmateStore } from './db.ts';

export type BackupImportMode = 'merge' | 'replace';

export interface ExportLibraryBackupInput {
  settings?: Partial<UserSettings>;
  bookmarks: readonly BookmarkEntry[];
  readIds: readonly string[];
  exportedAt?: string;
}

export type BackupImportResult =
  | {
      ok: true;
      mode: BackupImportMode;
      importedBookmarks: number;
      importedReadIds: number;
      settings?: UserSettings;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Exports bookmarks, read state, and optional (partial or full) settings into a
 * deterministic v1 `LibraryBackup` JSON string.
 */
export function exportLibraryBackup(input: ExportLibraryBackupInput): string {
  const safeInput: Partial<ExportLibraryBackupInput> =
    input && typeof input === 'object' ? input : {};
  const validBookmarks: BookmarkEntry[] = [];
  const seenBookmarkIds = new Set<string>();

  if (Array.isArray(safeInput.bookmarks)) {
    for (const raw of safeInput.bookmarks) {
      const parsed = parseBookmarkEntry(raw);
      if (parsed && !seenBookmarkIds.has(parsed.precedentId)) {
        seenBookmarkIds.add(parsed.precedentId);
        validBookmarks.push(parsed);
      }
    }
  }

  const validReadIds: string[] = [];
  const seenReadIds = new Set<string>();
  if (Array.isArray(safeInput.readIds)) {
    for (const rawId of safeInput.readIds) {
      if (typeof rawId === 'string') {
        const trimmed = rawId.trim();
        if (trimmed.length > 0 && !seenReadIds.has(trimmed)) {
          seenReadIds.add(trimmed);
          validReadIds.push(trimmed);
        }
      }
    }
  }

  const exportedAt = normalizeIsoTimestamp(safeInput.exportedAt) ?? new Date().toISOString();

  const payload: LibraryBackup = {
    version: SCHEMA_VERSION,
    exportedAt,
    bookmarks: validBookmarks,
    readIds: validReadIds,
  };

  if (safeInput.settings !== undefined) {
    const partial = parsePartialUserSettings(safeInput.settings);
    if (partial && Object.keys(partial).length > 0) {
      payload.settings = partial;
    }
  }

  return JSON.stringify(payload, null, 2);
}

function mergeBookmarkEntries(
  existing: BookmarkEntry,
  incoming: BookmarkEntry,
): BookmarkEntry {
  const useIncoming = incoming.savedAt >= existing.savedAt;
  const primary = useIncoming ? incoming : existing;
  const secondary = useIncoming ? existing : incoming;

  const snapshot = primary.snapshot ?? secondary.snapshot;
  const note = primary.note.trim().length > 0 ? primary.note : secondary.note;
  const folder = primary.folder || secondary.folder;

  return snapshot
    ? {
        precedentId: primary.precedentId,
        folder,
        note,
        savedAt: primary.savedAt,
        snapshot,
      }
    : {
        precedentId: primary.precedentId,
        folder,
        note,
        savedAt: primary.savedAt,
      };
}

/**
 * Validates and imports a JSON `LibraryBackup` into `store` in `'merge'` or `'replace'`
 * mode. Fails closed with `{ ok: false, error }` and never throws.
 */
export async function importLibraryBackup(
  rawJson: unknown,
  store: LawmateStore,
  mode: BackupImportMode = 'merge',
): Promise<BackupImportResult> {
  if (mode !== 'merge' && mode !== 'replace') {
    return { ok: false, error: '올바르지 않은 가져오기 모드입니다.' };
  }

  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    return { ok: false, error: '올바른 JSON 백업 문자열이 아닙니다.' };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'JSON 파싱에 실패했습니다. 파일 형식을 확인해 주세요.' };
  }

  const backup = parseLibraryBackup(parsedJson);
  if (!backup) {
    return {
      ok: false,
      error: '지원하지 않는 백업 버전이거나 손상된 판례함 데이터입니다.',
    };
  }

  try {
    if (mode === 'replace') {
      const normalizedSettings = backup.settings
        ? parseUserSettings(backup.settings)
        : undefined;

      await store.replaceAllData({
        ...(normalizedSettings ? { settings: normalizedSettings } : {}),
        bookmarks: backup.bookmarks,
        readIds: backup.readIds,
      });

      return normalizedSettings
        ? {
            ok: true,
            mode,
            importedBookmarks: backup.bookmarks.length,
            importedReadIds: backup.readIds.length,
            settings: normalizedSettings,
          }
        : {
            ok: true,
            mode,
            importedBookmarks: backup.bookmarks.length,
            importedReadIds: backup.readIds.length,
          };
    }

    // Merge mode
    const existingBookmarks = await store.getBookmarks();
    const existingMap = new Map(existingBookmarks.map((b) => [b.precedentId, b]));
    for (const entry of backup.bookmarks) {
      const existing = existingMap.get(entry.precedentId);
      const merged = existing ? mergeBookmarkEntries(existing, entry) : entry;
      await store.putBookmark(merged);
    }

    const existingReadIds = new Set(await store.getReadIds());
    for (const readId of backup.readIds) {
      if (!existingReadIds.has(readId)) {
        await store.markRead(readId, backup.exportedAt);
      }
    }

    let mergedSettings: UserSettings | undefined;
    if (backup.settings) {
      const currentSettings = (await store.getSettings()) ?? DEFAULT_USER_SETTINGS;
      mergedSettings = parseUserSettings({
        ...currentSettings,
        ...backup.settings,
      });
      await store.saveSettings(mergedSettings);
    }

    return mergedSettings
      ? {
          ok: true,
          mode,
          importedBookmarks: backup.bookmarks.length,
          importedReadIds: backup.readIds.length,
          settings: mergedSettings,
        }
      : {
          ok: true,
          mode,
          importedBookmarks: backup.bookmarks.length,
          importedReadIds: backup.readIds.length,
        };
  } catch {
    return { ok: false, error: '저장소에 백업을 복원하는 중 오류가 발생했습니다.' };
  }
}
