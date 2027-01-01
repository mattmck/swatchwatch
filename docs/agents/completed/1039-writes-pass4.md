# Writes that lose nothing (pass 4, lane A)

- ✅ Writes that lost bottles, ownership or a polish's details (#1039, 2026-12-28). The third audit's blockers B1 to B3, I1, I2, I7 and minor M3, M7, M11, M12, M24. Each was reproduced in a browser first and read back from the database; none was gone.

## What changed

| Finding | Before | Now |
|---|---|---|
| **B1** Undo of an archive | 3 bottles, Archived, Undo: 1 bottle | 3 bottles, the same status, no archive event left. The API puts back what it recorded with the archive, once, also for the edit form's "0 bottles", for Destash, and for a page or app that still sends `quantity: 1` |
| **B2** old rows on `/polishes`, a polish's page and Looks | an owned polish went to the wishlist, or 3 bottles became 1 | nothing is written and the page says so; + counts from what there is |
| the gap between the read and the write | a few milliseconds, everywhere | `expected` on `PUT` and `DELETE`: the API writes only while the polish is as it was read, else 409 with the polish as it is |
| **B3** ♡ on, ♡ off | the row was deleted with notes, rating, tags and size | the polish is back where it was, with everything on it; one that was nowhere before asks, naming what would go. A plain `DELETE` of a row with details is refused unless the user was asked |
| **I1** Rapid Add, Add to collection | reset a count raised since the check | keeps it: "Already in your collection, you have 3 bottles" |
| **I2** "I didn't buy another", tried again | overwrote a count set meanwhile | the scan's undo on the server, once by name; it takes one bottle off what there is now |
| **I7** a color the user picked | "from the brand", "Brand's color" | "picked by you", "Color you picked"; the source of every color shown is named |
| **M3** `finalize` | archived with 3 became 4 | wishlist and archived become exactly 1; owned and Destash gain one. It can be undone like any other save |
| **M7** a polish's page | read in another order than drawn | one order, on a phone and on a computer |
| **M11** the shelf's "I bought another" | no Undo; the card above went on saying 1 | Undo, also after a reload; the card changes with it |
| **M12** Rapid Add | two "Start over"; "Finish" twice; the mode switch jumped | one "Start over"; the run ends with "End run"; the switch has one place, directly under the camera card (above it, a small phone lost its shutter) |
| **M24** a polish's page | three ways to log a mani | "Log today's mani" once, and one link for another day or more polishes |

The rules are in `docs/agents/inventory-and-wear.md` ("Writes that lose nothing") and `docs/agents/capture-barcodes-bottle.md`.

## Decisions made here

- **Off the wishlist means back where it was,** and that is recorded: a move to the wishlist writes an `inventory_event` `wishlisted` with the status and count from before. No migration. A row from before this has its archive event, which says that it was archived; one with neither and with something on it asks first.
- **The server restores, the client only asks.** So an old page's Undo is right as well.
- **Out of the wishlist or the archive is one bottle,** on the web and on the server, also for "I own it" and Rebuy, and for a client that sends the count the row kept. Only an Undo brings the earlier count back. The edit form shows 1 with a note, and a number typed there is saved as typed (`quantityTyped`).
- **A user's color stays theirs in the catalog.** `vendor_hex_source = 'user'` (migration `20261228030000000_shade-vendor-hex-user-source`): every viewer reads "picked by a user", and a brand's or shop's color replaces it. The other way, an admin confirming each one, would have left it standing in front of the brand's own.
- **A changed count is no conflict for + and −.** The change is made again from the new count, up to three times.
- **`finalize` writes no note any more.** "Added via Rapid Add capture" stood in the user's own notes, and would now have kept the row from being removed.
- **Rapid Add counts on the server.** Every Add and Wishlist of the card and the shelf has a name (`saveId`), as inventory mode's saves had, and the name is on the shelf entry before the save is sent.

## One helper instead of two

`change-signal.ts` is the listener that `polish-changes.ts` and `mani-changes.ts` each wrote; `polish-changes.ts` uses it. `fresh-row.ts` now looks again after a lost answer, as `fresh-mani.ts` does.

Left for later, in files of other lanes: `mani-changes.ts` on `createChangeSignal`; `fresh-mani.ts` could send a condition, which the mani routes do not have yet; the Expo app's `polish-write.ts` could send `expected`.

## What still writes without the condition

- **The edit form** (`polishes/new`): it sends what the user changed, and with another status also the count it shows. Either still replaces what another device wrote since the form was opened. It should send `expected: { status, quantity }` of the polish it loaded whenever it sends either.
- **A CSV import** sets the count its row names, on purpose.
- **The Expo app** reads first (`polish-write.ts`) and sends no `expected` yet. Its `DELETE` sends `offWishlist` and `confirmed`, the fields the API reads. It still decides by itself what was held and when to ask, sends `status: "archived"` for the first, and `confirmed` alone after a question, which deletes the row. The follow-up is in `docs/agents/inventory-and-wear.md`.

## For the beta

By comparing the code with `origin/dev` at the time of this change (not run there). `dev` has neither `fresh-row.ts` nor `polish-changes.ts`.

| Finding | On `dev` | Can a beta user meet it |
|---|---|---|
| B1 | yes, same line | yes: My Collection, one device, every time |
| B2 | yes, on `/polishes` and a polish's page. Looks, Photo Match **and Color Search** write from the old row too; only `dev-future` had fixed those | yes, with two tabs or two devices; Looks and Photo Match are hidden there |
| the gap between read and write | yes, wider: nothing is read first | yes, as B2 |
| B3 | yes, same line | yes: one slip on the ♡ and back, no second device |
| I1, I2 | yes, same code | yes, with a second tab or device; I2 also needs a lost answer |
| I7 | yes, same line | yes, for a polish added by hand with a swatch |
| M3 | yes, same four statements | rarely: a barcode product without a shade |
| M7 | yes | yes, with a keyboard or a screen reader |
| M11 | yes | yes |
| M12 | "Start over" twice: yes. Inventory mode is not on `dev` | yes |
| M24 | the code is there, hidden by `SHOW_NON_BETA_FEATURES` | no |

**Recommended for the release line first: B1 and B3.** Each loses data on one device with two taps. B1 alone can be fixed there on the server (the event's `previousQuantity` and `undoArchive`) without the rest.

## Not verified

A real phone, a real camera, Safari, a screen reader (the reading order was read from the page's text), the real sign-in, and anything in Azure.
