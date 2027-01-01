# Joining `dev-future` into `dev`: the plan (done 2027-01-01)

Status: **a draft for the owner to okay.** Steps 2 to 4 have been done on `dev-future` since (2026-12-31): see "Steps 2 to 4 done" near the end, which replaces what the table says about them. Nothing else here has been done. Owner decisions it is built
on (2026-12-28): prod stays the invited beta with every new feature off; `dev` may show every new
feature; the join happens after a good release to prod; the owner then looks at the features one
by one. Tracking issue: #963. The record of what is on the line: `docs/dev-future-plan.md`.

## What "the flag seed" is, and why it matters here

Each new feature (Looks, Trending now, Photo Match, Gap Map, Mani Log, stats, adding by hand,
inventory mode) is a row in the `feature_flag` table, switched at `/admin?tab=features` for
everyone, admins only or named people. The **seed** is the migration that creates those rows
(`20261226232106956_feature-flags.sql`, with `…trending-looks-feature.sql` and
`…inventory-mode.sql`). It creates every row **on**, except inventory mode. A database that runs
those migrations therefore shows the features to everyone the moment the web app that knows about
them is deployed. A committed migration cannot be edited, so "off in prod" needs a step of its own.

## The order

| Step | Who | What | Done when |
|---|---|---|---|
| 1 | Owner | A good release of `dev` to prod, as today | The beta runs the release |
| 2 | This track | Merge `origin/dev` into `dev-future` once more (a merge, not a rebase) | CI green on `dev-future`; nothing on `dev` is missing from it |
| 3 | This track | **A new migration, stamped after every migration on both lines, that turns every `feature_flag` row off** (`UPDATE feature_flag SET enabled = false`, audience unchanged). It runs in dev and in prod. Its Down restores nothing by itself (the admin page does) | A fresh database built from the whole chain ends with every feature off |
| 4 | This track | **Migration order.** `20261226232106956_feature-flags.sql` sorts before four migrations `dev` already ran, and the deploy's `npm run migrate` refuses that. Re-stamp that one file in the join PR as a new file name that sorts after `dev`'s newest (tried as `20261227030000000` on a scratch copy: the normal command passes and the schema is identical). Check again on the day, because new `dev` migrations can put more files out of order | The chain runs with the normal command on a copy of a database at `dev`'s head |
| 5 | This track | The join PR: `dev-future` into `dev`, **a merge commit, not a squash**, opened by the owner or with the owner's word (this track does not open PRs against `dev` by itself) | CI green; the owner has read the PR's list of what becomes reachable |
| 6 | Owner | Merge it. The deploy to the dev environment runs the migrations: every feature is off there too | The dev site looks like the beta |
| 7 | Owner | In **dev**, turn the features on at `/admin?tab=features` (all at once, or one by one as each is looked at). Inventory mode stays off until its bin test | The dev site shows what was switched on |
| 8 | Owner | Look at each feature in dev, one by one (the list below), and decide: beta, later, or not at all | A line per feature in `docs/dev-future-plan.md`, section 7 |
| 9 | Owner | Release `dev` to prod when ready. Prod's rows are off after step 3, so **nothing new shows in prod** until a row is switched on there | The beta is unchanged except for the fixes below |
| 10 | Owner | Switch a feature on in prod when it has passed step 8, for admins first if wanted | — |

Why a migration and not the admin page for "off": the admin page would have to be used in prod in
the minutes between the migration and the first visitor. A migration cannot be forgotten.

## What changes for the beta at step 9 even with every feature off

These are not behind a flag. The owner should know them before releasing:

- **The phone bottom bar** replaces the row of links in the header on every page (Dashboard,
  Polishes, Rapid Add, Color Search; "More" appears only when there are more places than fit).
  One constant, `PHONE_NAV_PLACE = "header"` in `apps/web/src/components/phone-nav.tsx`, puts the
  links back in the header.
- **`viewport-fit=cover`** on every page, so the bar clears the iPhone home indicator. Tested only
  with made-up sizes in a desktop browser: it needs a real iPhone, upright and sideways.
- **Fixes to pages the beta has**: no write of a polish loses bottles, ownership or details
  (#1047); Color Search's "No match" and nearest polishes (#1044; deploy the API before the web
  app); the near-dupe warning stops an add only for a close dupe (#1046); adding an owned polish
  again never lowers its count; toasts, dialog focus, page titles; one flags request per page.
- **The add form** suggests catalog polishes as you type (`manualAdd` is a flag; with it off, the
  page is closed and "Add manually" leaves the menus).
- **The API of an off feature still answers** a signed-in person for their own data. A flag hides
  pages and links; it is not an access rule.
- **Share links:** off in the beta by the owner's decision. The GitHub variables
  `SHAREABLE_WISHLIST_ENABLED` and `SHAREABLE_LOOKS_ENABLED` must not read `true` in the `prod`
  environment (they did on 2026-12-26; the owner sets them). `dev`'s header-based share routes
  are removed after the join (owner decision).
- **Sharing learned barcodes** is off (`BARCODE_PROMOTION_MIN_USERS` unset or 0, and no override of it
  on the Settings tab, where an admin can change it since #1159).
- **The landing page** keeps its line that the Gap Map is not in the beta yet (owner decision).
- **New migrations** the beta's database will run: the ledger in `docs/dev-future-plan.md`,
  section 8. All are additive except the barcode corrections' Down.

## The features to look at in dev, in a suggested order

| # | Feature | Flag | Where | Needs before the beta |
|---|---|---|---|---|
| 1 | Adding by hand, with catalog suggestions | `manualAdd` | `/polishes/new` | Nothing known |
| 2 | Stats on the dashboard | `stats` (with `maniLog` for the wear panels) | `/dashboard` | Nothing known |
| 3 | Mani Log | `maniLog` | `/manis` | A real phone for the photo and Back |
| 4 | Gap Map | `gapMap` | `/polishes/gaps` | Nothing known |
| 5 | Looks | `looks` | `/polishes/looks` | The season's palettes reviewed (`editorial.ts`) |
| 6 | Trending now | `trendingLooks` | Looks, second tab | The nightly catalog refresh, for computed sets |
| 7 | Photo Match | `photoMatch` | `/polishes/match` | A real phone camera |
| 8 | Inventory mode | `inventoryMode` (off) | Rapid Add | A real bin on a real phone; the photo-per-hour limit |

Each has a `docs/agents/completed/` entry saying what was verified and what was not.

## Not part of the join

The Expo app (it reads the same flags; a build shows what the flags allow); voice (the route
answers 501); the four designs in `docs/designs/`; any brand source or permission.

## Added after the second merge of `dev` (2026-12-28, #1103)

- **Re-stamp nine migrations, not one.** `dev` now has migrations stamped up to
  `20261228220400000`, later than this line's first nine (the ledger in `docs/dev-future-plan.md`,
  section 8, down to `20261228030000000_shade-vendor-hex-user-source`). Each gets a new file with
  a stamp after `dev`'s newest at the time of the join, in the same order; the old files are
  removed in the join PR. The four from 2026-12-28 evening (`…230000000` to `…231500000`) already
  sort after `dev`'s, as long as `dev` adds nothing later before the join: check again then.
- **Two of the nine rewrite the audit-action list** (`feature-flags`, `barcode-corrections`) and
  know nothing of `dev`'s `setting.override` and `setting.reset`. Their new copies must include
  them, or they fail on any database where the Settings tab was used. The union migration
  (`20261228231500000_audit-actions-union`) then leaves the full list of 22.
- **Step 3's "every row off" migration** must be stamped after all of these and must name every
  row that exists then, `multiColor` and `storagePlaces` (built, #1122) included.
- **The data-loss fixes are already on `dev`** (#1086), so the beta gets them with `dev`'s next
  release, before the join. At the join `dev-future`'s versions of the same code win, except what
  `docs/agents/completed/1100-merge-dev.md` lists as taken from `dev`.
- **The Settings tab and the Features tab** are both in the admin page after the join. The
  per-feature force flags are gone (#1157): a feature has one switch, on the Features tab.
- **CI:** `dev` runs three E2E runners, this line five. After the join the five-runner workflow is
  the one that remains. `dev`'s copy of the install retry lacks the `func --version` check.
- **Dependabot's #1036** conflicts with the workflow on `dev` and needs a rebase there.

## Added after the third merge of `dev` (2026-12-29, #1148)

- **Re-stamp all 15 of this line's migrations, not nine.** `dev`'s newest migration
  (`20261229050000000_ask-existing-accounts-about-email`) is later than every file of this line,
  the storage-places ones included. The list is the ledger in `docs/dev-future-plan.md`,
  section 8.
- The re-stamped `feature-flags` and `barcode-corrections` still need `setting.override` and
  `setting.reset` in their audit-action lists. Tried on a scratch database at `dev`'s head with a
  `setting.override` row: without them the run stops at `feature-flags`; with them the normal
  migrate command completes and the schema is the same.
- **Email.** `dev` has it on; prod has it off. This line adds nothing to it. The account page
  now carries both the Emails card and the sentence about places.
- **The color re-measure job** on this line leaves out thermals whose pair an admin has checked.
  That change exists only here, so until the join `dev`'s job has no such guard; it matters only
  once thermals are labeled, which happens on this line.
- The "every row off" migration must still name `multiColor` and `storagePlaces`.

## Added after the fourth merge of `dev` (2026-12-29, #1166)

- **This line contains `dev` up to `23a32896`** (#1164). Step 2 of the order is one more merge only
  if `dev` has moved on by then.
- **Migrations:** `dev` added none, so the list above stands: 15 files to re-stamp.
- **Reading colors again with AI** (#1164) has the same guard for checked thermals as the re-measure
  job, on this line only. A run on `dev` before the join undoes nothing: `dev` has no second colors.
- **The color model** is set per GitHub environment (`OPENAI_COLOR_MODEL_NAME` and `_VERSION`): the dev
  environment has it, with the snap step off; in prod it is empty and nothing changes at the join.

## Steps 2 to 4 done on `dev-future` (2026-12-31, #1188 and #1190)

The owner's "Start the prep" was relayed by the hand-over session; the re-stamp itself was okayed here on 2026-12-28.

- **Step 2:** `dev-future` holds `dev` up to `4d634077` (sixth merge, #1189). If `dev` moves on before the join, one more merge.
- **Step 4, the re-stamp:** 14 files have new names that sort after `dev`'s newest (`20261230040000000_beta-invitations`), one second apart, in the old order. The old files are gone from `dev-future`; nothing waits for the join PR. The fifteenth, `20261228231500000_audit-actions-union`, is removed without a new name: the re-stamped `feature-flags` and `barcode-corrections` keep `setting.override` and `setting.reset`, so the last of them already sets all 22 actions.

| Was | Is |
|---|---|
| `20261226232106956_feature-flags` | `20261231084000000_feature-flags` |
| `20261227052801523_manicure-client-request-id` | `20261231084001000_manicure-client-request-id` |
| `20261227063434526_trending-looks-feature` | `20261231084002000_trending-looks-feature` |
| `20261227082244000_catalog-offer-declined` | `20261231084003000_catalog-offer-declined` |
| `20261227093626000_catalog-offer-declined-shade` | `20261231084004000_catalog-offer-declined-shade` |
| `20261227104919633_inventory-mode` | `20261231084005000_inventory-mode` |
| `20261227111026000_manicure-look` | `20261231084006000_manicure-look` |
| `20261227140504028_barcode-corrections` | `20261231084007000_barcode-corrections` |
| `20261228030000000_shade-vendor-hex-user-source` | `20261231084008000_shade-vendor-hex-user-source` |
| `20261228230000000_multi-color-feature` | `20261231084009000_multi-color-feature` |
| `20261228230100000_shade-extra-color` | `20261231084010000_shade-extra-color` |
| `20261228230200000_shade-extra-color-checked-first` | `20261231084011000_shade-extra-color-checked-first` |
| `20261229012000000_storage-places` | `20261231084012000_storage-places` |
| `20261229012100000_storage-places-feature` | `20261231084013000_storage-places-feature` |

- **Step 3:** `20261231084014000_features-off` turns every `feature_flag` row off (all ten, `multiColor` and `storagePlaces` included; a row's audience is kept). It is the last file. Tests switch on what they need with `npm run e2e:features`; CI does so after `npm run migrate`.
- **Tried:** a fresh database (129 files); a database at `dev`'s head with a `setting.override` audit row (the normal command runs the 15 new files; the schema is the fresh one's); Down of the 15 gives exactly `dev`'s schema, and Up again the same; a database that ran the old names (`scripts/forget-renamed-migrations.cjs` lets it run them again; same schema).
- **This holds only until `dev` gets its next migration.** Every push to `dev` deploys and runs `npm run migrate`, so a `dev` migration created after 2026-12-31 08:40 UTC is applied to the dev database before the join, and these 15 files would then sort before a migration that database has run: the same refusal again. If that has happened by the day of the join, re-stamp the 15 once more, after `dev`'s newest: rename the files, change the name inside each, add the current names to `RENAMED_MIGRATIONS` in `scripts/forget-renamed-migrations.cjs`, replace the names in `docs/schema.sql`, `packages/functions/README.md` and the two unit tests that name them, then run the database checks under "Tried" again. Also look at any new `dev` migration that touches `feature_flag.enabled` or the audit-action list. The shorter the time between this step and the join, the less likely a second round.
- **What changes for step 7:** after the join the dev site has every feature off, as planned. Switch them on at `/admin?tab=features`.

## The join is done (2027-01-01, #1192)

Steps 5 and 6 are done. The owner typed "order is okay, i understand the phone bottom bar, open the
pr" on 2026-12-31 and "merge #1192 with a merge commit" on 2027-01-01, both in the coordinator's
session.

- **The merge:** #1192, merge commit `49cdd4a8`, parents `9f5d9262` (`dev`) and `8d7a57b2`
  (`dev-future`). 26 checks passed on that head; CodeRabbit skipped the review (969 files).
- **Before it, on `dev-future`:** #1194 (a regular expression in `suggestPlaceName` that CodeQL
  flagged on the join PR, replaced by a plain loop), the seventh merge of `dev` (#1199, up to
  `d8a7ed06`, #1196) and the eighth (#1201, up to `9f5d9262`, #1197). `dev` got no migration in
  that time, so the 15 names held and no second re-stamp was needed.
- **The deploy:** Deploy Dev on `49cdd4a8` passed. Its log shows the 15 migrations run, from
  `20261231084000000_feature-flags` to `20261231084014000_features-off`, and "Migrations complete!".
  So every feature is off in dev until step 7.
- **The branch:** GitHub deleted the remote `dev-future` branch on merge (the repository deletes
  head branches). The owner chose to leave it deleted. Every commit of it is in `dev`; new feature
  work branches from `dev`.
- **Not checked:** the dev site by eye after the deploy; any feature on a real phone.
- **Next:** step 7, the owner's: switch features on in dev at `/admin?tab=features`.

## Open for the owner

1. ~~Okay this order, or change it.~~ Answered 2026-12-31: the order is okay.
2. ~~Whether the data-loss fixes go to `dev` before the join.~~ Answered: yes; done as #1086.
3. ~~Whether the bottom bar goes to the beta with the join, or the header row stays for now.~~
   Answered 2026-12-31 ("i understand the phone bottom bar"): taken as "it comes with the join as
   built". To keep the header links instead, set `PHONE_NAV_PLACE = "header"` in
   `apps/web/src/components/phone-nav.tsx`.
4. ~~The three questions at the top of `docs/dev-future-plan.md`, section 7.~~ All closed: the
   install retry on `dev` was done (#1173). The force flags were removed in #1157; the Settings
   tab's "Features" card was renamed "Server switches" (answered 2027-01-01).
   `BARCODE_PROMOTION_MIN_USERS` on the Settings tab: answered yes (2026-12-29) and built in #1159;
   it starts at 0, and whether to share learned barcodes at all is still open.
