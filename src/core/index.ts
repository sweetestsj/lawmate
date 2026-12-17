export {
  CATEGORY_TABS,
  DEFAULT_BOOKMARK_FOLDER,
  DEFAULT_USER_SETTINGS,
  FONT_SIZE_SPECS,
  PRECEDENT_CATEGORIES,
  SCHEMA_VERSION,
  SPEECH_RATES,
  isLawGoKrUrl,
  normalizeDecisionDate,
  normalizeIsoTimestamp,
  parseBookmarkEntry,
  parseFeedPayload,
  parseLibraryBackup,
  parsePartialUserSettings,
  parsePrecedent,
  parseUserSettings,
  sanitizeSourceUrl,
} from './schema.ts';

export type {
  BookmarkEntry,
  CategoryTab,
  FeedPayload,
  FontSize,
  FontSizeSpec,
  LibraryBackup,
  Precedent,
  PrecedentCategory,
  SpeechRate,
  ThemeMode,
  UserSettings,
} from './schema.ts';

export {
  comparePrecedents,
  filterByTab,
  searchPrecedents,
  sortPrecedents,
} from './ranking.ts';

export {
  buildSpeechScript,
  formatDecisionLine,
  formatKoreanDate,
  formatShareText,
  splitLegalParagraphs,
} from './formatter.ts';

export { createGenerationGuard } from './generation.ts';
export type { GenerationGuard } from './generation.ts';

export { SEED_FEED_PAYLOAD, SEED_PRECEDENTS } from './seed.ts';

export {
  cleanXmlText,
  mergeAndSortPrecedents,
  parseDetcDetailXml,
  parseDetcListXml,
  parseLawRevisionListXml,
  parsePrecDetailXml,
  parsePrecListXml,
  splitXmlReferences,
} from './lawXmlParser.ts';
export type {
  DetcListItem,
  LawRevisionNotice,
  PrecListItem,
} from './lawXmlParser.ts';
