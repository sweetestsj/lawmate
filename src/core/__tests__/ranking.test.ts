import { describe, expect, it } from 'vitest';
import { comparePrecedents, filterByTab, searchPrecedents, sortPrecedents } from '../ranking.ts';
import type { BookmarkEntry, CategoryTab, Precedent } from '../schema.ts';

function makePrecedent(overrides: Partial<Precedent>): Precedent {
  return {
    id: 'id-default',
    caseNumber: '2025다10000',
    court: '대법원',
    decisionDate: '2025-12-01',
    isEnBanc: false,
    category: '민사',
    title: '기본 제목',
    issues: '기본 판시사항',
    summary: '기본 판결요지',
    referencedStatutes: ['민법 제1조'],
    referencedCases: [],
    fullText: '전문',
    sourceUrl: 'https://www.law.go.kr/',
    ...overrides,
  };
}

describe('ranking: comparePrecedents & sortPrecedents', () => {
  it('orders en banc first, then newest decisionDate descending, then deterministic id', () => {
    const olderEnBanc = makePrecedent({
      id: 'b-en-banc',
      isEnBanc: true,
      decisionDate: '2024-01-10',
    });
    const newerEnBanc = makePrecedent({
      id: 'a-en-banc',
      isEnBanc: true,
      decisionDate: '2025-12-18',
    });
    const newestRegular = makePrecedent({
      id: 'c-regular',
      isEnBanc: false,
      decisionDate: '2025-12-20',
    });
    const tieA = makePrecedent({
      id: 'd-tie-1',
      isEnBanc: false,
      decisionDate: '2025-12-05',
    });
    const tieB = makePrecedent({
      id: 'd-tie-2',
      isEnBanc: false,
      decisionDate: '2025. 12. 5.',
    });

    const input = [tieB, newestRegular, olderEnBanc, tieA, newerEnBanc];
    const snapshot = [...input];
    const sorted = sortPrecedents(input);

    expect(input).toEqual(snapshot);
    expect(sorted.map((p) => p.id)).toEqual([
      'a-en-banc',
      'b-en-banc',
      'c-regular',
      'd-tie-1',
      'd-tie-2',
    ]);
  });

  it('satisfies reflexivity, antisymmetry, and transitivity across all pairs and triples', () => {
    const samples: Precedent[] = [
      makePrecedent({ id: '1', isEnBanc: true, decisionDate: '2025-12-18' }),
      makePrecedent({ id: '2', isEnBanc: true, decisionDate: '2025-11-20' }),
      makePrecedent({ id: '3', isEnBanc: false, decisionDate: '2025-12-25' }),
      makePrecedent({ id: '4', isEnBanc: false, decisionDate: '2025-12-25' }),
      makePrecedent({ id: '5', isEnBanc: false, decisionDate: 'invalid' }),
    ];

    const sign = (n: number) => (n < 0 ? -1 : n > 0 ? 1 : 0);

    for (const a of samples) {
      expect(Object.is(comparePrecedents(a, a), 0)).toBe(true);
      for (const b of samples) {
        const ab = comparePrecedents(a, b);
        const ba = comparePrecedents(b, a);
        expect(Object.is(ab, -0)).toBe(false);
        const negBa = -sign(ba) === 0 ? 0 : -sign(ba);
        expect(sign(ab)).toBe(negBa);
        for (const c of samples) {
          const bc = comparePrecedents(b, c);
          const ac = comparePrecedents(a, c);
          if (ab <= 0 && bc <= 0) {
            expect(ac).toBeLessThanOrEqual(0);
          }
        }
      }
    }
  });
});

describe('ranking: filterByTab', () => {
  const civilEnBanc = makePrecedent({
    id: 'p-civil-eb',
    category: '민사',
    isEnBanc: true,
    decisionDate: '2025-12-10',
  });
  const constEnBanc = makePrecedent({
    id: 'p-const-eb',
    court: '헌법재판소',
    category: '헌재',
    isEnBanc: true,
    decisionDate: '2025-12-15',
  });
  const criminal = makePrecedent({ id: 'p-crim', category: '형사', decisionDate: '2025-12-12' });
  const admin = makePrecedent({ id: 'p-admin', category: '행정', decisionDate: '2025-12-11' });
  const commercial = makePrecedent({ id: 'p-comm', category: '상사', decisionDate: '2025-12-14' });
  const family = makePrecedent({ id: 'p-fam', category: '가사', decisionDate: '2025-12-09' });

  const all = [family, criminal, civilEnBanc, commercial, constEnBanc, admin];

  it('filters each tab accurately and sorts results', () => {
    expect(filterByTab(all, '전원합의체').map((p) => p.id)).toEqual(['p-const-eb', 'p-civil-eb']);
    expect(filterByTab(all, '민사').map((p) => p.id)).toEqual(['p-civil-eb']);
    expect(filterByTab(all, '형사').map((p) => p.id)).toEqual(['p-crim']);
    expect(filterByTab(all, '행정').map((p) => p.id)).toEqual(['p-admin']);
    expect(filterByTab(all, '상사·조세').map((p) => p.id)).toEqual(['p-comm']);
    expect(filterByTab(all, '가사').map((p) => p.id)).toEqual(['p-fam']);
  });

  it('filters 내 판례함 with either Set or string array and fails closed on invalid tab', () => {
    expect(filterByTab(all, '내 판례함', new Set(['p-fam', 'p-const-eb'])).map((p) => p.id)).toEqual([
      'p-const-eb',
      'p-fam',
    ]);
    expect(filterByTab(all, '내 판례함', ['p-crim']).map((p) => p.id)).toEqual(['p-crim']);
    expect(filterByTab(all, '내 판례함')).toEqual([]);
    expect(filterByTab(all, 'unknown-tab' as CategoryTab)).toEqual([]);
  });
});

describe('ranking: searchPrecedents', () => {
  const lease = makePrecedent({
    id: 'p-lease',
    caseNumber: '2023다245678',
    isEnBanc: true,
    decisionDate: '2025-12-18',
    title: '담보신탁 임차인 보증금 반환책임',
    issues: '주택임대차보호법상 대항력 판단',
    summary: '임차인의 보증금 반환청구를 인용한 사례',
    referencedStatutes: ['주택임대차보호법 제3조 제4항'],
  });
  const ai = makePrecedent({
    id: 'p-ai',
    caseNumber: '2024다219840',
    isEnBanc: false,
    decisionDate: '2025-12-04',
    title: '생성형 AI 학습데이터와 저작권 공정이용',
    issues: '기계학습 크롤링과 Fair Use',
    summary: '상업적 AI 학습과 시장 대체 효과',
    referencedStatutes: ['저작권법 제35조의5'],
  });
  const bookmarks: BookmarkEntry[] = [
    {
      precedentId: 'p-ai',
      folder: '지식재산권',
      note: '세미나 발표 핵심 참고자료',
      savedAt: '2025-12-18T00:00:00Z',
    },
  ];

  it('matches caseNumber with or without spaces and supports case-insensitive multi-token search', () => {
    expect(searchPrecedents([ai, lease], '2023다245678').map((p) => p.id)).toEqual(['p-lease']);
    expect(searchPrecedents([ai, lease], '2023 다 245678').map((p) => p.id)).toEqual(['p-lease']);
    expect(searchPrecedents([ai, lease], 'fair use').map((p) => p.id)).toEqual(['p-ai']);
    expect(searchPrecedents([ai, lease], '임차인 보증금').map((p) => p.id)).toEqual(['p-lease']);
    expect(searchPrecedents([ai, lease], '저작권법제35조의5').map((p) => p.id)).toEqual(['p-ai']);
  });

  it('matches optional bookmark folder and note when provided as array or Map', () => {
    expect(searchPrecedents([ai, lease], '지식재산권', bookmarks).map((p) => p.id)).toEqual(['p-ai']);
    expect(searchPrecedents([ai, lease], '세미나 발표', bookmarks).map((p) => p.id)).toEqual(['p-ai']);

    const bookmarkMap = new Map(bookmarks.map((b) => [b.precedentId, b]));
    expect(searchPrecedents([ai, lease], '핵심 참고자료', bookmarkMap).map((p) => p.id)).toEqual([
      'p-ai',
    ]);
  });

  it('treats regex metacharacters safely and returns all sorted precedents for blank query', () => {
    expect(searchPrecedents([ai, lease], '제3조.*+?^${}()|[]\\')).toEqual([]);
    expect(searchPrecedents([ai, lease], '   ').map((p) => p.id)).toEqual(['p-lease', 'p-ai']);
  });

  it('regression: fails closed without throwing on null, undefined, or malformed entries', () => {
    const malformedArray = [
      null as unknown as Precedent,
      undefined as unknown as Precedent,
      { id: 'partial-only', court: undefined, referencedStatutes: undefined } as unknown as Precedent,
      lease,
    ];

    expect(comparePrecedents(null as unknown as Precedent, lease)).toBe(1);
    expect(comparePrecedents(lease, null as unknown as Precedent)).toBe(-1);
    expect(comparePrecedents(null as unknown as Precedent, undefined as unknown as Precedent)).toBe(
      0,
    );

    expect(sortPrecedents(malformedArray).map((p) => p.id)).toEqual(['p-lease', 'partial-only']);
    expect(sortPrecedents(null as unknown as Precedent[])).toEqual([]);

    expect(filterByTab(malformedArray, '전원합의체').map((p) => p.id)).toEqual(['p-lease']);
    expect(filterByTab(null as unknown as Precedent[], '민사')).toEqual([]);
    expect(filterByTab(malformedArray, null as unknown as CategoryTab)).toEqual([]);

    expect(searchPrecedents(malformedArray, '2023다245678').map((p) => p.id)).toEqual([
      'p-lease',
    ]);
    expect(searchPrecedents(null as unknown as Precedent[], '임차인')).toEqual([]);
    expect(searchPrecedents(malformedArray, null as unknown as string).map((p) => p.id)).toEqual([
      'p-lease',
      'partial-only',
    ]);
  });
});
