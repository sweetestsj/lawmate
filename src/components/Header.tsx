import {
  FONT_SIZE_SPECS,
  SPEECH_RATES,
  formatKoreanDate,
  type FontSize,
  type SpeechRate,
  type ThemeMode,
} from '../core/index.ts';
import type { FeedStatus } from '../services/index.ts';

interface HeaderProps {
  latestDecisionDate: string;
  totalCount: number;
  enBancCount: number;
  feedStatus?: FeedStatus;
  theme: ThemeMode;
  fontSize: FontSize;
  speechRate: SpeechRate;
  isSpeaking: boolean;
  canSpeak: boolean;
  isBookmarked: boolean;
  canBookmark: boolean;
  onToggleSpeak: () => void;
  onChangeSpeechRate: (rate: SpeechRate) => void;
  onToggleBookmark: () => void;
  onCycleFontSize: () => void;
  onToggleTheme: () => void;
}

function formatFeedStatusLabel(status: FeedStatus | undefined): string {
  switch (status) {
    case 'live':
      return '최신 반영';
    case 'cached':
    case 'offline':
      return '오프라인 보관';
    case 'seed':
    default:
      return '';
  }
}

export function Header({
  latestDecisionDate,
  totalCount,
  enBancCount,
  feedStatus,
  theme,
  fontSize,
  speechRate,
  isSpeaking,
  canSpeak,
  isBookmarked,
  canBookmark,
  onToggleSpeak,
  onChangeSpeechRate,
  onToggleBookmark,
  onCycleFontSize,
  onToggleTheme,
}: HeaderProps) {
  const formattedDate = latestDecisionDate ? formatKoreanDate(latestDecisionDate) : '';
  const fontSpec = FONT_SIZE_SPECS[fontSize];
  const statusLabel = formatFeedStatusLabel(feedStatus);

  return (
    <header
      className="border-b pb-4 pt-5"
      style={{ borderColor: 'var(--lawmate-border)' }}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p
            className="lawmate-meta-text font-medium tracking-wide"
            style={{ color: 'var(--lawmate-muted)' }}
          >
            {formattedDate ? `${formattedDate} 기준 · ` : ''}
            판례 {totalCount}건 · 전원합의체 {enBancCount}건
            {statusLabel ? ` · ${statusLabel}` : ''}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-[1.75rem]">
            오늘의 대법원 판례
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleSpeak}
            disabled={!canSpeak}
            aria-pressed={isSpeaking}
            aria-label={isSpeaking ? '음성 읽기 정지' : '음성으로 듣기'}
            className="min-h-[44px] cursor-pointer rounded-lg border px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
            style={{
              backgroundColor: isSpeaking ? 'var(--lawmate-accent)' : 'var(--lawmate-panel)',
              color: isSpeaking ? 'var(--lawmate-accent-ink)' : 'var(--lawmate-ink)',
              borderColor: isSpeaking ? 'var(--lawmate-accent)' : 'var(--lawmate-border)',
            }}
          >
            {isSpeaking ? '음성 정지' : '음성'}
          </button>

          <button
            type="button"
            onClick={onToggleBookmark}
            disabled={!canBookmark}
            aria-pressed={isBookmarked}
            aria-label={isBookmarked ? '내 판례함에서 보관 해제' : '내 판례함에 보관'}
            className="min-h-[44px] cursor-pointer rounded-lg border px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
            style={{
              backgroundColor: isBookmarked ? 'var(--lawmate-accent-soft)' : 'var(--lawmate-panel)',
              color: isBookmarked ? 'var(--lawmate-accent)' : 'var(--lawmate-ink)',
              borderColor: isBookmarked ? 'var(--lawmate-accent)' : 'var(--lawmate-border)',
            }}
          >
            {isBookmarked ? '보관됨' : '보관'}
          </button>

          <button
            type="button"
            onClick={onCycleFontSize}
            aria-label={`글자 크기 변경 (현재: ${fontSpec.label})`}
            className="min-h-[44px] cursor-pointer rounded-lg border px-3 py-2 text-sm font-medium transition-colors"
            style={{
              backgroundColor: 'var(--lawmate-panel)',
              color: 'var(--lawmate-ink)',
              borderColor: 'var(--lawmate-border)',
            }}
          >
            글자 크기 · {fontSpec.label}
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-pressed={theme === 'dark'}
            aria-label={theme === 'dark' ? '라이트 테마로 전환' : '다크 테마로 전환'}
            className="min-h-[44px] cursor-pointer rounded-lg border px-3 py-2 text-sm font-medium transition-colors"
            style={{
              backgroundColor: 'var(--lawmate-panel)',
              color: 'var(--lawmate-ink)',
              borderColor: 'var(--lawmate-border)',
            }}
          >
            테마 · {theme === 'dark' ? '다크' : '라이트'}
          </button>
        </div>
      </div>

      {isSpeaking ? (
        <div
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
          style={{
            backgroundColor: 'var(--lawmate-panel)',
            borderColor: 'var(--lawmate-border)',
          }}
        >
          <span className="text-sm font-medium" style={{ color: 'var(--lawmate-accent)' }}>
            한국어 음성 낭독 중
          </span>
          <div className="flex items-center gap-1.5" role="group" aria-label="음성 읽기 속도">
            {SPEECH_RATES.map((rateOption) => {
              const active = Math.abs(speechRate - rateOption) < 1e-6;
              return (
                <button
                  key={rateOption}
                  type="button"
                  onClick={() => onChangeSpeechRate(rateOption)}
                  aria-pressed={active}
                  className="min-h-[36px] cursor-pointer rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--lawmate-accent)' : 'var(--lawmate-card)',
                    color: active ? 'var(--lawmate-accent-ink)' : 'var(--lawmate-ink)',
                    borderColor: active ? 'var(--lawmate-accent)' : 'var(--lawmate-border)',
                  }}
                >
                  {rateOption.toFixed(1)}×
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </header>
  );
}
