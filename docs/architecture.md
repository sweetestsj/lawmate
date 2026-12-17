# Lawmate Architecture

Lawmate (**오늘의 대법원 판례**) follows a **pure-core, thin-shell** architecture modeled after `AGENTS.md`: all domain logic, schema validation, sorting/filtering, Korean legal text formatting, and concurrency tokens live in pure, deterministic, side-effect-free modules under `src/core/`, while browser storage, PWA caching, UI rendering, and network upgrades stay isolated in thin outer shells.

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
│   │   └── __tests__/         # Fast deterministic Tier-1 pure unit tests (Node env)
│   ├── storage/               # Local persistence, anti-flash settings, cross-tab sync & JSON backup
│   │   ├── db.ts              # IndexedDB (lawmate-db v1) + graceful in-memory fallback
│   │   ├── settings.ts        # Sync localStorage mirror, legacy migration, gen++-guarded hydration, BroadcastChannel/storage sync
│   │   ├── backup.ts          # LibraryBackup v1 JSON export & fail-closed merge/replace import
│   │   ├── index.ts           # Barrel exports
│   │   └── __tests__/         # Tier-2 integration tests (fake-indexeddb + jsdom)
│   ├── App.tsx                # Thin React shell (scaffolded in Phase 1.1; expanded in Phase 1.3)
│   ├── main.tsx               # React root mount
│   └── index.css              # Tailwind CSS v4 + light/dark/font-size CSS custom properties
├── docs/
│   ├── architecture.md        # System design & module contracts
│   └── TESTING.md             # 3-tier verification plan & CI gates
├── index.html                 # Korean PWA entry with inline anti-flash head bootstrap
├── vite.config.ts             # Vite + React + Tailwind v4 + vite-plugin-pwa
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
- **Typography scale (`FONT_SIZE_SPECS`):**
  - `base` (`기본`): 14px meta / 17px body (`lineHeight: 1.75`)
  - `large` (`크게`): 16px meta / 19px body (`lineHeight: 1.80`)
  - `xlarge` (`아주 크게`): 18.5px meta / 22px body (`lineHeight: 1.85`)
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

### 4. `src/core/generation.ts`
- **`createGenerationGuard`:** Provides `{ next, isCurrent, invalidate, current }` with monotonic integer tokens (`>= 1`). Guards async storage hydration, cache-hit fast paths, and feed refreshes so stale or superseded promises can never overwrite newer UI state.

### 5. `src/core/seed.ts`
- **`SEED_PRECEDENTS` & `SEED_FEED_PAYLOAD`:** 12 curated Korean precedents covering all 6 `PrecedentCategory` values and both en banc and regular rulings, enabling instant `0 ms` startup before network feed upgrades resolve.

## Storage, Anti-Flash & Live Sync Shell (`src/storage/`)

### 1. `src/storage/db.ts`
- **`createLawmateStore` / `lawmateStore`:** Manages IndexedDB `lawmate-db` (version 1) with three object stores:
  - `bookmarks` (`keyPath: 'precedentId'`) — validated `BookmarkEntry` records (`folder`, `note`, `savedAt`, optional `snapshot`)
  - `readState` (`keyPath: 'precedentId'`) — `{ precedentId, readAt }` read-tracking entries
  - `meta` (`keyPath: 'key'`) — persisted `settings` (`UserSettings`) and `cachedFeed` (`FeedPayload`)
- **Graceful fallback:** Detects unavailable/blocked IndexedDB (`SecurityError`, private mode, missing API, async open error) and transparently switches to an isolated in-memory store without ever throwing unhandled errors.
- **Atomic restore (`replaceAllData`):** Replaces `bookmarks`, `readState`, and optional `settings` in a single `readwrite` transaction while preserving `cachedFeed`.

### 2. `src/storage/settings.ts` & `index.html`
- **Anti-flash startup:** An inline synchronous `<script>` in `index.html` `<head>` executes before CSS/React mount, reads `lawmate:settings:v1` (with legacy fallback `lawmate_settings`, `lawmate_theme`, `lawmate_font_size`), and sets `document.documentElement.dataset.theme` and `dataset.fontSize` immediately. Matching CSS custom properties in `src/index.css` apply warm ivory (`#FAF7F0`) or dark charcoal (`#181614`) and font sizing on first paint.
- **Idempotent DOM updates (`applySettingsToDocument`):** Checks `dataset.theme` and `dataset.fontSize` before writing, emitting zero redundant DOM mutations or observer loops.
- **Race-safe hydration & cross-tab live sync (`createSettingsController`):**
  - Delivers an immediate `0 ms` synchronous baseline from `localStorage`.
  - Guards async `hydrate()` and serialized `update()` writes via `createGenerationGuard()` (`gen++`) so slow initial IndexedDB reads or out-of-order writes can never overwrite newer toggles.
  - Synchronizes live changes across tabs via `BroadcastChannel` (`lawmate:settings-sync:v1`) and `window` `storage` event fallback with zero extra IndexedDB writes or echo loops.

### 3. `src/storage/backup.ts`
- **`exportLibraryBackup`:** Emits a deterministic `LibraryBackup` v1 JSON payload (`bookmarks`, `readIds`, optional partial/full `settings`).
- **`importLibraryBackup`:** Validates raw JSON fail-closed via `parseLibraryBackup` before applying in `'merge'` (newest `savedAt` bookmark merge + union `readIds` + merged settings) or `'replace'` (single-transaction restore) mode.

## Planned Outer Shell Layers (Phases 1.3 – 3)
- **Phase 1.3 (`src/components/`):** Classic Legal Journal UI (`Noto Serif KR`, `#FAF7F0` ivory light / `#181614` charcoal dark, 3-layer precedent card, 1-tap share, `ko-KR` TTS controls).
- **Phase 2 (`src/core/lawXmlParser.ts`, `scripts/sync-precedents.ts`, `src/services/feedLoader.ts`):** Scheduled `law.go.kr` XML-to-JSON sync and `gen++`-guarded feed upgrade.
