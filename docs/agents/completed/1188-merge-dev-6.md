# `dev` merged into `dev-future`, the sixth time

- ✅ Merge of `origin/dev` up to `4d634077` into `dev-future` (#1188, 2026-12-31). 6 commits: copying polishes and colors between production and dev (#1178), beta invites by email (#1180, #1183), OPI colors measured from the photo and F.U.N gels kept out (#1184), measured colors kept out of the re-measure backfill (#1187), a test date (#1186). 12 files conflicted. The merge before this one: `1166-merge-dev-4.md` (the fifth, #1176, has its record in `docs/dev-future-plan.md`).

## Conflicts

- **`packages/functions/src/lib/hex-reread.ts`:** both lines changed the same query. It now has `dev`'s rule (a stand-in picture, or a color another model read) and this line's (not a thermal whose check counts). `dev`'s result field `cleared` and this line's `transaction` are both there.
- **`packages/functions/src/lib/hex-remeasure.ts`:** a comment only; both sentences kept. `dev`'s rule (colors measured from the backdrop are skipped) and this line's thermal guard merged by themselves.
- **`packages/functions/tests/hex-reread.unit.test.cjs`:** this line's mock with a transaction; it now also records `dev`'s clearing statement, which runs in one.
- **`packages/functions/package.json`:** `test:e2e` runs this line's suites and `dev`'s `invitations.e2e.test.cjs`.
- **Admin page (`page.tsx`, `admin-tabs.ts`):** the tabs of both lines; Invites comes after Sources, before Barcodes, Features and Trends.
- **`backfills-tab.tsx`:** the re-read job's text names both the checked thermals and the stand-in pictures.
- **`apps/web/e2e/admin-backfills.spec.ts`:** 97 numbers (this line had 96, `dev` added one: Cleared).
- **`apps/web/e2e/mock-account.ts`:** the state has both `invited` and `unanswered`.
- **Docs** (`hexes-and-images.md`, `web-routes.md`, `packages/functions/README.md`): this line's text with `dev`'s additions.

## What merged without a conflict, or with one, and was wrong

**1. Removing a stand-in picture's color undid an admin's check of a thermal.** `dev`'s re-read job now removes the color of polishes that share a store's stand-in picture, in a new statement with no guard. On this line a thermal without a `vendor_hex` shows its detected color as the first of its two; without it the check stops counting (#1070). The statement now runs under the shade's lock, taken in a statement of its own, and leaves out a thermal whose check counts (#1149), like the write of a new color beside it.

**2. The color copy job did the same.** `POST /api/polishes-admin/hex-copy` (#1178, `lib/hex-copy.ts`) writes `detected_hex` from another environment and knew nothing of second colors. It now counts a checked thermal as unchanged, locks the shades it will write, and looks at the check again in the write. `applyHexCopy` takes the transaction as a fourth argument; the handler passes the pool's.

Both are the third and fourth time a new writer of `detected_hex` on `dev` needed this guard (#1151, #1166). Any later one will too, until the lines are joined.

## Looked at, and fine

- **Beta invites.** `openSignUp` (`OPEN_SIGN_UP_ENABLED`) is an environment flag, not a `feature_flag` row and not on the Settings tab, as on `dev`. The migration `beta-invitations` adds no audit action, so `audit-actions-union` is still the last word on the 22.
- **OPI colors measured from the photo** go through `snapDetectionToImage`, as before; ingestion's own rules for a `vendor_hex` and for checked colors are unchanged.
- **Copying listings** (`lib/listing-transfer.ts`): the handler writes nothing and queues an import. That job reads the saved list in place of the store, with the bulk defaults (no overwrite), and marks listings the list lacks as no longer listed, as an import does.
- **CI** is this line's. **Terraform and the deploy workflow** gained `dev`'s `OPEN_SIGN_UP_ENABLED` and nothing else.

## Migrations

`dev` added two: `20261230033000000_dnd-gel-alias` and `20261230040000000_beta-invitations`. The chain has 129 files. All 15 of this line's files still sort before a migration `dev` has run; `dev`'s newest is now `20261230040000000`.

## Verified

- A fresh database runs all 129 migrations with the normal command.
- `tests/hex-remeasure.e2e.test.cjs` against that database: 21 of 21. Its four new cases (two for the stand-in removal, two for the copy, each with a check saved after the rows were read) fail with the guards taken out and pass with them.
- Functions unit tests: 5,515 pass. Typecheck of every workspace.
- CI on the PR.

## Not verified

- The Invites tab and the `/join` page by eye on this line; their specs are `dev`'s and run in CI.
- A real run of the copy or of the re-read (both need a second environment or a paid model).
- (After the review, in #1190: `applyHexCopy` needs its transaction, unit tests assert that each new writer locks before it writes, and the stand-in cases no longer assume that no other suite's polish lies between theirs.)
- Two connections for the two new writers: the tests save the check between the read and the write on one connection, which shows the write looks again, not that it waits for the lock.
