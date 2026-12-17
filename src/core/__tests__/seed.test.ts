import { describe, expect, it } from 'vitest';
import {
  CATEGORY_TABS,
  PRECEDENT_CATEGORIES,
  SEED_FEED_PAYLOAD,
  SEED_PRECEDENTS,
  filterByTab,
  formatDecisionLine,
  isLawGoKrUrl,
  parseFeedPayload,
  parsePrecedent,
  sanitizeSourceUrl,
  splitLegalParagraphs,
} from '../index.ts';

describe('seed: dataset integrity and coverage', () => {
  it('contains at least 10 valid precedents with unique ids and case numbers', () => {
    expect(SEED_PRECEDENTS.length).toBeGreaterThanOrEqual(10);

    const ids = new Set<string>();
    const caseNumbers = new Set<string>();

    for (const item of SEED_PRECEDENTS) {
      const parsed = parsePrecedent(item);
      expect(parsed).toEqual(item);
      expect(ids.has(item.id)).toBe(false);
      expect(caseNumbers.has(item.caseNumber)).toBe(false);
      ids.add(item.id);
      caseNumbers.add(item.caseNumber);

      expect(isLawGoKrUrl(item.sourceUrl)).toBe(true);
      expect(sanitizeSourceUrl(item.sourceUrl)).toBe(item.sourceUrl);
      expect(item.issues.length).toBeGreaterThan(0);
      expect(item.summary.length).toBeGreaterThan(0);
      expect(item.fullText.length).toBeGreaterThan(0);
      expect(item.referencedStatutes.length).toBeGreaterThan(0);
      expect(item.referencedCases.length).toBeGreaterThan(0);
      expect(splitLegalParagraphs(item.fullText).length).toBeGreaterThanOrEqual(2);
      expect(formatDecisionLine(item)).toContain(item.caseNumber);
    }
  });

  it('validates SEED_FEED_PAYLOAD through parseFeedPayload', () => {
    const parsed = parseFeedPayload(SEED_FEED_PAYLOAD);
    expect(parsed).not.toBeNull();
    expect(parsed?.source).toBe('seed');
    expect(parsed?.precedents).toHaveLength(SEED_PRECEDENTS.length);
  });

  it('covers every precedent category, both en banc and regular rulings, and all category tabs', () => {
    const presentCategories = new Set(SEED_PRECEDENTS.map((p) => p.category));
    for (const category of PRECEDENT_CATEGORIES) {
      expect(presentCategories.has(category)).toBe(true);
    }

    expect(SEED_PRECEDENTS.some((p) => p.isEnBanc)).toBe(true);
    expect(SEED_PRECEDENTS.some((p) => !p.isEnBanc)).toBe(true);

    for (const tab of CATEGORY_TABS) {
      if (tab === '내 판례함') {
        expect(filterByTab(SEED_PRECEDENTS, tab, [SEED_PRECEDENTS[0]!.id])).toHaveLength(1);
      } else {
        expect(filterByTab(SEED_PRECEDENTS, tab).length).toBeGreaterThanOrEqual(1);
      }
    }
  });
});
