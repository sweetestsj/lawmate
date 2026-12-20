# Lawmate — Development Principles & Operating Disciplines

This repository follows strict engineering, testing, review, and merge disciplines ported from `chessmate`.

## 1. Core Engineering & Architecture Principles
- **Pure core, thin shell:** Keep domain logic, filtering, sorting, text formatting, XML normalization, state transitions, and data transforms in pure, deterministic, side-effect-free modules under `src/core/` (no DOM/network/storage inside) so they run in `<1 ms` and are exhaustively testable.
- **Instant deterministic baseline, async enhancement:** Deliver immediate deterministic results first (`0 ms`, zero extra compute/API calls) using bundled seed/cached data; treat network feed refreshes and TTS/share enhancements as cancellable, non-blocking upgrades with graceful fallbacks.
- **Concurrency & race safety:** Guard every async flow with monotonic generation counters (`gen++`)—including cache-hit fast paths—so stale or superseded promises can never overwrite or clear newer state.
- **Idempotent UI & clean layering:** Never emit redundant DOM/render writes on unchanged state (signature/equality checks to prevent observer loops); isolate visual layers cleanly, keep overlays non-blocking (`pointer-events: none` where appropriate), respect `prefers-reduced-motion`, and clamp layouts to the viewport.
- **Anti-flash startup & live sync:** Guard async-loaded settings (theme, font size, filters) so defaults never flash before storage resolves, sync live setting changes across tabs with zero extra compute calls, and migrate legacy persisted values cleanly for backwards compatibility.
- **Preserve defaults & contracts:** Never change user-facing defaults or break existing behavior unless explicitly requested. Fail closed on invalid/untrusted inputs—never throw from parsers or helpers.

## 2. Testing & Quality Bar
- **Three-tier test coverage:** Every feature/fix ships with:
  1. Fast pure unit tests (`src/core/**`)
  2. Integration/wiring tests (UI + IndexedDB + storage + feed loader)
  3. Real-runtime tests (real Chromium via Playwright / real XML parsing without mocking away the core engine)
- **CI determinism:** Avoid fragile timing or speed-dependent assertions; tests must pass reliably across both local and CI runners.
- **Regression lock-in:** Every bug found in QA or production gets a dedicated regression test reproducing the exact failure before merging.
- **Docs in the same PR:** Keep `docs/architecture.md` and `docs/TESTING.md` updated in the same PR as the code change.

## 3. Workflow, Roles & Model Routing
- **GitHub as shared state:** Track work in GitHub Issues (`status:ready` → `status:in-progress` → `status:in-review` → `status:done`). Never push directly to `main`; use small, focused feature branches (`issue-<n>-<slug>`) and non-draft PRs with `Closes #<n>`.
- **Role separation + Adversarial QA:** Separate **Dev**, **Reviewer**, **Adversarial QA**, and **Merger**. Adversarial QA actively probes edge cases, symmetry, concurrency/cache races, and real-runtime behavior—not just happy paths. Both Reviewer (`reviewer:approved`) and QA (`qa:approved`) must explicitly approve on the PR before merge.
- **Gemini-only model routing:**
  - **`pro`** for Dev and Adversarial QA on core logic, algorithms, state machines, and concurrency-sensitive PRs.
  - **`flash`** for Reviewer (all PRs), Merger, and pure UI/polish PRs (batch small related UI tweaks into 1 PR with a combined Review+QA pass).

## 4. Merge Governance (Human-on-the-Loop by Default)
- **Default (Human-on-the-loop):** The `merger` subagent (`flash`) automatically squash-merges each PR and deletes its branch **only** after verifying all 5 gates:
  1. `OPEN` & non-draft
  2. `reviewer:approved` AND `qa:approved`
  3. Zero `:changes` labels (`reviewer:changes`, `qa:changes`)
  4. Mergeable
  5. All required CI checks green
  Then closes/labels linked issues `status:done` and syncs local `main`.
- **Opt-in Human-in-the-loop:** If the user says `"hold for review"` or `"don't auto-merge"`, skip `merger` and present the approved, green-CI PR for manual merge.

## 5. Auto-Deploy + Live-Verification Discipline
- **Deployment target:**
  - **Server host:** Mac mini (macOS + Colima + Docker Compose + Tailscale Funnel)
  - **Target branch:** `main` (auto-deployed via `scripts/mac-auto-deploy.sh` & `com.lawmate.autodeploy` `launchd` agent polling every `60s`)
  - **Live URL:** `<TAILSCALE_FUNNEL_URL>/lawmate/` *(placeholder — update once the Mac mini Tailscale Funnel URL is confirmed)*
- **Local verification first:** Run the full local verification suite (`npm run typecheck`, `npm test`, `npm run build`, and `docker compose config -q` / `bash -n` / `npm run test:e2e` as applicable) before pushing changes.
- **PR & auto-merge:** Open a non-draft PR with `Closes #<n>`, watch required CI checks (`gh pr checks <N> --watch`), let the `merger` subagent auto squash-merge once all 5 gates in §4 pass, and sync local `main`.
- **Mandatory live-site verification after every merge:**
  - Poll the live URL every `60s` for up to `30 minutes` until the auto-deployed change is live.
  - Verify `HTTP 200` on the core homepage / health endpoint (containing `id="root"`) **plus** at least one change-specific assertion matching the merged PR.
  - If a regression or deploy failure is detected, auto-diagnose, fix via a follow-up PR, and re-verify.
  - Report completion only after live verification passes (or clearly note when the live Funnel URL is not yet configured).

## 6. Communication
- Keep updates concise and concrete (issue/PR links, commit SHAs, test counts, real findings).
- End every message to the user with a concise `Action needed from you:` line with links where applicable.
