import { normalizeDecisionDate, sanitizeSourceUrl, type Precedent } from './schema.ts';

const SPLIT_SENTINEL = '\u0000';

const OPINION_MARKER_PREFIX =
  '(?:다수의견|반대의견|별개의견|보충의견|소수의견|(?:대법관|재판관)[^\\]]{0,30}의견)';

const LINE_START_MARKER_REGEX = new RegExp(
  `^\\s*(?:\\[\\d+\\]|\\[${OPINION_MARKER_PREFIX}\\]|【[^】]+】|\\d{1,2}\\.\\s|[가나다라마바사아자차카타파하]\\.\\s)`,
);

const INLINE_BRACKET_REGEX = new RegExp(
  `\\s+(?=\\[\\d+\\]|\\[${OPINION_MARKER_PREFIX}\\]|【[^】]+】)`,
  'g',
);

const INLINE_KOREAN_SUBITEM_REGEX =
  /(\s+)(?=[가나다라마바사아자차카타파하]\.\s+[가-힣A-Za-z0-9[(「『"'])/g;

const INLINE_NUMBERED_ITEM_REGEX = /(\s+)(\d{1,2}\.\s+)(?=[가-힣A-Za-z[(「『"'])/g;

function formatKoreanDateParts(decisionDate: string): {
  year: number;
  month: number;
  day: number;
} | null {
  const normalized = normalizeDecisionDate(decisionDate);
  if (!normalized) {
    return null;
  }
  const parts = normalized.split('-');
  if (parts.length !== 3) {
    return null;
  }
  return {
    year: Number(parts[0]),
    month: Number(parts[1]),
    day: Number(parts[2]),
  };
}

/**
 * Formats an ISO/normalized decision date into Korean court citation style,
 * e.g. `2025-12-18` -> `2025. 12. 18.` and `2025-03-05` -> `2025. 3. 5.`.
 */
export function formatKoreanDate(decisionDate: string): string {
  if (typeof decisionDate !== 'string') {
    return '';
  }
  const parts = formatKoreanDateParts(decisionDate);
  if (!parts) {
    return decisionDate.trim();
  }
  return `${parts.year}. ${parts.month}. ${parts.day}.`;
}

function formatSpokenDate(decisionDate: string): string {
  const parts = formatKoreanDateParts(decisionDate);
  if (!parts) {
    return typeof decisionDate === 'string' ? decisionDate.trim() : '';
  }
  return `${parts.year}년 ${parts.month}월 ${parts.day}일`;
}

function isConstitutionalCourt(precedent: Precedent): boolean {
  return precedent.category === '헌재' || precedent.court.includes('헌법재판소');
}

/**
 * Formats the official Korean court citation line, e.g.:
 * - `대법원 2025. 12. 18. 선고 2023다245678 전원합의체 판결`
 * - `헌법재판소 2025. 11. 20. 선고 2022헌바318 전원재판부 결정`
 */
export function formatDecisionLine(precedent: Precedent): string {
  const court = (precedent.court ?? '').trim() || '대법원';
  const dateText = formatKoreanDate(precedent.decisionDate);
  const caseNumber = (precedent.caseNumber ?? '').trim();
  const isConstitutional = isConstitutionalCourt(precedent);

  const benchLabel = isConstitutional
    ? precedent.isEnBanc
      ? '전원재판부 결정'
      : '결정'
    : precedent.isEnBanc
      ? '전원합의체 판결'
      : '판결';

  return [court, dateText, '선고', caseNumber, benchLabel]
    .filter((segment) => segment.length > 0)
    .join(' ');
}

function splitInlineMarkers(block: string): string[] {
  const lines = block.split('\n');
  const joinedLines: string[] = [];

  for (const line of lines) {
    const trimmedLine = line.trim();
    if (trimmedLine.length === 0) {
      continue;
    }
    if (joinedLines.length > 0 && LINE_START_MARKER_REGEX.test(trimmedLine)) {
      joinedLines.push(`${SPLIT_SENTINEL}${trimmedLine}`);
    } else if (joinedLines.length > 0) {
      joinedLines.push(` ${trimmedLine}`);
    } else {
      joinedLines.push(trimmedLine);
    }
  }

  let combined = joinedLines.join('');
  combined = combined.replace(INLINE_BRACKET_REGEX, SPLIT_SENTINEL);
  combined = combined.replace(
    INLINE_KOREAN_SUBITEM_REGEX,
    (fullMatch, _ws: string, offset: number, source: string) => {
      const before = source.slice(0, offset).trimEnd();
      if (/\[\d+\]$/.test(before) || /【[^】]+】$/.test(before)) {
        return fullMatch;
      }
      return SPLIT_SENTINEL;
    },
  );

  combined = combined.replace(
    INLINE_NUMBERED_ITEM_REGEX,
    (fullMatch, _ws: string, marker: string, offset: number, source: string) => {
      const before = source.slice(0, offset).trimEnd();
      if (before.length === 0) {
        return fullMatch;
      }
      const lastChar = before[before.length - 1];
      if (!lastChar || !'.!?」』”)'.includes(lastChar)) {
        return fullMatch;
      }
      // Avoid splitting dates such as "2025. 12. 18. 선고"
      const charBeforePunct = before.length >= 2 ? before[before.length - 2] : '';
      if (lastChar === '.' && charBeforePunct !== undefined && /\d/.test(charBeforePunct)) {
        return fullMatch;
      }
      return `${SPLIT_SENTINEL}${marker}`;
    },
  );

  return combined
    .split(SPLIT_SENTINEL)
    .map((segment) => segment.replace(/\s+/g, ' ').trim())
    .filter((segment) => segment.length > 0);
}

/**
 * Splits dense Korean court rulings on double newlines and legal structural markers
 * (`[1]`, `[2]`, `1.`, `2.`, `가.`, `나.`, `[다수의견]`, `[반대의견]`) into
 * readable paragraphs without dropping text or splitting calendar dates.
 */
export function splitLegalParagraphs(text: string): string[] {
  if (typeof text !== 'string') {
    return [];
  }
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  if (normalized.length === 0) {
    return [];
  }

  const blocks = normalized.split(/\n\s*\n+/);
  const paragraphs: string[] = [];

  for (const block of blocks) {
    const trimmedBlock = block.trim();
    if (trimmedBlock.length === 0) {
      continue;
    }
    const segments = splitInlineMarkers(trimmedBlock);
    paragraphs.push(...segments);
  }

  return paragraphs;
}

/**
 * Formats an executive-ready Korean summary suitable for KakaoTalk or email sharing,
 * containing 사건번호, 선고일자, 핵심 판결요지, and sanitized `law.go.kr` source link.
 */
export function formatShareText(precedent: Precedent): string {
  const isConstitutional = isConstitutionalCourt(precedent);
  const badge = isConstitutional
    ? '[헌법재판소 결정]'
    : precedent.isEnBanc
      ? '[전원합의체 판례]'
      : `[오늘의 판례 · ${precedent.category}]`;

  const title = (precedent.title ?? '').trim();
  const decisionLine = formatDecisionLine(precedent);
  const summaryParagraphs = splitLegalParagraphs(precedent.summary ?? '');
  const summaryBody =
    summaryParagraphs.length > 0 ? summaryParagraphs.join('\n') : (precedent.summary ?? '').trim();
  const safeUrl = sanitizeSourceUrl(precedent.sourceUrl);

  const lines: string[] = [
    badge,
    title,
    decisionLine,
    '',
    '핵심 판결요지',
    summaryBody,
  ];

  if (safeUrl) {
    lines.push('', `원문 보기: ${safeUrl}`);
  }

  return lines.join('\n');
}

function stripBracketNoise(text: string): string {
  if (typeof text !== 'string') {
    return '';
  }
  let cleaned = text
    .replace(/【\s*(판시사항|판결요지|이유|주문)\s*】/g, '$1. ')
    .replace(/\[\s*\d+\s*\]/g, ' ')
    .replace(/\[\s*([^\]]+?)\s*\]/g, '$1. ')
    .replace(/[【】〔〕[\]]/g, ' ');

  cleaned = cleaned
    .replace(/\r\n?/g, '\n')
    .replace(/\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?])/g, '$1')
    .replace(/\.{2,}/g, '.')
    .trim();

  return cleaned;
}

function ensureSentenceEnding(text: string): string {
  if (!text) {
    return '';
  }
  const last = text[text.length - 1];
  if (last === '.' || last === '!' || last === '?') {
    return text;
  }
  return `${text}.`;
}

/**
 * Builds a calm Korean TTS (`ko-KR`) narration script from a precedent's title,
 * decision metadata, 판시사항, and 판결요지 while stripping clunky bracket noise.
 */
export function buildSpeechScript(precedent: Precedent): string {
  const court = (precedent.court ?? '').trim() || '대법원';
  const spokenDate = formatSpokenDate(precedent.decisionDate);
  const caseNumber = (precedent.caseNumber ?? '').trim();
  const isConstitutional = isConstitutionalCourt(precedent);
  const decisionKind = isConstitutional
    ? precedent.isEnBanc
      ? '전원재판부 결정'
      : '결정'
    : precedent.isEnBanc
      ? '전원합의체 판결'
      : '판결';

  const parts: string[] = [];

  const cleanTitle = ensureSentenceEnding(stripBracketNoise(precedent.title ?? ''));
  if (cleanTitle) {
    parts.push(cleanTitle);
  }

  const meta = `${court} ${spokenDate} 선고 ${caseNumber} ${decisionKind}입니다.`
    .replace(/\s+/g, ' ')
    .trim();
  parts.push(meta);

  const cleanIssues = ensureSentenceEnding(stripBracketNoise(precedent.issues ?? ''));
  if (cleanIssues) {
    parts.push(`판시사항입니다. ${cleanIssues}`);
  }

  const cleanSummary = ensureSentenceEnding(stripBracketNoise(precedent.summary ?? ''));
  if (cleanSummary) {
    parts.push(`판결요지입니다. ${cleanSummary}`);
  }

  return parts.join(' ').replace(/\s+/g, ' ').trim();
}
