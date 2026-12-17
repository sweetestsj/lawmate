import { normalizeDecisionDate, sanitizeSourceUrl, type Precedent } from './schema.ts';

const OPINION_MARKER_PREFIX =
  '(?:다수의견|반대의견|별개의견|보충의견|소수의견|(?:대법관|재판관)[^\\[\\]]{0,30}의견)';

const LINE_START_MARKER_REGEX = new RegExp(
  `^(?:\\[\\d+\\]|\\[${OPINION_MARKER_PREFIX}\\]|【[^【】]+】|\\d{1,2}\\. |[가나다라마바사아자차카타파하]\\. )`,
);

const INLINE_BRACKET_REGEX = new RegExp(
  ` (?=\\[\\d+\\]|\\[${OPINION_MARKER_PREFIX}\\]|【[^【】]+】)`,
  'g',
);

const INLINE_NUMBERED_ITEM_REGEX = / (\d{1,2}\. )(?=[가-힣A-Za-z[(「『"'])/g;

const INLINE_KOREAN_SUBITEM_REGEX =
  / (?=[가나다라마바사아자차카타파하]\. [가-힣A-Za-z0-9[(「『"'])/g;

const GROUP_PREFIX_BEFORE_SUBITEM_REGEX = /^(?:\[\d+\]|【[^【】]+】|\d{1,2}\.)$/;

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
  if (typeof decisionDate !== 'string') {
    return '';
  }
  const parts = formatKoreanDateParts(decisionDate);
  if (!parts) {
    return decisionDate.trim();
  }
  return `${parts.year}년 ${parts.month}월 ${parts.day}일`;
}

function isPrecedentObject(value: unknown): value is Precedent {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isConstitutionalCourt(precedent: Partial<Precedent> | null | undefined): boolean {
  if (!isPrecedentObject(precedent)) {
    return false;
  }
  const court = typeof precedent.court === 'string' ? precedent.court : '';
  return precedent.category === '헌재' || court.includes('헌법재판소');
}

/**
 * Formats the official Korean court citation line, e.g.:
 * - `대법원 2025. 12. 18. 선고 2023다245678 전원합의체 판결`
 * - `헌법재판소 2025. 11. 20. 선고 2022헌바318 전원재판부 결정`
 * Fails closed (`''`) on null/malformed input without throwing.
 */
export function formatDecisionLine(precedent: Precedent): string {
  if (!isPrecedentObject(precedent)) {
    return '';
  }
  const rawCourt = typeof precedent.court === 'string' ? precedent.court.trim() : '';
  const dateText = formatKoreanDate(
    typeof precedent.decisionDate === 'string' ? precedent.decisionDate : '',
  );
  const caseNumber = typeof precedent.caseNumber === 'string' ? precedent.caseNumber.trim() : '';

  if (!rawCourt && !dateText && !caseNumber) {
    return '';
  }

  const court = rawCourt || '대법원';
  const isEnBanc = precedent.isEnBanc === true;
  const isConstitutional = isConstitutionalCourt(precedent);

  const benchLabel = isConstitutional
    ? isEnBanc
      ? '전원재판부 결정'
      : '결정'
    : isEnBanc
      ? '전원합의체 판결'
      : '판결';

  return [court, dateText, '선고', caseNumber, benchLabel]
    .filter((segment) => segment.length > 0)
    .join(' ');
}

function splitSegmentAtOffsets(segment: string, splitIndices: number[]): string[] {
  if (splitIndices.length === 0) {
    return [segment];
  }
  const parts: string[] = [];
  let start = 0;
  for (const idx of splitIndices) {
    const piece = segment.slice(start, idx).trim();
    if (piece.length > 0) {
      parts.push(piece);
    }
    start = idx + 1;
  }
  const tail = segment.slice(start).trim();
  if (tail.length > 0) {
    parts.push(tail);
  }
  return parts;
}

function splitInlineMarkers(lines: readonly string[]): string[] {
  const lineGroups: string[] = [];

  for (const line of lines) {
    if (lineGroups.length > 0 && LINE_START_MARKER_REGEX.test(line)) {
      lineGroups.push(line);
    } else if (lineGroups.length > 0) {
      const lastIdx = lineGroups.length - 1;
      lineGroups[lastIdx] = `${lineGroups[lastIdx]} ${line}`;
    } else {
      lineGroups.push(line);
    }
  }

  const afterBrackets: string[] = [];
  for (const group of lineGroups) {
    const parts = group.split(INLINE_BRACKET_REGEX);
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        afterBrackets.push(trimmed);
      }
    }
  }

  const afterNumbered: string[] = [];
  for (const segment of afterBrackets) {
    const splitOffsets: number[] = [];
    INLINE_NUMBERED_ITEM_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null = INLINE_NUMBERED_ITEM_REGEX.exec(segment);
    while (match !== null) {
      const offset = match.index;
      const before = segment.slice(0, offset).trimEnd();
      if (before.length > 0) {
        const lastChar = before[before.length - 1];
        const charBeforePunct = before.length >= 2 ? before[before.length - 2] : '';
        if (
          lastChar &&
          '.!?」』”)'.includes(lastChar) &&
          !(lastChar === '.' && charBeforePunct !== undefined && /\d/.test(charBeforePunct))
        ) {
          splitOffsets.push(offset);
        }
      }
      match = INLINE_NUMBERED_ITEM_REGEX.exec(segment);
    }
    afterNumbered.push(...splitSegmentAtOffsets(segment, splitOffsets));
  }

  const result: string[] = [];
  for (const segment of afterNumbered) {
    const splitOffsets: number[] = [];
    INLINE_KOREAN_SUBITEM_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null = INLINE_KOREAN_SUBITEM_REGEX.exec(segment);
    while (match !== null) {
      const offset = match.index;
      const before = segment.slice(0, offset).trim();
      if (!GROUP_PREFIX_BEFORE_SUBITEM_REGEX.test(before)) {
        splitOffsets.push(offset);
      }
      match = INLINE_KOREAN_SUBITEM_REGEX.exec(segment);
    }
    result.push(...splitSegmentAtOffsets(segment, splitOffsets));
  }

  return result;
}

/**
 * Splits dense Korean court rulings on double newlines and legal structural markers
 * (`[1]`, `[2]`, `1.`, `2.`, `가.`, `나.`, `[다수의견]`, `[반대의견]`) into
 * readable paragraphs in strict linear time without dropping text or splitting calendar dates.
 */
export function splitLegalParagraphs(text: string): string[] {
  if (typeof text !== 'string') {
    return [];
  }
  const normalized = text.replace(/\r\n?/g, '\n');
  const rawLines = normalized.split('\n');

  const blocks: string[][] = [];
  let currentBlock: string[] = [];

  for (const rawLine of rawLines) {
    const collapsed = rawLine.replace(/\s+/g, ' ').trim();
    if (collapsed.length === 0) {
      if (currentBlock.length > 0) {
        blocks.push(currentBlock);
        currentBlock = [];
      }
    } else {
      currentBlock.push(collapsed);
    }
  }
  if (currentBlock.length > 0) {
    blocks.push(currentBlock);
  }

  const paragraphs: string[] = [];
  for (const block of blocks) {
    paragraphs.push(...splitInlineMarkers(block));
  }

  return paragraphs;
}

/**
 * Formats an executive-ready Korean summary suitable for KakaoTalk or email sharing,
 * containing 사건번호, 선고일자, 핵심 판결요지, and sanitized `law.go.kr` source link.
 * Fails closed (`''`) on null/malformed input without throwing.
 */
export function formatShareText(precedent: Precedent): string {
  if (!isPrecedentObject(precedent)) {
    return '';
  }

  const isConstitutional = isConstitutionalCourt(precedent);
  const categoryLabel =
    typeof precedent.category === 'string' && precedent.category.trim().length > 0
      ? precedent.category.trim()
      : '';
  const badge = isConstitutional
    ? '[헌법재판소 결정]'
    : precedent.isEnBanc === true
      ? '[전원합의체 판례]'
      : categoryLabel
        ? `[오늘의 판례 · ${categoryLabel}]`
        : '[오늘의 판례]';

  const title = typeof precedent.title === 'string' ? precedent.title.trim() : '';
  const decisionLine = formatDecisionLine(precedent);
  const rawSummary = typeof precedent.summary === 'string' ? precedent.summary : '';
  const summaryParagraphs = splitLegalParagraphs(rawSummary);
  const summaryBody =
    summaryParagraphs.length > 0 ? summaryParagraphs.join('\n') : rawSummary.trim();

  if (!title && !decisionLine && !summaryBody) {
    return '';
  }

  const safeUrl = sanitizeSourceUrl(precedent.sourceUrl);
  const lines: string[] = [badge];

  if (title) {
    lines.push(title);
  }
  if (decisionLine) {
    lines.push(decisionLine);
  }
  if (summaryBody) {
    lines.push('', '핵심 판결요지', summaryBody);
  }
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
    .replace(/【([^【】]*)】/g, (_match, inner: string) => {
      const trimmed = inner.trim();
      return trimmed ? `${trimmed}. ` : ' ';
    })
    .replace(/\[([^[\]]*)\]/g, (_match, inner: string) => {
      const trimmed = inner.trim();
      if (!trimmed || /^\d+$/.test(trimmed)) {
        return ' ';
      }
      return `${trimmed}. `;
    })
    .replace(/[【】〔〕[\]]/g, ' ');

  cleaned = cleaned
    .replace(/\s+/g, ' ')
    .replace(/ ([.,!?])/g, '$1')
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
 * Fails closed (`''`) on null/malformed input without throwing.
 */
export function buildSpeechScript(precedent: Precedent): string {
  if (!isPrecedentObject(precedent)) {
    return '';
  }

  const rawCourt = typeof precedent.court === 'string' ? precedent.court.trim() : '';
  const spokenDate = formatSpokenDate(
    typeof precedent.decisionDate === 'string' ? precedent.decisionDate : '',
  );
  const caseNumber = typeof precedent.caseNumber === 'string' ? precedent.caseNumber.trim() : '';
  const isEnBanc = precedent.isEnBanc === true;
  const isConstitutional = isConstitutionalCourt(precedent);
  const decisionKind = isConstitutional
    ? isEnBanc
      ? '전원재판부 결정'
      : '결정'
    : isEnBanc
      ? '전원합의체 판결'
      : '판결';

  const cleanTitle = ensureSentenceEnding(
    stripBracketNoise(typeof precedent.title === 'string' ? precedent.title : ''),
  );
  const cleanIssues = ensureSentenceEnding(
    stripBracketNoise(typeof precedent.issues === 'string' ? precedent.issues : ''),
  );
  const cleanSummary = ensureSentenceEnding(
    stripBracketNoise(typeof precedent.summary === 'string' ? precedent.summary : ''),
  );

  if (!cleanTitle && !rawCourt && !spokenDate && !caseNumber && !cleanIssues && !cleanSummary) {
    return '';
  }

  const parts: string[] = [];

  if (cleanTitle) {
    parts.push(cleanTitle);
  }

  if (rawCourt || spokenDate || caseNumber) {
    const court = rawCourt || '대법원';
    const meta = [court, spokenDate, '선고', caseNumber, `${decisionKind}입니다.`]
      .filter((segment) => segment.length > 0)
      .join(' ');
    parts.push(meta);
  }

  if (cleanIssues) {
    parts.push(`판시사항입니다. ${cleanIssues}`);
  }

  if (cleanSummary) {
    parts.push(`판결요지입니다. ${cleanSummary}`);
  }

  return parts.join(' ').replace(/\s+/g, ' ').trim();
}
