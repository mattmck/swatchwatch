# `dev` merged into `dev-future`, the third time

- ✅ Merge of `origin/dev` up to `f1db27c1` into `dev-future` (#1146, 2026-12-29). 8 commits: site email (#1106, #1125, #1137 for #1081), the color re-measure job (#1129, #1138), the color of a plain product photo (#1128), the Olive & June alias (#1116) and the Expo package alignment (#1099). 18 files conflicted. The merge before this one: `1100-merge-dev.md`.

## What both lines had changed, and the one rule now

**1. Site email.** All of `dev`'s, and off: neither CI nor the example settings turn `EMAIL_ENABLED` on.

- **The token header.** `dev` put `readTokenHeader` into `lib/share-link-request.ts`, a file this line had deleted because share tokens travel in the request body here (#1004). The file is back with that one function. The unsubscribe route uses it, and so does the old `GET /api/wishlist/shared` / `/api/look/shared` for the beta's site, which had the same rule written out. `dev`'s `readShareToken` (token in the path) stays gone.
- **The account page** has, in order: profile, Emails (only while email is on), Export your polishes, Delete account with "the places you keep them in" while `storagePlaces` is on.
- **Account deletion** clears both lines' keys from the browser (features, "Not for me", the email question's mark) and both lines' tables. **A merge of two accounts** moves the feature lists and the email rows.

**2. Measuring stored colors again.** The job writes `detected_hex` only: never `vendor_hex` (so no `manual_label`, no user's pick), never `shade_extra_color`, never inventory. **One case would have broken a rule of this line and is fixed here:** a thermal without a `vendor_hex` shows its detected color as the first of its two. When an admin had checked that pair (#1070), a new detected color made the check stop counting. The job now leaves out **every** thermal whose check counts, also one whose first color is a `vendor_hex`, and also when it is checked while its photo is being read (`thermalCheckHoldsSql` in `lib/extra-color.ts`; `tests/hex-remeasure.e2e.test.cjs`, where the two cases fail with `dev`'s code). The cost: such a thermal with a `vendor_hex` keeps a `detected_hex` that no photo confirmed. It is not the color shown, but `hex_agreement` compares the two, so the admin's disagreement filters can go by a guess there. A thermal nobody checked is measured like any polish; when its colors then come too close, it is back under "To label", as after any detection run.

**3. The Backfills tab** has both lines' new job: 19 jobs. Both lines had raised the test's count from 17 to 18, which merges without a conflict and is wrong.

**4. Expo.** `dev`'s versions. The lockfile merged by itself, `npm ci` accepts it, and it differs from `dev`'s in one line that this line had before.

**5. CI.** `ci.yml` is this line's, unchanged. `npm run test:e2e --workspace=apps/web` now runs two Playwright projects, `app` and `gate` (the screens before the app, on a `next dev` of its own), and the five runners need no change for it. `tests/site-email.e2e.test.cjs` and `tests/hex-remeasure.e2e.test.cjs` run with the API suites. Deploy workflow and Terraform: `dev`'s, plus the one line this line had (`BARCODE_PROMOTION_MIN_USERS`).

**6. Docs.** Both sides' content. `CLAUDE.md`: 19,906 characters.

## Migrations

**No new migration.** None of `dev`'s three rewrites a list or a constraint that this line extended; `20261228231500000_audit-actions-union.sql` is still the last to set the audit actions (22).

Three files now have the stamp `20261228230000000`: `add-sinful-colors-source`, `multi-color-feature` and `site-email`. node-pg-migrate orders them by the rest of the name and records each by its full name. All three run.

| Database | What happens |
|---|---|
| Empty | The chain of 127 runs up, down 18 and up again; the schema is the same after it. `docs/schema.sql` has the same tables, columns, constraints and indexes, apart from two old backup tables and the name of one check, which differed before |
| `dev-future`'s chain (124) | **Stops before it changes anything:** "Not run migration 20261228230000000_site-email is preceding already run migration 20261228230100000_shade-extra-color" |
| `dev`'s chain (112) | **Stops before it changes anything:** "Not run migration 20261226232106956_feature-flags is preceding already run migration 20261227002300000_split-brand-vendor-aliases" |

**With a `dev-future` database:** make a new one, which is the simple way. Or run `node-pg-migrate up` once with `--no-check-order`: it runs `dev`'s three files and ends with the same schema, also with `feature_flag.update`, `barcode.*` and `setting.*` rows recorded. Every later plain `npm run migrate` stops the same way, so the option is needed from then on.

**For the join into `dev`, new since the second merge:**

- **All 15 files of this line now sort before a migration that `dev` has run** (`20261229050000000_ask-existing-accounts-about-email`), the storage places included, not only the first nine. Each needs a new stamp.
- **Tried on a scratch database at `dev`'s head with one `setting.override` row:** the 15 re-stamped in their order, after `dev`'s newest. As they are, the run stops at `feature-flags` ("check constraint … is violated by some row"). With `setting.override` and `setting.reset` added to the lists of `feature-flags` and `barcode-corrections`, the normal command completes with the same schema, and a second run has nothing to do.
- The existing accounts have no email preference at the end of the chain: `dev`'s last migration removes the yes that its first one recorded.

## Verified

- The build, type check and lint; unit tests of all packages (shared 789, functions 5,462 with 2 skipped, web 1,607, mobile 624, devtools 164 with 1 skipped); the API suites, 369 passed and one skipped as before, on a database built from the merged chain, with CI's placeholder AI settings, `AI_REPLAY_MODE=replay`, no Resend key and no background functions.
- The whole browser suite, both projects, on the static export: 952 passed, 8 skipped, none failed.
- The mobile export for iOS and Android.
- By script at 375 × 812 and 1280 × 800, with the pictures looked at in part: the account page with email and `storagePlaces` on (both texts), My Collection in select mode, the Settings, Features and Backfills tabs (19 jobs, the new one among them), one polish page. No failed request, no sideways scroll.

**Not verified:** an email that is really sent, the re-measure job on real photos, a real sign-in or phone, an iOS build, anything in Azure.
