import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  PRECEDENT_CATEGORIES,
  formatDecisionLine,
  searchPrecedents,
  type BookmarkEntry,
  type Precedent,
} from '../core/index.ts';

const PRESET_TOPIC_FOLDERS: readonly string[] = [
  '전원합의체',
  ...PRECEDENT_CATEGORIES,
];

interface LibraryViewProps {
  bookmarks: readonly BookmarkEntry[];
  catalogById: ReadonlyMap<string, Precedent>;
  onOpenPrecedent: (precedent: Precedent) => void;
  onUpdateBookmark: (precedentId: string, folder: string, note: string) => Promise<void>;
  onRemoveBookmark: (precedentId: string) => Promise<void>;
  onExportBackup: () => void;
  onImportBackupFile: (file: File) => Promise<void>;
}

export function LibraryView({
  bookmarks,
  catalogById,
  onOpenPrecedent,
  onUpdateBookmark,
  onRemoveBookmark,
  onExportBackup,
  onImportBackupFile,
}: LibraryViewProps) {
  const [query, setQuery] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<string>('전체');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftFolder, setDraftFolder] = useState('');
  const [draftNote, setDraftNote] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const bookmarkMap = useMemo(() => {
    const map = new Map<string, BookmarkEntry>();
    for (const entry of bookmarks) {
      map.set(entry.precedentId, entry);
    }
    return map;
  }, [bookmarks]);

  const savedPrecedents = useMemo(() => {
    const items: Precedent[] = [];
    for (const entry of bookmarks) {
      const resolved = catalogById.get(entry.precedentId) ?? entry.snapshot;
      if (resolved) {
        items.push(resolved);
      }
    }
    return items;
  }, [bookmarks, catalogById]);

  const folderChips = useMemo(() => {
    const chips: string[] = ['전체', ...PRESET_TOPIC_FOLDERS];
    const seen = new Set<string>(chips);
    for (const entry of bookmarks) {
      if (entry.folder && !seen.has(entry.folder)) {
        seen.add(entry.folder);
        chips.push(entry.folder);
      }
    }
    return chips;
  }, [bookmarks]);

  const activeFolder = folderChips.includes(selectedFolder) ? selectedFolder : '전체';

  useEffect(() => {
    if (selectedFolder !== activeFolder) {
      setSelectedFolder('전체');
    }
  }, [activeFolder, selectedFolder]);

  const filteredItems = useMemo(() => {
    const searched = searchPrecedents(savedPrecedents, query, bookmarks);
    if (activeFolder === '전체') {
      return searched;
    }
    return searched.filter((p) => {
      const entry = bookmarkMap.get(p.id);
      return entry?.folder === activeFolder;
    });
  }, [savedPrecedents, query, bookmarks, activeFolder, bookmarkMap]);

  function startEditing(entry: BookmarkEntry): void {
    setEditingId(entry.precedentId);
    setDraftFolder(entry.folder);
    setDraftNote(entry.note);
  }

  async function saveEdit(precedentId: string): Promise<void> {
    const cleanFolder = draftFolder.trim() || '기본 보관함';
    await onUpdateBookmark(precedentId, cleanFolder, draftNote);
    setEditingId(null);
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    await onImportBackupFile(file);
  }

  return (
    <section aria-label="내 판례함" className="space-y-5">
      {/* Search + Backup bar */}
      <div
        className="rounded-xl border p-4 sm:p-5"
        style={{
          backgroundColor: 'var(--lawmate-card)',
          borderColor: 'var(--lawmate-border)',
        }}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <label htmlFor="library-search-input" className="sr-only">
              내 판례함 검색
            </label>
            <input
              id="library-search-input"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="사건번호, 제목, 법조문, 메모 검색"
              aria-label="내 판례함 검색"
              className="min-h-[44px] w-full rounded-lg border px-3.5 py-2 text-sm outline-none"
              style={{
                backgroundColor: 'var(--lawmate-bg)',
                color: 'var(--lawmate-ink)',
                borderColor: 'var(--lawmate-border)',
              }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onExportBackup}
              className="min-h-[44px] cursor-pointer rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors"
              style={{
                backgroundColor: 'var(--lawmate-panel)',
                color: 'var(--lawmate-ink)',
                borderColor: 'var(--lawmate-border)',
              }}
            >
              JSON 백업 내보내기
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] cursor-pointer rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors"
              style={{
                backgroundColor: 'var(--lawmate-panel)',
                color: 'var(--lawmate-ink)',
                borderColor: 'var(--lawmate-border)',
              }}
            >
              백업 가져오기
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleFileChange}
              aria-label="JSON 백업 파일 선택"
              className="sr-only"
            />
          </div>
        </div>

        {/* Topic Folder Filter Chips */}
        <div
          className="lawmate-no-scrollbar mt-3 flex items-center gap-2 overflow-x-auto pt-1"
          role="group"
          aria-label="보관함 폴더 필터"
        >
          {folderChips.map((folder) => {
            const active = activeFolder === folder;
            return (
              <button
                key={folder}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedFolder(folder)}
                className="min-h-[38px] shrink-0 cursor-pointer whitespace-nowrap rounded-full border px-3 py-1 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: active ? 'var(--lawmate-accent)' : 'var(--lawmate-panel)',
                  color: active ? 'var(--lawmate-accent-ink)' : 'var(--lawmate-ink)',
                  borderColor: active ? 'var(--lawmate-accent)' : 'var(--lawmate-border)',
                }}
              >
                {folder}
              </button>
            );
          })}
        </div>
      </div>

      {/* Saved Bookmarks List */}
      {filteredItems.length === 0 ? (
        <div
          className="rounded-xl border p-8 text-center"
          style={{
            backgroundColor: 'var(--lawmate-card)',
            borderColor: 'var(--lawmate-border)',
          }}
        >
          <p className="lawmate-body-text font-medium">
            {bookmarks.length === 0
              ? '아직 보관한 판례가 없습니다. 상단의 "보관" 버튼을 눌러 중요한 판례를 저장해 보세요.'
              : '검색어나 선택한 폴더에 해당하는 보관 판례가 없습니다.'}
          </p>
        </div>
      ) : (
        <ul className="space-y-4">
          {filteredItems.map((precedent) => {
            const entry = bookmarkMap.get(precedent.id);
            if (!entry) {
              return null;
            }
            const isEditing = editingId === precedent.id;

            return (
              <li
                key={precedent.id}
                className="rounded-xl border p-5"
                style={{
                  backgroundColor: 'var(--lawmate-card)',
                  borderColor: 'var(--lawmate-border)',
                }}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="rounded border px-2.5 py-0.5 text-xs font-semibold"
                    style={{
                      backgroundColor: 'var(--lawmate-accent-soft)',
                      color: 'var(--lawmate-accent)',
                      borderColor: 'var(--lawmate-accent)',
                    }}
                  >
                    {entry.folder}
                  </span>
                  <span
                    className="lawmate-meta-text"
                    style={{ color: 'var(--lawmate-muted)' }}
                  >
                    {formatDecisionLine(precedent)}
                  </span>
                </div>

                <h3 className="lawmate-title-text mt-2 font-bold">{precedent.title}</h3>

                {entry.note.trim().length > 0 && !isEditing ? (
                  <p
                    className="lawmate-body-text mt-2 rounded-lg border px-3 py-2"
                    style={{
                      backgroundColor: 'var(--lawmate-panel)',
                      borderColor: 'var(--lawmate-border)',
                    }}
                  >
                    메모: {entry.note}
                  </p>
                ) : null}

                {isEditing ? (
                  <div
                    className="mt-3 space-y-3 rounded-lg border p-3.5"
                    style={{
                      backgroundColor: 'var(--lawmate-panel)',
                      borderColor: 'var(--lawmate-border)',
                    }}
                  >
                    <div>
                      <label
                        htmlFor={`folder-input-${precedent.id}`}
                        className="mb-1 block text-xs font-semibold"
                      >
                        폴더 이름
                      </label>
                      <input
                        id={`folder-input-${precedent.id}`}
                        type="text"
                        value={draftFolder}
                        onChange={(e) => setDraftFolder(e.target.value)}
                        aria-label="폴더 이름"
                        className="min-h-[44px] w-full rounded-lg border px-3 py-2 text-sm"
                        style={{
                          backgroundColor: 'var(--lawmate-card)',
                          color: 'var(--lawmate-ink)',
                          borderColor: 'var(--lawmate-border)',
                        }}
                      />
                    </div>

                    <div>
                      <label
                        htmlFor={`note-input-${precedent.id}`}
                        className="mb-1 block text-xs font-semibold"
                      >
                        개인 메모
                      </label>
                      <textarea
                        id={`note-input-${precedent.id}`}
                        rows={3}
                        value={draftNote}
                        onChange={(e) => setDraftNote(e.target.value)}
                        aria-label="개인 메모"
                        placeholder="이 판례에 대한 메모를 남겨두세요"
                        className="w-full rounded-lg border px-3 py-2 text-sm"
                        style={{
                          backgroundColor: 'var(--lawmate-card)',
                          color: 'var(--lawmate-ink)',
                          borderColor: 'var(--lawmate-border)',
                        }}
                      />
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => saveEdit(precedent.id)}
                        className="min-h-[44px] cursor-pointer rounded-lg px-4 py-2 text-sm font-semibold"
                        style={{
                          backgroundColor: 'var(--lawmate-accent)',
                          color: 'var(--lawmate-accent-ink)',
                        }}
                      >
                        저장
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="min-h-[44px] cursor-pointer rounded-lg border px-4 py-2 text-sm font-medium"
                        style={{
                          backgroundColor: 'var(--lawmate-card)',
                          color: 'var(--lawmate-ink)',
                          borderColor: 'var(--lawmate-border)',
                        }}
                      >
                        취소
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenPrecedent(precedent)}
                      className="min-h-[44px] cursor-pointer rounded-lg px-4 py-2 text-sm font-semibold"
                      style={{
                        backgroundColor: 'var(--lawmate-accent)',
                        color: 'var(--lawmate-accent-ink)',
                      }}
                    >
                      판례 읽기
                    </button>

                    <button
                      type="button"
                      onClick={() => startEditing(entry)}
                      className="min-h-[44px] cursor-pointer rounded-lg border px-3.5 py-2 text-sm font-medium"
                      style={{
                        backgroundColor: 'var(--lawmate-panel)',
                        color: 'var(--lawmate-ink)',
                        borderColor: 'var(--lawmate-border)',
                      }}
                    >
                      폴더·메모 편집
                    </button>

                    <button
                      type="button"
                      onClick={() => onRemoveBookmark(precedent.id)}
                      className="min-h-[44px] cursor-pointer rounded-lg border px-3.5 py-2 text-sm font-medium"
                      style={{
                        backgroundColor: 'var(--lawmate-panel)',
                        color: 'var(--lawmate-ink)',
                        borderColor: 'var(--lawmate-border)',
                      }}
                    >
                      보관 해제
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
