import {
  FONT_SIZE_SPECS,
  SEED_PRECEDENTS,
  filterByTab,
  formatDecisionLine,
  splitLegalParagraphs,
} from './core/index.ts';

export function App() {
  const landmarkPrecedents = filterByTab(SEED_PRECEDENTS, '전원합의체');
  const featured = landmarkPrecedents[0] ?? SEED_PRECEDENTS[0];
  const spec = FONT_SIZE_SPECS.base;

  return (
    <main className="mx-auto min-h-screen max-w-2xl px-5 py-8">
      <header className="border-b border-stone-300 pb-4">
        <h1 className="text-2xl font-bold tracking-tight text-stone-900">
          오늘의 대법원 판례
        </h1>
        <p className="mt-1 text-sm text-stone-600">
          Lawmate 코어 스캐폴드 · 엄선 판례 {SEED_PRECEDENTS.length}건
        </p>
      </header>

      {featured ? (
        <article
          className="mt-6 rounded-xl border border-stone-300 bg-white/80 p-6 shadow-sm"
          style={{ fontSize: `${spec.bodyPx}px`, lineHeight: spec.lineHeight }}
        >
          <p className="text-sm font-medium text-amber-800">
            {formatDecisionLine(featured)}
          </p>
          <h2 className="mt-2 text-xl font-bold text-stone-900">
            {featured.title}
          </h2>
          <div className="mt-4 space-y-3 text-stone-800">
            {splitLegalParagraphs(featured.summary).map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
          </div>
        </article>
      ) : null}
    </main>
  );
}

export default App;
