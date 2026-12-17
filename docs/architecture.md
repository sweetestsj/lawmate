# Lawmate Architecture

Lawmate (**오늘의 대법원 판례**) follows a **pure-core, thin-shell** architecture modeled after `AGENTS.md`: all domain logic, schema validation, sorting/filtering, Korean legal text formatting, and concurrency tokens live in pure, deterministic, side-effect-free modules under `src/core/`, while browser storage, PWA caching, UI rendering, share/TTS enhancements, and network upgrades stay isolated in thin outer shells.

## Directory Layout

```text
lawmate/
├── public/
│   └── icon.svg               # PWA app icon & favicon
├── src/
│   ├── core/                  # Pure, side-effect-free domain engine (zero DOM/network/storage)
│   │   ├── schema.ts          # Types, constants, URL sanitizer, fail-closed parsers, legacy migrations
│   │   ├── ranking.ts         # Landmark-first comparator, tab filtering, offline search
│   │   ├── formatter.ts       # Court citation line, paragraph splitter, KakaoTalk share, TTS script
│   │   ├── generation.ts      # Monotonic gen++ concurrency guard
│   │   ├── seed.ts            # Curated 12-ruling offline Korean precedent baseline
│   │   ├── index.ts           # Barrel exports
│   │   └── __tests__/         # Tier-1 pure unit tests (Node env)
│   ├── storage/               # Local persistence, anti-flash settings, cross-tab sync & JSON backup
│   │   ├── db.ts              # IndexedDB (lawmate-db v1) + graceful in-memory fallback
│   │   ├── settings.ts        # Sync localStorage mirror, legacy migration, gen++-guarded hydration, BroadcastChannel/storage sync
│   │   ├── backup.ts          # LibraryBackup v1 JSON export & fail-closed merge/replace import
│   │   ├── index.ts           # Barrel exports
│   │   └── __tests__/         # Tier-2 storage/IDB/DOM integration tests
│   ├── services/              # Browser enhancement services (share & Korean TTS)
│   │   ├── share.ts           # 1-tap share (Web Share API -> navigator.clipboard -> hidden textarea copy)
│   │   ├── speech.ts          # gen++-guarded Korean Web Speech API (ko-KR) controller
│   │   ├── index.ts           # Barrel exports
│   │   └── __tests__/         # Tier-2 service tests
│   ├── components/            # Classic Legal Journal React components
│   │   ├── Header.tsx         # Masthead, date/count, 음성(+속도), 보관, 글자 크기, 테마 controls
│   │   ├── CategoryStrip.tsx  # Scrollable 7-tab category bar with aria-selected counts
│   │   ├── PrecedentCard.tsx  # 3-layer precedent card + collapsible 참조조문/전문 drawer
│   │   ├── BottomActionBar.tsx# Sticky 1-tap share + large 이전/다음 bar
│   │   ├── LibraryView.tsx    # 내 판례함 offline search, folder chips, inline notes & JSON backup
│   │   ├── Toast.tsx          # Non-blocking pointer-events-none aria-live status toast
│   │   └── index.ts           # Barrel exports
│   ├── __tests__/
│   │   └── App.test.tsx       # Tier-2 React Testing Library full UI integration tests
│   ├── App.tsx                # StrictMode-safe PWA shell integrating core, storage, services & UI
│   ├── main.tsx               # React root mount
│   └── index.css              # Tailwind CSS v4 + Classic Legal Journal light/dark & font tokens
├── docs/
│   ├── architecture.md        # System design & module contracts
│   └── TESTING.md             # 3-tier verification plan & CI gates
├── index.html                 # Korean PWA entry, Noto Serif KR font links & inline anti-flash head bootstrap
├── vite.config.ts             # Vite + React + Tailwind v4 + vite-plugin-pwa runtimeCaching
├── vitest.config.ts           # Vitest runner configuration
└── tsconfig.json              # Strict TypeScript configuration
```

## Core Engine (`src/core/`)

Every module in `src/core/` adheres to strict invariants:
- **Zero side effects:** No `window`, `document`, `fetch`, `localStorage`, or `IndexedDB` references. Runs identically in Node and Chromium in `< 1 ms`.
- **Fail-closed parsing:** Parsers never throw on malformed, null, or untrusted inputs; invalid precedents/backups return `null`, unsafe URLs return `""`, and corrupt settings fall back per-field to `DEFAULT_USER_SETTINGS`.
- **Deterministic execution:** No `Math.random()`, no locale-dependent `localeCompare`, and explicit calendar leap-year checks rather than browser `Date` rollover.

### 1. `src/core/schema.ts`
- **Data types:** `Precedent`, `PrecedentCategory`, `CategoryTab`, `FontSize`, `ThemeMode`, `SpeechRate`, `BookmarkEntry`, `UserSettings`, `LibraryBackup`, `FeedPayload`.
- **Typography scale (`FONT_SIZE_SPECS` & CSS variables):**
  - `base` (`기본`): `14px` body / `17px` title
  - `large` (`크게`): `16px` body / `19px` title
  - `xlarge` (`아주 크게`): `18.5px` body / `22px` title
- **URL safety (`sanitizeSourceUrl`, `isLawGoKrUrl`):** Allows only `https:` and `http:` URLs without embedded credentials or ASCII control characters; rejects `javascript:`, `data:`, `vbscript:`, `file:`, and relative URLs (`""`). `isLawGoKrUrl` validates strict domain boundaries (`law.go.kr` or `*.law.go.kr`).
- **Legacy migration (`parseUserSettings`, `parsePartialUserSettings`, `parseLibraryBackup`):** Migrates legacy font keys (`normal`, `sm`, `md`, `lg`, `xl`, `14px`, `16px`, `18.5px`, numeric px), numeric/string speech rates (`"1.1×"`, `"0.9"`), theme aliases, and legacy category tab names (`"상사"` → `"상사·조세"`, `"보관함"` → `"내 판례함"`).

### 2. `src/core/ranking.ts`
- **`comparePrecedents` / `sortPrecedents`:** Orders `isEnBanc: true` before `isEnBanc: false`, then normalized `decisionDate` descending (`YYYY-MM-DD`), then deterministic ASCII/code-unit `id` tie-break without mutating input arrays.
- **`filterByTab`:**
  - `전원합의체`: `p.isEnBanc === true` — surfaces both Supreme Court 전원합의체 rulings and Constitutional Court (`헌재`) 전원재판부 decisions.
  - `민사`, `형사`, `행정`, `가사`: exact `p.category` match.
  - `상사·조세`: `p.category === '상사'` (including corporate/tax rulings tagged `'상사'`).
  - `내 판례함`: `bookmarkedIds` membership.
- **`searchPrecedents`:** Case-insensitive, whitespace-tolerant offline search matching `caseNumber` (with or without spaces, e.g. `2023 다 245678`), `court`, `title`, `issues`, `summary`, `referencedStatutes`, and optional bookmark `folder`/`note` without regex compilation (immune to ReDoS).

### 3. `src/core/formatter.ts`
- **`formatDecisionLine`:** Emits official Korean court citations such as `대법원 2025. 12. 18. 선고 2023다245678 전원합의체 판결` and `헌법재판소 2025. 11. 20. 선고 2022헌바318 전원재판부 결정`.
- **`splitLegalParagraphs`:** Breaks dense Korean court prose on double newlines and legal markers (`[1]`, `[2]`, `1.`, `2.`, `가.`, `나.`, `[다수의견]`, `[반대의견]`, `[별개의견]`, `[보충의견]`) in linear time while preserving calendar dates (`2025. 12. 18.`), decimals (`1.5`), and Korean verb endings (`있다.`) without dropping characters.
- **`formatShareText`:** Formats an executive-ready KakaoTalk/email summary (category badge, title, decision line, core holding, sanitized `law.go.kr` link).
- **`buildSpeechScript`:** Produces calm `ko-KR` Web Speech narration (title, spoken Korean date, case number, `판시사항`, `판결요지`) with bracket noise stripped.

### 4. `src/core/generation.ts` & `src/core/seed.ts`
- **`createGenerationGuard`:** Monotonic `gen++` concurrency tokens (`>= 1`) preventing stale promises or cache-hit races from overwriting newer state.
- **`SEED_PRECEDENTS` & `SEED_FEED_PAYLOAD`:** 12 curated Korean precedents enabling instant `0 ms` startup before network feed upgrades resolve.

## Storage, Anti-Flash & Live Sync Shell (`src/storage/`)
- **`db.ts`:** IndexedDB `lawmate-db` (v1: `bookmarks`, `readState`, `meta`) with fail-closed validation, atomic single-transaction `replaceAllData`, read-through memory mirroring, and automatic in-memory fallback when `indexedDB` is unavailable/blocked/throws.
- **`settings.ts` & `index.html`:** Inline synchronous `<head>` bootstrap setting `data-theme` & `data-font-size` before first paint (with per-key `safeJson` legacy fallback), idempotent `applySettingsToDocument`, `gen++`-guarded `hydrate()` / `update()`, and cross-tab sync via `BroadcastChannel` (`crypto.randomUUID()` per-instance ID) + `storage` events.
- **`backup.ts`:** `exportLibraryBackup` and fail-closed `importLibraryBackup` (`'merge'` / `'replace'`).

## UI & Enhancement Shell (`src/services/`, `src/components/`, `src/App.tsx`)

### 1. Classic Legal Journal Aesthetic (`index.html`, `src/index.css`)
- **Typography:** Google Fonts `Noto Serif KR` (`400`, `500`, `600`, `700`, `display=swap`) with fallback `"AppleMyungjo", "Batang", Georgia, serif` and `1.8` legal body line-height.
- **Palette:** Warm ivory light mode (`#FAF7F0` background, `#F2ECE0` panels, `#1F1C18` ink, `#7C2D2D` judicial burgundy) and low-glare charcoal dark mode (`#181614` background, `#221F1B` panels, `#EDE8DF` ink, `#D9826C` terracotta accent).
- **Layout & Accessibility:** Viewport-clamped (`max-w-3xl mx-auto`, `overflow-x: hidden`), `44px+` touch targets, `prefers-reduced-motion` support, and `ArrowLeft`/`ArrowRight` keyboard navigation (ignored inside form inputs).

### 2. Services (`src/services/`)
- **`share.ts` (`sharePrecedent`):** Tries `navigator.share`, preserves user `AbortError` cancellations (`method: 'cancelled'`), and falls back cleanly to `navigator.clipboard.writeText` → hidden `<textarea>` `document.execCommand('copy')` without throwing.
- **`speech.ts` (`createSpeechController`):** Korean `ko-KR` Web Speech API wrapper guarded by `createGenerationGuard()` so stopping or switching precedents immediately discards stale `onend`/`onerror` callbacks; supports `0.9×` / `1.0×` / `1.1×` rate changes and graceful degradation when `speechSynthesis` is unsupported.

### 3. PWA Caching (`vite.config.ts`)
- Precaches built assets via `vite-plugin-pwa` (`registerType: 'autoUpdate'`) and caches `/feeds/*.json` (`StaleWhileRevalidate`) and Google Fonts (`StaleWhileRevalidate` stylesheets + `CacheFirst` webfonts) for offline reading.

## Planned Outer Shell Layers (Phases 2 – 3)
- **Phase 2 (`src/core/lawXmlParser.ts`, `scripts/sync-precedents.ts`, `src/services/feedLoader.ts`):** Scheduled `law.go.kr` XML-to-JSON sync and `gen++`-guarded feed upgrade.
- **Phase 3:** Real Chromium Playwright E2E verification and GitHub Pages static deployment.
