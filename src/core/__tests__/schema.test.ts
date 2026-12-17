import { describe, expect, it } from 'vitest';
import {
  DEFAULT_USER_SETTINGS,
  FONT_SIZE_SPECS,
  SCHEMA_VERSION,
  isLawGoKrUrl,
  normalizeDecisionDate,
  normalizeIsoTimestamp,
  parseBookmarkEntry,
  parseFeedPayload,
  parseLibraryBackup,
  parsePrecedent,
  parseUserSettings,
  sanitizeSourceUrl,
  type Precedent,
} from '../schema.ts';

function makeValidPrecedent(overrides: Partial<Precedent> = {}): Precedent {
  return {
    id: 'prec-test-1',
    caseNumber: '2023다245678',
    court: '대법원',
    decisionDate: '2025-12-18',
    isEnBanc: true,
    category: '민사',
    title: '테스트 판례 제목',
    issues: '[1] 테스트 판시사항',
    summary: '테스트 판결요지 본문입니다.',
    referencedStatutes: ['민법 제750조'],
    referencedCases: ['대법원 2020. 1. 1. 선고 2019다12345 판결'],
    fullText: '1. 사건의 개요\n본문 내용입니다.',
    sourceUrl: 'https://www.law.go.kr/LSW/precSc.do?menuId=7&query=2023%EB%8B%A4245678',
    ...overrides,
  };
}

describe('schema: URL validation', () => {
  it('allows valid https and http URLs and trims surrounding whitespace', () => {
    expect(sanitizeSourceUrl('  https://www.law.go.kr/LSW/precInfoP.do?mode=0&precSeq=1  ')).toBe(
      'https://www.law.go.kr/LSW/precInfoP.do?mode=0&precSeq=1',
    );
    expect(sanitizeSourceUrl('http://law.go.kr/main.do')).toBe('http://law.go.kr/main.do');
  });

  it('rejects dangerous schemes, credentials, control chars, relative paths, and non-strings', () => {
    expect(sanitizeSourceUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeSourceUrl('JAVASCRIPT:alert(document.cookie)')).toBe('');
    expect(sanitizeSourceUrl('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(sanitizeSourceUrl('vbscript:msgbox(1)')).toBe('');
    expect(sanitizeSourceUrl('file:///etc/passwd')).toBe('');
    expect(sanitizeSourceUrl('/LSW/precInfoP.do')).toBe('');
    expect(sanitizeSourceUrl('//evil.example.com/phish')).toBe('');
    expect(sanitizeSourceUrl('https://user:pass@www.law.go.kr/')).toBe('');
    expect(sanitizeSourceUrl('https://www.law.go.kr/\nInjected')).toBe('');
    expect(sanitizeSourceUrl('java\u0000script:alert(1)')).toBe('');
    expect(sanitizeSourceUrl(`https://www.law.go.kr/${'a'.repeat(4100)}`)).toBe('');
    expect(sanitizeSourceUrl(null)).toBe('');
    expect(sanitizeSourceUrl(undefined)).toBe('');
    expect(sanitizeSourceUrl(123)).toBe('');
    expect(sanitizeSourceUrl({})).toBe('');
  });

  it('checks strict law.go.kr domain boundaries without substring spoofing', () => {
    expect(isLawGoKrUrl('https://law.go.kr/LSW/main.do')).toBe(true);
    expect(isLawGoKrUrl('https://www.law.go.kr/LSW/precSc.do')).toBe(true);
    expect(isLawGoKrUrl('http://open.law.go.kr/DRF/lawService.do')).toBe(true);
    expect(isLawGoKrUrl('https://evil-law.go.kr.attacker.com/')).toBe(false);
    expect(isLawGoKrUrl('https://law.go.kr.evil.com/')).toBe(false);
    expect(isLawGoKrUrl('https://example.com/?next=law.go.kr')).toBe(false);
    expect(isLawGoKrUrl('javascript:alert("law.go.kr")')).toBe(false);
  });
});

describe('schema: date and timestamp normalization', () => {
  it('normalizes Korean and compact court dates to YYYY-MM-DD', () => {
    expect(normalizeDecisionDate('2025-12-18')).toBe('2025-12-18');
    expect(normalizeDecisionDate('2025. 12. 18.')).toBe('2025-12-18');
    expect(normalizeDecisionDate('2025.3.5.')).toBe('2025-03-05');
    expect(normalizeDecisionDate('2025/03/05')).toBe('2025-03-05');
    expect(normalizeDecisionDate('20250305')).toBe('2025-03-05');
    expect(normalizeDecisionDate('2024-02-29')).toBe('2024-02-29');
    expect(normalizeDecisionDate('2000-02-29')).toBe('2000-02-29');
  });

  it('fails closed on invalid calendar dates, leap-year violations, and malformed inputs', () => {
    expect(normalizeDecisionDate('2023-02-29')).toBeNull();
    expect(normalizeDecisionDate('1900-02-29')).toBeNull();
    expect(normalizeDecisionDate('2025-02-30')).toBeNull();
    expect(normalizeDecisionDate('2025-13-01')).toBeNull();
    expect(normalizeDecisionDate('2025-04-31')).toBeNull();
    expect(normalizeDecisionDate('1899-12-31')).toBeNull();
    expect(normalizeDecisionDate('2101-01-01')).toBeNull();
    expect(normalizeDecisionDate('invalid-date')).toBeNull();
    expect(normalizeDecisionDate(20251218)).toBeNull();
    expect(normalizeDecisionDate(null)).toBeNull();
  });

  it('validates ISO timestamps deterministically', () => {
    expect(normalizeIsoTimestamp('2025-12-18')).toBe('2025-12-18');
    expect(normalizeIsoTimestamp('2025-12-18T09:30:00Z')).toBe('2025-12-18T09:30:00Z');
    expect(normalizeIsoTimestamp('2025-12-18T09:30:00.123+09:00')).toBe(
      '2025-12-18T09:30:00.123+09:00',
    );
    expect(normalizeIsoTimestamp('2025-02-30T00:00:00Z')).toBeNull();
    expect(normalizeIsoTimestamp('2025-12-18T24:00:00Z')).toBeNull();
    expect(normalizeIsoTimestamp('2025-12-18T12:60:00Z')).toBeNull();
    expect(normalizeIsoTimestamp('')).toBeNull();
    expect(normalizeIsoTimestamp(null)).toBeNull();
  });
});

describe('schema: parsePrecedent & parseFeedPayload', () => {
  it('parses valid precedent, normalizes date, and sanitizes unsafe sourceUrl', () => {
    const parsed = parsePrecedent(
      makeValidPrecedent({
        decisionDate: '2025. 12. 18.',
        sourceUrl: 'javascript:alert(1)',
      }),
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.decisionDate).toBe('2025-12-18');
    expect(parsed?.sourceUrl).toBe('');
  });

  it('fails closed on invalid precedent shapes without throwing', () => {
    expect(parsePrecedent(null)).toBeNull();
    expect(parsePrecedent(undefined)).toBeNull();
    expect(parsePrecedent('string')).toBeNull();
    expect(parsePrecedent([])).toBeNull();
    expect(parsePrecedent(new Date())).toBeNull();
    expect(parsePrecedent(makeValidPrecedent({ id: '   ' }))).toBeNull();
    expect(parsePrecedent(makeValidPrecedent({ caseNumber: '' }))).toBeNull();
    expect(parsePrecedent(makeValidPrecedent({ decisionDate: '2025-02-30' }))).toBeNull();
    expect(parsePrecedent({ ...makeValidPrecedent(), isEnBanc: 'true' })).toBeNull();
    expect(parsePrecedent({ ...makeValidPrecedent(), category: '노동' })).toBeNull();
    expect(parsePrecedent({ ...makeValidPrecedent(), referencedStatutes: [123] })).toBeNull();
    expect(parsePrecedent({ ...makeValidPrecedent(), referencedCases: 'none' })).toBeNull();
    expect(parsePrecedent({ ...makeValidPrecedent(), sourceUrl: 42 })).toBeNull();

    const throwingProxy = new Proxy(
      {},
      {
        get() {
          throw new Error('boom');
        },
      },
    );
    expect(parsePrecedent(throwingProxy)).toBeNull();
  });

  it('parses valid FeedPayload, deduplicates ids, and rejects malformed feeds', () => {
    const first = makeValidPrecedent({ id: 'p-1' });
    const duplicate = makeValidPrecedent({ id: 'p-1', title: '중복' });
    const parsed = parseFeedPayload({
      version: SCHEMA_VERSION,
      generatedAt: '2025-12-18T00:00:00Z',
      source: 'law.go.kr',
      precedents: [first, duplicate],
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.precedents).toHaveLength(1);
    expect(parsed?.precedents[0]?.title).toBe('테스트 판례 제목');

    expect(
      parseFeedPayload({
        version: 99,
        generatedAt: '2025-12-18T00:00:00Z',
        source: 'law.go.kr',
        precedents: [],
      }),
    ).toBeNull();
    expect(
      parseFeedPayload({
        version: SCHEMA_VERSION,
        generatedAt: 'bad-date',
        source: 'law.go.kr',
        precedents: [],
      }),
    ).toBeNull();
    expect(
      parseFeedPayload({
        version: SCHEMA_VERSION,
        generatedAt: '2025-12-18T00:00:00Z',
        source: 'untrusted',
        precedents: [],
      }),
    ).toBeNull();
    expect(
      parseFeedPayload({
        version: SCHEMA_VERSION,
        generatedAt: '2025-12-18T00:00:00Z',
        source: 'seed',
        precedents: [{ broken: true }],
      }),
    ).toBeNull();
  });
});

describe('schema: parseUserSettings & legacy migrations', () => {
  it('exposes expected font specs and default user settings', () => {
    expect(FONT_SIZE_SPECS.base).toMatchObject({ label: '기본', metaPx: 14, bodyPx: 17 });
    expect(FONT_SIZE_SPECS.large).toMatchObject({ label: '크게', metaPx: 16, bodyPx: 19 });
    expect(FONT_SIZE_SPECS.xlarge).toMatchObject({
      label: '아주 크게',
      metaPx: 18.5,
      bodyPx: 22,
    });
    expect(DEFAULT_USER_SETTINGS).toEqual({
      version: 1,
      theme: 'light',
      fontSize: 'base',
      speechRate: 1.0,
      selectedTab: '전원합의체',
    });
  });

  it('migrates legacy font sizes, themes, tabs, and speech rates safely', () => {
    expect(parseUserSettings({ fontSize: 'normal' }).fontSize).toBe('base');
    expect(parseUserSettings({ fontSize: 'sm' }).fontSize).toBe('base');
    expect(parseUserSettings({ fontSize: 'md' }).fontSize).toBe('base');
    expect(parseUserSettings({ fontSize: '14px' }).fontSize).toBe('base');
    expect(parseUserSettings({ fontSize: 'lg' }).fontSize).toBe('large');
    expect(parseUserSettings({ fontSize: '16px' }).fontSize).toBe('large');
    expect(parseUserSettings({ fontSize: 'xl' }).fontSize).toBe('xlarge');
    expect(parseUserSettings({ fontSize: '18.5px' }).fontSize).toBe('xlarge');
    expect(parseUserSettings({ fontSize: 18.5 }).fontSize).toBe('xlarge');

    expect(parseUserSettings({ speechRate: 0.9 }).speechRate).toBe(0.9);
    expect(parseUserSettings({ speechRate: '1.1×' }).speechRate).toBe(1.1);
    expect(parseUserSettings({ speechRate: '1' }).speechRate).toBe(1.0);
    expect(parseUserSettings({ speechRate: 0.9000000001 }).speechRate).toBe(0.9);

    expect(parseUserSettings({ theme: 'charcoal' }).theme).toBe('dark');
    expect(parseUserSettings({ theme: 'ivory' }).theme).toBe('light');
    expect(parseUserSettings({ selectedTab: '상사' }).selectedTab).toBe('상사·조세');
    expect(parseUserSettings({ selectedTab: '보관함' }).selectedTab).toBe('내 판례함');
  });

  it('fails closed per field and never throws on corrupt or adversarial inputs', () => {
    expect(parseUserSettings(null)).toEqual(DEFAULT_USER_SETTINGS);
    expect(parseUserSettings(undefined)).toEqual(DEFAULT_USER_SETTINGS);
    expect(parseUserSettings('corrupt')).toEqual(DEFAULT_USER_SETTINGS);
    expect(parseUserSettings([])).toEqual(DEFAULT_USER_SETTINGS);

    const partialCorrupt = parseUserSettings({
      version: 0,
      theme: 'dark',
      fontSize: '999px',
      speechRate: 2.5,
      selectedTab: '내 판례함',
    });
    expect(partialCorrupt).toEqual({
      version: 1,
      theme: 'dark',
      fontSize: 'base',
      speechRate: 1.0,
      selectedTab: '내 판례함',
    });

    expect(parseUserSettings({ speechRate: Number.NaN }).speechRate).toBe(1.0);
    expect(parseUserSettings({ speechRate: Number.POSITIVE_INFINITY }).speechRate).toBe(1.0);
    expect(parseUserSettings({ speechRate: -1 }).speechRate).toBe(1.0);

    const evilObj = JSON.parse('{"__proto__":{"polluted":true},"theme":"dark"}');
    const safeResult = parseUserSettings(evilObj);
    expect(safeResult.theme).toBe('dark');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('schema: parseBookmarkEntry & parseLibraryBackup', () => {
  it('parses valid BookmarkEntry with optional snapshot and defaults missing folder/note', () => {
    const basic = parseBookmarkEntry({
      precedentId: 'prec-1',
      savedAt: '2025-12-18T10:00:00Z',
    });
    expect(basic).toEqual({
      precedentId: 'prec-1',
      folder: '기본 보관함',
      note: '',
      savedAt: '2025-12-18T10:00:00Z',
    });

    const withSnapshot = parseBookmarkEntry({
      precedentId: 'prec-test-1',
      folder: '임대차',
      note: '중요 판례',
      savedAt: '2025-12-18T10:00:00Z',
      snapshot: makeValidPrecedent({ id: 'prec-test-1' }),
    });
    expect(withSnapshot?.snapshot?.id).toBe('prec-test-1');
  });

  it('rejects invalid BookmarkEntry and mismatched snapshot id', () => {
    expect(parseBookmarkEntry(null)).toBeNull();
    expect(parseBookmarkEntry({ precedentId: '', savedAt: '2025-12-18T10:00:00Z' })).toBeNull();
    expect(parseBookmarkEntry({ precedentId: 'p1', savedAt: 'invalid' })).toBeNull();
    expect(
      parseBookmarkEntry({
        precedentId: 'p1',
        folder: 123,
        savedAt: '2025-12-18T10:00:00Z',
      }),
    ).toBeNull();
    expect(
      parseBookmarkEntry({
        precedentId: 'p1',
        savedAt: '2025-12-18T10:00:00Z',
        snapshot: makeValidPrecedent({ id: 'different-id' }),
      }),
    ).toBeNull();
    expect(
      parseBookmarkEntry({
        precedentId: 'p1',
        savedAt: '2025-12-18T10:00:00Z',
        snapshot: 'corrupt',
      }),
    ).toBeNull();
  });

  it('parses valid LibraryBackup with legacy settings migration and rejects malformed backups', () => {
    const backup = parseLibraryBackup({
      version: SCHEMA_VERSION,
      exportedAt: '2025-12-18T12:00:00Z',
      settings: { fontSize: 'lg', theme: 'dark' },
      bookmarks: [
        { precedentId: 'p1', folder: '민사', note: '메모', savedAt: '2025-12-18T10:00:00Z' },
        { precedentId: 'p1', folder: '중복', note: '무시', savedAt: '2025-12-18T11:00:00Z' },
      ],
      readIds: ['p1', 'p2', 'p1'],
    });
    expect(backup).toEqual({
      version: 1,
      exportedAt: '2025-12-18T12:00:00Z',
      settings: { fontSize: 'large', theme: 'dark' },
      bookmarks: [
        { precedentId: 'p1', folder: '민사', note: '메모', savedAt: '2025-12-18T10:00:00Z' },
      ],
      readIds: ['p1', 'p2'],
    });

    expect(parseLibraryBackup(null)).toBeNull();
    expect(
      parseLibraryBackup({
        version: 2,
        exportedAt: '2025-12-18T12:00:00Z',
        bookmarks: [],
        readIds: [],
      }),
    ).toBeNull();
    expect(
      parseLibraryBackup({
        version: 1,
        exportedAt: '2025-12-18T12:00:00Z',
        bookmarks: [{ bad: true }],
        readIds: [],
      }),
    ).toBeNull();
    expect(
      parseLibraryBackup({
        version: 1,
        exportedAt: '2025-12-18T12:00:00Z',
        bookmarks: [],
        readIds: ['valid', ''],
      }),
    ).toBeNull();
    expect(
      parseLibraryBackup({
        version: 1,
        exportedAt: '2025-12-18T12:00:00Z',
        settings: 'bad-settings',
        bookmarks: [],
        readIds: [],
      }),
    ).toBeNull();
  });
});
