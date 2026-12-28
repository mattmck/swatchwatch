# The Expo app catches up with the web (pass 4)

- ✅ Expo parity (#1043, 2026-12-27, on `dev-future`), from the parity table of the third audit. Only `apps/mobile` changed. **Nothing here was seen on a phone or in a simulator.**

## What the app does now

- **A mani keeps its look.** "Wear this" sends the look's key and name; the form and the mani log say "Look: …", and the line goes when none of the look's polishes is left in the form.
- **Deleting a mani has Undo**, in a bar under the list that stays until it is used or closed. The mani is read first and left alone when it was changed elsewhere. One with a photo or a polish that is not owned any more is asked about, because it could not come back whole. After a lost answer the app looks again. A one-tap button knows the restored mani: it does not log it twice, and its Undo, on Home and on the polish screen, takes that one away. That Undo follows the same rules (before, it deleted whatever the mani had become), and says "That mani was already removed" when there is nothing left to undo.
- **Looks' main button is what is possible now:** "Wear this" when every color is owned, else "What to add (N)" with a line on what is missing; also for saved looks, whose list asks for the polishes the user does not own. A step says "Nothing else you own fits here".
- **Saved looks** say "Worn twice, last on …" and can be renamed in place. A name the account did not take waits on the device for as long as it takes, is said on the card and sent again. What is copied has the look's own title.
- **"Looks with this polish"** on the polish screen opens `/looks?with=<id>`.
- **Adding by hand** follows the merged add rule: a repeat after a lost answer is sent as one (`retry`), an owned polish can get another bottle, and what is said is what the API answered, also that an earlier try of a scan was saved under the name typed then. Rapid Add's create card says the same; before, ♡ on an owned polish read "Added to your collection".
- **Search by color** shows the API's order (#1028, item 4), nothing for a new color until the API has ranked for it, and does not call a failed request "no polishes".
- **Words:** coral for a clear orange-red, "Red, from the brand" / "picked by you" for a polish's colors, days instead of dates in the wear line, lowest and highest per wear.
- **One write path** for a status or a bottle count (`changePolish`). A count typed on "Edit details" no longer replaces one set elsewhere since, a save that failed is said inside the sheet; the form's own save that got no answer is not taken for one.
- **"Remove from wishlist" destroys nothing of the user's unasked.** Decided from the row as it is now: a polish the user had before goes back to Archived with everything on it, one with details is asked about by name (the nail photo included), only a bare one is removed. "I own it" on a wishlist or archived polish is one bottle, whatever count the row kept.

## How sure this is

**Seen in a browser** (the app's web export at 375 × 812 in Chromium, against a local API with a database of its own, light and dark): the Looks cards, What to add, saving, renaming, a name kept while the request failed and sent after a reload, Wear this and the mani in the log with its look, Delete, Undo, the question for an archived polish, the polish screen, Looks with this polish, the add form with a lost answer and its repeat, another bottle, an owned polish not moved to the wishlist, Search by color in the API's order, and "Edit details" with a count changed elsewhere. No page error and no sideways overflow. The fixes of the code review came after that and were not looked at.

**Only tested** (the real screens rendered in Node, with the real API client): "Remove from wishlist" and its questions, a one-tap Undo of a mani that was put back, the corrected name of a scan, Copy list, Rapid Add's create card and "I bought another", Photo Match's words, Insights' labels, a mani with a photo, every other lost or refused answer, sign-out while a name is on its way, features switched off.

**Needs a phone:** everything native. In particular the bar with Undo above the tab bar and the home indicator, the keyboard over the rename field and where the focus goes afterwards, swiping sheets down and Android back, the three-button question of the add form (`Alert.alert`; the browser shows two questions instead), VoiceOver and TalkBack (labels, live messages, the order on a look card), large text, the system share sheet and the camera.

## Not in it

- Editing a mani, and the accessibility pass and the check that temporary photo files are deleted: they wait for the owner's word on an iOS build.
- Of the parity table: Trending now, inventory mode, opening and sharing a saved look, "Not for me", catalog suggestions in the add form, a mani calendar, matching one area of a photo.
- The optional condition on the server's `PUT` and `DELETE` (#1039) was not on `dev-future` yet. It goes into `changePolish`, in one place.
- Until #1039 is in, the API does not say that a wishlist polish was archived before. The app knows it from a kept count, a wear, or its own Rebuy since it was opened; one archived with 0 bottles and nothing written on it, and wanted again on another device or before a restart, looks bare and is removed. The app already sends `offWishlist` with the delete, which the API of #1039 answers by putting it back.
- Rules the web has in `apps/web/src/lib` and mobile had to write again, which belong in `packages/shared`: `savedLookFacts` / `openSavedLook`, `savedMessage`, the mani delete rule, the read-before-write rule, `statusChangePatch`, the one-tap attempts, `namesToSend`, `useIncludedPolish` (its states) and the coral word. A difference that is left: the app writes dates as `en-US`, the web in the browser's language.
