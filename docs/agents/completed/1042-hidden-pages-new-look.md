# The hidden pages in the new look, and one rule for Back

- ✅ Pass 4, lane D on `dev-future` (#1042, 2026-12-28): the pages that exist only on this line now look as the beta's pages do since #972 to #982, and the third audit's findings on them and on the shell are closed. No route, no migration, nothing in `apps/mobile`.

**Back.** The phone's Back closes the topmost open dialog or sheet and stays on the page; the next Back leaves. It is part of `Dialog` (`components/ui/dialog.tsx`), keeps one extra history step while anything is open, and takes it away again however that closes, also after a reload. A dialog that is busy (deleting the account, promoting a hex, a barcode decision) stays, however often Back is pressed. Going to another page, or signing out, right after a dialog closes waits for that step (`backSteps.whenClosed()`), and the step is left alone while the browser is loading a page: going back in that moment called the load off, so "Delete my account" could leave the user signed in.

## Per page

- **Mani Log:** the calendar marks a day by the painted tips of what was worn (a dark polish has an edge in the dark theme too), instead of dots on a violet field. The history is grouped by month, one card per month and one row per mani: photo at the left, a tip per polish, its role only when it is not "Color". From 1024 px the calendar stands beside the history; below 360 px it takes the whole width of the screen, so its days keep 44 px. In the form the picked polishes come before the suggestions, and one button is filled. "Today" and "Yesterday" have the date under them.
- **Looks:** a look is drawn as five painted nails (`LookHand`), so French tips, blends, the accent nail and a topper are where the words say. The strip of flat colors and the purple icons are gone; the tabs and the hemisphere are the one-piece switch. "Nothing else you own fits …" is said once per card. Between two and three columns a look takes a whole row. Saved looks are cards like all others.
- **Photo Match:** finish, view and family are behind "Filters" (what is on stands beside it as chips while it is closed, and a link that brings filters opens it), the grades behind "What the grades mean", the photo's colors are chips with a round dot, and the way to Color Search is below the matches. The pairs of colors stay flat on purpose; a small tip beside each name ties a row to the other lists.
- **Gap Map:** open numbers between two lines, as on the dashboard; no empty card before a square is chosen; below 360 px a row's name stands above its squares, so they keep 44 px without scrolling sideways; the chosen color and "What to add next" share the right column on wide screens.
- **Dashboard stats:** wide-cut headings and numbers, grey bars and ring, painted tips in "Most worn" (three, then "Show all") and "Cost per wear"; the three idea links share one row.
- **Sharing:** once there is a link, the privacy text is folded into "What people can see" in both dialogs, and the text is left-aligned. `/w` and `/l` were in the new look already and are unchanged.
- **Admin:** Features, Trends and Barcodes with the shared headings and cards, painted tips in the review queue, the tab strip and Sites / Brands as switches.

## Findings of the third audit

- **I9:** above. A link in a dialog, a question over a form over a dialog, and a dialog that the address opens are covered.
- **M5:** an open dialog moves and shrinks as far as a toast would lie over it and keeps that room until it closes, so no button moves when the toast goes. The toast's ✕ has a 44 px hit area.
- **M4:** a polish on the destash list is not offered as one to add, on the Gap Map, in its counts and among Color Search's colors to buy (`NOT_OWNED_SQL`); an archived one says "Had before".
- **M6, M10, M13, M14, M15, M17, M18, M19, M20:** the folded privacy text; a heading and a way back for somebody who is no admin; a page's own words instead of "Internal server error" (`loadErrorMessage()`) on the user's pages; one empty place in the phone's bar until the features are known, with Color Search and Account behind "More" from the start; no catalog requests from the Saved tab and one `/sources-admin` request per admin tab that needs it; dashboard tiles named by what they show; the mani form's order; the calendar's tips; "Delete today's mani?".
- **"Copy list"** goes under the look's own title, never the owner's name for a saved look. Looks for a polish without a color say so and link to adding one.
- **After #1047:** a ♡ switched off in Photo Match says where the polish is now, as the Gap Map and `/polishes` do. A shelf row in Rapid Add and a barcode scan say "Similar to 2 you own". A polish without a color says so on `/polishes` and on its page, without a grey dot in its place. `mani-changes.ts` is a `createChangeSignal`.
- **M8, the rest:** the admin tabs and source filters, "Terms" and "Download a template" are 44 px by touch.

## Left as it is

- **Admin pages show the server's own text**, "Internal server error" included, on purpose: whoever runs the site needs it. **Rapid Add** still quotes the server's reason inside its own sentence ("Couldn't add it to your collection: …").
- **A link in a dialog, then a reload, then Back** can leave one Back press that does nothing: the dialog's step lies behind the new page, and nobody knows of it after the reload.
- **A polish on the destash list can still be offered as one to add** by the fills of Looks and of Trending now, and by Photo Match, as before; a follow-up.
- **M22, page weight:** the landing page no longer fetches the legal pages ahead. The rest is React and Next, the sign-in library (90 KB gzipped) and all of `swatchwatch-shared` (45 KB: it is CommonJS, so nothing is left out; #2). Neither is a change of looks.
- **Rapid Add stays filled in the bar on every page:** the owner's choice.
- **The desktop sidebar** still gains its links when the features arrive on a first visit; only the phone's bar holds the places.
- Drop-down menus are no dialogs: Back leaves the page with one open.
