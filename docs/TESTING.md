# Lawmate Testing Strategy

Lawmate enforces a **three-tier verification strategy** (`AGENTS.md` §2) with deterministic CI checks and zero fragile wall-clock/timing assertions.

## Local Verification Commands

```bash
npm run typecheck   # Strict TypeScript check (tsc --noEmit)
npm test            # Run Vitest unit & integration suites once
npm run test:watch  # Watch mode for local development
npm run build       # Vite + Tailwind v4 + PWA Service Worker production build
```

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
- **`generation.test.ts`:**
  - Monotonic `next()` / `invalidate()` behavior, invalid token rejection (`0`, `-1`, `NaN`), and simulated slow-network vs. fast-cache-hit race resolution
- **`seed.test.ts`:**
  - Validates all 12 entries in `SEED_PRECEDENTS` and `SEED_FEED_PAYLOAD` against `parsePrecedent` / `parseFeedPayload`, unique IDs/case numbers, `law.go.kr` links, and full coverage across categories and tabs

### Tier 2 — Integration & Wiring Tests (Phases 1.2, 1.3, 2)
- Storage & backup persistence (`fake-indexeddb` + `jsdom`), anti-flash settings hydration, cross-tab sync, and race-safe `feedLoader` tests
- React Testing Library component & keyboard/a11y flow tests
- Real `law.go.kr` XML fixture parsing (`prec` / `detc`) without mocking away `src/core/`

### Tier 3 — Real-Runtime E2E Verification (Phase 3)
- Real Chromium Playwright tests executed against the built production app (`vite preview`) covering mobile (`390×844`) & desktop (`1280×800`) layout bounds, all 3 font sizes, Light/Dark anti-flash persistence, 1-tap share, TTS controls, `내 판례함` IndexedDB persistence, and offline Service Worker operation.

## CI Workflow (`.github/workflows/ci.yml`)

Every pull request to `main` and push to `main` runs:
1. `npm ci`
2. `npm run typecheck`
3. `npm test`
4. `npm run build`

Every bug discovered during code review, adversarial QA, or production must receive a dedicated regression test locking down the failure before merge.
