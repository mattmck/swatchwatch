- ✅ Storage places, "which bin is it in?" (#1117, 2026-12-28, `dev-future`; migrations 20261229012000000_storage-places, 20261229012100000_storage-places-feature; feature `storagePlaces`, **off**)

Someone with hundreds of bottles in bins can say where each one lives, and see it wherever the polish shows up. The rules are in `docs/agents/inventory-and-wear.md` (Storage places); the design, and where this differs from it, is `docs/designs/bins-and-storage.md`. The pile ("these eight, now show me looks") came after it: `1130-looks-from-a-pile.md`.

**With the feature on:**

- A polish's page says "Lives in: Bin 3" with Change. The list has the user's places in their order, "No place" and "New place"; one tap is the whole answer, and the message has Undo.
- The place is in small text on My Collection, look steps, Pick for me and Photo Match, only for a polish the user has.
- `/polishes` has a Place filter, and **Select**: tick polishes, or all on the page, then "Move to…". Up to 250 at once, over several pages.
- `/polishes/places` orders, renames and deletes. Delete says how many polishes lose their place; its Undo brings back the place, its position and the polishes nobody has put away since.
- Rapid Add has "Putting these in: Bin 3", kept while the tab is open. New bottles go there. A polish that is owned already is moved by one tap on "Put it in Bin 3", never by the scan.
- In the Expo app: the line with Change and Undo, the filter, and the place on rows. Seen only as rendered screens in tests.

**With it off** nothing of it shows and nothing is asked for; the API still answers a signed-in user for their own places, like that of every other feature.

## Decided while building

- **A place goes in with the insert** in inventory mode, so its undo still removes exactly what it added. Undo of a save that took a polish out of the archive puts back the place it had there.
- **The last choice of a place wins.** A move needs no condition; an Undo does, and leaves alone what was moved again.
- **A place that is deleted during a run does not cost a bottle:** the save is sent again without one, under the same name, and the page says so.
- **Nothing ticked is lost without a word.** While selecting, a whole card is the box, so a tap beside it opens nothing. Back, Escape or another tab end the mode with an Undo, and a selection is still there after another page or a reload.
- **The numbers of a place** are of everything there, so a list of only owned or only Destash polishes says how many more are on the other one.
- **The phone's bottom bar:** the select bar sticks above it, and toasts go to the top meanwhile, because at the end of a list they lay over the bar.

## For the owner

- The privacy page does not mention places yet. Proposed, in the list of what is stored: "The names of the places where you keep your polishes, and which polish is where." The feature should not go to other people before that is there.
- To try it: `/admin?tab=features`, "Storage places", for admins or for named people first.

**Not checked:** a real phone, Safari, a screen reader, the Expo app on a device, a real bin.

**Tests:** `packages/shared/src/storage-places.test.ts`, `selection.test.ts`; `packages/functions/tests/storage-places.e2e.test.cjs` (two users, on a live host) and `capture-auto-add.e2e.test.cjs`, `access-control` and `capture-review-save` unit tests; `apps/web/e2e/storage-places.spec.ts` and `rapid-add-places.spec.ts`; `apps/mobile/tests/places.test.tsx`.
