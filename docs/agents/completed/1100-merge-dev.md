# `dev` merged into `dev-future`, the second time

- ✅ Merge of `origin/dev` up to `581902ef` into `dev-future` (#1100, PR #1103, 2026-12-28). 29 commits, in several merges because `dev` kept moving: the port of the data-loss fixes (#1086), the admin Settings tab (#1093, #1096), accounts only on request (#1087), new catalog sources and blocked marks, sortable job runs and bulk source actions, deploy credentials read from Azure, the browser suite split across runners (#1098). 42 files conflicted, and 6 more with #1098. The thermals in two colors (#1083) went into `dev-future` meanwhile and are merged in as well (2 files). The first merge: `1030-merge-dev.md`.

## What both lines had changed, and the one rule now

**1. The data-loss fixes.** `dev`'s port (#1086) was written from `dev-future` (#1047, #1053), so `dev-future`'s code stays, with what is newer on `dev`:

- An emptied note, size or tag is no detail (`hasText` in `lib/inventory-guard.ts`).
- **The stricter refusal is taken.** A plain `DELETE` of a wishlist polish that was somewhere before is 409 `polish_has_details` with `details: []` and a text of its own. It does not touch the `offWishlist` flow, which decides before it, and no client of this line sends a plain `DELETE`: the web and the Expo app send `offWishlist` or `confirmed`. So it only stops pages and apps from before #1047.
- After a failed change of the user's own, the next tap says so (`EarlierChangeFailedError`, `notWrittenMessage`). `dev` had it on four pages; here the Gap Map, Looks and both toasts say it too.
- `changeFreshPolish` has both options: `untouched` for the Undo of an add (with its look at the nail photo), `untouchedSince` for a removal the user said yes to. "Remove" on a polish's page now stops when the polish changed while it asked.
- `finalize` and the answers to a capture question pass the shade to `invalidatePolishCachesForUser`. A SKU's shade comes from the save itself (`saveScanMatch`).
- Photo Match records the status that was really written when the ♡ is switched off (it recorded "on no list"). Both lines had added the message of where the polish went; pasted together it showed twice, so one is left.
- `apps/mobile/tests/off-wishlist.test.tsx` is gone: each of its five cases is in `writes.test.tsx`, which also checks `expected`.

**2. The Settings tab** stands after Configuration; Barcodes, Features and Trends stay.

- **Audit actions:** migration `20261228231500000_audit-actions-union.sql`, see below.
- **The `FEATURE_*_ENABLED` force flags are not on the Settings tab** (test `settings-admin.unit.test.cjs`). A feature has one switch, on the Features tab, with an audience. A second one would beat it and could not switch the feature off.
- **Queries:** `withCors` reads the setting overrides at most every 30 s per instance, and only in the running app; the feature rows are read by the flags route alone, at most every 10 s. No request reads both twice.

**3. Accounts only on request.** Every route of this line goes through `withAuth` or `withAdmin`, so a sign-in without an account gets 401 `no_account` from all of them; a test in `account-start.e2e.test.cjs` asks every signed-in route. `GET /api/config/flags` answers what everyone sees. When the Expo app finds at its start that the account was deleted elsewhere, it now forgets the same as at sign-out (features, one-tap manis, unanswered writes, temporary photos), which `dev` had no reason to do.

**4. Ingestion.** `dev` changed connectors, store filters and source rows only. The code that respects retired and moved barcodes, a user's color and merged looks (`ingestion-repo.ts`, `vendor-hex.ts`, `mergeShadeInto`) is untouched. With #1083: a run writes only the first color, never `shade_extra_color`; an admin's label stays, also against the colors that the new page parsers read; and removing a source's images spares the picture a second color was picked on. The bulk panel's dialog closes and goes nowhere, so it needs neither `whenClosed` nor `onBack`; the side panels are not dialogs.

**5. CI and infrastructure.** `dev`'s deploy workflow, `load-database-url.sh` and Terraform changes as they are. Both lines now have the split browser suite, and `ci.yml` is put together from both:

| From `dev-future` | From `dev` | The same on both |
|---|---|---|
| The push trigger, the concurrency group, the change detection; five parts with the inventory-mode runner and the `files` patterns; the API suites on the last shard; the test host's share flags, `BARCODE_PROMOTION_MIN_USERS` and `AZURE_STORAGE_CONNECTION` | Three tries around the Core Tools install; the note that "Unit Tests" and "API E2E" are required on `dev` and `main` | The `api-e2e` job, step by step; the action pins; the blob reporter; `.gitignore` |

Deploys still start from `dev` and `main` only.

The retry failed the first time it was needed here: the second try installed Core Tools, and `func` could not be executed (exit 126). Why is not known (a small package with the same failure does not show it). A try now counts only when `func --version` runs, and a failed one is removed first. `dev` has the old lines.

**6. Docs.** `docs/agents/inventory-and-wear.md` has one section "Writes that lose nothing". `CLAUDE.md`: 19,739 characters.

**7. Flags.** The rows of `feature_flag` are untouched, and nothing reads `SHOW_NON_BETA_FEATURES`.

## Migrations

`20261228231500000_audit-actions-union.sql` sets `admin_audit_event_action_check` to all 22 actions. Each line had rewritten the same list without the other's: after the merged chain without it, a switch on the Features tab or a barcode correction could not be recorded. It is stamped after everything on both lines, #1083 included, and has to stay after the three that rewrite the list. Its Down goes back to the 17 of `dev` and deletes the rows of `dev-future`'s actions, as that line's own Down sections do. Going down further, past `dev`'s, leaves the 15 from before both lines: there the Features tab and barcode corrections cannot be recorded until the chain has run up again.

| Database | What happens |
|---|---|
| Empty | The chain of 122 runs up, down 15 and up again; the schema is the same after it |
| `dev-future`'s chain from before #1083, no admin changes recorded | `npm run migrate` runs the new ones in order |
| `dev-future`'s chain **with #1083** | **Stops before it changes anything:** "Not run migration 20261228200000000_unblock-kbshimmer-woocommerce is preceding already run migration 20261228230000000_multi-color-feature". Make a new database, which is the simple way, or add `--no-check-order`: that completes with the same schema, but every later plain run stops the same way |
| Either of them **with `feature_flag.update` or `barcode.*` rows** | **Stops** at `20261228220000000_runtime-setting-overrides`: "check constraint … is violated by some row". No later migration can help. Make a new database, or use the lines below |
| `setting.*` rows while the union migration runs | Runs, and all 22 actions can be written after it |

```sql
-- before `npm run migrate`
CREATE TABLE audit_aside AS SELECT * FROM admin_audit_event WHERE action = 'feature_flag.update' OR action LIKE 'barcode.%';
DELETE FROM admin_audit_event WHERE admin_audit_event_id IN (SELECT admin_audit_event_id FROM audit_aside);
-- after it
INSERT INTO admin_audit_event SELECT * FROM audit_aside;
DROP TABLE audit_aside;
```

**For the join into `dev`, two things are new since the first merge:**

- **The first nine migrations of `dev-future` now sort before migrations that `dev` has run,** not only the first one. Each has to be re-stamped. Whatever `dev` has by then, the union migration must stay behind all that rewrite the list.
- **The two that rewrite the audit list** (`…_feature-flags`, `…_barcode-corrections`) **fail on a database where somebody has used the Settings tab,** because their lists lack `setting.*`. Their re-stamped copies need the two actions. Tried on a scratch database at `dev`'s head with one `setting.override` row: as they are, the run stops; with the two actions added it completes, with the same schema.

## Tests that changed, and why

- `e2e/writes.spec.ts`: `dev`'s newer cases came in. "A + tapped while the Add is failing" became a ♡ tapped while the − before it is failing: on this line the + waits for an Add that is on its way, on the list and in Color Search.
- `user-features.unit.test.cjs`: `withCors` first waits for the settings, so the test lets that pass before it moves its clock.
- `sources-admin-migration.unit.test.cjs` reads the last migration that sets the audit list (22 actions) and checks that the union holds both lines' lists. `settings-admin.unit.test.cjs` leaves the force flags out.
- `account-start.e2e.test.cjs`: new, every signed-in route without an account.

## Verified

- Type check, lint, the build; unit tests of all packages (shared 467, functions 5,254, web 1,686, mobile 656); the API suites, 308 passed and one skipped as before, on a database built from the merged chain, with CI's placeholder AI settings and `AI_REPLAY_MODE=replay`.
- The whole browser suite on the static export: 714 passed, 8 skipped (cases for one screen size), 2 failed: the double message in Photo Match, which was the app, and the + after a failed Add, which was the test. Both pass now. That was before the thermals and the last sources came in; after them 218 tests of the pages both lines touched (writes, Photo Match, thermals, admin, the polish list and page, Color Search, Gap Map, flags) passed here, and CI ran the whole suite.
- By hand at 375 × 812 and 1280 × 800, each row read back: a polish with 3 bottles, a note and a rating archived and undone (owned, 3, no event left); archived, ♡ on, ♡ off (archived, 3, note and rating); an old row's ♡ off on a polish bought elsewhere (nothing written, and said); an old write (409); a plain `DELETE` with and without details (409, both texts).
- All 13 admin tabs as an admin, without a failed request or sideways scroll; as a plain user the page says that it is for admins. A limit changed on the Settings tab and put back; two sources ticked, the bulk question closed with Back, nothing run. One page of each hidden feature.

**Not verified:** a real phone, a real sign-in (the no-account screens show only with one; their rules have unit tests, and the API was tested with signed tokens), the Expo app beyond its tests, type check and CI's export, anything in Azure.

## For the owner

- **The force flags are not on the Settings tab.** The tab has a card called "Features" for the share links and timers, beside a tab called "Features" for Looks and the others. Rename the card if that confuses.
- **`BARCODE_PROMOTION_MIN_USERS` still needs a deploy to change.** It is read when it is used, so it could join the Settings tab.
- **The join plan** needs the two points under "Migrations".
