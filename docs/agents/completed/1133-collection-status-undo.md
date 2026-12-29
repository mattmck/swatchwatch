- ✅ A change of status says where the polish went, with an exact Undo; and select mode no longer loses a tap on another tab (#1133, 2026-12-29, `dev-future`; no migration)

Two findings of the fifth audit of `dev-future`, both on `/polishes`.

## The ⋯ menu moved a polish without a word

⋯ → Wishlist or Destash took a polish out of My Collection with no message and no Undo. After Wishlist, Owned again is one bottle without a place. That is decided and stays; the user could not see it.

- Every change of status from a row (the ⋯ menu, the ♡, Add) now says where the polish went: "Moved to your wishlist", "Moved to Destash", "Moved to your collection", "Added to …" for one that was on no list. Archived keeps its own message with the reason, now also for a Destash polish.
- **Undo** puts back the status, the bottles and the place, and says so ("Back in your collection, 3 bottles"). When anything about the polish was changed since, here or on another device, it changes nothing and says that. This holds for the Undo of an archive too, which used to look at the status only and wrote an older count over a newer one. The reason picked in its own message does not count as a change.
- There is one message with an Undo per polish: the newer one takes the older away, also after the − on the last bottle.
- "Added to your collection" in Photo Match and on the Gap Map has an Undo for a polish that was archived too. It had none, because archiving it again would have recorded another reason; the server keeps the reason now.
- The rule and the words are in `packages/shared/src/inventory/status-undo.ts`; the rules in `docs/agents/inventory-and-wear.md` (Undo of a change of status).
- **On the server** almost all of it was there: the ♡ off, `undoArchive`, `undoAdd` and `expected`. One thing was not: a polish put back in the archive got a second archive reason. `undoAdd: true` with `status: "archived"` now keeps the reason there was.

## A tap on another tab was lost

My Collection → Select → tick one → search (or choose a color, sort, go to page 2) → Wishlist: the mode ended, but the page stayed on My Collection.

**Cause.** Select mode adds a step to the history. The search writes its address to that step, and the page's own entry below it keeps the older one. When the mode ends the step is taken back. The router heard of that first, read the older address and drew the page for it at once; the page took that for a navigation and set its lists from it, over the tab just chosen. Only then did `lib/back-step.ts` correct the address.

**Fix.** `back-step.ts` corrects the address before the router reads it. For an event on `window`, listeners run in the order they were added, so its listener is added when the file is read, and `components/back-steps-first.tsx` in the root layout makes that happen before the router starts. Every dialog gains from it: a page whose address changed under an open dialog is no longer drawn for the older one in between. Nothing else about Back changed.

## With it

The Collection column of the desktop list shows `shownCollection(polish)`, so no "all-products" (left over from #1132).

## Follow-ups

- **Photo Match's row menu** is the same ⋯ menu: Destash is silent there, and "Added to wishlist" has no Undo. Another lane was in those files. `showStatusToast` fits as it is.
- **The Expo app's status buttons:** it changes a status with buttons on the polish's own screen, which stays open and says where the polish is ("On your wishlist."). It has no Undo. The shared rule can be used, but the app's write path (`polish-write.ts`) has no plain removal yet, for a polish that was on no list.
- An archived polish that is taken out and put back by Undo no longer carries the place it had before the archive. No list shows it, and the archive's own Undo from before is refused by then.

**Not checked:** a real phone, Safari, Firefox, a screen reader.

**Tests:** `packages/shared/src/inventory/status-undo.test.ts`; `packages/functions/tests/inventory-writes.e2e.test.cjs` (two users); `apps/web/src/lib/back-step.test.ts`; `apps/web/e2e/status-undo.spec.ts` and `storage-places.spec.ts` ("while selecting, then …").
