# Data-loss fixes from `dev-future` (#1071)

- ✅ Archive Undo, the ♡ switched off, and old rows no longer lose bottles, ownership or a polish's details (2026-12-28). The behaviour of #1047 (`dev-future`), ported by hand to `dev`. No migration.

## Reproduced on `dev` first

In a browser at 375 × 812, on the untouched build and a database of its own; the row was read back after each step.

| Case | Before | Now |
|---|---|---|
| **B1** list, owned 3 bottles: ⋯ Archived, Undo (also after "Gave away") | owned, 1 | owned, 3, no archive event left |
| **B1** edit form saved with 0, Undo on the polish's page | owned, 1 | owned, 3 |
| **B3** archived, with notes, rating, tags, size: ♡ on, ♡ off (heart or ⋯ menu, also after Rebuy) | row deleted, no question | archived, everything on it |
| **B3** archived, nothing written on it: ♡ on, ♡ off | row deleted, the archive record with it | archived |
| **B3** owned 3 or Destash 2, ⋯ Wishlist, ♡ off | row deleted, no question | owned 3 / Destash 2 again, and the page says so |
| **B3** wishlist polish with notes and a rating, ♡ off | row deleted, no question | asks, naming what would go |
| **B2** list, polish added elsewhere with 3 bottles: ♡ / Add on the old row | wishlist / owned, 1 | nothing written, "is already in your collection" |
| **B2** list, wishlist polish bought elsewhere (3): ♡ off / Add on the old row | **row deleted** / owned, 1 | nothing written, and said |
| **B2** list, shows 1, there are 5: + / − / ⋯ Destash | 2 / archived, 0 / Destash 1 | 6 / 4 / Destash 5 |
| **B2** polish's page: Add / Wishlist / Rebuy after a change elsewhere | owned, 1 / wishlist / wishlist | nothing written, and said |
| **B2** Color Search: Add / + on an old row | owned, 1 / 2 | nothing written / 6 |

Not on `dev`: an Undo of Destash (neither a move to Destash nor archiving from it offers one). "Remove" on the polish's page asked already.

## What was ported

- **Undo of an archive** restores what the archive's `inventory_event` recorded (`previousQuantity` is new in its payload), on the server, so an old page's Undo is right too.
- **The ♡ off** is `DELETE` with `offWishlist: true`; a move to the wishlist records where the polish was (`wishlisted` event). A plain `DELETE` of a row with details is refused (409 `polish_has_details`) unless `confirmed`.
- **The question is about what is there:** an emptied note is no note; a nail photo added, replaced or removed moves the polish's `updated_at` (from #1053), and the web sends a yes only with the polish as it was when it asked.
- **The Expo app's "Remove from wishlist"** sends `offWishlist`, says where the polish went, and asks with the answer's `details` (`apps/mobile/src/lib/off-wishlist.ts`, with the app's first screen tests, `apps/mobile/tests`). **Testers on an older build** send a plain `DELETE` and see the API's refusal as it is until they update, for a polish with something on it or one that was somewhere before. That is why the message has to be true, and has two forms.
- **Rapid Add's old `finalize`** drops the cached page of the polish it saved, so with Redis on the next tap does not start from a copy of up to 90 s.
- **Old rows:** `changeFreshPolish` (`apps/web/src/lib/fresh-row.ts`) and the API's `expected` (409 `polish_changed`), on `/polishes`, the polish's page and Color Search, and in Photo Match, whose ♡ off needed the new `DELETE` anyway.

The rules: `docs/agents/inventory-and-wear.md` ("Writes that lose nothing").

## Left out, on purpose

- **"Out of the wishlist or the archive is one bottle"** (`keptIsNoCount`, `quantityTyped`): B1 does not need it. On `dev` an archived polish that is owned again without Undo still keeps its old count.
- **Rapid Add, reproduced on `dev`:** I1, "Add to collection" resets a count raised since the check (3 became 1); I2, "I didn't buy another" tried again after a lost answer overwrites a count set meanwhile (5 became 1). Both need a second tab or device, I2 a lost answer too, and their fix is the named saves (`saveId`).
- **The Expo app's yes** carries no `expected`: a nail photo added on another device while its question is open goes unnamed.
- **The edit form** still sends the status and the count it shows when the user changed either. Same on `dev-future`.
- **Looks** (hidden for the beta) wishlists from its own list; the ♡ off brings such a polish back.
- `undoAdd`, `retryDeadlocks`, `polish-changes.ts`, the user's color source and its migration, the page order: nothing here needs them.

## Limits

- **Moved to the wishlist before this was deployed,** from owned or Destash: there is no event, so nobody knows where it was. Bare, the ♡ off still deletes it, as before; with details the app asks and then deletes it. An archived one has its archive event and goes back.
- **"Added via Rapid Add capture"** is written into the notes by the old `finalize`, so a row with only that is asked about, though the user wrote nothing.

## The merge back into `dev-future`

`dev-future` has all of this and more, so **its side wins** in every file below, except for these, which it needs too. **This side wins for those lines:**

- **What counts as a detail:** `hasText` in `SELECT_ROW_CONTENTS_SQL` (`packages/functions/src/lib/inventory-guard.ts`). There, an emptied note still counts as notes.
- **The second refusal text:** `PolishHasDetailsError(details, wasSomewhere)`, same file.
- **A failed change of the user's own:** `EarlierChangeFailedError`, `failedFrom` and `notWrittenMessage` in `apps/web/src/lib/fresh-row.ts`, with their tests; the pages call `notWrittenMessage(err)` instead of `changedElsewhereMessage(err.current)`. `untouchedSince` replaces its `untouched` where the user was asked first.
- **The caches after `finalize`:** `savedShadeIds` in `functions/capture.ts`, if its `invalidatePolishCachesForUser` still gets no shade.
- **A plain `DELETE`** (no `offWishlist`, no `confirmed`) of a wishlist polish that was somewhere before, but holds nothing else, is refused here and deletes the row there. It is `wasSomewhere` in `planRemoval` (`packages/functions/src/lib/inventory-guard.ts`), the comment on `PolishHasDetailsResponse`, the tests of `tests/inventory-writes.e2e.test.cjs` after "a delete takes the user's details", and cases of `e2e/writes.spec.ts` (Color Search, "Remove last bottle", "the ♡ off never deletes a polish that was bought elsewhere", "a yes is about what was asked", "Remove on the polish's page", an emptied note) that are worth keeping.
- **Conflicts, take `dev-future`:** `apps/web/src/app/(app)/polishes/{page,search/page,match/page,detail/polish-detail-client}.tsx`, `components/archived-toast.tsx`, `lib/{api,collection-actions,fresh-row,fresh-row.test,inventory-status.test}.ts`, `packages/functions/src/functions/polishes.ts`, `packages/functions/{README.md,package.json}`, `tests/{access-control,inventory-status,nail-photos}.unit.test.cjs`, `packages/shared/README.md`, `packages/shared/src/types/polish.ts`, `apps/web/README.md`.
- **The Expo app, take `dev-future`:** its `off-wishlist.ts`, `polishes/[id].tsx`, `client.ts` and `tests/{setup,render}` are the fuller versions; `tests/off-wishlist.test.tsx` is covered by its `writes.test.tsx`.
- **No conflict, but look:** `docs/agents/inventory-and-wear.md` ends up with "Writes that lose nothing" twice: drop this one.
- **The same file on both sides:** `lib/removal-question.ts` and its test, `components/removal-question-dialog.tsx`, `(app)/layout.tsx`, `lib/inventory-status.ts`, `packages/functions/src/lib/inventory.ts`, `packages/shared/src/types/inventory.ts`.

## Not verified

A real phone, Safari, a real sign-in, anything deployed.
