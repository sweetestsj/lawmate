# Lawmate Testing Strategy

Lawmate enforces a **three-tier verification strategy** (`AGENTS.md` §2) with deterministic CI checks and zero fragile wall-clock/timing assertions.

## Local Verification Commands

```bash
npm run typecheck   # Strict TypeScript check (tsc --noEmit)
npm test            # Run Tier 1 + Tier 2 Vitest unit & integration suites once
npm run test:watch  # Watch mode for local development
npm run sync:feeds  # Generate static feeds in public/feeds/ (falls back to seed when LAW_GO_KR_OC is unset)
npm run build       # Vite + Tailwind v4 + PWA Service Worker production build
npm run test:e2e    # Tier 3 real-Chromium Playwright E2E suite against built vite preview
bash -n scripts/mac-auto-deploy.sh scripts/install-mac-autodeploy.sh  # Validate launchd shell script syntax
```

## Docker Compose Verification

Run all verification tiers, static PWA serving, dev HMR, and feed synchronization inside isolated containers:

```bash
docker compose config -q           # Validate Compose YAML & variable defaults
docker compose run --rm test       # Run npm run typecheck && npm test && npm run build in Node 22 container
docker compose run --rm e2e        # Run Tier 3 real-Chromium Playwright E2E suite inside container
docker compose run --rm sync       # Run npm run sync:feeds into mounted ./public/feeds/
docker compose up -d --build --wait web  # Start production unprivileged Nginx PWA server on http://127.0.0.1:8080/lawmate/
VITE_BASE_PATH=/ LAWMATE_PORT=18080 docker compose up -d --build web  # Optional: verify root hosting on /
docker compose --profile dev up    # Start Vite HMR dev server on http://127.0.0.1:5173
docker compose down                # Stop and remove containers
```

### Live Subpath & Tailscale Funnel Checks
After `docker compose up -d --build --wait web`, verify the default `/lawmate/` responses and clean teardown:
- `http://127.0.0.1:8080/` → `302` with `Location: /lawmate/`
- `http://127.0.0.1:8080/lawmate` → `302` with `Location: /lawmate/`
- `http://127.0.0.1:8080/lawmate/` → `200` containing `id="root"`
- `http://127.0.0.1:8080/lawmate/manifest.webmanifest` → `200` (`application/manifest+json`)
- `http://127.0.0.1:8080/lawmate/sw.js` → `200`
- `http://127.0.0.1:8080/lawmate/feeds/latest.json` → `200`
- `http://127.0.0.1:8080/lawmate/feeds/` → `404`
- On a Tailscale-enabled host: `tailscale funnel --bg --https=443 --set-path=/lawmate http://127.0.0.1:8080/lawmate` followed by `tailscale funnel status`
- Clean up with `docker compose down` and confirm zero remaining `lawmate` containers.

## Three-Tier Test Pyramid

### Tier 1 — Fast Pure Unit Tests (`src/core/__tests__/`)
Executed in Vitest's `node` environment with zero DOM, network, or storage mocks:
- **`schema.test.ts`:**
  - `sanitizeSourceUrl` & `isLawGoKrUrl` XSS/scheme/credential/subdomain-spoofing rejection
  - `normalizeDecisionDate` & `normalizeIsoTimestamp` calendar and leap-year boundary checks
  - `parsePrecedent`, `parseFeedPayload`, `parseBookmarkEntry`, `parseLibraryBackup` fail-closed validation (including throwing `Proxy` objects and `__proto__` pollution safety)
  - `parseUserSettings` legacy migration (`normal`/`sm`/`md`/`lg`/`xl`/`14px`/`16px`/`18.5px`, string/numeric speech rates, per-field fallback)
- **`ranking.test.ts`:**
  - `comparePrecedents` reflexivity, antisymmetry, and transitivity property checks
  - `sortPrecedents` immutability and landmark-first / date-descending ordering
  - `filterByTab` across all 7 tabs (`전원합의체`, `민사`, `형사`, `행정`, `상사·조세`, `가사`, `내 판례함`)
  - `searchPrecedents` whitespace-insensitive `caseNumber` matching, multi-token queries, bookmark `folder`/`note` matching, regex-metacharacter safety, and fail-closed null/malformed array entry resilience
- **`formatter.test.ts`:**
  - `formatKoreanDate` & `formatDecisionLine` for Supreme Court and Constitutional Court rulings
  - `splitLegalParagraphs` structural marker splitting (keeping `1. 가.` / `[1] 가.` grouped), calendar date / decimal / Korean verb preservation, zero-dropped-text invariant, and linear-time whitespace regression coverage (`50,000` spaces / `\u2003` / `\n ` lines)
  - `formatShareText` executive summary formatting and unsafe URL omission
  - `buildSpeechScript` Korean TTS script generation, bracket-noise removal, unclosed/repeated bracket ReDoS regression coverage (`25,000` chars), and null/missing-field fail-closed guards
- **`lawXmlParser.test.ts`:**
  - Real `law.go.kr`-shaped XML fixtures for Supreme Court `prec` (`PrecSearch` / `PrecService`), Constitutional Court `detc` (`DetcSearch` / `DetcService`), and `law` statute revision notices (`LawSearch`)
  - Category mapping (`세무`→`상사`, `특허`→`행정`, etc.), `전원합의체` / `전원재판부` / `지정재판부` detection, CDATA & `<br/>` / `<p>` cleanup while preserving `<갑 제1호증>` and parenthesized `(공2020상, 35)` citations, and `OC=` secret stripping from links
  - Adversarial malformed/truncated XML, external/XSS URLs, DOCTYPE entity expansion bombs, and 25,000-char angle-bracket ReDoS resilience
- **`generation.test.ts`:**
  - Monotonic `next()` / `invalidate()` behavior, invalid token rejection (`0`, `-1`, `NaN`), and simulated slow-network vs. fast-cache-hit race resolution
- **`seed.test.ts`:**
  - Validates all 12 entries in `SEED_PRECEDENTS` and `SEED_FEED_PAYLOAD` against `parsePrecedent` / `parseFeedPayload`, unique IDs/case numbers, `law.go.kr` links, and full coverage across categories and tabs

### Tier 2 — Integration & Wiring Tests (`src/storage/__tests__/`, `src/services/__tests__/`, `src/__tests__/App.test.tsx`, `scripts/__tests__/`)
Executed in Vitest (`node` for script tests; `@vitest-environment jsdom`, `fake-indexeddb`, and React Testing Library for browser/UI tests):
- **`storage/__tests__/db.test.ts`:**
  - Reload round-trip persistence across separate `createLawmateStore` instances for `bookmarks`, `readIds`, `settings`, and `cachedFeed`
  - Fail-closed rejection of invalid bookmarks and malformed `FeedPayload` writes
  - Atomic `replaceAllData` preserving `cachedFeed`
  - Graceful in-memory fallback when `indexedDB` is unavailable, throws `SecurityError`, or fails asynchronously, plus mid-session fallback retention of previously read records
- **`storage/__tests__/settings.test.ts`:**
  - Direct execution of `index.html` inline `<head>` script in `jsdom` verifying zero-flash `data-theme` / `data-font-size` initialization for v1 and legacy storage keys (including fallback past corrupt primary/legacy JSON)
  - Legacy `localStorage` migration (`lawmate_settings`, `lawmate_theme`, `lawmate_font_size`) and `SecurityError`-safe fallback
  - `MutationObserver` proof of idempotent `applySettingsToDocument` (zero redundant DOM mutations)
  - Deferred-promise concurrency tests proving slow IndexedDB `hydrate()`, serialized `hydrate()` mirror backfill, and out-of-order `update()` writes never overwrite newer state
  - Cross-tab live sync across separate module realms via `BroadcastChannel` and `window` `storage` event fallback with zero extra IndexedDB writes and corrupt payload rejection
- **`storage/__tests__/backup.test.ts`:**
  - `exportLibraryBackup` / `importLibraryBackup` round-trip in `replace` and `merge` modes
  - Fail-closed rejection of malformed JSON, unsupported schema versions, invalid dates/snapshots, and XSS URL sanitization inside imported snapshots
- **`services/__tests__/feedLoader.test.ts`:**
  - `0 ms` seed baseline, cache-to-live upgrade, slow network fetch superseded by newer `load()` (`gen++` + `AbortController`), slow IndexedDB cache-hit superseded by faster live fetch, anti-downgrade protection (`law.go.kr` never replaced by `seed` or older feed), `dispose()` cancellation, `navigator.onLine === false` offline detection, and HTTP 500 / corrupt JSON / offline fallbacks
- **`services/__tests__/share.test.ts`:**
  - Web Share API invocation, `AbortError` cancellation handling, `navigator.clipboard.writeText` fallback, hidden `<textarea>` `execCommand('copy')` cleanup, and fail-closed null/error resilience
- **`services/__tests__/speech.test.ts`:**
  - Graceful degradation when `speechSynthesis` is unsupported, `ko-KR` voice selection, rate switching (`0.9×`/`1.0×`/`1.1×`), and `gen++` stale `onend`/`onerror` callback immunity when stopping or switching precedents
- **`__tests__/App.test.tsx`:**
  - Full React Testing Library integration tests (including React `StrictMode`) covering instant `0 ms` `전원합의체` render, live `feedLoader` upgrade (`최신 반영`), 3-step font-size & Light/Dark toggles, category strip switching, 3-layer drawer expansion + unsafe URL omission, `이전`/`다음` & keyboard `ArrowLeft`/`ArrowRight` navigation, 1-tap share toast, Korean TTS playback, async `speechRate` sync & cancellation on switch, historical IndexedDB `readIds` preservation across mount `markRead`, `내 판례함` bookmark/folder/note IndexedDB persistence, vanished custom folder fallback to `전체`, offline search, and JSON backup import/export
- **`scripts/__tests__/macAutoDeploy.test.ts`:**
  - `bash -n` syntax, executable-bit, no-`rm -rf`, and Homebrew-first `PATH` precedence checks for `scripts/mac-auto-deploy.sh` and `scripts/install-mac-autodeploy.sh`
  - Isolated fake `git`/`docker` shim tests verifying graceful exit `0` for missing/non-git repo, missing `git`/`docker` binaries, empty `LAWMATE_PATH`, failing `docker info`, transient `git fetch` failure, quiet no-op on `HEAD == origin/main`, `git pull --ff-only` + `docker compose up -d --build --force-recreate` on updates with ISO-8601 timestamps & short SHAs, `.git/lawmate-deploy-pending` retry after failed `docker compose up`, checked-out branch / detached `HEAD` guard, active live-PID lock preservation, fresh missing/empty-PID grace-period preservation, aged missing-PID (and `pid.tmp.*`) + oversized-PID cleanup without bash integer errors, `EXIT` trap lock release on pull failure, and fail-closed rejection of relative/root/symlink/non-empty `LAWMATE_LOCK_DIR` and invalid `LAWMATE_BRANCH`
  - Isolated fake `launchctl` shim tests verifying valid XML `.plist` generation (`XMLValidator` + `XMLParser` round-trip including `&`/`<`/`>`/`'`/`"` escaping), relative-path canonicalization to absolute paths, `chmod +x` enforcement, `bootout` + `bootstrap` ordering, idempotent reinstall, repeatable `--uninstall`, `-h`/`--help`, unknown flag rejection, and missing deploy script fail-closed handling

### Tier 3 — Real-Runtime E2E Verification (`e2e/lawmate.spec.ts`)
Real Chromium Playwright tests executed sequentially (`workers: 1`) against the built production bundle served by `vite preview` (`http://127.0.0.1:4173`), asserting zero `pageerror` throughout:
1. **Mobile (`390×844`) typography, Light/Dark & viewport clamping:** Cycles all 3 font sizes (`14px`/`17px`, `16px`/`19px`, `18.5px`/`22px`) and Light (`#FAF7F0` / `rgb(250, 247, 240)`) → Dark (`#181614` / `rgb(24, 22, 20)`), asserts `scrollWidth <= innerWidth` at every step, and verifies anti-flash persistence across reload.
2. **Desktop (`1280×800`) layout, categories, 3-layer drawer & navigation:** Expands `참조조문 및 판결 전문 보기` + `판결 전문 보기`, verifies `law.go.kr` `target="_blank"`/`rel="noopener noreferrer"`, navigates `이전`/`다음`, and switches across practice-area tabs with zero overflow.
3. **1-Tap Share (`요지 복사 · 카톡 공유`):** Grants clipboard permissions, verifies confirmation toast, and inspects `navigator.clipboard.readText()` for 사건번호, 선고일자, 판결요지, and `law.go.kr` link.
4. **Korean TTS Controls:** Verifies unmodified headless Chromium degradation (zero `pageerror`, graceful error toast when OS lacks voices) and full interactive `0.9×` / `1.1×` speed toggling and stop flow.
5. **`내 판례함` IndexedDB & JSON Backup:** Persists bookmarks, custom folders, and personal notes across real Chromium reloads, performs offline keyword and whitespace-tolerant `사건번호` search, verifies real file download of `lawmate-backup-YYYY-MM-DD.json`, and tests JSON backup import restoration.
6. **Offline Service Worker:** Waits for `navigator.serviceWorker.ready` + active controller, toggles `context.setOffline(true)`, reloads, and verifies offline app shell rendering (`오늘의 대법원 판례`, `2023다245678`, `오프라인 보관`).

## CI Workflow (`.github/workflows/ci.yml`)

Every pull request to `main` and push to `main` runs:
1. `docker compose config -q`
2. `npm ci`
3. `npm run typecheck`
4. `npm test`
5. `npm run build`
6. `npx playwright install --with-deps chromium`
7. `npm run test:e2e`

Every bug discovered during code review, adversarial QA, or production must receive a dedicated regression test locking down the failure before merge.
