- ✅ Every page says where a polish went, with an exact Undo; the archive message after an edit is back; the Expo app's status buttons have an Undo (#1142, 2026-12-29, `dev-future`; no migration, no server change)

Three places that #1133 left out.

## The other web pages

| Where | Before | Now |
|---|---|---|
| Photo Match, ⋯ and ♡ | Destash silent, no Undo for the wishlist or the ♡ off | as on My Collection |
| Gap Map, ⋯ and ♡ | Destash and Archived silent, no Undo for the wishlist or the ♡ off | the same |
| Color Search, Add | silent; the wishlist instead without Undo | the same |
| Looks and Trending, What to add | wishlist without Undo | the same, and the button is Wishlist again |
| The polish's page: Rebuy, Add to collection, Wishlist | no Undo | the same |

All of them use `changeWithUndo` (`lib/fresh-row.ts`) and `showStatusToast`; `added-toast.ts` is gone. The dashboard, similar polishes, saved looks and the shared pages have no control that changes a status. The polish's Remove asks first and has no Undo, as before. Rapid Add has its own.

**With the keyboard over a dialog:** What to add is a dialog, and its focus trap took the focus back from the message, so Undo could not be reached. `ui/sonner.tsx` and `ui/dialog.tsx` leave a focus on a message alone now, for every dialog.

## The archive message after an edit

**Cause.** An owned polish's page opens from its saved copy at once. After an edit that archived it the copy still said "owned", and the page used its one "just archived" flag up on that, before the API had answered. Without an earlier visit there is no copy, so the message came.

**Fix.** The page waits for the API's answer. The form also says where the polish was (`lib/just-archived.ts`, not in the address): Destash → Archived in the form showed nothing before, and shows the reason that the API recorded for it.

## The Expo app

The polish screen's line ("Marked for destash, 3 bottles.") has an Undo beside it, by the shared rule and through `changePolish`. That got a plan `remove`, a plain delete that is never `confirmed`, for a polish that was on no list. The shared `writeFromWhatIsThere` also gives the polish that a write was made from (`before`).

## Also

- **No Undo that brings back less than there was:** a yes to deleting notes and photos whose answer was lost, and that the next tap finds done, offered an Undo. The write remembers the yes now; My Collection gets it through the message.
- **What to add** goes by the polish as it was last seen, not as the look was loaded, so an Undo leaves a button that works. One that is owned by now says "Owned" and does nothing.

## Follow-ups

- No answer of the API says which reason an archive has. When the polish was moved to Destash on another device while the edit form was open, its message shows "Used up" as chosen, though the API recorded "Gave away"; the Undo is exact.

- On My Collection the add guard's "Wishlist instead" after + still says "Added to wishlist" without an Undo, in `polishes/page.tsx`; another lane was in that file. It is not reachable from the row's buttons today.
- The Expo app's rows (Search, Photo Match, gaps, Looks) have no Undo; `changeStatus` gives them the `move` it needs.
- After any edit the polish's page shows its saved copy, from before the edit, until the API answers.

**Not checked:** a phone or a simulator for the Expo app, which rests on rendered-screen tests; Safari, Firefox and a screen reader for the web.

**Tests:** `apps/web/e2e/status-undo.spec.ts`, `gaps.spec.ts`, `color-search.spec.ts`, `looks.spec.ts`; `apps/web/src/lib/fresh-row.test.ts`; `apps/mobile/tests/writes.test.tsx`, `src/lib/polish-write.test.ts`; `apps/web/e2e/dialog-focus.spec.ts` (Escape with a message focused); `packages/shared/src/inventory/polish-write.test.ts`.
