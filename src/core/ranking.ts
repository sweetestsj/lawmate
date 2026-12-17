import {
  normalizeDecisionDate,
  type BookmarkEntry,
  type CategoryTab,
  type Precedent,
} from './schema.ts';

function normalizeSortableDate(decisionDate: string): string {
  return normalizeDecisionDate(decisionDate) ?? '';
}

/**
 * Deterministic total comparator for precedents:
 * 1. Landmark rulings first (`isEnBanc === true` before `false`)
 * 2. Newest `decisionDate` descending (normalized `YYYY-MM-DD`; invalid/missing dates sort last)
 * 3. Deterministic code-unit tie-break by `id` ascending
 */
export function comparePrecedents(a: Precedent, b: Precedent): number {
  if (a.isEnBanc !== b.isEnBanc) {
    return a.isEnBanc ? -1 : 1;
  }

  const dateA = normalizeSortableDate(a.decisionDate);
  const dateB = normalizeSortableDate(b.decisionDate);
  if (dateA !== dateB) {
    if (dateA === '') return 1;
    if (dateB === '') return -1;
    return dateA > dateB ? -1 : 1;
  }

  if (a.id !== b.id) {
    return a.id < b.id ? -1 : 1;
  }
  return 0;
}

/**
 * Returns a new sorted copy of `list` without mutating the input array.
 */
export function sortPrecedents(list: readonly Precedent[]): Precedent[] {
  if (!Array.isArray(list)) {
    return [];
  }
  return [...list].sort(comparePrecedents);
}

function toBookmarkIdSet(
  bookmarkedIds?: ReadonlySet<string> | readonly string[],
): ReadonlySet<string> {
  if (!bookmarkedIds) {
    return new Set<string>();
  }
  if (bookmarkedIds instanceof Set) {
    return bookmarkedIds;
  }
  if (Array.isArray(bookmarkedIds)) {
    return new Set<string>(bookmarkedIds.filter((id): id is string => typeof id === 'string'));
  }
  return new Set<string>();
}

/**
 * Filters and sorts precedents for a given `CategoryTab`:
 * - `전원합의체`: `p.isEnBanc === true` (includes 대법원 전원합의체 and 헌법재판소 전원재판부 decisions)
 * - `상사·조세`: `p.category === '상사'`
 * - `내 판례함`: `bookmarkedIds` membership
 * - `민사`, `형사`, `행정`, `가사`: exact `p.category` match
 */
export function filterByTab(
  precedents: readonly Precedent[],
  tab: CategoryTab,
  bookmarkedIds?: ReadonlySet<string> | readonly string[],
): Precedent[] {
  if (!Array.isArray(precedents)) {
    return [];
  }

  const bookmarkedSet = tab === '내 판례함' ? toBookmarkIdSet(bookmarkedIds) : null;

  const filtered = precedents.filter((p) => {
    switch (tab) {
      case '전원합의체':
        return p.isEnBanc === true;
      case '민사':
        return p.category === '민사';
      case '형사':
        return p.category === '형사';
      case '행정':
        return p.category === '행정';
      case '상사·조세':
        return p.category === '상사';
      case '가사':
        return p.category === '가사';
      case '내 판례함':
        return bookmarkedSet ? bookmarkedSet.has(p.id) : false;
      default:
        return false;
    }
  });

  return sortPrecedents(filtered);
}

function buildBookmarkTextIndex(
  bookmarks?: readonly BookmarkEntry[] | ReadonlyMap<string, BookmarkEntry>,
): Map<string, string[]> {
  const index = new Map<string, string[]>();
  if (!bookmarks) {
    return index;
  }

  const entries: Iterable<BookmarkEntry> =
    bookmarks instanceof Map
      ? bookmarks.values()
      : Array.isArray(bookmarks)
        ? bookmarks
        : [];

  for (const entry of entries) {
    if (!entry || typeof entry.precedentId !== 'string') {
      continue;
    }
    const existing = index.get(entry.precedentId) ?? [];
    if (typeof entry.folder === 'string' && entry.folder.trim().length > 0) {
      existing.push(entry.folder);
    }
    if (typeof entry.note === 'string' && entry.note.trim().length > 0) {
      existing.push(entry.note);
    }
    index.set(entry.precedentId, existing);
  }

  return index;
}

/**
 * Offline, case-insensitive, whitespace-tolerant search across `caseNumber`
 * (with or without spaces), `court`, `title`, `issues`, `summary`,
 * `referencedStatutes`, and optional bookmark `folder`/`note`.
 */
export function searchPrecedents(
  precedents: readonly Precedent[],
  query: string,
  bookmarks?: readonly BookmarkEntry[] | ReadonlyMap<string, BookmarkEntry>,
): Precedent[] {
  if (!Array.isArray(precedents)) {
    return [];
  }
  if (typeof query !== 'string') {
    return sortPrecedents(precedents);
  }

  const normalizedQuery = query.toLowerCase().replace(/\s+/g, ' ').trim();
  if (normalizedQuery.length === 0) {
    return sortPrecedents(precedents);
  }

  const compactQuery = normalizedQuery.replace(/\s+/g, '');
  const tokens = normalizedQuery.split(' ').filter((t) => t.length > 0);
  const bookmarkIndex = buildBookmarkTextIndex(bookmarks);

  const matched = precedents.filter((p) => {
    const bookmarkTexts = bookmarkIndex.get(p.id) ?? [];
    const rawFields = [
      p.caseNumber,
      p.court,
      p.title,
      p.issues,
      p.summary,
      ...p.referencedStatutes,
      ...bookmarkTexts,
    ];

    const prepared = rawFields
      .filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
      .map((f) => {
        const norm = f.toLowerCase().replace(/\s+/g, ' ').trim();
        return {
          norm,
          compact: norm.replace(/\s+/g, ''),
        };
      });

    if (prepared.some((field) => field.compact.includes(compactQuery))) {
      return true;
    }

    return tokens.every((token) =>
      prepared.some((field) => field.norm.includes(token) || field.compact.includes(token)),
    );
  });

  return sortPrecedents(matched);
}
