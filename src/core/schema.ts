export type PrecedentCategory = '민사' | '형사' | '행정' | '상사' | '가사' | '헌재';

export type CategoryTab =
  | '전원합의체'
  | '민사'
  | '형사'
  | '행정'
  | '상사·조세'
  | '가사'
  | '내 판례함';

export type FontSize = 'base' | 'large' | 'xlarge';

export type ThemeMode = 'light' | 'dark';

export type SpeechRate = 0.9 | 1.0 | 1.1;

export interface Precedent {
  id: string;
  caseNumber: string;
  court: string;
  decisionDate: string;
  isEnBanc: boolean;
  category: PrecedentCategory;
  title: string;
  issues: string;
  summary: string;
  referencedStatutes: string[];
  referencedCases: string[];
  fullText: string;
  sourceUrl: string;
}

export interface BookmarkEntry {
  precedentId: string;
  folder: string;
  note: string;
  savedAt: string;
  snapshot?: Precedent;
}

export interface UserSettings {
  version: number;
  theme: ThemeMode;
  fontSize: FontSize;
  speechRate: SpeechRate;
  selectedTab: CategoryTab;
}

export interface LibraryBackup {
  version: number;
  exportedAt: string;
  settings?: Partial<UserSettings>;
  bookmarks: BookmarkEntry[];
  readIds: string[];
}

export interface FeedPayload {
  version: number;
  generatedAt: string;
  source: 'law.go.kr' | 'seed';
  precedents: Precedent[];
}

export interface FontSizeSpec {
  readonly key: FontSize;
  readonly label: string;
  readonly metaPx: number;
  readonly bodyPx: number;
  readonly lineHeight: number;
}

export const SCHEMA_VERSION = 1;

export const DEFAULT_BOOKMARK_FOLDER = '기본 보관함';

export const PRECEDENT_CATEGORIES: readonly PrecedentCategory[] = Object.freeze([
  '민사',
  '형사',
  '행정',
  '상사',
  '가사',
  '헌재',
]);

export const CATEGORY_TABS: readonly CategoryTab[] = Object.freeze([
  '전원합의체',
  '민사',
  '형사',
  '행정',
  '상사·조세',
  '가사',
  '내 판례함',
]);

export const SPEECH_RATES: readonly SpeechRate[] = Object.freeze([0.9, 1.0, 1.1]);

export const FONT_SIZE_SPECS: Readonly<Record<FontSize, FontSizeSpec>> = Object.freeze({
  base: Object.freeze({
    key: 'base',
    label: '기본',
    metaPx: 14,
    bodyPx: 17,
    lineHeight: 1.75,
  }),
  large: Object.freeze({
    key: 'large',
    label: '크게',
    metaPx: 16,
    bodyPx: 19,
    lineHeight: 1.8,
  }),
  xlarge: Object.freeze({
    key: 'xlarge',
    label: '아주 크게',
    metaPx: 18.5,
    bodyPx: 22,
    lineHeight: 1.85,
  }),
});

export const DEFAULT_USER_SETTINGS: Readonly<UserSettings> = Object.freeze({
  version: SCHEMA_VERSION,
  theme: 'light',
  fontSize: 'base',
  speechRate: 1.0,
  selectedTab: '전원합의체',
});

const CATEGORY_SET = new Set<string>(PRECEDENT_CATEGORIES);
const TAB_SET = new Set<string>(CATEGORY_TABS);

const CONTROL_CHAR_REGEX = /[\u0000-\u001f\u007f]/;
const MAX_URL_LENGTH = 4096;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      return null;
    }
    const trimmed = item.trim();
    if (trimmed.length > 0) {
      result.push(trimmed);
    }
  }
  return result;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 1:
    case 3:
    case 5:
    case 7:
    case 8:
    case 10:
    case 12:
      return 31;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    case 2:
      return isLeapYear(year) ? 29 : 28;
    default:
      return 0;
  }
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (year < 1900 || year > 2100) {
    return false;
  }
  if (month < 1 || month > 12) {
    return false;
  }
  const maxDay = daysInMonth(year, month);
  return day >= 1 && day <= maxDay;
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/**
 * Normalizes Korean/ISO court decision dates (e.g. `2025. 12. 18.`, `20251218`, `2025-12-18`)
 * into canonical `YYYY-MM-DD`, failing closed (`null`) on invalid calendar dates.
 */
export function normalizeDecisionDate(input: unknown): string | null {
  if (typeof input !== 'string') {
    return null;
  }
  const trimmed = input.trim();
  if (trimmed.length === 0 || CONTROL_CHAR_REGEX.test(trimmed)) {
    return null;
  }

  let year: number;
  let month: number;
  let day: number;

  const compactMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(trimmed);
  if (compactMatch) {
    year = Number(compactMatch[1]);
    month = Number(compactMatch[2]);
    day = Number(compactMatch[3]);
  } else {
    const separatedMatch = /^(\d{4})[-./]\s*(\d{1,2})[-./]\s*(\d{1,2})\.?$/.exec(trimmed);
    if (!separatedMatch) {
      return null;
    }
    year = Number(separatedMatch[1]);
    month = Number(separatedMatch[2]);
    day = Number(separatedMatch[3]);
  }

  if (!isValidCalendarDate(year, month, day)) {
    return null;
  }

  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/**
 * Validates ISO 8601 date/datetime timestamps deterministically without relying on
 * browser Date rollover quirks.
 */
export function normalizeIsoTimestamp(input: unknown): string | null {
  if (typeof input !== 'string') {
    return null;
  }
  const trimmed = input.trim();
  if (trimmed.length === 0 || CONTROL_CHAR_REGEX.test(trimmed)) {
    return null;
  }

  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    return isValidCalendarDate(year, month, day) ? trimmed : null;
  }

  const dateTimeMatch =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/.exec(
      trimmed,
    );
  if (!dateTimeMatch) {
    return null;
  }

  const year = Number(dateTimeMatch[1]);
  const month = Number(dateTimeMatch[2]);
  const day = Number(dateTimeMatch[3]);
  const hour = Number(dateTimeMatch[4]);
  const minute = Number(dateTimeMatch[5]);
  const second = Number(dateTimeMatch[6]);

  if (!isValidCalendarDate(year, month, day)) {
    return null;
  }
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
    return null;
  }

  if (dateTimeMatch[8] !== 'Z') {
    const tzHour = Number(dateTimeMatch[10]);
    const tzMin = Number(dateTimeMatch[11]);
    if (tzHour < 0 || tzHour > 23 || tzMin < 0 || tzMin > 59) {
      return null;
    }
  }

  return trimmed;
}

/**
 * Validates and canonicalizes an external precedent source URL.
 * Allows only `https:` or `http:` URLs without embedded credentials.
 * Fails closed (`''`) on `javascript:`, `data:`, relative paths, control chars, or malformed URLs.
 */
export function sanitizeSourceUrl(url: unknown): string {
  if (typeof url !== 'string') {
    return '';
  }
  const trimmed = url.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH || CONTROL_CHAR_REGEX.test(trimmed)) {
    return '';
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    if (parsed.username !== '' || parsed.password !== '') {
      return '';
    }
    if (!parsed.hostname) {
      return '';
    }
    return parsed.href;
  } catch {
    return '';
  }
}

/**
 * Checks whether a URL strictly targets `law.go.kr` or one of its subdomains over HTTP(S).
 */
export function isLawGoKrUrl(url: unknown): boolean {
  const safe = sanitizeSourceUrl(url);
  if (!safe) {
    return false;
  }
  try {
    const host = new URL(safe).hostname.toLowerCase();
    return host === 'law.go.kr' || host.endsWith('.law.go.kr');
  } catch {
    return false;
  }
}

/**
 * Fail-closed parser for a `Precedent` record. Never throws.
 */
export function parsePrecedent(input: unknown): Precedent | null {
  try {
    if (!isPlainObject(input)) {
      return null;
    }

    const id = readNonEmptyString(input.id);
    const caseNumber = readNonEmptyString(input.caseNumber);
    const court = readNonEmptyString(input.court);
    const decisionDate = normalizeDecisionDate(input.decisionDate);
    const title = readNonEmptyString(input.title);
    const summary = readNonEmptyString(input.summary);

    if (!id || !caseNumber || !court || !decisionDate || !title || !summary) {
      return null;
    }

    if (typeof input.isEnBanc !== 'boolean') {
      return null;
    }

    if (typeof input.category !== 'string' || !CATEGORY_SET.has(input.category)) {
      return null;
    }

    if (typeof input.issues !== 'string' || typeof input.fullText !== 'string') {
      return null;
    }

    const referencedStatutes = readStringArray(input.referencedStatutes);
    const referencedCases = readStringArray(input.referencedCases);
    if (!referencedStatutes || !referencedCases) {
      return null;
    }

    if (input.sourceUrl !== undefined && typeof input.sourceUrl !== 'string') {
      return null;
    }

    return {
      id,
      caseNumber,
      court,
      decisionDate,
      isEnBanc: input.isEnBanc,
      category: input.category as PrecedentCategory,
      title,
      issues: input.issues.trim(),
      summary,
      referencedStatutes,
      referencedCases,
      fullText: input.fullText.trim(),
      sourceUrl: sanitizeSourceUrl(input.sourceUrl),
    };
  } catch {
    return null;
  }
}

/**
 * Fail-closed parser for a `FeedPayload`. Rejects malformed envelopes or entries.
 */
export function parseFeedPayload(input: unknown): FeedPayload | null {
  try {
    if (!isPlainObject(input)) {
      return null;
    }

    if (
      typeof input.version !== 'number' ||
      !Number.isInteger(input.version) ||
      input.version !== SCHEMA_VERSION
    ) {
      return null;
    }

    const generatedAt = normalizeIsoTimestamp(input.generatedAt);
    if (!generatedAt) {
      return null;
    }

    if (input.source !== 'law.go.kr' && input.source !== 'seed') {
      return null;
    }

    if (!Array.isArray(input.precedents)) {
      return null;
    }

    const seenIds = new Set<string>();
    const precedents: Precedent[] = [];

    for (const rawItem of input.precedents) {
      const parsed = parsePrecedent(rawItem);
      if (!parsed) {
        return null;
      }
      if (!seenIds.has(parsed.id)) {
        seenIds.add(parsed.id);
        precedents.push(parsed);
      }
    }

    return {
      version: input.version,
      generatedAt,
      source: input.source,
      precedents,
    };
  } catch {
    return null;
  }
}

function migrateTheme(value: unknown): ThemeMode | null {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === 'light' || normalized === 'ivory' || normalized === 'paper' || normalized === 'day') {
    return 'light';
  }
  if (normalized === 'dark' || normalized === 'charcoal' || normalized === 'night') {
    return 'dark';
  }
  return null;
}

function migrateFontSize(value: unknown): FontSize | null {
  if (typeof value === 'number') {
    if (value === 14 || value === 17) return 'base';
    if (value === 16 || value === 19) return 'large';
    if (value === 18.5 || value === 22) return 'xlarge';
    return null;
  }
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  switch (normalized) {
    case 'base':
    case 'normal':
    case 'default':
    case 'md':
    case 'medium':
    case 'sm':
    case 'small':
    case '14':
    case '14px':
    case '17':
    case '17px':
    case '기본':
      return 'base';
    case 'large':
    case 'lg':
    case 'big':
    case '16':
    case '16px':
    case '19':
    case '19px':
    case '크게':
      return 'large';
    case 'xlarge':
    case 'x-large':
    case 'xl':
    case '2xl':
    case 'huge':
    case 'extra-large':
    case '18.5':
    case '18.5px':
    case '22':
    case '22px':
    case '아주 크게':
    case '아주크게':
      return 'xlarge';
    default:
      return null;
  }
}

function migrateSpeechRate(value: unknown): SpeechRate | null {
  let num: number;
  if (typeof value === 'number') {
    num = value;
  } else if (typeof value === 'string') {
    const cleaned = value.trim().toLowerCase().replace(/[x×]$/u, '').trim();
    if (cleaned.length === 0) {
      return null;
    }
    num = Number(cleaned);
  } else {
    return null;
  }

  if (!Number.isFinite(num)) {
    return null;
  }
  for (const allowed of SPEECH_RATES) {
    if (Math.abs(num - allowed) < 1e-6) {
      return allowed;
    }
  }
  return null;
}

function migrateSelectedTab(value: unknown): CategoryTab | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (TAB_SET.has(trimmed)) {
    return trimmed as CategoryTab;
  }
  if (trimmed === '상사' || trimmed === '조세' || trimmed === '상사/조세') {
    return '상사·조세';
  }
  if (trimmed === '전체' || trimmed === '대법원') {
    return '전원합의체';
  }
  if (trimmed === '보관함' || trimmed === '북마크') {
    return '내 판례함';
  }
  return null;
}

export function parsePartialUserSettings(input: unknown): Partial<UserSettings> | null {
  if (!isPlainObject(input)) {
    return null;
  }
  const partial: Partial<UserSettings> = {};
  if (hasOwn(input, 'theme')) {
    const theme = migrateTheme(input.theme);
    if (theme) {
      partial.theme = theme;
    }
  }
  if (hasOwn(input, 'fontSize')) {
    const fontSize = migrateFontSize(input.fontSize);
    if (fontSize) {
      partial.fontSize = fontSize;
    }
  }
  if (hasOwn(input, 'speechRate')) {
    const speechRate = migrateSpeechRate(input.speechRate);
    if (speechRate !== null) {
      partial.speechRate = speechRate;
    }
  }
  if (hasOwn(input, 'selectedTab')) {
    const selectedTab = migrateSelectedTab(input.selectedTab);
    if (selectedTab) {
      partial.selectedTab = selectedTab;
    }
  }
  return partial;
}

/**
 * Parses and migrates stored `UserSettings` (including legacy font sizes and numeric/string
 * speech rates), failing closed per-field to `DEFAULT_USER_SETTINGS`. Never throws.
 */
export function parseUserSettings(input: unknown): UserSettings {
  try {
    const partial = parsePartialUserSettings(input);
    if (!partial) {
      return { ...DEFAULT_USER_SETTINGS };
    }
    return {
      version: SCHEMA_VERSION,
      theme: partial.theme ?? DEFAULT_USER_SETTINGS.theme,
      fontSize: partial.fontSize ?? DEFAULT_USER_SETTINGS.fontSize,
      speechRate: partial.speechRate ?? DEFAULT_USER_SETTINGS.speechRate,
      selectedTab: partial.selectedTab ?? DEFAULT_USER_SETTINGS.selectedTab,
    };
  } catch {
    return { ...DEFAULT_USER_SETTINGS };
  }
}

/**
 * Fail-closed parser for a `BookmarkEntry`. Never throws.
 */
export function parseBookmarkEntry(input: unknown): BookmarkEntry | null {
  try {
    if (!isPlainObject(input)) {
      return null;
    }

    const precedentId = readNonEmptyString(input.precedentId);
    const savedAt = normalizeIsoTimestamp(input.savedAt);
    if (!precedentId || !savedAt) {
      return null;
    }

    let folder = DEFAULT_BOOKMARK_FOLDER;
    if (input.folder !== undefined) {
      if (typeof input.folder !== 'string') {
        return null;
      }
      const trimmedFolder = input.folder.trim();
      if (trimmedFolder.length > 0) {
        folder = trimmedFolder;
      }
    }

    let note = '';
    if (input.note !== undefined) {
      if (typeof input.note !== 'string') {
        return null;
      }
      note = input.note;
    }

    let snapshot: Precedent | undefined;
    if (input.snapshot !== undefined && input.snapshot !== null) {
      const parsedSnapshot = parsePrecedent(input.snapshot);
      if (!parsedSnapshot || parsedSnapshot.id !== precedentId) {
        return null;
      }
      snapshot = parsedSnapshot;
    }

    return snapshot
      ? { precedentId, folder, note, savedAt, snapshot }
      : { precedentId, folder, note, savedAt };
  } catch {
    return null;
  }
}

/**
 * Fail-closed parser for an exported `LibraryBackup` JSON payload. Never throws.
 */
export function parseLibraryBackup(input: unknown): LibraryBackup | null {
  try {
    if (!isPlainObject(input)) {
      return null;
    }

    if (
      typeof input.version !== 'number' ||
      !Number.isInteger(input.version) ||
      input.version !== SCHEMA_VERSION
    ) {
      return null;
    }

    const exportedAt = normalizeIsoTimestamp(input.exportedAt);
    if (!exportedAt) {
      return null;
    }

    if (!Array.isArray(input.bookmarks) || !Array.isArray(input.readIds)) {
      return null;
    }

    const seenBookmarkIds = new Set<string>();
    const bookmarks: BookmarkEntry[] = [];
    for (const rawEntry of input.bookmarks) {
      const parsed = parseBookmarkEntry(rawEntry);
      if (!parsed) {
        return null;
      }
      if (!seenBookmarkIds.has(parsed.precedentId)) {
        seenBookmarkIds.add(parsed.precedentId);
        bookmarks.push(parsed);
      }
    }

    const seenReadIds = new Set<string>();
    const readIds: string[] = [];
    for (const rawId of input.readIds) {
      const id = readNonEmptyString(rawId);
      if (!id) {
        return null;
      }
      if (!seenReadIds.has(id)) {
        seenReadIds.add(id);
        readIds.push(id);
      }
    }

    let settings: Partial<UserSettings> | undefined;
    if (input.settings !== undefined && input.settings !== null) {
      const parsedSettings = parsePartialUserSettings(input.settings);
      if (!parsedSettings) {
        return null;
      }
      if (Object.keys(parsedSettings).length > 0) {
        settings = parsedSettings;
      }
    }

    return settings
      ? { version: input.version, exportedAt, settings, bookmarks, readIds }
      : { version: input.version, exportedAt, bookmarks, readIds };
  } catch {
    return null;
  }
}
