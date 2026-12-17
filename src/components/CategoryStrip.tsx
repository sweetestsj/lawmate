import { CATEGORY_TABS, type CategoryTab } from '../core/index.ts';

interface CategoryStripProps {
  selectedTab: CategoryTab;
  counts: Readonly<Record<CategoryTab, number>>;
  onSelectTab: (tab: CategoryTab) => void;
}

export function CategoryStrip({ selectedTab, counts, onSelectTab }: CategoryStripProps) {
  return (
    <nav
      aria-label="판례 분류"
      className="border-b py-2.5"
      style={{ borderColor: 'var(--lawmate-border)' }}
    >
      <div
        role="tablist"
        aria-label="판례 분류 탭"
        className="lawmate-no-scrollbar flex items-center gap-2 overflow-x-auto"
      >
        {CATEGORY_TABS.map((tab) => {
          const isSelected = selectedTab === tab;
          const count = counts[tab] ?? 0;

          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => onSelectTab(tab)}
              className="min-h-[44px] shrink-0 cursor-pointer whitespace-nowrap rounded-full border px-3.5 py-2 text-sm font-medium transition-colors"
              style={{
                backgroundColor: isSelected ? 'var(--lawmate-accent)' : 'transparent',
                color: isSelected ? 'var(--lawmate-accent-ink)' : 'var(--lawmate-ink)',
                borderColor: isSelected ? 'var(--lawmate-accent)' : 'var(--lawmate-border)',
              }}
            >
              {tab}{' '}
              <span
                className="ml-1 text-xs"
                style={{
                  opacity: isSelected ? 0.9 : 0.72,
                }}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
