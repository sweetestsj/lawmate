# Lawmate (오늘의 대법원 판례)

A calm, senior-friendly Korean-language Progressive Web App (PWA) for staying current on newly published Supreme Court of Korea (대법원) and Constitutional Court (헌법재판소) rulings and sharing key holdings in one tap.

## Highlights
- **Classic Legal Journal aesthetic:** Editorial Korean serif typography (`Noto Serif KR`), warm ivory paper light mode (`#FAF7F0`), low-glare charcoal dark mode (`#181614`), and 1-tap 3-step font size toggle (`기본` · `크게` · `아주 크게`).
- **Landmark-first curation:** Prioritizes **전원합의체 (En Banc)** rulings and practice-area filters (`전원합의체` · `민사` · `형사` · `행정` · `상사·조세` · `가사` · `내 판례함`).
- **1-Tap Share & Korean Audio Read-Aloud:** Copy or share executive-ready summaries (사건번호 + 선고일자 + 핵심 판결요지 + `law.go.kr` 원문 링크) and listen via Web Speech API (`ko-KR`, `0.9×`/`1.0×`/`1.1×`).
- **100% Local & Offline-Ready:** `IndexedDB` personal precedent library (`내 판례함`) with folders, notes, offline search, JSON export/import backup, anti-flash startup, cross-tab live sync, and Service Worker caching.
- **Static-Friendly `law.go.kr` Sync Pipeline:** Scheduled GitHub Actions job (`.github/workflows/sync-precedents.yml`) normalizes official National Law Information Center Open API XML into static JSON feeds (`public/feeds/latest.json`) without exposing API keys.

## Local Development

```bash
npm ci
npm run sync:feeds   # Optional: generates public/feeds/*.json (uses bundled seed when LAW_GO_KR_OC is unset)
npm run dev          # Starts Vite dev server
```

To sync live rulings locally from the `law.go.kr` Open API:

```bash
LAW_GO_KR_OC=your_api_oc npm run sync:feeds
```

## Verification (Three-Tier Testing)

```bash
npm run typecheck    # Strict TypeScript check (tsc --noEmit)
npm test             # Tier 1 pure core unit tests + Tier 2 storage/service/React UI integration tests
npm run build        # Production bundle + Workbox PWA Service Worker (dist/)
npm run test:e2e     # Tier 3 real-Chromium Playwright E2E suite against built vite preview
```

For first-time Playwright setup on a fresh machine, install the Chromium browser once:

```bash
npx playwright install chromium
```

## Docker & Docker Compose

Run Lawmate, the Vite HMR dev server, all Tier 1–3 test suites, and feed sync in reproducible containers without installing Node or Playwright Chromium on the host:

```bash
docker compose up -d --build       # Production static PWA via Nginx on http://127.0.0.1:8080/lawmate/
docker compose --profile dev up    # Vite HMR dev server on http://localhost:5173 (LAWMATE_DEV_PORT)
docker compose run --rm test       # Tier 1+2 verification: typecheck, Vitest unit/integration tests, production build
docker compose run --rm e2e        # Tier 3 verification: Playwright real-Chromium E2E suite in container
docker compose run --rm sync       # Generate public/feeds/*.json (pass LAW_GO_KR_OC=... for live law.go.kr sync)
docker compose down                # Stop and clean up running containers
```

By default, `docker compose up -d --build` serves Lawmate at `http://127.0.0.1:8080/lawmate/` (with `/` redirecting `302` to `/lawmate/`), binds loopback-only to `127.0.0.1:8080`, and sets `restart: unless-stopped`.

Optional overrides: `LAWMATE_BIND` (default `127.0.0.1`; set `LAWMATE_BIND=0.0.0.0` for LAN access), `LAWMATE_PORT` (default `8080`), `LAWMATE_DEV_PORT` (default `5173`), `VITE_BASE_PATH` (default `/lawmate/` in Docker/Compose; set `VITE_BASE_PATH=/` for root hosting, while `vite.config.ts` / local `npm run dev` stays at `/`), and `LAW_GO_KR_OC`.

## Deployment

### Tailscale Funnel (Subpath on Port 443)
Expose the local Docker Compose `web` container (`127.0.0.1:8080/lawmate/`) over HTTPS without exposing port `8080` to the LAN:

1. Clone and start the production container:
   ```bash
   git clone https://github.com/sweetestsj/lawmate.git
   cd lawmate
   docker compose up -d --build --wait web
   ```
2. Publish the `/lawmate` subpath on port `443` via Tailscale Funnel:
   ```bash
   tailscale funnel --bg --https=443 --set-path=/lawmate http://127.0.0.1:8080/lawmate
   ```
   Using `--set-path=/lawmate` shares port `443` on your Tailscale host without touching `/` or other Funnel ports (`8443`/`10000`).
3. Verify the active Funnel route:
   ```bash
   tailscale funnel status
   ```
4. Turn off the Funnel route when no longer needed:
   ```bash
   tailscale funnel --https=443 --set-path=/lawmate off
   ```

#### macOS Auto-Deploy (`launchd` on Mac mini)
Keep the Mac mini Docker Compose `web` container automatically updated whenever `main` advances (polling every `60s` with lock protection and graceful Colima/offline skips):

```bash
./scripts/install-mac-autodeploy.sh          # Install & load com.lawmate.autodeploy LaunchAgent
tail -f ~/Library/Logs/lawmate-autodeploy.log  # Inspect deploy timestamps & SHAs
./scripts/install-mac-autodeploy.sh --uninstall  # Unload & remove LaunchAgent
```

Both scripts default to `LAWMATE_DIR=$HOME/projects/lawmate` and `LAWMATE_BRANCH=main` (quiet no-op when `HEAD == origin/main`). On changes, `scripts/mac-auto-deploy.sh` runs `git pull --ff-only origin main` followed by `docker compose up -d --build --force-recreate` (bound to `127.0.0.1:8080` by default for Colima reliability).

### GitHub Pages (Included Workflow)
`.github/workflows/deploy.yml` builds the static bundle with `VITE_BASE_PATH=/lawmate/` and publishes `./dist` via GitHub Actions Pages (`actions/deploy-pages@v4`) on every push to `main` or manual `workflow_dispatch`.
1. In GitHub **Settings → Pages**, set **Source** to **GitHub Actions**.
2. *(Optional)* In GitHub **Settings → Secrets and variables → Actions**, add `LAW_GO_KR_OC` to enable daily `07:00 KST` live feed updates via `.github/workflows/sync-precedents.yml`.

### Cloudflare Pages (or Root Static Hosting)
- **Build command:** `npm run build` (uses `vite.config.ts` default `VITE_BASE_PATH=/`)
- **Build output directory:** `dist`
- **Node.js version:** `22`

See [docs/architecture.md](docs/architecture.md) and [docs/TESTING.md](docs/TESTING.md) for detailed architecture and test specifications.
