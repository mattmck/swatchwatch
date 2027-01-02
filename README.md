# 💅 SwatchWatch

[![CI](https://github.com/mattmck/swatchwatch/actions/workflows/ci.yml/badge.svg?branch=dev)](https://github.com/mattmck/swatchwatch/actions/workflows/ci.yml)
[![Deploy Dev](https://github.com/mattmck/swatchwatch/actions/workflows/deploy-dev.yml/badge.svg?branch=dev)](https://github.com/mattmck/swatchwatch/actions/workflows/deploy-dev.yml)
[![Deploy Prod](https://github.com/mattmck/swatchwatch/actions/workflows/deploy-prod.yml/badge.svg?branch=main)](https://github.com/mattmck/swatchwatch/actions/workflows/deploy-prod.yml)
![Last Commit](https://img.shields.io/github/last-commit/mattmck/swatchwatch)
![Issues](https://img.shields.io/github/issues/mattmck/swatchwatch)
![PRs](https://img.shields.io/github/issues-pr/mattmck/swatchwatch)
![License](https://img.shields.io/github/license/mattmck/swatchwatch)

Smart nail polish collection manager with color-based search, barcode and camera Rapid Add, a mani log, Looks, and web and Expo mobile apps (public wishlist and look share links ship behind server flags, off by default).

## Architecture

```
swatchwatch/
├── apps/
│   ├── web/              → Next.js 16 (App Router) + Tailwind v4 + shadcn/ui
│   └── mobile/           → Expo / React Native (SDK 58, Expo Router)
├── packages/
│   ├── functions/        → Azure Functions v4 (Node 22, TypeScript)
│   └── shared/           → Shared TypeScript types (polish, user, voice)
└── infrastructure/       → Terraform (azurerm ~4.50)
```


**Live API:** As of Feb 2026, all frontend pages fetch from the live Azure Functions API. The dev database is seeded with realistic data matching the original mock-data.ts. See `packages/functions/migrations/002_add_user_facing_columns.sql` and `003_seed_dev_data.sql`.

**npm workspaces monorepo.** All commands run from the repo root.


### Data Flow

```
Web / Mobile → Azure Functions REST API → Azure PostgreSQL Flexible Server
                  ├── /api/polishes       → CRUD operations (user inventory)
                  ├── /api/auth/*         → Entra External ID / Azure AD B2C token validation
                  ├── /api/ingestion/jobs → Connector pull jobs → external_product + ingestion_job
                  └── /api/voice          → not built (answers 501)
```

Admin authorization note:
- In production auth mode, admin access is determined by Entra token `roles` (expects `admin`).
- The backend mirrors that role into `app_user.role` on authenticated requests.
- External identities are linked to one local account by email via `user_external_identities`; admins can manually merge duplicates with `POST /api/users-admin/merge`. Apply the migration that creates `user_external_identities` first (`npm run migrate --workspace=packages/functions`) before relying on linkage or using `POST /api/users-admin/merge`.

### Deploy Targets

| Package | Target | Infrastructure |
|---------|--------|---------------|
| `apps/web` | Azure Static Web App | `infrastructure/main.tf` |
| `packages/functions` | Azure Linux Function App (Consumption) | `infrastructure/main.tf` |
| `apps/mobile` | Expo (iOS / Android) | N/A |

## Prerequisites

- **Node.js ≥ 22.13** (see `engines` in `package.json`; Expo SDK 58 and React Native 0.88 need it)
- **Docker** — for local Postgres (pgvector)
- **Azure Functions Core Tools v4 (>= 4.16)** — for local functions development, installed globally (`brew tap azure/functions && brew install azure-functions-core-tools@4`; elsewhere `npm i -g azure-functions-core-tools@4`). Not an npm dependency of the repo; `npm run dev` checks for it
- **Terraform ≥ 1.5** — for infrastructure provisioning
- **Expo CLI** — for mobile development (`npx expo`)

## Quick Start

```bash
# Install workspace dependencies
npm run setup            # (same as npm ci)

# Start local infra containers (Postgres + Azurite)
npm run dev:infra

# Start dev stack (shared types + functions + web)
npm run dev              # → web on http://localhost:3000, API on http://localhost:7071/api/*

# Or run pieces individually
npm run dev:web          # → web only
npm run dev:functions    # → functions only (builds on change via TypeScript watch)
npm run dev:mobile       # → mobile via Expo (see apps/mobile/README.md)
```

## All Commands

| Command | What it does |
|---------|-------------|
| `npm run setup` | Install workspace dependencies (`npm ci`) |
| `npm run setup:worktree` | Ready a new worktree: copy `.env`, `local.settings.json` and `apps/web/.env.local` from the primary checkout, `npm ci` if needed, build shared types |
| `npm run dev:infra` | Start local Postgres + Azurite containers in Docker |
| `npm run dev` | Run shared type watcher, Functions host, and web dev server together (CTRL+C stops all) |
| `npm run dev:web` | Next.js dev server (port 3000) |
| `npm run dev:mobile` | Build shared types, then Expo start for `apps/mobile` (copy `apps/mobile/.env.example` to `.env.local` first) |
| `npm run lint\|typecheck\|test --workspace=apps/mobile` | Mobile ESLint, `tsc --noEmit` and unit tests (what CI's Mobile job runs) |
| `npm run sync:design-tokens` | Regenerate the shared light/dark color tokens (used by mobile) from `scripts/mobile-theme.css`; `-- --check` fails on drift |
| `npm run dev:functions` | Functions TypeScript watch + Azure Functions Core Tools (`func start`) |
| `npm run dev:shared` | Watch-build `packages/shared` only |
| `npm run build` | Build all workspaces (shared → web → functions) |
| `npm run build:shared` | Build shared types only |
| `npm run build:web` | Build shared types + Next.js production build + `out/sw.js` (PWA service worker precache, `apps/web/scripts/build-sw.mjs`) + the report-only CSP (`apps/web/scripts/build-csp.mjs`) |
| `npm run build:functions` | Build shared types + TypeScript compile for functions |
| `npm run lint` | ESLint across all workspaces |
| `npm run test` | Run workspace tests where present (includes Functions unit tests; builds shared + functions first) |
| `npm run test --workspace=swatchwatch-shared` | Shared unit tests (color harmonies, Pair it; node:test via tsx; CI's "Shared unit tests" step) |
| `npm run test:e2e --workspace=swatchwatch-functions` | E2E API, cross-user access-control, account-deletion, mani log (with photo uploads, so the host needs blob storage), collection stats and Rapid Add capture tests against a running local Functions host (`AUTH_DEV_BYPASS=true`), plus two database-only checks that need just a migrated Postgres: shade name key parity between SQL and TypeScript, and the #552 repair jobs inside a rolled-back transaction; each skips when its host or database is unreachable (`E2E_REQUIRE_HOST=true` fails instead). They write to Postgres themselves and refuse to run until `PGDATABASE` or `DATABASE_URL` names the host's database; `local.settings.json` is not asked for it (#1014). CI's job "E2E (API and browser 4 of 4)" runs them on every PR against a migrated Postgres, Azurite and `func`; the check "API E2E" fails when it does |
| `npm run test:e2e --workspace=apps/web` | Browser tests (Playwright, Chromium at 375 px, some also at desktop size): Rapid Add with two uploaded photos, then a barcode on a fake camera; the mani log with its photo (needs blob storage on the host); the other pages. Also the account page and, as project `gate`, the screens between sign-in and the app. Needs a local Functions host and its Postgres, named in `PGDATABASE` or `DATABASE_URL` (see `apps/web/README.md`, Browser smoke test). CI splits it over five runners on every PR, and the check "API E2E" passes when all five did (see `docs/agents/dev-commands.md`, The E2E runners in CI) |
| `npm run backfill:product-category --workspace=swatchwatch-functions` | Re-classify every shade's product category (#349, #347) via `POST /api/shades-admin/product-category/backfill` and save the JSON report (`--out`); also restores shades it excluded by mistake (#631); dry run unless `--write`; `--clear-topper-hex` also clears suspicious topper detected hexes (logged for undo); `API_BASE_URL`, `ADMIN_BEARER_TOKEN` |
| `npm run backfill:product-price --workspace=swatchwatch-functions` | Recompute product `price`/`currency` (brand list price for the buy link) from `raw_json`; Shopify store currency from `data_source.metadata.currency`, earlier ingests, or the shop's `/meta.json` (`--no-fetch-currency` skips it); dry run unless `--write`; needs Postgres |
| `npm run backfill:product-text --workspace=swatchwatch-functions` | Recompute product `descriptionText`/`descriptors` from `raw_json` and report empty-finish coverage (#352); dry run unless `--write` (`--fill-finishes` also fills empty shade finishes) |
| `npm run eval:bottle --workspace=swatchwatch-functions` | Bottle recognition eval: replays every bottle eval sample through the capture API (start → frames → read-only check, never finalize) and scores the answers against the labels; `--verbose`, `--only`, `--limit`, `--label-deployment <name>` (compare label readers); report JSON in `packages/functions/eval/bottle/results` (gitignored); `API_BASE_URL`, `ADMIN_BEARER_TOKEN`, Postgres and storage from `local.settings.json` |
| `npm run eval:bottle:replay --workspace=swatchwatch-functions` | Score the bottle resolver on recorded AI answers: same code, same table, no Azure; `-- record` / `-- record-missing` make the recording (paid, dev); see `docs/agents/capture-barcodes-bottle.md` |
| `npm run eval:bottle:import --workspace=swatchwatch-functions -- --dir <folder>` | Bulk-import bottle eval samples from a folder of bottle photos or clips (one folder per bottle named `<Brand> - <Shade name>`, files `front`/`bottom`/`glass`/`box`, take subfolders per lighting) through the admin API; `--dry-run`, `--labels labels.csv`, `--frames-per-clip <n>` (clips need ffmpeg), `--require-catalog`, `--reset`; idempotent via `.bottle-eval-import.json`; `API_BASE_URL`, `ADMIN_BEARER_TOKEN` |
| `npm run typecheck` | `tsc --noEmit` across all workspaces |
| `npm run migrate` / `npm run migrate:down` | Apply pending Postgres migrations / roll back the last one (copies `local.settings.json` values into the environment first, overriding exported or inline variables of the same name; then `DATABASE_URL` if set, else `PG*`) |
| `npm run generate:types` | Regenerate the `SupportedConnectorSource` type from `docs/seed_data_sources.sql` |
| `npm run generate:pwa-icons` | Regenerate the PWA / apple-touch PNG icons in `apps/web/public` from the brand SVG (commit the PNGs) |
| `npm run dedupe:makeupapi-shades --workspace=swatchwatch-functions` | Merge the duplicate shades the MakeupAPI connector created (copies inside MakeupAPI, and MakeupAPI copies of a brand-store shade) and delete the MakeupAPI-only shades nothing uses, in batches of brands via `POST /api/shades-admin/makeupapi-dedupe/backfill` (`API_BASE_URL`, `ADMIN_BEARER_TOKEN`; dry run unless `--write`, `--out report.json` saves the report) |
| `npm run backfill:collection-names --workspace=swatchwatch-functions` | Split retailer shades named after a collection (`OPIcons Spring 2026`) into the polishes their listing titles name; dry run unless `--write` |
| `npm run backfill:retailer-code-names --workspace=swatchwatch-functions` | Rename retailer shades stored under a vendor code (`#Zp1300`) to the shade name their listing title parses to (#552), in batches via `POST /api/shades-admin/retailer-code-names/backfill` (`API_BASE_URL`, `ADMIN_BEARER_TOKEN`; dry run unless `--write`, `--out report.json` saves the report). Never merges: run `dedupe:name-duplicates` afterwards |
| `npm run dedupe:name-duplicates --workspace=swatchwatch-functions` | Merge a brand's active shades that share one name key (retailer copies into the brand-store shade; #552), in batches of brands via `POST /api/shades-admin/name-duplicates/backfill` (`API_BASE_URL`, `ADMIN_BEARER_TOKEN`; dry run unless `--write`, `--out report.json` saves the report). A copy with another word break, color, product line or vendor code stays and is listed; read the dry run (both shades and review flags per merge) before `--write`. Nothing is deleted |
| `npm run dedupe:split-brands --workspace=swatchwatch-functions` | Merge the shades left under another spelling of a brand (`CG`, `ColorClub`) into the same polish under the brand itself, in batches via `POST /api/shades-admin/split-brands/backfill` (`API_BASE_URL`, `ADMIN_BEARER_TOKEN`; dry run unless `--write`, `--after <brandId>` resumes); import the brand's store first |
| `npm run backfill:brand-store-rejected --workspace=swatchwatch-functions` | Exclude the active shades whose every listing is a brand-store product the store's current gate rejects (gel and LED lines while `includeGel` is off, another vendor's items, mystery bags, stickers, merch), in batches of shades via `POST /api/shades-admin/brand-store-rejected/backfill` (`API_BASE_URL`, `ADMIN_BEARER_TOKEN`; dry run unless `--write`, `--sources` limits it to named sources, `--out report.json` saves the report) |
| `npm run backfill:hex-remeasure --workspace=swatchwatch-functions` | Measure detected colors the photo did not confirm again from the shop photo, without AI, in batches via `POST /api/polishes-admin/hex-remeasure` (`API_BASE_URL`, `ADMIN_BEARER_TOKEN`; dry run unless `--write`; keep the `--out` report, it holds the old colors) |
| `npm run backfill:hex-reread --workspace=swatchwatch-functions` | Read detected colors an older AI model guessed again with the current one, in batches via `POST /api/polishes-admin/hex-reread` (`API_BASE_URL`, `ADMIN_BEARER_TOKEN`; paid: one AI call per polish with `--write`, the dry run only counts; keep the `--out` report, it holds the old colors) |
| `npm run dedupe:gallery-images --workspace=swatchwatch-functions` | Unlink catalog gallery images that duplicate another image of the same shade (the same vendor picture stored twice), matched perceptually, in batches via `POST /api/images-admin/gallery-dedupe` (`API_BASE_URL`, `ADMIN_BEARER_TOKEN`; dry run unless `--write`, `--shade <ids>`, `--after <shadeId>` resumes); also backfills `image_asset` perceptual fingerprints, even in a dry run, unless `--no-store-fingerprints` |
| `npm run remove:source-images --workspace=swatchwatch-functions -- --source <name>` | Remove a disabled data source's catalog images when the store asks us to stop using its pictures (swatches unlinked, `image_asset` rows, blobs and thumbnail variants deleted; hex-labeled and `color_features` images kept, blobs another row shares stay), in batches via `POST /api/images-admin/source-images/remove` (`API_BASE_URL`, `ADMIN_BEARER_TOKEN`; 409 while the source is enabled; dry run unless `--write`, `--after <imageId>` resumes) |
| `npm run backfill:private-matches --workspace=swatchwatch-functions` | Merge polishes users added themselves into the one catalog shade with the same brand and name, in batches via `POST /api/shades-admin/private-matches/backfill` (`API_BASE_URL`, `ADMIN_BEARER_TOKEN`; dry run unless `--write`, `--after <shadeId>` resumes) |
| `npm run backfill:imported-wishlist --workspace=swatchwatch-functions` | Remove the untouched wishlist rows that old ingestion runs added for the admin who ran them, in batches via `POST /api/inventory-admin/imported-wishlist/backfill` (`API_BASE_URL`, `ADMIN_BEARER_TOKEN`; dry run unless `--write`, `--after <inventoryItemId>` resumes); then run `backfill:product-category` |
| `npm run backfill:capture-sessions --workspace=swatchwatch-functions` | Record how Rapid Add sessions left open for more than a day ended, in batches via `POST /api/capture-admin/sessions/backfill` (`API_BASE_URL`, `ADMIN_BEARER_TOKEN`; dry run unless `--write`, `--after <captureSessionId>` resumes) |
| `npm run backfill:stranded-jobs --workspace=swatchwatch-functions` | Recover ingestion jobs left `running` with nothing to finish them, in batches via `POST /api/ingestion-admin/stranded-jobs/backfill` (`API_BASE_URL`, `ADMIN_BEARER_TOKEN`; dry run unless `--write`, `--after <jobId>` resumes) |
| `npm run cleanup:batch-files --workspace=swatchwatch-functions` | Delete the hex-detection batch files left on the Azure OpenAI account from before uploads expired by themselves, in batches via `POST /api/ingestion-admin/batch-files/cleanup` (`API_BASE_URL`, `ADMIN_BEARER_TOKEN`; dry run unless `--write`, `--after <unix seconds>` resumes) |
| `npm run backfill:barcodes --workspace=swatchwatch-functions` | Build catalog `barcode` rows from stored connector products (GTIN + variant barcodes → shade via `shade_source_product`) in batches via `POST /api/barcodes-admin/backfill` (`API_BASE_URL`, `ADMIN_BEARER_TOKEN`; dry run unless `--write`, `--after <externalProductId>` resumes; first shade to claim a GTIN keeps it, conflicts are listed) |
| `npm run backfill:image-variants --workspace=swatchwatch-functions` | Generate missing pre-generated catalog thumbnails for images stored before variants existed, in batches via `POST /api/images-admin/variants/backfill` (`API_BASE_URL`, `ADMIN_BEARER_TOKEN`; idempotent, `--after <imageId>` resumes) |

`dev`, `dev:web`, `dev:functions`, and `dev:shared` run a dependency preflight and print a clear
`npm run setup` hint if dependencies are missing.

> Linting extends `eslint-config-next` from the repo root, so `next@16.1.6` is included in the root `devDependencies` to supply its bundled Babel parser. When upgrading Next in `apps/web`, bump the root version as well.

## CI/CD Workflows

| Workflow | Purpose | Trigger |
|----------|---------|---------|
| `.github/workflows/deploy.yml` | Reusable app deploy workflow (web + functions + smoke tests) | Called by env-specific workflows, manual dispatch |
| `.github/workflows/deploy-dev.yml` | Deploy app stack to dev (one at a time, newest commit wins; runs infra first when infra files changed since the last successful deploy) | Push to `dev`, manual dispatch |
| `.github/workflows/deploy-prod.yml` | Deploy app stack to prod (one at a time, newest commit wins; runs infra first when infra files changed since the last successful deploy) | Push to `main`, manual dispatch |
| `.github/workflows/warm-ci-caches.yml` | Stores what CI's PR runs read from the Actions cache (`node_modules`, Core Tools, Chromium); runs no tests | Push to `dev` or `main` |
| `.github/workflows/deploy-infra.yml` | Reusable Terraform deploy workflow | Called by env-specific workflows, manual dispatch |
| `.github/workflows/deploy-infra-dev.yml` | Deploy Terraform infrastructure to dev (infra-only; never while Deploy Dev runs, see `infrastructure/README.md` → Deploy ordering) | Manual dispatch |
| `.github/workflows/deploy-infra-prod.yml` | Deploy Terraform infrastructure to prod (infra-only) | Manual dispatch |

Claude assistant workflows (`.github/workflows/claude.yml`, `.github/workflows/claude-code-review.yml`) are advisory and configured as non-blocking, so quota/credit failures emit warnings without failing the overall run.

App deploy workflow requirements (environment-scoped in GitHub `dev` / `prod` environments):
- Variables: `AUTH_DEV_BYPASS`, `NEXT_PUBLIC_AUTH_DEV_BYPASS`, `NEXT_PUBLIC_B2C_TENANT`, `NEXT_PUBLIC_B2C_TENANT_ID` (CIAM tenant GUID), `NEXT_PUBLIC_B2C_SIGNUP_SIGNIN_POLICY`, `NEXT_PUBLIC_B2C_API_SCOPE` (optional), `NEXT_PUBLIC_CONTACT_EMAIL` (optional: the contact address on `/privacy` and `/terms`)
- Secrets: `AZURE_AD_B2C_CLIENT_ID`, `NEXT_PUBLIC_B2C_CLIENT_ID`
- The web deploy needs no deployment-token secret: the job reads the token from the Static Web App named in the Terraform outputs (`az staticwebapp secrets list`).
- The migration step needs no database secret: `.github/scripts/load-database-url.sh` builds `DATABASE_URL` from the Key Vault secret `pg-password` and the server named in the Terraform outputs.

Infrastructure deploy workflow requirements (environment-scoped in GitHub `dev` / `prod` environments):
- GitHub secrets: `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`
- GitHub variables: `TFSTATE_RESOURCE_GROUP`, `TFSTATE_STORAGE_ACCOUNT`, `TFSTATE_CONTAINER` (recommended: `tfstate`), `TFSTATE_BLOB_NAME` (recommended: `<environment>.terraform.tfstate`)
- OpenAI mode variable: `CREATE_OPENAI_RESOURCES` (`true` to have Terraform manage OpenAI account/deployment; default in workflow is `true`)
- Optional OpenAI variables (used when `CREATE_OPENAI_RESOURCES=false` for external/shared accounts): `OPENAI_ENDPOINT`, `OPENAI_ACCOUNT_NAME`, `OPENAI_DEPLOYMENT_NAME`
- Recommended for auth settings drift prevention in Terraform deploys: secret `AZURE_AD_B2C_CLIENT_ID`, variables `AUTH_DEV_BYPASS` and `AZURE_AD_B2C_TENANT` (or `NEXT_PUBLIC_B2C_TENANT`)
The workflow reads `pg-password` from Azure Key Vault at runtime and sets `TF_VAR_pg_admin_password` automatically. In external OpenAI mode (`CREATE_OPENAI_RESOURCES=false`), it resolves the account name and injects `TF_VAR_openai_api_key` from Azure Cognitive Services keys.

## Project Structure — Web App

The web app is the most developed part of the project. Key pages:

| Route | File | Description |
|-------|------|-------------|
| `/` | `apps/web/src/app/(marketing)/page.tsx` | Marketing landing page |
| `/dashboard` | `apps/web/src/app/(app)/dashboard/page.tsx` | Dashboard — stats cards, recent additions, finish breakdown |
| `/admin` | `apps/web/src/app/(admin)/admin/page.tsx` | Unified admin console — tabs: Configuration (finish/harmony CRUD), Job Runs (reference-admin jobs), Admin Jobs (ingestion jobs), Barcodes (coverage by brand, correct a wrong code, share codes several people learned), User Management (search/filter/sort users, detail dialog to edit the handle, suspend/reactivate and delete an account with its data, audit history, duplicate-account merge), Review Queue (user-submitted shades), Hex Labeling (eyedropper ground-truth hexes for the hex-detection eval), Backfills (runs the `backfill:*` / `dedupe:gallery-images` jobs below in batches from the browser, dry run / apply, stop and resume) |
| `/admin/reference-data` | `apps/web/src/app/(admin)/admin/reference-data/page.tsx` | Legacy redirect → `/admin?tab=configuration` |
| `/admin/jobs` | `apps/web/src/app/(app)/admin/jobs/page.tsx` | Legacy redirect → `/admin?tab=admin-jobs` |
| `/polishes` | `apps/web/src/app/(app)/polishes/page.tsx` | Collection table — search/filter/sort with All/My Collection scope toggle and URL-persisted list state |
| `/polishes/new` | `apps/web/src/app/(app)/polishes/new/page.tsx` | Add polish form — color picker, star rating |
| `/polishes/detail` | `apps/web/src/app/(app)/polishes/detail/page.tsx` | Polish detail shell (query-param based) |
| `/polishes/gaps` | `apps/web/src/app/(app)/polishes/gaps/page.tsx` | Collection gap map — 8×5 hue/lightness heatmap with missing/thin coverage, next-buy suggestions, and deep-link handoff to color search |
| `/polishes/match` | `apps/web/src/app/(app)/polishes/match/page.tsx` | Photo match (#105) — upload, drop, or snap a photo (or pick one area of it); extracts its dominant colors and ranks shades from your collection, wishlist or the whole catalog by OKLAB distance, with finish/color-family filters, per-color matches, confidence badges and wishlist/own actions (image is never stored) |
| `/polishes/search` | `apps/web/src/app/(app)/polishes/search/page.tsx` | Color wheel search — hover to preview, click to lock, similar/complementary modes |
| `/rapid-add` | `apps/web/src/app/rapid-add/page.tsx` | Capture-driven rapid add flow |

**UI stack:** [shadcn/ui](https://ui.shadcn.com/) components in `src/components/ui/`, custom components in `src/components/`, Tailwind v4 styling.

**Data:** All pages now use the live API. The old `mock-data.ts` is no longer used.

## Environment Variables

Each deploy target has its own settings. The full references, grouped by module with defaults, live next to the code:

| Target | Local file | Reference |
|--------|-----------|-----------|
| Functions API | `packages/functions/local.settings.json` (copy `local.settings.json.example`) | [`packages/functions/README.md` → Environment Variables](packages/functions/README.md#environment-variables) |
| Web | `apps/web/.env.local` (`NEXT_PUBLIC_*`, inlined at build time; Next.js reads env files from `apps/web` only) | [`apps/web/README.md` → Environment Variables](apps/web/README.md#environment-variables) |
| Mobile | `apps/mobile/.env.local` (copy `apps/mobile/.env.example`) | [`apps/mobile/README.md`](apps/mobile/README.md) |
| Migrations | `PG*` from `local.settings.json` (authoritative over exported `PG*`), or an exported `DATABASE_URL` when `local.settings.json` has none (local value in the root `.env.example`) | [`packages/functions/README.md` → Migrations](packages/functions/README.md#migrations) |
| Terraform / CI | GitHub environment variables and secrets | [`infrastructure/README.md`](infrastructure/README.md) |

For a local stack (`npm run dev:infra` + `npm run dev`) the copied example files already work with dev bypass auth. The settings you most often change:

| Variable | Where | Purpose |
|----------|-------|---------|
| `PGHOST` … `PGPASSWORD` | Functions | Postgres connection (example points at the `dev:infra` container on port 55432) |
| `AZURE_STORAGE_CONNECTION`, `AzureWebJobsStorage` | Functions | Blob + queue storage (example points at Azurite, see below) |
| `AUTH_DEV_BYPASS` / `NEXT_PUBLIC_AUTH_DEV_BYPASS` / `EXPO_PUBLIC_AUTH_DEV_BYPASS` | Functions / web / mobile | Dev-only `Bearer dev:<userId>` auth; refused by Functions hosted in Azure |
| `AZURE_AD_B2C_TENANT`, `AZURE_AD_B2C_CLIENT_ID` / `NEXT_PUBLIC_B2C_*` | Functions / web | Real Entra External ID sign-in |
| `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_KEY`, `AZURE_OPENAI_DEPLOYMENT_HEX` | Functions | Vision hex detection and label OCR parsing (ingestion, `recalc-hex`) |
| `IMAGE_PROXY_SIGNING_KEY` | Functions | Signs `/api/images/{id}` ids; optional locally with dev bypass (ephemeral key) |
| `NEXT_PUBLIC_API_URL` / `EXPO_PUBLIC_API_URL` | Web / mobile | Functions API base URL (default `http://localhost:7071/api`) |

### Local storage emulator (Azurite)

For local blob storage (used by the Holo Taco connector and other ingestion jobs), run Azurite via `docker-compose`:

```bash
npm run dev:infra
```

The compose project is pinned to `swatchwatch`, so running this from any worktree manages the same containers. Postgres data lives in the `swatchwatch_pgdata` volume and Azurite data in `swatchwatch_azuritedata`, so both survive container recreates. If Azurite exits at startup with `is not valid JSON` (its metadata files were corrupted, e.g. when Docker Desktop was killed mid-write), reset it to empty storage with `docker compose rm -sf azurite && docker volume rm swatchwatch_azuritedata && npm run dev:infra`. That drops local blobs, so re-run ingestion to repopulate catalog images.

Then set the following in `packages/functions/local.settings.json` (`npm run setup:worktree` copies this file from the primary checkout into new worktrees):

```jsonc
{
  "Values": {
    "AzureWebJobsStorage": "DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==;BlobEndpoint=http://127.0.0.1:10000/devstoreaccount1;QueueEndpoint=http://127.0.0.1:10001/devstoreaccount1;TableEndpoint=http://127.0.0.1:10002/devstoreaccount1;",
    "AZURE_STORAGE_CONNECTION": "DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==;BlobEndpoint=http://127.0.0.1:10000/devstoreaccount1;QueueEndpoint=http://127.0.0.1:10001/devstoreaccount1;TableEndpoint=http://127.0.0.1:10002/devstoreaccount1;",
    "SOURCE_IMAGE_CONTAINER": "source-images"
  }
}
```

`npm run migrate` / `migrate:down` copy every `packages/functions/local.settings.json` value into the environment first, so those values win over exported or inline variables of the same name (including `PG*`). node-pg-migrate then uses `DATABASE_URL` when set, else `PG*`. To target another database, export `DATABASE_URL` (the example settings define none) or edit `local.settings.json`.

## VS Code

The repo includes VS Code configurations in `.vscode/`:

- **`launch.json`** — "Attach to Node Functions" debug config (port 9229)
- **`tasks.json`** — Build/watch/start tasks for functions
- **`settings.json`** — Azure Functions workspace settings
- **`extensions.json`** — Recommended extensions


**Migrations & Seed:**
Run new migrations with:
```bash
cd packages/functions
# Inline PG* values are overridden by local.settings.json; use DATABASE_URL instead
DATABASE_URL='postgres://pgadmin:...@<host>:5432/swatchwatch?sslmode=require' npm run migrate
# Or run .sql files directly with psql
```
See `migrations/002_add_user_facing_columns.sql` and `003_seed_dev_data.sql`.

## Current Status

This project is in early development. The web UI is now fully API-driven. See [Known State & TODOs](.github/copilot-instructions.md#known-state--todos) for backend stubs.

## Documentation

| Document | Audience | Content |
|----------|----------|---------|
| [This README](README.md) | All developers | Setup, architecture, quick start |
| [CLAUDE.md](CLAUDE.md) | AI coding agents | Conventions, patterns, decision rationale (canonical; other agent files are symlinks) |
| [docs/agents/README.md](docs/agents/README.md) | AI coding agents | Topic files CLAUDE.md points to: architecture by area, web routes, env vars, all dev commands, completed work |
| [apps/web/README.md](apps/web/README.md) | Web developers | Web app architecture, components, routing |
| [docs/issue-42-ui-findings-tracker.md](docs/issue-42-ui-findings-tracker.md) | Web + product | Live tracker for Issue #42 UI findings and implementation status |
| [packages/functions/README.md](packages/functions/README.md) | Backend developers | API routes, handler patterns, local dev |
| [packages/shared/README.md](packages/shared/README.md) | All developers | Shared types, how to add new types |
| [infrastructure/README.md](infrastructure/README.md) | DevOps / infra | Terraform resources, provisioning, variables |
