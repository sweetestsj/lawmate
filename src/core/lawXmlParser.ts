import { XMLParser } from 'fast-xml-parser';
import { sortPrecedents } from './ranking.ts';
import {
  isLawGoKrUrl,
  normalizeDecisionDate,
  parsePrecedent,
  sanitizeSourceUrl,
  type Precedent,
  type PrecedentCategory,
} from './schema.ts';

export interface PrecListItem {
  seq: string;
  id: string;
  caseNumber: string;
  court: string;
  decisionDate: string;
  isEnBanc: boolean;
  category: PrecedentCategory;
  title: string;
  sourceUrl: string;
  issues?: string;
  summary?: string;
}

export interface DetcListItem {
  seq: string;
  id: string;
  caseNumber: string;
  court: '헌법재판소';
  decisionDate: string;
  isEnBanc: boolean;
  category: '헌재';
  title: string;
  sourceUrl: string;
  issues?: string;
  summary?: string;
}

export interface LawRevisionNotice {
  id: string;
  lawId: string;
  name: string;
  promulgationDate: string;
  enforcementDate: string;
  revisionType: string;
  ministry: string;
  sourceUrl: string;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: {
    enabled: true,
    maxTotalExpansions: 1000,
    maxEntitySize: 10000,
  },
  trimValues: true,
  isArray: (tagName) =>
    tagName === 'prec' || tagName === 'Detc' || tagName === 'detc' || tagName === 'law',
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function ownValue(obj: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

function extractScalarString(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (isRecord(value)) {
    const textVal = ownValue(value, '#text');
    if (typeof textVal === 'string' || typeof textVal === 'number') {
      return String(textVal);
    }
  }
  return '';
}

function readField(node: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = extractScalarString(ownValue(node, key)).trim();
    if (val.length > 0) {
      return val;
    }
  }
  return '';
}

function safeParseXmlRoot(xml: unknown): Record<string, unknown> | null {
  if (typeof xml !== 'string') {
    return null;
  }
  const trimmed = xml.trim();
  if (trimmed.length === 0 || !trimmed.startsWith('<')) {
    return null;
  }
  try {
    const parsed: unknown = xmlParser.parse(trimmed);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Normalizes HTML `<br/>`, `<p>`, and entity noise inside `law.go.kr` XML fields
 * into clean text in strict linear time (immune to ReDoS).
 */
export function cleanXmlText(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length === 0) {
    return '';
  }

  let text = raw
    .replace(/\r\n?/g, '\n')
    // Handle escaped and raw HTML line/paragraph breaks
    .replace(/&lt;br[^&<>]{0,20}&gt;/gi, '\n')
    .replace(/&lt;\/(?:p|div|li)&gt;/gi, '\n')
    .replace(/<br[^<>]{0,40}>/gi, '\n')
    .replace(/<\/(?:p|div|li)>/gi, '\n')
    // Strip residual HTML/XML tags while preserving Korean angle-bracket citations like <갑 제1호증>
    .replace(/<\/?[a-zA-Z!][^<>]*>/g, '')
    // Decode HTML entities (&amp; last so double-escaped text stays literal)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;|&#x27;/gi, "'")
    .replace(/&middot;|&#183;/gi, '·')
    .replace(/&amp;/gi, '&');

  const lines = text.split('\n').map((line) => line.replace(/\s+/g, ' ').trim());
  const collapsed: string[] = [];
  let blankStreak = 0;

  for (const line of lines) {
    if (line.length === 0) {
      blankStreak += 1;
      if (blankStreak === 1 && collapsed.length > 0) {
        collapsed.push('');
      }
    } else {
      blankStreak = 0;
      collapsed.push(line);
    }
  }

  while (collapsed.length > 0 && collapsed[collapsed.length - 1] === '') {
    collapsed.pop();
  }

  return collapsed.join('\n').trim();
}

/**
 * Splits `참조조문` or `참조판례` text on `/`, `\n`, or top-level `,` (ignoring commas
 * inside parentheses such as `(공2020상, 35)`) in linear time.
 */
export function splitXmlReferences(raw: string): string[] {
  const cleaned = cleanXmlText(raw);
  if (!cleaned) {
    return [];
  }

  const results: string[] = [];
  let currentStart = 0;
  let parenDepth = 0;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      if (parenDepth > 0) {
        parenDepth -= 1;
      }
    } else if (ch === '\n' || ch === '/' || (ch === ',' && parenDepth === 0)) {
      const segment = cleaned
        .slice(currentStart, i)
        .trim()
        .replace(/^\[\d+\]\s*/, '')
        .trim();
      if (segment.length > 0) {
        results.push(segment);
      }
      currentStart = i + 1;
    }
  }

  const tail = cleaned
    .slice(currentStart)
    .trim()
    .replace(/^\[\d+\]\s*/, '')
    .trim();
  if (tail.length > 0) {
    results.push(tail);
  }

  return results;
}

function buildPublicLawGoKrUrl(kind: 'prec' | 'detc' | 'law', seq: string): string {
  const trimmedSeq = seq.trim();
  if (!trimmedSeq) {
    return '';
  }
  const encodedSeq = encodeURIComponent(trimmedSeq);
  switch (kind) {
    case 'prec':
      return `https://www.law.go.kr/LSW/precInfoP.do?mode=0&precSeq=${encodedSeq}`;
    case 'detc':
      return `https://www.law.go.kr/LSW/detcInfoP.do?mode=0&detcSeq=${encodedSeq}`;
    case 'law':
      return `https://www.law.go.kr/LSW/lsInfoP.do?lsiSeq=${encodedSeq}`;
  }
}

function normalizeLawGoKrLink(
  rawLink: unknown,
  kind: 'prec' | 'detc' | 'law',
  seq: string,
): string {
  if (typeof rawLink !== 'string' || rawLink.trim().length === 0) {
    return buildPublicLawGoKrUrl(kind, seq);
  }

  const trimmed = rawLink.trim();
  let candidate = trimmed;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    candidate = `https://www.law.go.kr${trimmed}`;
  }

  const safe = sanitizeSourceUrl(candidate);
  if (!safe || !isLawGoKrUrl(safe)) {
    return '';
  }

  try {
    const parsed = new URL(safe);
    if (parsed.pathname.toLowerCase().includes('/drf/lawservice.do')) {
      return buildPublicLawGoKrUrl(kind, seq);
    }

    // Strip any API OC credential parameter regardless of casing
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (key.toLowerCase() === 'oc') {
        parsed.searchParams.delete(key);
      }
    }
    parsed.protocol = 'https:';
    return parsed.href;
  } catch {
    return '';
  }
}

function mapPrecCategory(
  rawKind: string,
  caseNumber: string,
  fallback?: PrecedentCategory,
): PrecedentCategory {
  const kind = rawKind.replace(/\s+/g, '');
  if (kind.includes('세무') || kind.includes('조세') || kind.includes('상사')) {
    return '상사';
  }
  if (kind.includes('가사')) {
    return '가사';
  }
  if (kind.includes('형사')) {
    return '형사';
  }
  if (kind.includes('행정') || kind.includes('특허') || kind.includes('선거') || kind.includes('특별')) {
    return '행정';
  }
  if (kind.includes('민사') || kind.includes('신청')) {
    return '민사';
  }

  // Fallback by Korean court docket code
  if (caseNumber.includes('므') || caseNumber.includes('르') || caseNumber.includes('드')) {
    return '가사';
  }
  if (caseNumber.includes('도') || caseNumber.includes('모') || caseNumber.includes('오')) {
    return '형사';
  }
  if (caseNumber.includes('두') || caseNumber.includes('누') || caseNumber.includes('후')) {
    return '행정';
  }

  return fallback ?? '민사';
}

function detectEnBancPrec(
  judgmentType: string,
  title: string,
  issues: string,
  fallback?: boolean,
): boolean {
  if (
    judgmentType.includes('전원합의체') ||
    title.includes('전원합의체') ||
    issues.includes('전원합의체')
  ) {
    return true;
  }
  return fallback === true;
}

function detectEnBancDetc(panelType: string, fallback?: boolean): boolean {
  if (panelType.includes('지정재판부')) {
    return false;
  }
  if (panelType.includes('전원재판부')) {
    return true;
  }
  return fallback ?? true;
}

function extractSummaryFallback(summary: string, issues: string, fullText: string): string {
  if (summary) {
    return summary;
  }
  if (issues) {
    return issues;
  }
  if (!fullText) {
    return '';
  }
  const firstBreak = fullText.indexOf('\n');
  const firstLine = (firstBreak >= 0 ? fullText.slice(0, firstBreak) : fullText).trim();
  return firstLine.length > 500 ? `${firstLine.slice(0, 497)}...` : firstLine;
}

/**
 * Parses `law.go.kr` `target=prec` search XML (`<PrecSearch><prec>...</prec></PrecSearch>`)
 * into normalized `PrecListItem[]`. Fails closed (`[]`) on malformed XML.
 */
export function parsePrecListXml(xml: unknown): PrecListItem[] {
  const root = safeParseXmlRoot(xml);
  if (!root) {
    return [];
  }

  const container = ownValue(root, 'PrecSearch');
  if (!isRecord(container)) {
    return [];
  }

  const rawItems = ownValue(container, 'prec');
  const list = Array.isArray(rawItems) ? rawItems : isRecord(rawItems) ? [rawItems] : [];

  const results: PrecListItem[] = [];
  const seenIds = new Set<string>();

  for (const item of list) {
    if (!isRecord(item)) {
      continue;
    }
    const seq = readField(item, ['판례일련번호', '판례정보일련번호']);
    const caseNumber = readField(item, ['사건번호']);
    const decisionDate = normalizeDecisionDate(readField(item, ['선고일자']));
    if (!seq || !caseNumber || !decisionDate) {
      continue;
    }

    const id = `prec-${seq}`;
    if (seenIds.has(id)) {
      continue;
    }
    seenIds.add(id);

    const title = cleanXmlText(readField(item, ['사건명'])) || caseNumber;
    const court = readField(item, ['법원명']) || '대법원';
    const judgmentType = readField(item, ['판결유형', '선고']);
    const issues = cleanXmlText(readField(item, ['판시사항']));
    const summary = cleanXmlText(readField(item, ['판결요지']));
    const category = mapPrecCategory(readField(item, ['사건종류명']), caseNumber);
    const isEnBanc = detectEnBancPrec(judgmentType, title, issues);
    const sourceUrl = normalizeLawGoKrLink(readField(item, ['판례상세링크']), 'prec', seq);

    results.push({
      seq,
      id,
      caseNumber,
      court,
      decisionDate,
      isEnBanc,
      category,
      title,
      sourceUrl,
      ...(issues ? { issues } : {}),
      ...(summary ? { summary } : {}),
    });
  }

  return results;
}

/**
 * Parses `law.go.kr` `target=prec` detail XML (`<PrecService>...</PrecService>`)
 * into a validated `Precedent`. Fails closed (`null`) on malformed XML or missing required fields.
 */
export function parsePrecDetailXml(
  xml: unknown,
  fallback?: Partial<PrecListItem>,
): Precedent | null {
  const root = safeParseXmlRoot(xml);
  if (!root) {
    return null;
  }

  const rawService = ownValue(root, 'PrecService');
  const rawPrec = ownValue(root, 'prec');
  const node = isRecord(rawService)
    ? rawService
    : Array.isArray(rawPrec) && isRecord(rawPrec[0])
      ? rawPrec[0]
      : isRecord(rawPrec)
        ? rawPrec
        : null;

  if (!node) {
    return null;
  }

  const seq = readField(node, ['판례정보일련번호', '판례일련번호']) || (fallback?.seq ?? '');
  const id = seq ? `prec-${seq}` : (fallback?.id ?? '');
  const caseNumber = readField(node, ['사건번호']) || (fallback?.caseNumber ?? '');
  const decisionDate =
    normalizeDecisionDate(readField(node, ['선고일자'])) ?? fallback?.decisionDate ?? null;

  if (!id || !caseNumber || !decisionDate) {
    return null;
  }

  const court = readField(node, ['법원명']) || fallback?.court || '대법원';
  const title = cleanXmlText(readField(node, ['사건명'])) || fallback?.title || caseNumber;
  const issues = cleanXmlText(readField(node, ['판시사항'])) || (fallback?.issues ?? '');
  const rawSummary = cleanXmlText(readField(node, ['판결요지'])) || (fallback?.summary ?? '');
  const fullText = cleanXmlText(readField(node, ['판례내용', '전문']));
  const summary = extractSummaryFallback(rawSummary, issues, fullText);
  const judgmentType = readField(node, ['판결유형', '선고']);
  const category = mapPrecCategory(
    readField(node, ['사건종류명']),
    caseNumber,
    fallback?.category,
  );
  const isEnBanc = detectEnBancPrec(judgmentType, title, issues, fallback?.isEnBanc);
  const referencedStatutes = splitXmlReferences(readField(node, ['참조조문']));
  const referencedCases = splitXmlReferences(readField(node, ['참조판례']));

  const rawLink = readField(node, ['판례상세링크']);
  const sourceUrl = rawLink
    ? normalizeLawGoKrLink(rawLink, 'prec', seq)
    : fallback?.sourceUrl !== undefined
      ? normalizeLawGoKrLink(fallback.sourceUrl, 'prec', seq)
      : buildPublicLawGoKrUrl('prec', seq);

  return parsePrecedent({
    id,
    caseNumber,
    court,
    decisionDate,
    isEnBanc,
    category,
    title,
    issues,
    summary,
    referencedStatutes,
    referencedCases,
    fullText,
    sourceUrl,
  });
}

/**
 * Parses `law.go.kr` `target=detc` search XML (`<DetcSearch><Detc>...</Detc></DetcSearch>`)
 * into normalized `DetcListItem[]`. Fails closed (`[]`) on malformed XML.
 */
export function parseDetcListXml(xml: unknown): DetcListItem[] {
  const root = safeParseXmlRoot(xml);
  if (!root) {
    return [];
  }

  const container = ownValue(root, 'DetcSearch');
  if (!isRecord(container)) {
    return [];
  }

  const rawItems = ownValue(container, 'Detc') ?? ownValue(container, 'detc');
  const list = Array.isArray(rawItems) ? rawItems : isRecord(rawItems) ? [rawItems] : [];

  const results: DetcListItem[] = [];
  const seenIds = new Set<string>();

  for (const item of list) {
    if (!isRecord(item)) {
      continue;
    }
    const seq = readField(item, ['헌재결정례일련번호', '결정례일련번호']);
    const caseNumber = readField(item, ['사건번호']);
    const decisionDate = normalizeDecisionDate(readField(item, ['종국일자', '선고일자']));
    if (!seq || !caseNumber || !decisionDate) {
      continue;
    }

    const id = `detc-${seq}`;
    if (seenIds.has(id)) {
      continue;
    }
    seenIds.add(id);

    const title = cleanXmlText(readField(item, ['사건명'])) || caseNumber;
    const panelType = readField(item, ['재판부구분', '전원재판부', '결정유형']);
    const issues = cleanXmlText(readField(item, ['판시사항']));
    const summary = cleanXmlText(readField(item, ['결정요지', '판결요지']));
    const isEnBanc = detectEnBancDetc(panelType);
    const sourceUrl = normalizeLawGoKrLink(
      readField(item, ['헌재결정례상세링크', '결정례상세링크']),
      'detc',
      seq,
    );

    results.push({
      seq,
      id,
      caseNumber,
      court: '헌법재판소',
      decisionDate,
      isEnBanc,
      category: '헌재',
      title,
      sourceUrl,
      ...(issues ? { issues } : {}),
      ...(summary ? { summary } : {}),
    });
  }

  return results;
}

/**
 * Parses `law.go.kr` `target=detc` detail XML (`<DetcService>...</DetcService>`)
 * into a validated Constitutional Court `Precedent`. Fails closed (`null`) on malformed XML.
 */
export function parseDetcDetailXml(
  xml: unknown,
  fallback?: Partial<DetcListItem>,
): Precedent | null {
  const root = safeParseXmlRoot(xml);
  if (!root) {
    return null;
  }

  const rawService = ownValue(root, 'DetcService');
  const rawDetc = ownValue(root, 'Detc') ?? ownValue(root, 'detc');
  const node = isRecord(rawService)
    ? rawService
    : Array.isArray(rawDetc) && isRecord(rawDetc[0])
      ? rawDetc[0]
      : isRecord(rawDetc)
        ? rawDetc
        : null;

  if (!node) {
    return null;
  }

  const seq = readField(node, ['헌재결정례일련번호', '결정례일련번호']) || (fallback?.seq ?? '');
  const id = seq ? `detc-${seq}` : (fallback?.id ?? '');
  const caseNumber = readField(node, ['사건번호']) || (fallback?.caseNumber ?? '');
  const decisionDate =
    normalizeDecisionDate(readField(node, ['종국일자', '선고일자'])) ??
    fallback?.decisionDate ??
    null;

  if (!id || !caseNumber || !decisionDate) {
    return null;
  }

  const title = cleanXmlText(readField(node, ['사건명'])) || fallback?.title || caseNumber;
  const panelType = readField(node, ['재판부구분', '전원재판부', '결정유형']);
  const isEnBanc = detectEnBancDetc(panelType, fallback?.isEnBanc);
  const issues = cleanXmlText(readField(node, ['판시사항'])) || (fallback?.issues ?? '');
  const rawSummary =
    cleanXmlText(readField(node, ['결정요지', '판결요지'])) || (fallback?.summary ?? '');
  const fullText = cleanXmlText(readField(node, ['전문', '결정내용', '판례내용']));
  const summary = extractSummaryFallback(rawSummary, issues, fullText);
  const referencedStatutes = splitXmlReferences(readField(node, ['참조조문']));
  const referencedCases = splitXmlReferences(readField(node, ['참조판례']));

  const rawLink = readField(node, ['헌재결정례상세링크', '결정례상세링크']);
  const sourceUrl = rawLink
    ? normalizeLawGoKrLink(rawLink, 'detc', seq)
    : fallback?.sourceUrl !== undefined
      ? normalizeLawGoKrLink(fallback.sourceUrl, 'detc', seq)
      : buildPublicLawGoKrUrl('detc', seq);

  return parsePrecedent({
    id,
    caseNumber,
    court: '헌법재판소',
    decisionDate,
    isEnBanc,
    category: '헌재',
    title,
    issues,
    summary,
    referencedStatutes,
    referencedCases,
    fullText,
    sourceUrl,
  });
}

/**
 * Parses optional `law.go.kr` statute revision XML (`<LawSearch><law>...</law></LawSearch>`)
 * into `LawRevisionNotice[]` without polluting precedents. Fails closed (`[]`).
 */
export function parseLawRevisionListXml(xml: unknown): LawRevisionNotice[] {
  const root = safeParseXmlRoot(xml);
  if (!root) {
    return [];
  }

  const container = ownValue(root, 'LawSearch');
  if (!isRecord(container)) {
    return [];
  }

  const rawItems = ownValue(container, 'law');
  const list = Array.isArray(rawItems) ? rawItems : isRecord(rawItems) ? [rawItems] : [];

  const results: LawRevisionNotice[] = [];
  const seenIds = new Set<string>();

  for (const item of list) {
    if (!isRecord(item)) {
      continue;
    }
    const lawId = readField(item, ['법령일련번호', '법령ID']);
    const name = cleanXmlText(readField(item, ['법령명한글', '법령명']));
    if (!lawId || !name) {
      continue;
    }

    const id = `law-${lawId}`;
    if (seenIds.has(id)) {
      continue;
    }
    seenIds.add(id);

    const promulgationDate =
      normalizeDecisionDate(readField(item, ['공포일자'])) ?? '';
    const enforcementDate =
      normalizeDecisionDate(readField(item, ['시행일자'])) ?? '';
    const revisionType = cleanXmlText(readField(item, ['제개정구분명']));
    const ministry = cleanXmlText(readField(item, ['소관부처명']));
    const sourceUrl = normalizeLawGoKrLink(readField(item, ['법령상세링크']), 'law', lawId);

    results.push({
      id,
      lawId,
      name,
      promulgationDate,
      enforcementDate,
      revisionType,
      ministry,
      sourceUrl,
    });
  }

  return results;
}

/**
 * Validates, deduplicates (by `id`), and sorts precedent arrays landmark-first & newest-first.
 */
export function mergeAndSortPrecedents(
  lists: ReadonlyArray<readonly Precedent[]>,
): Precedent[] {
  if (!Array.isArray(lists)) {
    return [];
  }

  const byId = new Map<string, Precedent>();
  for (const group of lists) {
    if (!Array.isArray(group)) {
      continue;
    }
    for (const candidate of group) {
      const parsed = parsePrecedent(candidate);
      if (!parsed) {
        continue;
      }
      const existing = byId.get(parsed.id);
      if (!existing) {
        byId.set(parsed.id, parsed);
      } else if (parsed.fullText.length > existing.fullText.length) {
        byId.set(parsed.id, parsed);
      }
    }
  }

  return sortPrecedents(Array.from(byId.values()));
}
