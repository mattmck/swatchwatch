# Bins and storage: design for a decision

Status: **both are built on `dev-future`: places (#1117, 2026-12-28, behind the feature `storagePlaces`, off) and the
pile (#1130, 2026-12-29, with the feature `looks`).** The owner chose places first, with the recommended answer to every
other question. What was built and where it differs from this text is in the "Built" sections at the end; everything before it is the design as it
was decided on (2026-12-27, issue #1026).

**In one line:** build two small things that share one "select polishes" mode: a place per polish
("Bin 3"), and a pile ("these eight, now show me looks"). Ship the pile first.

## Problem and who has it

The key user keeps her polishes in bins and display boxes. She picks a mani by pulling a pile of bottles
and choosing from it. The app helps with neither half:

- **Where is it?** The app says she owns "High Dive". It does not say which bin.
- **What goes with what I pulled out?** Looks works from the whole collection, or around one polish. It
  cannot work from exactly the bottles on the table.

Anyone with more bottles than fit on one shelf has the first problem. The second is about how people
choose, whatever the size of the collection.

**What was already written.** One line in each of: `docs/plan-2026-11-10-rapid-add-and-catalog.md`
("Parked": bins and display boxes; pile), `docs/mvp-launch-plan.md` (task L4: storage location as a possible
experiment, "owner decides"), `docs/ship-plan-2026-11-25.md` ("Parked") and `docs/dev-future-plan.md`. A
paragraph on the pile in `docs/agents/completed/1015-looks-pass3.md`. The second audit ranks the pile
first and "Where is it?" fourth among its ideas, and says two other apps list storage places in their
store pages. No earlier design exists.

## What exists today

| Piece | Where | What it means here |
|---|---|---|
| A place for a bottle | — | **None.** `user_inventory_item` has no such column, and no code mentions one |
| One row per polish, not per bottle | `uq_user_inventory_shade` on `(user_id, shade_id)`, with `quantity` | Two bottles of one shade are one row. They cannot be in two bins without a new table. In the local collection, 1 of 23 owned rows has two bottles |
| Tags | `user_inventory_item.tags`, `GET /api/polishes?tags=` | Free text, typed in the edit form, shown on the polish page. **No screen filters by tag** |
| Notes | `user_inventory_item.notes` | Free text, not searchable by place |
| Selecting several polishes | — | **None** on web or mobile lists |
| Looks around one polish | `/polishes/looks?with=<id>`, `recommendLooks({ include })` | One id only (`parseLooksState` in `apps/web/src/lib/looks-url.ts`) |
| Looks from a short list | `recommendLooks({ polishes, vibe: { ownedOnly: true } })` | Works today with any list. No page passes it one |
| Pick for me | `apps/web/src/lib/pick-for-me.ts` | Picks from any list it is given. The dashboard gives it the whole collection |
| Going through a bin | Inventory mode, `POST /api/capture/{id}/auto-add` | Adds polishes that are not on the list. It never touches one she already owns |
| Merges | `mergeShadeInto` reads the table's columns at run time; `functions/admin-users.ts` lists them by hand | A new column is handled by the first and must be added to the second |

**How well do looks work from a pile?** Measured on 2026-12-27 with today's `recommendLooks`, unchanged:
600 random piles per size from 4,348 catalog polishes with a measured color, default vibe, owned only.

| Bottles in the pile | No look | One | Two | Three | A look that uses 2 or more of them |
|---|---|---|---|---|---|
| 3 | 27% | 63% | 11% | 0% | 51% |
| 5 | 8% | 55% | 35% | 3% | 83% |
| 8 | 1% | 24% | 54% | 21% | 99% |
| 10 | 0% | 12% | 45% | 43% | 100% |
| 15 | 0% | 1% | 13% | 87% | 100% |

So eight or more bottles work with no change to the rules. Below that the page needs another answer. A
real pile is chosen by hand, so it probably has more in common than a random one; that was not tested.

## Options

### Option A: use tags as places (small)

- **Phone, 375 px:** a tag filter on My Collection, and tags as chips under the name.
- **Desktop:** the same filter in the filter row.
- **Data and API:** none. `?tags=` exists.
- **Rules kept:** all. **Expo:** the same filter. **Migration, backfill:** none.
- **Could go wrong:** moving a bottle means deleting one tag and typing another. Two spellings are two
  places. Renaming a bin means editing every polish. Bins have no order. When two rows are merged their
  tags are joined, so a bottle ends up in two bins. A tag "gift" and a tag "Bin 3" look the same.
- **Main pieces:** a tag filter and a tag list on web and mobile.

### Option B: a place per polish, and a pile (medium, recommended)

**Places**

- **Phone, 375 px:**
  - The polish page has a line "Lives in: Bin 3" with Change. Change opens a sheet with her places in
    her order, "No place" and "New place".
  - My Collection has a Place filter, and each card shows the place in small text.
  - A Places page lists each place with its number of polishes, up and down buttons to reorder (44 px),
    rename and delete. It is reached from the Place filter, not from the bottom bar, which is full.
  - "Select" on My Collection turns cards into checkboxes with a bar at the bottom: "8 selected: Move
    to… / Start a pile".
  - Rapid Add has one line, "Putting these in: Bin 3", kept while she goes through the bin.
- **Desktop:** the same, with a Place column in the table and checkboxes in its first column.
- **"Where is it?"** is answered where the question comes up: on the polish page, on a list row, on each
  step of a look, in Pick for me, in Photo Match, and on Rapid Add's "You own this" card.

**The pile**

- **Phone, 375 px:** "Start a pile" opens Looks with a strip of the chosen bottles at the top, a way to
  remove one or add more, and the looks made from only those. With few bottles it shows "These two
  contrast best" instead of an empty page. "Just pick one" draws from the pile.
- **Desktop:** the same strip above the looks.
- The pile lives in the page address: `/polishes/looks?pile=12,48,51`. It survives a trip to a polish
  page and back. It is not stored on the server.

**Data model**

```sql
CREATE TABLE storage_place (
  storage_place_id BIGSERIAL PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  name       TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
  position   INT NOT NULL DEFAULT 0,          -- her order; ties by name
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_storage_place_name ON storage_place (user_id, lower(btrim(name)));

ALTER TABLE user_inventory_item
  ADD COLUMN storage_place_id BIGINT REFERENCES storage_place(storage_place_id) ON DELETE SET NULL;
CREATE INDEX idx_user_inventory_place ON user_inventory_item (user_id, storage_place_id)
  WHERE storage_place_id IS NOT NULL;
```

The simple foreign key does not stop a row from pointing at another user's place. Every write must
therefore look the place up with `user_id = $caller` in the same statement, and a two-user test must
prove it. At most 100 places per user.

**API** (all `withAuth`, all SQL scoped by `user_id`)

| Route | Does |
|---|---|
| `GET /api/storage-places` | Her places in order, each with its number of polishes, and the number with no place |
| `POST`, `PATCH /{id}`, `DELETE /{id}` | Create, rename, delete. Deleting leaves the polishes with no place and says how many |
| `PUT /api/storage-places/order` | The ids in the new order |
| `PUT /api/storage-places/assign` | `{ shadeIds, storagePlaceId or null }`, at most 250. Answers how many moved |
| `GET /api/polishes?place=<id>` or `place=none` | The filter; also part of the list cache key |
| `POST`/`PUT /api/polishes`, `auto-add` | An optional `storagePlaceId` |

**Rules it must keep**

- Owned is only `status = 'owned'`. A place never says a polish is owned.
- Every write calls `invalidatePolishCachesForUser()`. Renaming and deleting a place too, because list
  rows carry its name.
- Inventory mode's exact undo compares `updated_at` with the value the add left, and refuses to delete a
  row that carries something of the user's own (`ROW_UNTOUCHED_SQL`, `capture-review-save.ts`). So the
  place goes in **with the insert**, not in a second update. A place moved later by hand counts as the
  user's own change.
- Inventory mode never changes a polish she already has. Slice 1 keeps that.
- The pile only narrows the list given to `recommendLooks`. The catalog is still ranked by the API.

**What happens when**

| Event | The place |
|---|---|
| Archived (used up or given away) | Kept in the row but not shown, counted or filtered. Undo brings it back. This is a read rule, `status IN ('owned', 'destash')`, so no write path has to clear it |
| Destash | Still shown: she still has the bottle |
| Wishlist | None shown |
| Moved from wishlist to owned | None, unless Rapid Add's current place is set |
| Two shades merged | The kept row's place, or the other's when it has none. Today's combine rule does this for a new column by itself |
| Two accounts merged by an admin | The other account's places move over. A place with the same name joins the existing one. For a polish on both accounts the kept account's place wins. Needs code in `admin-users.ts` |
| Account deleted | The places go too: an explicit delete in `lib/account-deletion.ts`, like the other tables |

**Privacy.** A place name is her own words ("Mum's bathroom").

- Never on the shared wishlist or a shared look. Both answers are fixed lists of fields, so it stays out
  unless someone adds it; a test should pin that.
- Never in telemetry, logs or error messages. Events carry counts only. Never sent to a model.
- In her own export, as a last column "Place", ignored on import for now.
- The privacy page lists what is stored, so it needs the words "where you keep your polishes". That
  text is the owner's to approve.

**Expo:** the polish page line, the filter and the pile use the same API and the same shared code. Phone
caches already clear at sign-out; places must be in the same list. Reordering can wait there.

**Migration and backfill:** one migration, plus a `storagePlaces` feature row, off. No backfill. Offer
no guess from tags.

**Could go wrong:** she never fills in places, because putting 200 bottles in bins by tapping is work.
That is why the bin run with "Putting these in" matters more than the edit form. Places also go stale
when bottles move; a wrong place is worse than none. Keep "Move" one tap from every place that shows it.

**Main pieces:** the select mode; the pile in Looks; the migration and routes; the places page; the
filter; Rapid Add's line; the merge and delete code; two-user tests.

### Option C: a row per bottle (large)

`inventory_bottle` with its own place, size, purchase date and price.

- **Phone and desktop:** "2 bottles: Bin 3 and In my bag", each with its own details.
- **Data, API:** a new table under `user_inventory_item`; quantity becomes a count of rows. It touches
  every one of the 33 source files in the API that use `user_inventory_item`, the exact undo, both merges, spend stats,
  import and export.
- **Rules, Expo:** all of the above, again.
- **Migration and backfill:** one row per counted bottle for every user.
- **Could go wrong:** much of Rapid Add's careful counting would have to be proved again.
- It is the right model only if many people own two of the same shade in two places.

## Recommendation

**Option B, in two slices.**

**Slice 1: the pile (small to medium, no migration).**
The select mode on My Collection, `?pile=` on Looks for 2 to 12 polishes, the strip, the "contrast best"
pair for small piles, and "Just pick one". It is her actual way of choosing, most of it exists, and the
select mode is needed for places anyway.

What Looks lacks for it, exactly:

1. A list in the address, checked like `with=`; ids she does not own are dropped with a sentence.
2. Passing only those polishes, with "Owned only" on and no catalog fill, unless she asks for more.
3. An answer below eight bottles: the best contrasting pair, by the contrast the accent rule already uses
   (`ACCENT_MIN_CONTRAST`). Do not loosen the base limit for everyone.
4. A sentence when a bottle is in no look ("Sunday Best is not in these. Try it on its own").

**Slice 2: places (medium).**
The table, assigning from the polish page and in bulk, "Putting these in" for new bottles in Rapid Add,
the filter, and the place shown on the polish page, list rows, look steps and "You own this".

**Leave out:** building a pile with the camera (later: Rapid Add's check already recognizes a bottle, but
the page adds instead of collecting), a place per bottle, photos of bins, a map of the room, places in
the dashboard stats (the places page has the counts), import of places, kinds of place.

## Open questions for the owner

1. **Pile first, or places first?** *Recommended: the pile.* It needs no data entry before it is useful.
2. **Free names or fixed kinds (bin, drawer, box)?** *Recommended: free names with her own order.* "In
   my bag" is just another name.
3. **May one polish be in two places?** *Recommended: no, until someone asks.* The quantity stays on the
   row and the place is where she looks first.
4. **In a bin run, should scanning a bottle she already owns set its place?** *Recommended: one tap in
   slice 2 ("Put it in Bin 3"), never by itself.* It would be the quickest way to record a whole
   collection, but it changes the rule that inventory mode never touches a polish she has. Decide after
   she has done one real bin.
5. **Should a pile be remembered after the page is closed?** *Recommended: no.* The browser's Back finds
   it. Storing it means a table, and what a pile is for is tonight's mani.
6. **Privacy page wording.** *Recommended: add "where you keep your polishes" to the list of what is
   stored,* with the places slice, not the pile.

## How it would be tested

- **Shared unit tests:** the pile's address (order, duplicates, too many, bad ids); looks from a pile use
  nothing else; the best pair; the sentence for a bottle in no look.
- **Measured again:** the table above, as a script on fixed piles, so a later change to Looks shows what
  it does to small piles.
- **Live-host e2e with two users:** no reading, assigning, renaming or deleting another user's place, and
  no assigning a polish to another user's place id. Rename and delete show in the list at once.
- **Merges and deletion:** both merge paths, with a name clash; account deletion leaves no place.
- **Rapid Add:** an automatic add with a place can still be undone exactly; the existing inventory mode
  suites stay green.
- **Playwright at 375 px and desktop:** select eight, start a pile, get looks, open one, come back;
  select, move, filter by place; a keyboard can do all of it.
- **With her:** one real pile and one real bin, before slice 2 is called done.

**Not checked for this document:** anything on a real phone, how other apps do it beyond the audit's notes,
the dev or prod collections.

## Built (#1117)

"Slice 2", places, and the select mode of "Slice 1", which the pile will use: `SelectionBar` takes its actions as
children, and the selection itself is in `packages/shared/src/selection.ts`. "Start a pile" is not on the bar.

Where it differs from the text above:

- **`assign` takes the Undo as well** (`moves` with `onlyFrom`), and `POST /api/storage-places` the Undo of a delete
  (`undoDelete`): both have to be one request to be exact.
- **A move carries no `expected`.** Which place is a choice, never made from an old copy.
- **A polish that comes back from the archive without Undo has no place,** like one from the wishlist: it is a new
  bottle, as its count says. The table above only spoke of the wishlist.
- **A merge takes the other row's place only when it was shown.** Today's rule for a new column would have
  brought back the old bin of an archived row.
- **The cap of 100 is for making places.** Two merged accounts can have more, and keep them.
- **An Undo of a delete may pass that cap,** up to 200, or a merged account could not take a delete back.
- **Select mode** can also be left with Escape and the phone's Back. Ticked polishes are not asked about: they are
  given back by an Undo, and by coming back to the list.
- **A bottle that waits in inventory mode goes where the run was when it was scanned,** not where it is when the
  question is answered, which can be a bin later.
- **"Put it in Bin 3" is also on the review pass,** where inventory mode asks about a polish she owns.
- **The picker is the app's ordinary dialog,** not a sheet from the bottom: it has a text field, which a phone's
  keyboard would cover there.
- **The desktop table's Place column** needs 1280 px (1536 px for admins, who have one column more); below that the
  place is under the name, as on a phone.
- **Expo:** no ordering, renaming or deleting, no select mode, and Rapid Add there does not ask where the bottles go.

## Built (#1130)

"Slice 1", the pile: "Start a pile" on the select bar, `?pile=` on Looks, the strip, the pair, the sentences and "Just
pick one". No migration and no server change. Where it differs from the text above, or says more:

- **Select mode is there for either feature:** "Move to…" with `storagePlaces`, "Start a pile" with `looks`. No new
  feature row.
- **Ownership is checked before the cut at twelve,** so polishes that are not hers do not use up places.
- **The pair is shown when no look puts two of the pile together,** not only when there is no look: a small pile often
  makes a "look" of one color, which does not say what goes with what. That look is still shown below the pair.
- **"Add ideas from the rest of my collection"** (`rest=1`) uses what she owns, never the catalog. Every look is
  made around a bottle of the pile; only a swap of her own can take it out.
- **"Add more" is "Change pile":** My Collection with the pile ticked.
- **A topper, a coat and a polish without a color** have sentences of their own; "Try it on its own" would be wrong.
- **"Just pick one" is Pick for me,** drawn from the pile. A topper is never the pick there either.
- **The measurement** is a unit test on fixed piles (`looks/pile.test.ts`), not a script.
- **Expo:** the rules are shared; there is no screen for it.
