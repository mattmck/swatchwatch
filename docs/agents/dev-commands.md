# Dev Commands

Covers the npm scripts an agent runs by hand (dev, build, test, migrations, evals, backfills, dedupes), with the dependency preflight and debugging notes, and lists the remaining manifest scripts under "Other scripts in the manifests" at the end. CLAUDE.md keeps only the everyday commands.

```bash
# From repo root — all use npm workspaces
npm run setup            # Install workspace dependencies (npm ci)
npm run setup:worktree   # Ready a new worktree: copy .env, local.settings.json and apps/web/.env.local from the primary checkout, npm ci if needed, build shared types (scripts/worktree-setup.sh)
npm run dev              # Shared types + Functions + web (parallel)
npm run dev:infra        # Start local Postgres + Azurite containers
npm run dev:web          # Next.js dev server (port 3000)
npm run dev:mobile       # Build shared types, then Expo start (apps/mobile; copy .env.example → .env.local)
npm run dev:functions    # Functions TypeScript watch + func host
npm run dev:shared       # Watch-build packages/shared only
npm run build            # Build all workspaces (shared → web → functions)
npm run build:shared     # Build shared types only
npm run build:web        # Build shared types + Next.js production build + out/sw.js (PWA service worker precache, apps/web/scripts/build-sw.mjs) + the report-only CSP (scripts/build-csp.mjs)
npm run build:functions  # Build shared types + TypeScript compile for functions
npm run lint             # ESLint across all workspaces
npm run typecheck        # tsc --noEmit across all workspaces
npm run migrate          # Run Postgres migrations (local.settings.json values override the shell env; then DATABASE_URL if set, else PG*)
npm run migrate:down     # Roll back last migration
npm run sync:design-tokens  # Regenerate packages/shared/src/constants/design-tokens.ts (hex light/dark palettes for mobile) from scripts/mobile-theme.css; `-- --check` fails on drift (CI)
npm run generate:pwa-icons  # Regenerate PWA/apple-touch PNG icons in apps/web/public from the brand SVG (sharp; commit the PNGs)
npm run generate:types   # Regenerate the SupportedConnectorSource type from docs/seed_data_sources.sql
npm run lint --workspace=apps/mobile                 # Mobile ESLint (eslint-config-expo); typecheck: npm run typecheck --workspace=apps/mobile
npm run test --workspace=apps/mobile                 # Mobile tests (node:test via tsx: the logic, and screens rendered on happy-dom)
npm run test --workspace=swatchwatch-functions      # Functions unit tests (no DB; includes access-control isolation tests)
npm run test --workspace=swatchwatch-shared         # Shared unit tests (color harmonies, Pair it; node:test via tsx)
npm run test:e2e --workspace=swatchwatch-functions  # E2E API + cross-user access-control + account-deletion + mani log and photos + collection stats + private shades the catalog has now + Rapid Add capture tests against a running local host, plus two database-only checks (shade name key SQL/TypeScript parity, the #552 repair jobs in a rolled-back transaction; PGDATABASE or DATABASE_URL must name the database) (each skips if unreachable; E2E_REQUIRE_HOST=true fails instead); CI runs them on every PR, once, on the last E2E runner
npm run eval:hex --workspace=swatchwatch-functions -- --strategy pixel            # Hex-detection ground-truth eval (strategies: azure-current, azure-blind, pixel, region-crop, palette-pick, image-select, image-select-ai, blind-snap, image-select-ai-snap, ensemble; `--list-strategies` for all; Azure ones skip without config; region-crop knobs: HEX_EVAL_REGION_CROP_MODE/CELLS/DETAIL)
npm run eval:bottle --workspace=swatchwatch-functions -- --verbose            # Bottle recognition eval: replays bottle eval samples through the capture API (start → frames → read-only check; never finalize) and scores them (matched/asked/unmatched/rejected; Slice A baseline); API_BASE_URL, ADMIN_BEARER_TOKEN, PG*, AZURE_STORAGE_CONNECTION; report in eval/bottle/results; prints the host's AI_REPLAY_MODE (run the host with AI_REPLAY_MODE=replay to score on recorded AI responses, no Azure spend); text labels that now match exactly one catalog shade are scored as that shade; --label-deployment <name> reads the labels of this run's sessions with another deployment (must be in the host's AZURE_OPENAI_EVAL_LABEL_DEPLOYMENTS; no app-setting change), and the summary prints "Labels read by" for every run; on a Mac, start a long run with `caffeinate -is` in front, because sleep cuts requests off and they are recorded as timeouts (#640)
npm run eval:bottle:replay --workspace=swatchwatch-functions            # Score a resolver change without model noise (#543): eval:bottle on recorded AI answers, a frozen catalog copy (local database swatchwatch_replay) and the local 1600 px photos; starts and stops its own Functions host (port 7171), keeps the Mac awake, no Azure, about a minute; prints which bottles differ from the recording's baseline and exits 1 when a call has no recorded answer. Needs the dev:infra Postgres, func and psql
npm run eval:bottle:replay --workspace=swatchwatch-functions -- record          # Re-record (paid, dev; about 35 minutes): after a prompt-version, label-reader or photo-set change, or to score on today's catalog; needs `az` signed in and REPLAY_SOURCE_PSQL (a psql command for the dev database); refuses to overwrite a recording
npm run eval:bottle:replay --workspace=swatchwatch-functions -- record-missing  # Fill in only the calls that have no recorded answer (paid, dev): after a resolver change that asks for another photo or sends another brand's shade list
npm run eval:bottle:import --workspace=swatchwatch-functions -- --dir <folder> --dry-run   # Bulk-import bottle eval samples from a folder per bottle ("<Brand> - <Shade>", front/bottom/glass/box photos or clips, take subfolders) via the admin API; exact catalog match or external label, labels.csv overrides, sharpest clip frame via ffmpeg (--frames-per-clip n), idempotent per-take .bottle-eval-import.json (--reset), --require-catalog; API_BASE_URL, ADMIN_BEARER_TOKEN
npm run backfill:image-variants --workspace=swatchwatch-functions -- --after 0  # Generate missing catalog thumbnail variants in batches via POST /api/images-admin/variants/backfill (API_BASE_URL, ADMIN_BEARER_TOKEN; idempotent, resumable)
npm run backfill:barcodes --workspace=swatchwatch-functions -- --after 0           # Build catalog barcode rows from stored connector products (GTIN + variant barcodes → shade) via POST /api/barcodes-admin/backfill; dry run unless --write (API_BASE_URL, ADMIN_BEARER_TOKEN; idempotent, --after resumes)
npm run roster:polish-pickup --workspace=swatchwatch-functions -- --json  # List Polish Pickup's vendors (one GET of its products.json, same User-Agent as the connector) with the registered data_source each matches in docs/seed_data_sources.sql (name without its protocol suffix or metadata.brand, case/punctuation-insensitive; no database); without --json prints `vendor  count  source|-` lines, monthly maker-outreach list
npm run dedupe:makeupapi-shades --workspace=swatchwatch-functions -- --out report.json  # Merge duplicate MakeupAPI shades (copies inside MakeupAPI, and copies of a brand-store shade) and delete unused MakeupAPI-only shades via POST /api/shades-admin/makeupapi-dedupe/backfill; dry run unless --write (API_BASE_URL, ADMIN_BEARER_TOKEN; idempotent, --after resumes)
npm run backfill:retailer-code-names --workspace=swatchwatch-functions -- --out report.json  # Rename retailer shades stored under a vendor code ("#Zp1300") to the name their listing title parses to (#552) via POST /api/shades-admin/retailer-code-names/backfill; dry run unless --write (API_BASE_URL, ADMIN_BEARER_TOKEN; idempotent, --after resumes); never merges, run dedupe:name-duplicates next
npm run backfill:collection-names --workspace=swatchwatch-functions -- --out report.json  # Split retailer shades named after a collection ("OPIcons Spring 2026") into the polishes their titles name (#552) via POST /api/shades-admin/collection-names/backfill; dry run unless --write (API_BASE_URL, ADMIN_BEARER_TOKEN; idempotent, --after resumes); never merges, run dedupe:name-duplicates next
npm run dedupe:name-duplicates --workspace=swatchwatch-functions -- --out report.json  # Merge a brand's active shades that share one name key (retailer copies into the brand-store shade, #552; `--pairs 5-8378` = only those shade pairs, without the color check) via POST /api/shades-admin/name-duplicates/backfill; dry run unless --write (API_BASE_URL, ADMIN_BEARER_TOKEN; idempotent, --after resumes); nothing is deleted; an option it does not know stops it, so write `--pairs 5-8378`, never `--pairs=5-8378`
npm run dedupe:split-brands --workspace=swatchwatch-functions -- --out report.json  # Merge the shades left under another spelling of a brand (a brand store's vendorAliases: "CG" → China Glaze) into the same-name shade under the brand itself via POST /api/shades-admin/split-brands/backfill; dry run unless --write (API_BASE_URL, ADMIN_BEARER_TOKEN; idempotent, --after resumes); import the brand's store first; nothing is deleted
npm run backfill:brand-store-rejected --workspace=swatchwatch-functions -- --sources LeMiniMacaronShopify  # Exclude active shades whose every listing is a brand-store product the store's current gate rejects (gel while includeGel is off, another vendor's items, mystery bags, stickers, merch; Shopify and Big Cartel stores) via POST /api/shades-admin/brand-store-rejected/backfill; dry run unless --write (API_BASE_URL, ADMIN_BEARER_TOKEN; idempotent, --after resumes)
npm run backfill:private-matches --workspace=swatchwatch-functions              # Merge private (user_submitted) shades into the one catalog shade with their brand and name via POST /api/shades-admin/private-matches/backfill (#536); dry run unless --write (API_BASE_URL, ADMIN_BEARER_TOKEN; --after resumes, --limit <1-200>, --out report.json); a merge cannot be undone
npm run backfill:imported-wishlist --workspace=swatchwatch-functions             # Remove the untouched wishlist rows old ingestion runs added for the admin who ran them via POST /api/inventory-admin/imported-wishlist/backfill; dry run unless --write (API_BASE_URL, ADMIN_BEARER_TOKEN; idempotent, --after resumes); then run backfill:product-category so unheld accessories are excluded
npm run backfill:capture-sessions --workspace=swatchwatch-functions              # Record an outcome on Rapid Add sessions open for more than a day (#606) via POST /api/capture-admin/sessions/backfill; dry run unless --write (API_BASE_URL, ADMIN_BEARER_TOKEN; idempotent, --after resumes); the hourly capture-frame-sweep timer applies the same rule
npm run backfill:stranded-jobs --workspace=swatchwatch-functions                 # Recover ingestion jobs left `running` with nothing to finish them (#630: hand to the batch poller, re-queue or fail) via POST /api/ingestion-admin/stranded-jobs/backfill; dry run lists each job, its age and the action, --write applies (API_BASE_URL, ADMIN_BEARER_TOKEN; --after resumes); the ingestion-stranded-sweep timer applies the same rule
npm run cleanup:batch-files --workspace=swatchwatch-functions                   # Delete old hex-detection batch files (no expiry, at least 3 days old) from the Azure OpenAI account via POST /api/ingestion-admin/batch-files/cleanup; dry run lists each file and its age, --write deletes (API_BASE_URL, ADMIN_BEARER_TOKEN; --after resumes)
npm run backfill:hex-remeasure --workspace=swatchwatch-functions -- --out report.json   # Measure detected hexes again from the catalog photo (no AI) via POST /api/polishes-admin/hex-remeasure: `vision-direct` rows and grey `vision-snap` ones; dry run unless --write (API_BASE_URL, ADMIN_BEARER_TOKEN); the report is the only copy of the old hexes; a batch goes on past a failed write and lists it under `failures`
npm run backfill:hex-reread --workspace=swatchwatch-functions -- --out report.json   # Read `vision-direct` hexes another deployment gave again with the current hex deployment via POST /api/polishes-admin/hex-reread; paid with --write (one AI call per shade), the dry run only counts; --include-confirmed adds `vision-snap` rows; a shade the current deployment read is skipped, so a stopped run resumes without paying twice; the report is the only copy of the old hexes (API_BASE_URL, ADMIN_BEARER_TOKEN)
npm run dedupe:gallery-images --workspace=swatchwatch-functions -- --shade 294   # Unlink gallery images that duplicate another image of the shade (perceptual match) via POST /api/images-admin/gallery-dedupe; dry run unless --write (API_BASE_URL, ADMIN_BEARER_TOKEN; idempotent, --after resumes)
npm run remove:source-images --workspace=swatchwatch-functions -- --source <name> [--write]   # Remove a disabled data source's catalog images (store asked us to stop using its pictures: swatches unlinked, image_asset rows, blobs and variants deleted; hex-labeled / color_features images kept, shared blobs stay) via POST /api/images-admin/source-images/remove; 409 while the source is enabled; dry run unless --write (API_BASE_URL, ADMIN_BEARER_TOKEN; idempotent, --after resumes)
npm run eval:dupe-rates --workspace=swatchwatch-functions            # How often the dupe rule asks before an add, for random collections of the catalog (#1041; `--sizes 23,100,700 --draws 5`), beside the rule before it. Reads the catalog of the database in DATABASE_URL (required) and never writes
npm run eval:dupe-pairs --workspace=swatchwatch-functions -- --out <folder>  # Draw pairs of catalog colors the rule calls close and similar, to judge by eye before changing it (#1041; same DATABASE_URL). `--before` = the rule before it; `--judged` = the 80 judged pairs, no database needed
API_BASE_URL=http://localhost:7071/api API_TOKEN=dev:1 npm run eval:color-search --workspace=swatchwatch-functions   # Read-only: how often Color Search would say "No match" for a color the catalog has, by the rule before #1040 and by the API's answer per color; `--colors`, `--palette` take hexes; no default API; exits 1 when the API's answer is wrong
npm run eval:hex:populate --workspace=swatchwatch-functions -- --dry-run         # Fill color_training_sample from shades with real vendor hexes and export a fixture (needs Postgres); `--source-type manual` exports only admin hand labels
npm run backfill:product-category --workspace=swatchwatch-functions -- --out report.json  # Re-classify shade product categories via POST /api/shades-admin/product-category/backfill and save the report (#349; also restores shades it excluded by mistake, #631; dry run unless --write, --clear-topper-hex also clears suspicious topper detected hexes; API_BASE_URL, ADMIN_BEARER_TOKEN)
npm run backfill:product-text --workspace=swatchwatch-functions                  # Recompute normalized_json descriptionText/descriptors from raw_json and report empty-finish coverage (#352; dry run by default, `--write [--fill-finishes]` applies; needs Postgres)
npm run backfill:product-price --workspace=swatchwatch-functions                 # Recompute product price/currency (buy link list price) from raw_json; Shopify currency from data_source.metadata.currency, earlier ingests or the shop's /meta.json (--no-fetch-currency skips it); dry run unless --write; needs Postgres
```

**Important:** `dev`, `dev:web`, `dev:functions`, and `dev:shared` run a dependency preflight and
print `npm run setup` if workspace dependencies are missing.

**E2E suite isolation (#632):** `test:e2e` runs its suite files in parallel against one database, so an e2e suite
only reads rows it created: never pick "the newest", "the first" or "any" row of a shared table, and never clean up by a
filter that can match another suite's rows. Create what you need with a run id in its name (`createTestShade` /
`deleteTestShades` in `packages/functions/tests/helpers/catalog-barcode.cjs`, under a `__TEST__…` brand) and look it up by
its id. Named dev-seed shades may be read, not changed. The account-deletion suite's catalog fingerprint reads the whole
catalog on purpose; it skips `__TEST__…` brands and the images of `__TEST__…` data sources, so a row committed under any other name can break it.

**Features are off after the migrations (#1190):** `20261231084014000_features-off` turns every `feature_flag` row off, so a new database shows no new feature. For a test database, `PGDATABASE=<name> npm run e2e:features --workspace=swatchwatch-functions` switches on the ones the tests were written with (every feature but inventory mode, multi-color and storage places); CI runs it after `npm run migrate`. It reads the environment only, never `local.settings.json`. In the database you develop on, use `/admin?tab=features`.

**E2E suites and the shared database (#1014):** `test:e2e` (functions and web) refuses to run until `PGDATABASE` or
`DATABASE_URL` names the database of the host under test. See `packages/functions/README.md`, Testing.

**The E2E runners in CI (#1056):** `ci.yml` runs the browser suite on five runners at once, each with its own Postgres,
Azurite and Functions host: `rapid-add-inventory.spec.ts` alone (23 tests that take almost 5 minutes), and the other spec
files in four Playwright shards. The last shard, the lightest, also runs the functions `test:e2e` suites. "API E2E" is a
small job after them that passes only when all five succeeded; when one failed it merges their results into one
`playwright-report` artifact (open `index.html` with `npx playwright show-report <folder>`; traces and screenshots are in
it) and prints the failures. Each failed runner also uploads its `func-host-log-<runner>`. "API E2E" is a
required check on `dev` and `main`: keep that name, and never require an "E2E (…)" job, whose name changes with the split.

- A new spec file lands in a shard by itself. Shards are cut by number of tests and in file order, so a new test can move
  a whole file to another shard: a spec must not depend on what another spec file left in the database.
- When one shard is much slower than the rest, a slow file is the usual cause: give it a runner of its own in the `e2e`
  job's matrix and take it out of the other `files` patterns, or raise the number of shards.
- **Downloads come from the Actions cache (#1095):** `.github/actions/setup-e2e-tools` starts Azurite and restores Core
  Tools, Chromium and the Ubuntu packages Chromium needs; what the cache does not have, or what does not run once
  restored, is downloaded. A PR's run only reads the cache. For `dev-future`, CI's run on a push stores it; for `dev` and
  `main`, where CI does not run on a push, `warm-ci-caches.yml` stores it and `node_modules` (#1171; it runs no tests,
  and can be run by hand once it is on `main`). Core Tools is pinned in the action (`CORE_TOOLS`): raise it by hand.
  After changing what is stored, or to drop a bad entry, raise `CACHE_FORMAT` in the same file.
- To run one shard on your machine, against your own host and database (`apps/web/README.md`, Browser smoke test):
  ```bash
  PGDATABASE=swatchwatch_mine E2E_API_BASE=http://localhost:7112/api \
    npm run test:e2e --workspace=apps/web -- --shard=2/4 '^(?!.*rapid-add-inventory)'   # shard 2 of 4
  PGDATABASE=swatchwatch_mine E2E_API_BASE=http://localhost:7112/api \
    npm run test:e2e --workspace=apps/web -- rapid-add-inventory                        # the slow file
  ```
  Add `--list` to see which tests a shard has; that needs no host.

**Tests that run git (#656):** use `createScratchRepo(t)`, `git(cwd, …)` and `gitEnv()` from
`packages/devtools/tests/helpers/git.cjs`, never `git` through `child_process`. The pre-commit hook runs the tests, and in
a linked worktree git gives hooks a `GIT_DIR`: a child git that inherits it ignores its working directory and rewrites the
real, shared `.git/config`. The helper drops every `GIT_*` variable and passes the commit identity in the environment, so
do not write `user.name` / `user.email` with `git config`. `git-env.test.cjs` fails on a test that runs git directly. The
`pre-commit` and `pre-push` hooks also unset those variables before they run npm.

If you run web/functions separately without the watcher flow, build `packages/shared` first:
```bash
npm run build:shared
```

**After switching branch in a worktree**, run `npm run build:shared` before you commit, even if you changed nothing in
`packages/shared`: `packages/shared/dist` is ignored by git, so it stays as the previous branch built it, and the
pre-commit hook runs every test against it (on 2026-12-26 a stale build failed three web tests that way).

**Web env file in a worktree:** `npm run setup:worktree` also copies `apps/web/.env.local` from the primary checkout; it
never overwrites a file the worktree has. Without that file the web app shows "Authentication Not Configured".

**Azure Functions debugging:** Use the VS Code launch config "Attach to Node Functions" which runs the `func: host start` task (builds, watches, starts func on port 9229).

## Other scripts in the manifests

Scripts that exist in a `package.json` but are not in the list above, mostly because another script or a tool calls them:

```bash
npm test                                             # Root: every workspace's test script (the husky pre-commit hook runs the suites)
npm run test --workspace=apps/web                    # Web unit tests (node:test via tsx)
npm run test:e2e --workspace=apps/web                # Browser tests: Rapid Add, mani log and other pages, and, as project `gate`, the screens between sign-in and the app (Playwright, #534, #990; needs a local Functions host, see apps/web/README.md → Browser smoke test); CI splits it over five runners on every PR (The E2E runners in CI, above)
npm run test --workspace=swatchwatch-devtools        # Repo checks, incl. the documentation tests (CLAUDE.md size, docs/agents paths)
npm run typecheck --workspace=swatchwatch-shared     # Per-workspace typecheck (also mobile); the root typecheck runs them all
npm run start --workspace=apps/web                   # next start (the app deploys as a static export, so rarely needed)
npm run android|ios|web --workspace=apps/mobile      # expo run:android / expo run:ios / expo start --web
npm run migrate:create --workspace=swatchwatch-functions -- <name>   # New migration file; prefer the /create-migration skill, which also updates docs/schema.sql
npm run start --workspace=swatchwatch-functions      # func start (dev:functions runs it together with the watcher)
npm run watch --workspace=swatchwatch-functions      # tsc -w (also packages/shared, via dev:shared)
npm run build:deploy --workspace=swatchwatch-functions   # esbuild bundle used by the deploy workflow
npm run pack --workspace=swatchwatch-functions       # func pack → dist/functions.zip (manual packaging; the deploy workflow uses build:deploy)
```

Lifecycle hooks, never run by hand: root `prepare` (installs husky), `predev:check` (the dependency preflight), Functions `pretest` (builds shared and Functions before the tests), web `predev` / `prebuild` (copy the MSAL redirect bridge).
