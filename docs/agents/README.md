# Agent topic files

Index of the detailed agent instructions that `CLAUDE.md` points to. Read the matching file before you change code in its area.

| File | Covers |
|---|---|
| [`catalog-finishes-and-categories.md`](catalog-finishes-and-categories.md) | Finishes (catalog, #224 write rule, families, product text) and product categories (D23). |
| [`color.md`](color.md) | Color families, color-distance sort, estimated hexes, shared color utilities. |
| `design.md` | Visual design of the web app: tokens, painted nail tips, type, motion |
| [`hexes-and-images.md`](hexes-and-images.md) | Shade hexes and provenance, snap step, hex labels / promotion, catalog thumbnails and galleries. |
| [`inventory-and-wear.md`](inventory-and-wear.md) | Inventory status rules, storage places, wear stats, collection stats, wishlist value. |
| [`capture-barcodes-bottle.md`](capture-barcodes-bottle.md) | Barcodes (lookup, admin corrections, sharing learned codes) and the guided bottle recognition flow. |
| [`ingestion-sources.md`](ingestion-sources.md) | Data sources, connectors, retailer / feed write rules, listing freshness, buy links, MakeupAPI, brand-store correction. |
| [`private-media-and-sharing.md`](private-media-and-sharing.md) | Private user media, capture frames, shareable wishlist and looks. |
| [`mobile-app.md`](mobile-app.md) | The Expo app in `apps/mobile`. |
| [`auth-telemetry-backups.md`](auth-telemetry-backups.md) | Auth and admin user management, account deletion (by the person, and by an admin in User Management), invited-only sign-up (owner runbook for the Entra tenant, failed sign-in notices), telemetry and alerts, backups. |
| [`web-routes.md`](web-routes.md) | Full web route table with behaviour notes, route groups. |
| [`completed/`](completed/) | What has shipped, one file per entry (`<issue#>-<slug>.md`). Read them all with `cat docs/agents/completed/*.md`. |
| [`completed-work.md`](completed-work.md) | Entries recorded before `completed/` existed (closed list), and how to add an entry to `completed/`. |
| [`environment-variables.md`](environment-variables.md) | Every environment variable, by group. |
| [`dev-commands.md`](dev-commands.md) | Every npm script, including evals, backfills and dedupes. |

## Other documentation files

Documentation files listed here instead of in `CLAUDE.md` to keep it short (plans, specs, runbooks, retros, evaluations, queries):

- `docs/admin-password-reset.md` — #45 password-reset decision record: sign-in method model, tested Entra behavior, rejected Graph options, open tenant issues
- `docs/queries/m2-metrics.sql` — weekly read-only M2 success-metrics query (D19; definitions in `docs/observability-plan.md`)
- `docs/queries/junk-catalog-names.sql` — read-only: active shades whose listing is not one polish (mystery bags, stickers, merch), and odd names to review (#622)
- `docs/queries/capture-failures.sql` — read-only: Rapid Add match / ask / not in catalog / unmatched per day, and "not in catalog" and "brand not resolved" by brand (#537)
- `docs/queries/capture-stage-failed.kql` — Application Insights: which resolver stage stops real scans, by brand (#537)
- `docs/mvp-backlog.md` — epics, capabilities, stories, and milestone timeline
- `docs/indie-sources-2026-10.md` — #273/#328 indie Shopify store survey: per-store products.json, polish-filter counts, terms/robots findings, recommended order and the `data_source.metadata.notes` text for each
- `docs/brand-sources-evaluation-2026-11.md` — November 2026 evaluation of the brands not ingested yet (majors, boutique indies, the Polish Pickup maker roster, multi-brand retailers, affiliate feeds, open data) with a 113-domain storefront probe, measured retailer catalogs (Beyond Polish, Harlow & Co, Hypnotic Polish) and the ingestion strategies S1–S8, recommended order and owner decisions
- `docs/source-survey-2026-12.md` — 2026-12-28 survey of every source and wanted brand we cannot read (Revlon, Essie, Zoya, KBShimmer, small makers): what blocks each and what it would take
- `docs/superpowers/specs/2026-11-10-admin-sources-brands-design.md` — admin Sources tab design (store permission record, brand ingest profiles, `/api/sources-admin`, `/api/brands-admin`)
- `docs/superpowers/specs/2026-12-28-site-email-design.md` — site email design (#1081): the two groups of email, what people are asked, sending, unsubscribe, settings, privacy; built and off everywhere
- `docs/superpowers/plans/2026-12-28-site-email.md` — the implementation plan for that design, task by task
- `docs/overnight-2026-10-18-release-runbook.md` — release runbook for the 2026-10-18 overnight batch (#370–#383): merge order, migrations, post-deploy steps
- `docs/overnight-2026-10-19-release-runbook.md` — release runbook for the 2026-10-19 overnight batch (#388–#399): release steps, open PRs, decisions taken, issues to close by hand
- `docs/overnight-2026-10-23-plan.md` — plan for the 2026-10-23 overnight batch (six parallel sessions, incl. the #274 docs sweep)
- `docs/overnight-2026-10-23-release-runbook.md` — release runbook for the 2026-10-23 overnight batch, written at the end of that batch
- `docs/looks-experience-plan.md` — Looks plan (2026-02) with a status section on what shipped client-side and what is not built yet
- `docs/plan-catalog-hygiene.md` — #347/#348/#349 catalog hygiene plan behind D23 (product categories, non-polish cleanup)
- `docs/superpowers/specs/2026-10-24-multi-color-shades-design.md` — plan (not built) for thermal / magnetic / multichrome shades with 2–4 color stops rendered as a gradient, kept additive to the single display hex
- `docs/designs/multi-color-shades.md` — design for a decision (#1026, not built): answers the October plan's four open questions, checks it against the code, and proposes a first slice: thermals get one hand-picked second color, shown and searchable
- `docs/designs/bins-and-storage.md` — design (#1026; places are built, #1117, the pile is not): "start from the pile" (Looks from exactly the chosen bottles), then a place per polish; what happens on archive, merge, export and sharing; how well Looks works from 3 to 15 bottles
- `docs/designs/launch-radar.md` — design for a decision (#1026, not built): "New from your brands"; what the catalog knows about dates and how far to trust it, the rule for "new", and which brands it may cover
- `docs/designs/brand-source-research.md` — #1026, #535: per brand, what the app has, the permission on record, what the brand's own pages say (URLs, read 2026-12-27), a recommended route, and three draft emails for the owner to send
- `docs/roadmap-2026-10-to-12.md` — Oct–Dec 2026 roadmap: research, the four M2 sprints with status lines, §4 success metrics, §5 deferrals, §6 decisions
- `docs/mvp-launch-plan.md` — current plan (2026-12-23): invited-beta MVP launch — owner answers, collector research, feature audit of dev and prod, what to cut, one-PR tasks with acceptance criteria and owner-only items; supersedes the ship plan below
- `docs/dev-future-plan.md` — plan for the `dev-future` branch line (#963): every feature hidden from the beta brought to the beta's standard; inventory, tasks by wave, file ownership, feature-flag options, trend-aware Looks, owner decisions, migrations ledger, pass records
- `docs/dev-future-join-plan.md` — draft order for joining `dev-future` into `dev` (#963): features off in prod by a migration, on in dev by the admin page, the migration re-stamp, what changes for the beta even with every feature off, the features to look at one by one
- `docs/voice-rapid-add-design.md` — #1023: hands-free Rapid Add ("read the bottle aloud"), not built: on-device speech against Azure Speech, what is said at each step of inventory mode, privacy, failures, testing, size and a recommendation; the owner chooses the engine
- `docs/bottle-color-rule-2026-12.md` — D13 (#621): why a question-band name still needs the glass color within 0.05 OKLAB, the color rules compared on nine eval runs, and the short exact name rule shipped instead
- `docs/bottle-brand-reads-2026-12.md` — D11/D12 remainder (#636): why catalog bottles still end as a question, which are brand causes, the brand rules compared on ten eval runs and against the whole catalog, and the weak-brand rule shipped
- `docs/flex-consumption-plan-2026-12.md` — #885: moving the API to Flex Consumption, dev first: why, cost, database connections, steps, checks, way back
- `docs/scan-timeouts-2026-12.md` — #640: why bottle evaluation runs timed out on 2026-12-24 (the computer running them slept), what a tester would see on a dropped upload, first-use delay and hosting costs
- `docs/telemetry-cap-2026-12.md` — #644: why dev telemetry stopped on 2026-12-25 (host storage logs and per-product console lines filled the daily cap), dev versus prod, what alerts do at the cap, options with costs
- `docs/color-name-failures-2026-12.md` — #654: why 1,958 color-name AI calls failed in the 2026-12-25 bulk ingestion (100 connections at once, then the rate limit), what was lost, cost per run, and the option to reuse stored answers
- `docs/release-checklist-2026-12.md` — the owner's step-by-step checklist for the first beta release (`dev` → `main`): open decisions, production variables, migrations, the deploy, the admin jobs to run afterwards in order, phone smoke test, rollback, known gaps
- `docs/handoff-2026-12-25.md` — where the invited-beta work stood on 2026-12-25: state, work in flight, owner decisions, what is not in git, and the working agreements for agent sessions
- `docs/beta-invite.md` — draft invite note and one-page "What to try" for the invited beta, with the owner's checklist of what must be settled before it is sent
- `docs/ship-plan-2026-11-25.md` — previous plan: Ship 1 (in Angela's hands), Ship 2 (bin run), Ship 3 (out the door) with their issues, what is parked, and the state of prod, sign-up, Rapid Add tests and catalog coverage on 2026-11-25
- `docs/plan-2026-11-10-rapid-add-and-catalog.md` — the two-goals plan (Rapid Add on real bottle photos, ingestion for every vendor) and its progress log
- `docs/retro-m2.md` — M2 retro (#274): what shipped in release #340, #365, #411 and the `dev` work after them, the M2 / M3 open sets, decisions, §4 metric readings, open issues, Q1 candidates
- `docs/azure-iac-bom.md` — per-environment Azure resource bill of materials
