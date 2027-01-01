# Join preparation: this line's migrations after `dev`'s, and every feature off

- ✅ Steps 3 and 4 of `docs/dev-future-join-plan.md`, on `dev-future` only (#1190, 2026-12-31). The owner okayed the re-stamp on 2026-12-28; "Start the prep" came by relay on 2026-12-31.

## What changed

- **14 migrations renamed** to `20261231084000000` … `20261231084013000`, one second apart, in their old order, so all sort after `dev`'s newest (`20261230040000000_beta-invitations`). The list old to new is in `docs/dev-future-join-plan.md` and in `scripts/forget-renamed-migrations.cjs`. Each file says what it was.
- **Statements changed in five of them, and only so:**
  - `feature-flags` and `barcode-corrections` keep `dev`'s `setting.override` and `setting.reset` in the audit-action list, in Up and in Down. Without them the run stops on a database where the Settings tab was used. The Up of `feature-flags` also allows the four `barcode.*` actions that `barcode-corrections` adds, for a database that ran the old names and holds such rows.
  - `shade-extra-color`, `shade-extra-color-checked-first` and `storage-places` say `IF NOT EXISTS`, so a database that ran the old file can run the new one.
- **One migration removed:** `20261228231500000_audit-actions-union`. It put the two lines' audit lists together; `barcode-corrections` now sets all 22 itself, and its Down would have taken this line's actions away while their tables stayed.
- **New, last in the chain:** `20261231084014000_features-off` sets `enabled = false` on every `feature_flag` row (ten today). The audience of a row is kept. Down does nothing.
- **Tests:** `npm run e2e:features --workspace=swatchwatch-functions` (`scripts/e2e-features.cjs`) switches on what the seeds had on, for a test database named in the environment; CI runs it after `npm run migrate`. `tests/user-features.unit.test.cjs` holds the rule that `features-off` is the last migration to touch `feature_flag`; `tests/sources-admin-migration.unit.test.cjs` checks that each migration that sets the audit list keeps the actions before it, in Up and in Down.
- **Also here, from the review of the sixth merge (#1189):** `applyHexCopy` needs its transaction; unit tests assert that the color copy and the stand-in removal lock before they write; the stand-in e2e cases look at their own polishes only.

## Verified

On scratch databases of the local Postgres, with `node scripts/forget-renamed-migrations.cjs` and `node-pg-migrate up`, which is what `npm run migrate` runs:

- **Fresh:** 129 files; every feature off.
- **At `dev`'s head** (the 114 files of `origin/dev`), with a `setting.override` audit row: the 15 new files run; the schema is the fresh one's (`pg_dump -s` compared); the audit row stays.
- **Down 15, then Up:** after Down the schema is exactly that of a database built from `dev`'s files alone, and the audit list has `setting.*` without this line's actions; after Up it is the fresh one's again.
- **A database that ran the old names**, twice. First with one `feature_flag.update` audit row and one row with audience `admins`: 15 rows forgotten, 15 files run, same schema, every feature off, the audience kept. The review of the PR then found that a `barcode.*` audit row would have stopped that run at `feature-flags`, which the first try did not have. The Up of `feature-flags` now allows those actions, and a second database built from the old files, with `barcode.move`, `feature_flag.update` and `setting.override` rows, runs through: same schema, the three rows kept.
- `e2e:features` switches on seven features and refuses to run with no database named.
- Functions unit tests, typecheck, and `tests/hex-remeasure.e2e.test.cjs` (21 of 21) on the fresh database after `e2e:features`. CI on the PR runs every suite on a database built this way.

## Not verified

- A deploy: nothing here ran against the dev or prod database. The first real run is the join.
- A database where a `dev-future` developer made data the backfill of `shade-vendor-hex-user-source` now marks a second time; the rule is the same one, so it should mark the same rows.
- **`dev` gaining any migration before the join.** Its deploy would apply that one to the dev database, and these files would again sort before a migration that database ran. Then the 15 are re-stamped once more (`docs/dev-future-join-plan.md` says how). A new `dev` migration that touches `feature_flag.enabled` or the audit list needs a look as well.
