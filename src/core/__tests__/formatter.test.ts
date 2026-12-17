import { describe, expect, it } from 'vitest';
import {
  buildSpeechScript,
  formatDecisionLine,
  formatKoreanDate,
  formatShareText,
  splitLegalParagraphs,
} from '../formatter.ts';
import { SEED_PRECEDENTS } from '../seed.ts';
import type { Precedent } from '../schema.ts';

function makePrecedent(overrides: Partial<Precedent> = {}): Precedent {
  return {
    id: 'prec-1',
    caseNumber: '2023다245678',
    court: '대법원',
    decisionDate: '2025-12-18',
    isEnBanc: true,
    category: '민사',
    title: '담보신탁된 임대차 목적물의 보증금 반환책임',
    issues: '[1] 주택임대차보호법 대항력 [2] 신탁원부 기재의 효력',
    summary:
      '대항력을 갖춘 임차인에 대하여 양수인은 임대인의 지위를 승계한다. 신탁원부 특약만으로 면책을 주장할 수 없다.',
    referencedStatutes: ['주택임대차보호법 제3조'],
    referencedCases: [],
    fullText: '1. 사건 개요\n내용',
    sourceUrl: 'https://www.law.go.kr/LSW/precSc.do?menuId=7&query=2023%EB%8B%A4245678',
    ...overrides,
  };
}

describe('formatter: formatKoreanDate & formatDecisionLine', () => {
  it('formats Korean citation dates and court decision lines accurately', () => {
    expect(formatKoreanDate('2025-12-18')).toBe('2025. 12. 18.');
    expect(formatKoreanDate('2025-03-05')).toBe('2025. 3. 5.');

    expect(formatDecisionLine(makePrecedent())).toBe(
      '대법원 2025. 12. 18. 선고 2023다245678 전원합의체 판결',
    );
    expect(
      formatDecisionLine(
        makePrecedent({
          isEnBanc: false,
          decisionDate: '2025-03-05',
          caseNumber: '2024다261032',
        }),
      ),
    ).toBe('대법원 2025. 3. 5. 선고 2024다261032 판결');
    expect(
      formatDecisionLine(
        makePrecedent({
          court: '헌법재판소',
          category: '헌재',
          isEnBanc: true,
          decisionDate: '2025-11-20',
          caseNumber: '2022헌바318',
        }),
      ),
    ).toBe('헌법재판소 2025. 11. 20. 선고 2022헌바318 전원재판부 결정');
    expect(
      formatDecisionLine(
        makePrecedent({
          court: '헌법재판소',
          category: '헌재',
          isEnBanc: false,
          decisionDate: '2025-11-20',
          caseNumber: '2022헌마100',
        }),
      ),
    ).toBe('헌법재판소 2025. 11. 20. 선고 2022헌마100 결정');
  });
});

describe('formatter: splitLegalParagraphs', () => {
  it('splits on Korean legal structural markers and double newlines without dropping text', () => {
    const raw =
      '1. 원심의 판단\r\n원심은 청구를 기각하였다. 2. 대법원의 판단 가. 관련 법리\r\n[1] 대항력을 갖춘 임차인은 보호된다. [2] 신탁특약은 제3자에게 대항할 수 없다.\n\n[다수의견] 원심을 파기한다. [반대의견] 상고를 기각함이 타당하다.';

    const paragraphs = splitLegalParagraphs(raw);
    expect(paragraphs).toEqual([
      '1. 원심의 판단 원심은 청구를 기각하였다.',
      '2. 대법원의 판단',
      '가. 관련 법리',
      '[1] 대항력을 갖춘 임차인은 보호된다.',
      '[2] 신탁특약은 제3자에게 대항할 수 없다.',
      '[다수의견] 원심을 파기한다.',
      '[반대의견] 상고를 기각함이 타당하다.',
    ]);

    const stripWs = (s: string) => s.replace(/\s+/g, '');
    expect(stripWs(paragraphs.join(''))).toBe(stripWs(raw));
  });

  it('never splits calendar dates, decimals, or Korean verb endings containing 다.', () => {
    const text =
      '대법원 2025. 12. 18. 선고 판결에 따르면 원고의 주장은 이유 있다. 그리고 피고의 항변도 받아들이지 않았다. 손해액은 1.5배로 산정한다.';
    const paragraphs = splitLegalParagraphs(text);
    expect(paragraphs).toEqual([text]);
  });

  it('handles additional opinion labels [별개의견] and [보충의견]', () => {
    const text =
      '[다수의견] 요건이 충족된다. [별개의견] 결론에는 동의하나 이유가 다르다. [보충의견] 입법적 보완이 필요하다.';
    expect(splitLegalParagraphs(text)).toEqual([
      '[다수의견] 요건이 충족된다.',
      '[별개의견] 결론에는 동의하나 이유가 다르다.',
      '[보충의견] 입법적 보완이 필요하다.',
    ]);
  });

  it('keeps [1] and numbered markers (1., 2.) grouped with following Korean sub-item and fails closed on empty/non-string', () => {
    expect(splitLegalParagraphs('[1] 가. 임차인의 권리 [2] 나. 수탁자의 의무')).toEqual([
      '[1] 가. 임차인의 권리',
      '[2] 나. 수탁자의 의무',
    ]);
    expect(splitLegalParagraphs('1. 가. 원고의 주장\n2. 나. 피고의 주장')).toEqual([
      '1. 가. 원고의 주장',
      '2. 나. 피고의 주장',
    ]);
    expect(splitLegalParagraphs('서론이다. 1. 가. 원고의 주장이다. 2. 나. 피고의 주장.')).toEqual([
      '서론이다.',
      '1. 가. 원고의 주장이다.',
      '2. 나. 피고의 주장.',
    ]);
    expect(splitLegalParagraphs('')).toEqual([]);
    expect(splitLegalParagraphs('   \n\n  ')).toEqual([]);
    expect(splitLegalParagraphs(null as unknown as string)).toEqual([]);
  });

  it('regression: handles huge whitespace runs and repeated newlines linearly without quadratic backtracking', () => {
    expect(splitLegalParagraphs(`앞문장.${' '.repeat(50_000)}뒷문장.`)).toEqual([
      '앞문장. 뒷문장.',
    ]);
    expect(splitLegalParagraphs(`앞문장.${'\u2003'.repeat(50_000)}뒷문장.`)).toEqual([
      '앞문장. 뒷문장.',
    ]);
    expect(splitLegalParagraphs(`${'\n '.repeat(25_000)}끝문장.`)).toEqual(['끝문장.']);
  });
});

describe('formatter: formatShareText & buildSpeechScript', () => {
  it('formats executive KakaoTalk/email summary with safe law.go.kr link and omits unsafe links', () => {
    const safeShare = formatShareText(makePrecedent());
    expect(safeShare).toContain('[전원합의체 판례]');
    expect(safeShare).toContain('2023다245678');
    expect(safeShare).toContain('2025. 12. 18.');
    expect(safeShare).toContain('대항력을 갖춘 임차인에 대하여');
    expect(safeShare).toContain('https://www.law.go.kr/');

    const unsafeShare = formatShareText(
      makePrecedent({ sourceUrl: 'javascript:alert(1)' }),
    );
    expect(unsafeShare).not.toContain('javascript:');
    expect(unsafeShare).not.toContain('원문 보기');
  });

  it('builds calm Korean TTS script stripping clunky bracket noise', () => {
    const script = buildSpeechScript(
      makePrecedent({
        issues: '【판시사항】 [1] 대항력 요건 [2] 신탁원부 효력',
        summary: '[다수의견] 보증금 반환책임을 인정한다.',
      }),
    );

    expect(script).toContain('대법원 2025년 12월 18일 선고 2023다245678 전원합의체 판결입니다.');
    expect(script).toContain('판시사항입니다.');
    expect(script).toContain('판결요지입니다.');
    expect(script).toContain('다수의견.');
    expect(script).not.toMatch(/[\[\]【】〔〕]/);

    const noIssues = buildSpeechScript(makePrecedent({ issues: '   ' }));
    expect(noIssues).not.toContain('판시사항입니다.');
    expect(noIssues).toContain('판결요지입니다.');
  });

  it('regression: avoids ReDoS on unclosed or repeated brackets in buildSpeechScript', () => {
    const baseline = SEED_PRECEDENTS[0]!;
    const unclosedSpaces = buildSpeechScript({
      ...baseline,
      title: '제목',
      issues: '',
      summary: `[${' '.repeat(25_000)}x`,
    });
    expect(unclosedSpaces).toBe(
      '제목. 대법원 2025년 12월 18일 선고 2023다245678 전원합의체 판결입니다. 판결요지입니다. x.',
    );

    const repeatedOpens = buildSpeechScript({
      ...baseline,
      title: '제목',
      issues: '【'.repeat(25_000),
      summary: '['.repeat(25_000),
    });
    expect(repeatedOpens).toBe(
      '제목. 대법원 2025년 12월 18일 선고 2023다245678 전원합의체 판결입니다.',
    );
  });

  it('regression: fails closed without throwing on null/undefined/missing court in formatter helpers', () => {
    const missingCourt = {
      ...SEED_PRECEDENTS[0]!,
      court: undefined as unknown as string,
    };

    expect(formatDecisionLine(missingCourt)).toBe(
      '대법원 2025. 12. 18. 선고 2023다245678 전원합의체 판결',
    );
    expect(formatShareText(missingCourt)).toContain('2023다245678');
    expect(buildSpeechScript(missingCourt)).toContain(
      '대법원 2025년 12월 18일 선고 2023다245678 전원합의체 판결입니다.',
    );

    expect(formatDecisionLine(null as unknown as Precedent)).toBe('');
    expect(formatDecisionLine(undefined as unknown as Precedent)).toBe('');
    expect(formatDecisionLine({} as Precedent)).toBe('');

    expect(formatShareText(null as unknown as Precedent)).toBe('');
    expect(formatShareText(undefined as unknown as Precedent)).toBe('');
    expect(formatShareText({} as Precedent)).toBe('');

    expect(buildSpeechScript(null as unknown as Precedent)).toBe('');
    expect(buildSpeechScript(undefined as unknown as Precedent)).toBe('');
    expect(buildSpeechScript({} as Precedent)).toBe('');
  });
});
