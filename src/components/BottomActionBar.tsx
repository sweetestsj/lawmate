interface BottomActionBarProps {
  currentIndex: number;
  totalCount: number;
  canShare: boolean;
  isSharing: boolean;
  onShare: () => void;
  onPrev: () => void;
  onNext: () => void;
}

export function BottomActionBar({
  currentIndex,
  totalCount,
  canShare,
  isSharing,
  onShare,
  onPrev,
  onNext,
}: BottomActionBarProps) {
  const hasItems = totalCount > 0;
  const hasPrev = hasItems && currentIndex > 0;
  const hasNext = hasItems && currentIndex < totalCount - 1;
  const positionLabel = hasItems ? `${currentIndex + 1} / ${totalCount}` : '0 / 0';

  return (
    <footer
      className="sticky bottom-0 z-30 border-t backdrop-blur-sm"
      style={{
        backgroundColor: 'var(--lawmate-bg)',
        borderColor: 'var(--lawmate-border)',
      }}
    >
      <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-2.5 px-4 py-3 sm:px-6">
        <button
          type="button"
          onClick={onShare}
          disabled={!canShare || isSharing}
          className="min-h-[44px] flex-1 cursor-pointer rounded-lg px-4 py-2.5 text-sm font-semibold transition-opacity disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none sm:min-w-[180px]"
          style={{
            backgroundColor: 'var(--lawmate-accent)',
            color: 'var(--lawmate-accent-ink)',
          }}
        >
          {isSharing ? '공유 중…' : '요지 복사 · 카톡 공유'}
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onPrev}
            disabled={!hasPrev}
            aria-label="이전 판례"
            className="min-h-[44px] cursor-pointer rounded-lg border px-4 py-2.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45"
            style={{
              backgroundColor: 'var(--lawmate-panel)',
              color: 'var(--lawmate-ink)',
              borderColor: 'var(--lawmate-border)',
            }}
          >
            이전
          </button>

          <span
            className="min-w-[54px] text-center text-sm font-medium tabular-nums"
            style={{ color: 'var(--lawmate-muted)' }}
            aria-label={`현재 위치 ${positionLabel}`}
          >
            {positionLabel}
          </span>

          <button
            type="button"
            onClick={onNext}
            disabled={!hasNext}
            aria-label="다음 판례"
            className="min-h-[44px] cursor-pointer rounded-lg border px-4 py-2.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45"
            style={{
              backgroundColor: 'var(--lawmate-panel)',
              color: 'var(--lawmate-ink)',
              borderColor: 'var(--lawmate-border)',
            }}
          >
            다음
          </button>
        </div>
      </div>
    </footer>
  );
}
