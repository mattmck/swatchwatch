# The Expo app follows the server's write rules and the dupe rule (pass 4)

- ✅ Expo write rules (#1051, 2026-12-28, on `dev-future`), after #1039, #1041 and #1043. Besides `apps/mobile` one thing changed on the server: a nail photo that is saved, replaced or deleted changes the polish's `updatedAt`. **Nothing here was seen on a phone or in a simulator.**

## What the app does now

- **A write goes only while the polish is as the app read it.** Every status and bottle count carries `expected`. When something was changed in the moment between, nothing is written, every screen shows the polish as it is, and the change is made again only when it still means the same: another bottle counts on from the new number, an old ♡ on a polish bought meanwhile does nothing and says so. After three such answers the app gives up and says that.
- **"Remove from wishlist" is the server's decision.** The app sends `offWishlist`, says where the polish went ("Back in your collection, 3 bottles"), and asks only when the API says what would be lost, naming it, the nail photo included. Its own guess, and its memory of a Rebuy, are gone. When neither the answer nor the look after it arrives, the next tap finds the change done and says what it did, not that somebody else did it.
- **A polish that comes back is one bottle, and that is said:** "In your collection, 1 bottle." "Edit details" has the status now, with the moves the buttons offer; from the wishlist or the archive it starts at 1 with a note, and a number typed there is saved as typed (`quantityTyped`).
- **Only a close dupe stops an add.** Similar colors are said, "Similar to 3 you own", on the polish's page, on Rapid Add's card and with the result of the add form.
- **What an add did:** "Moved from your wishlist" (or archive, or destash list), on the add form and on Rapid Add's create card.
- **The create card says when a corrected name was not saved,** as the add form does: "Saved earlier … this scan is saved as Mooncat Tedy Zork. What you changed since was not saved."
- **Where a color comes from** is said with the web's words, from the shared rule: also "picked by a user". A guess from the name is shown only when nothing better is known.

## Decisions made here

- **"Edit details" got a status.** The web's form has one, and the note and the typed count mean nothing without it. It offers only what the status buttons offer, so an owned polish cannot be sent to the wishlist there.
- **After a change made elsewhere the draft goes on from what is there:** what was typed stays, everything the user left alone becomes the current value, and a chosen status that is no longer possible is dropped (`draftFor`). A typed count goes too when the count was changed: the sheet says how many there are, in Destash as well, and shows that number, so that the next Save does not replace bottles nobody saw here. The same while the sheet is open.
- **A yes is about the polish that was asked about.** It is sent with the `expected` of that polish, and the user is asked again when anything was changed since. A nail photo is stored apart from the row and did not show there; the photo routes now set the row's `updated_at` in their own transaction, so one added, replaced or removed while the question is open is noticed too, on the web as well.

## How sure this is

**Seen in a browser** (the app's web export at 375 × 812 in Chromium, against a local API with a database of its own, each row read back from it): a ♡ switched off for a polish that was owned with 3 bottles, archived with none and nothing written on it, only a nail photo (no, then yes), and a bare one; the same with the answer lost, and with a note written right before the delete; Destash with the count raised right before; Add to wishlist on a polish bought right before; a polish that changed under every try; "Own it again" with a kept count of 3; "Edit details" with the status, the note and a typed count, and with a count set elsewhere right before; the add form from the wishlist and from the archive, with an owned color in the same and in another finish; a polish's page with close and with similar ones; the create card with a lost answer and a corrected name; the colors "picked by a user" and "picked by you". No page error and no sideways overflow. The fixes from the code review came after that and were not looked at: the question asked again after a photo was changed, the draft that follows a change made while the sheet is open, and the polish shown after a save was given up.

**Only tested** (the real screens rendered in Node with the real API client): the rows of Search, Photo Match, the gap map and Looks when the polish is bought right before the tap arrives; Rapid Add's other buttons, its card for a close dupe and for similar colors; a polish that goes back to Destash; a detail of each kind; a purchase while the question is open; signing out while a write is refused; "measured from a photo" and "guessed from the name".

**Needs a phone:** the question and the add guard as native alerts (`Alert.alert`; the browser asks with `confirm`, so the "Remove" and "Keep it" buttons were not seen), the status chips in the sheet with VoiceOver and TalkBack, whether the messages are read out, large text.

## Not in it

- **Rows in a list do not say that a color is similar.** Before, the question told; now the polish's page does. The web has a hint on the row, from `POST /api/polishes/dupes`.
- A shelf entry does not keep the similar colors its card showed; the web's does not show them either.
- **An expiration date is called "purchase date"** in the question, on the web too: the API answers one kind, `dates`, for both. A polish that holds only an expiration date is described wrongly.
- **What else reads the row's timestamp:** no list is sorted by it. The export's `updatedAt` column now moves with a photo. Undo of a scan's save now answers "changed" for a polish that got a photo since, as it does after a note. Before, it took the bottle back off a polish that was there already; one the scan had added was kept then too.
- "Mark tried today" sends no condition: it changes neither a status nor a count.
- **Words and rules that the web has in `apps/web/src/lib` and mobile had to write again,** which belong in `packages/shared`: `similarText`, `dupeCalloutText`, `splitDupes`, `removalText`, `offWishlistMessage`, `startsWithOneBottle`, `heldBottles`, besides those listed in `1043-expo-parity-pass4.md`.
