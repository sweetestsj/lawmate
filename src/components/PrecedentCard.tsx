import { useState } from 'react';
import {
  formatDecisionLine,
  sanitizeSourceUrl,
  splitLegalParagraphs,
  type Precedent,
} from '../core/index.ts';

interface PrecedentCardProps {
  precedent: Precedent;
  isRead: boolean;
}

export function PrecedentCard({ precedent, isRead }: PrecedentCardProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [fullTextOpen, setFullTextOpen] = useState(false);

  const decisionLine = formatDecisionLine(precedent);
  const issueParagraphs = splitLegalParagraphs(precedent.issues);
  const summaryParagraphs = splitLegalParagraphs(precedent.summary);
  const fullTextParagraphs = fullTextOpen ? splitLegalParagraphs(precedent.fullText) : [];
  const safeSourceUrl = sanitizeSourceUrl(precedent.sourceUrl);
  const enBancLabel = precedent.category === '헌재' ? '전원재판부' : '전원합의체';

  return (
    <article
      className="rounded-xl border p-5 shadow-xs sm:p-7"
      style={{
        backgroundColor: 'var(--lawmate-card)',
        borderColor: 'var(--lawmate-border)',
      }}
    >
      {/* Layer 1: Meta & Headline */}
      <header className="border-b pb-4" style={{ borderColor: 'var(--lawmate-border)' }}>
        <div className="flex flex-wrap items-center gap-2">
          {precedent.isEnBanc ? (
            <span
              className="inline-flex items-center rounded px-2.5 py-0.5 text-xs font-semibold tracking-wide"
              style={{
                backgroundColor: 'var(--lawmate-accent)',
                color: 'var(--lawmate-accent-ink)',
              }}
            >
              {enBancLabel}
            </span>
          ) : null}

          <span
            className="inline-flex items-center rounded border px-2.5 py-0.5 text-xs font-medium"
            style={{
              backgroundColor: 'var(--lawmate-panel)',
              color: 'var(--lawmate-ink)',
              borderColor: 'var(--lawmate-border)',
            }}
          >
            {precedent.category}
          </span>

          {isRead ? (
            <span
              className="ml-auto text-xs font-medium"
              style={{ color: 'var(--lawmate-muted)' }}
            >
              읽음
            </span>
          ) : null}
        </div>

        <p
          className="lawmate-meta-text mt-3 font-medium"
          style={{ color: 'var(--lawmate-accent)' }}
        >
          {decisionLine}
        </p>

        <h2 className="lawmate-title-text mt-2 font-bold">{precedent.title}</h2>
      </header>

      {/* Layer 2: 판시사항 & 판결요지 */}
      <div className="mt-5 space-y-6">
        {issueParagraphs.length > 0 ? (
          <section aria-label="판시사항">
            <h3
              className="lawmate-meta-text mb-2 font-bold tracking-wide"
              style={{ color: 'var(--lawmate-muted)' }}
            >
              판시사항
            </h3>
            <div className="lawmate-body-text space-y-3">
              {issueParagraphs.map((paragraph, index) => (
                <p key={index}>{paragraph}</p>
              ))}
            </div>
          </section>
        ) : null}

        <section aria-label="판결요지">
          <h3
            className="lawmate-meta-text mb-2 font-bold tracking-wide"
            style={{ color: 'var(--lawmate-muted)' }}
          >
            판결요지
          </h3>
          <div className="lawmate-body-text space-y-3">
            {summaryParagraphs.map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
          </div>
        </section>
      </div>

      {/* Layer 3: Collapsible Drawer */}
      <section
        aria-label="참조조문 및 판결 전문"
        className="mt-6 border-t pt-4"
        style={{ borderColor: 'var(--lawmate-border)' }}
      >
        <button
          type="button"
          onClick={() => setDrawerOpen((prev) => !prev)}
          aria-expanded={drawerOpen}
          className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-left text-sm font-semibold transition-colors"
          style={{
            backgroundColor: 'var(--lawmate-panel)',
            color: 'var(--lawmate-ink)',
            borderColor: 'var(--lawmate-border)',
          }}
        >
          <span>참조조문 및 판결 전문 보기</span>
          <span aria-hidden="true">{drawerOpen ? '▲' : '▼'}</span>
        </button>

        {drawerOpen ? (
          <div className="mt-4 space-y-5">
            {precedent.referencedStatutes.length > 0 ? (
              <div>
                <h4
                  className="lawmate-meta-text mb-2 font-bold"
                  style={{ color: 'var(--lawmate-muted)' }}
                >
                  참조조문
                </h4>
                <ul className="lawmate-body-text list-disc space-y-1 pl-5">
                  {precedent.referencedStatutes.map((statute, index) => (
                    <li key={index}>{statute}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {precedent.referencedCases.length > 0 ? (
              <div>
                <h4
                  className="lawmate-meta-text mb-2 font-bold"
                  style={{ color: 'var(--lawmate-muted)' }}
                >
                  참조판례
                </h4>
                <ul className="lawmate-body-text list-disc space-y-1 pl-5">
                  {precedent.referencedCases.map((refCase, index) => (
                    <li key={index}>{refCase}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {precedent.fullText.trim().length > 0 ? (
              <div>
                <button
                  type="button"
                  onClick={() => setFullTextOpen((prev) => !prev)}
                  aria-expanded={fullTextOpen}
                  className="min-h-[44px] cursor-pointer rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors"
                  style={{
                    backgroundColor: 'var(--lawmate-card)',
                    color: 'var(--lawmate-ink)',
                    borderColor: 'var(--lawmate-border)',
                  }}
                >
                  {fullTextOpen ? '판결 전문 접기' : '판결 전문 보기'}
                </button>

                {fullTextOpen ? (
                  <div
                    className="lawmate-body-text mt-3 space-y-3 rounded-lg border p-4"
                    style={{
                      backgroundColor: 'var(--lawmate-panel)',
                      borderColor: 'var(--lawmate-border)',
                    }}
                  >
                    {fullTextParagraphs.map((paragraph, index) => (
                      <p key={index}>{paragraph}</p>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            {safeSourceUrl ? (
              <div>
                <a
                  href={safeSourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center rounded-lg border px-4 py-2 text-sm font-semibold underline underline-offset-4 transition-colors"
                  style={{
                    color: 'var(--lawmate-accent)',
                    borderColor: 'var(--lawmate-border)',
                    backgroundColor: 'var(--lawmate-card)',
                  }}
                >
                  국가법령정보센터(law.go.kr) 원문 보기 ↗
                </a>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    </article>
  );
}
