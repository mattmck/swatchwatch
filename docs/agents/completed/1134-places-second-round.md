- ✅ Storage places, second round (#1134, 2026-12-29, `dev-future`; feature `storagePlaces`, still **off**; no migration)

What the fifth audit of `dev-future` found about storage places and select mode, beyond what #1133 fixed. The rules are in `docs/agents/inventory-and-wear.md` (Storage places), the pages in `docs/agents/web-routes.md`.

- **"Pick for me" picks from what the list shows** and says so: "From Bin 1", "From your search", "From your whole collection". With nothing to pick there it says that and offers the whole collection. This holds with places off too (a search, a color, a finish).
- **A way to the Places page:** the sidebar, the phone's "More" sheet, and the ⋯ menu of `/polishes`.
- **"Select all 140"** once the page is ticked, over all pages of what the filters find. More than 250: "This list has 1,412, and 250 is the most at once", with "Select the first 250".
- **"Putting these in" is on top of the camera from the start** for a user who has a place. For one who has none it stays below it, and comes up with the first one.
- **Many places:** "Sort by name" (with an Undo) and "Move to top" on the Places page; in the picker a search field above eight places, and the place used last first.
- **Smaller:** All is marked for a place opened from the Places page; a place that is gone says so and lists nothing; the Owned badge can be read on a ticked row (it was 4.32 to 1); the name field counts near its limit of 40; deleting the account names the places.

## Decided while building

- **One route, `GET /api/polishes/ids`,** for both the pick and the ticks. The function of the list answers it, so the two cannot find different polishes; a unit test compares the SQL of both for every filter.
- **Only the pick is from the list.** What is rare, and what goes with it ("Pair it"), is still about the whole collection: among only reds no red has an accent. A pile keeps both to itself (#1130).
- **Wishlist and Destash** have nothing to pick, and the dialog says that before it offers the whole collection.
- **"Select the first 250"** ticks exactly those, also when a later page was ticked first. "Select all 140" adds to what is ticked; when that does not fit, it ticks nothing more, says how many would, and offers "Select only these".
- **Whatever is done while "Select all" is asking calls it off,** so an open "Move to…" moves what its title says.
- **"All" for a place** is all of that place, owned and Destash, which is what the address asks for either way.
- **A place that is gone is not dropped from the address any more.** Showing everything instead looked like the bin's content.
- **The first place made on Rapid Add** is made in a dialog of the line that then moves, so the line waits until the dialog has closed.

## Checked again and left alone

- **Polishes in the bar while selecting with a search:** the ticks stay, the first Back ends select mode (and says so), the second goes back to the search. That is the rule of select mode, not a lost tap.
- **"Why: Untried." beside an "Untried" badge** in Pick for me: the sentence is for a screen reader, which does not hear the badges.

## Not in it

Shift-click for a range, the import's "Place" column and its warnings, the search that knows places and finishes (audit items 10, 11 and 14), and the Expo app: the rules are in `packages/shared` for it.

**Not checked:** a real phone, Safari, a screen reader, a collection of hundreds of real bottles.

**Tests:** `packages/shared/src/storage-places.test.ts`, `selection.test.ts`, `pick/pick-for-me.test.ts`; `packages/functions/tests/polish-ids.unit.test.cjs`, `storage-places.e2e.test.cjs` (two users); `apps/web/src/lib/polish-list-url.test.ts`, `app-nav.test.ts`, `last-used-place.test.ts`; `apps/web/e2e/places-second-round.spec.ts` and `rapid-add-places.spec.ts`.
