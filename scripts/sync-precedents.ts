import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  SCHEMA_VERSION,
  SEED_FEED_PAYLOAD,
  filterByTab,
  mergeAndSortPrecedents,
  parseDetcDetailXml,
  parseDetcListXml,
  parseFeedPayload,
  parsePrecDetailXml,
  parsePrecListXml,
  sortPrecedents,
  type FeedPayload,
  type Precedent,
} from '../src/core/index.ts';

const LAW_SEARCH_URL = 'https://www.law.go.kr/DRF/lawSearch.do';
const LAW_SERVICE_URL = 'https://www.law.go.kr/DRF/lawService.do';
const REQUEST_TIMEOUT_MS = 15_000;
const DETAIL_CONCURRENCY = 5;

async function fetchXmlText(url: string, label: string): Promise<string | null> {
  try {
    const response = await fetch(url, {
      headers: {
        Accept: 'application/xml, text/xml;q=0.9, */*;q=0.8',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.warn(`[sync-precedents] ${label} returned HTTP ${response.status}`);
      return null;
    }
    return await response.text();
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Unknown network error';
    console.warn(`[sync-precedents] Failed fetching ${label}: ${reason}`);
    return null;
  }
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function runWorker(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      const item = items[idx];
      if (item !== undefined) {
        results[idx] = await worker(item);
      }
    }
  }

  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

async function fetchLivePrecedents(oc: string): Promise<Precedent[]> {
  const encodedOc = encodeURIComponent(oc);

  const [precListXml, detcListXml] = await Promise.all([
    fetchXmlText(
      `${LAW_SEARCH_URL}?OC=${encodedOc}&target=prec&type=XML&display=30&sort=ddes`,
      'prec list',
    ),
    fetchXmlText(
      `${LAW_SEARCH_URL}?OC=${encodedOc}&target=detc&type=XML&display=10&sort=ddes`,
      'detc list',
    ),
  ]);

  const precItems = precListXml ? parsePrecListXml(precListXml) : [];
  const detcItems = detcListXml ? parseDetcListXml(detcListXml) : [];

  const [precDetails, detcDetails] = await Promise.all([
    mapWithConcurrency(precItems, DETAIL_CONCURRENCY, async (item) => {
      const detailXml = await fetchXmlText(
        `${LAW_SERVICE_URL}?OC=${encodedOc}&target=prec&ID=${encodeURIComponent(item.seq)}&type=XML`,
        `prec detail ${item.seq}`,
      );
      return detailXml ? parsePrecDetailXml(detailXml, item) : null;
    }),
    mapWithConcurrency(detcItems, DETAIL_CONCURRENCY, async (item) => {
      const detailXml = await fetchXmlText(
        `${LAW_SERVICE_URL}?OC=${encodedOc}&target=detc&ID=${encodeURIComponent(item.seq)}&type=XML`,
        `detc detail ${item.seq}`,
      );
      return detailXml ? parseDetcDetailXml(detailXml, item) : null;
    }),
  ]);

  const validPrec = precDetails.filter((p): p is Precedent => p !== null);
  const validDetc = detcDetails.filter((p): p is Precedent => p !== null);

  return mergeAndSortPrecedents([validPrec, validDetc]);
}

function buildFeedEnvelope(
  base: Pick<FeedPayload, 'version' | 'generatedAt' | 'source'>,
  precedents: Precedent[],
): FeedPayload {
  const candidate: FeedPayload = {
    version: base.version,
    generatedAt: base.generatedAt,
    source: base.source,
    precedents: sortPrecedents(precedents),
  };
  const validated = parseFeedPayload(candidate);
  if (!validated) {
    throw new Error('Generated FeedPayload failed schema validation');
  }
  return validated;
}

async function main(): Promise<void> {
  const oc = (process.env.LAW_GO_KR_OC ?? '').trim();
  let masterFeed: FeedPayload;

  if (!oc) {
    console.info(
      '[sync-precedents] LAW_GO_KR_OC is not set; writing bundled seed baseline to public/feeds/.',
    );
    masterFeed = buildFeedEnvelope(SEED_FEED_PAYLOAD, [...SEED_FEED_PAYLOAD.precedents]);
  } else {
    console.info('[sync-precedents] Fetching latest rulings from law.go.kr Open API...');
    const livePrecedents = await fetchLivePrecedents(oc);
    if (livePrecedents.length === 0) {
      console.warn(
        '[sync-precedents] Zero live precedents returned; falling back safely to bundled seed feed.',
      );
      masterFeed = buildFeedEnvelope(SEED_FEED_PAYLOAD, [...SEED_FEED_PAYLOAD.precedents]);
    } else {
      masterFeed = buildFeedEnvelope(
        {
          version: SCHEMA_VERSION,
          generatedAt: new Date().toISOString(),
          source: 'law.go.kr',
        },
        livePrecedents,
      );
      console.info(
        `[sync-precedents] Normalized ${masterFeed.precedents.length} live precedents from law.go.kr.`,
      );
    }
  }

  const outDir = resolve(process.cwd(), 'public', 'feeds');
  await mkdir(outDir, { recursive: true });

  const all = masterFeed.precedents;
  const feedFiles: Array<[string, FeedPayload]> = [
    ['latest.json', masterFeed],
    ['en-banc.json', buildFeedEnvelope(masterFeed, filterByTab(all, '전원합의체'))],
    ['civil.json', buildFeedEnvelope(masterFeed, filterByTab(all, '민사'))],
    ['criminal.json', buildFeedEnvelope(masterFeed, filterByTab(all, '형사'))],
    ['administrative.json', buildFeedEnvelope(masterFeed, filterByTab(all, '행정'))],
    ['commercial.json', buildFeedEnvelope(masterFeed, filterByTab(all, '상사·조세'))],
    ['family.json', buildFeedEnvelope(masterFeed, filterByTab(all, '가사'))],
    [
      'constitutional.json',
      buildFeedEnvelope(
        masterFeed,
        all.filter((p) => p.category === '헌재'),
      ),
    ],
  ];

  await Promise.all(
    feedFiles.map(([filename, payload]) =>
      writeFile(resolve(outDir, filename), `${JSON.stringify(payload, null, 2)}\n`, 'utf8'),
    ),
  );

  console.info(
    `[sync-precedents] Wrote ${feedFiles.length} JSON feeds (${all.length} total rulings) to public/feeds/.`,
  );
}

void main();
