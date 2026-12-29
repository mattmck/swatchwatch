# One copy of the rules the web and the app share

- ✅ Rules that existed as one copy in `apps/web/src/lib` and another in `apps/mobile/src/lib` are in `packages/shared` as pure functions with their tests, and both apps import them (#1088, PR #1124, 2026-12-29). No server, API or database change. `packages/shared/README.md` → "Rules both apps share" is the catalog.

**Rule for later lanes: a rule both apps need goes in `packages/shared` from the start.** Write it as a pure function with its test there, export it from the index, and import it in both apps. Storage, alerts, navigation, the locale and "is this still the same person" stay in the app and go in as parameters. When only the words differ, share the decision (a `kind`) and let each app say it. A copy "to be kept in step" is a finding, not a solution: of the pairs here, 25 had drifted apart.

## How the inventory was made

Every top-level declaration of both apps was paired by name and its body compared with formatting and comments left out; then every comment in the app that names a web rule, and files with the same job under another name, were read side by side. The table that was posted before anything moved is on the issue.

| Area | In `packages/shared/src/` | Rules |
|---|---|---|
| Changing a polish | `inventory/status.ts`, `inventory/polish-write.ts` | Status labels, who holds bottles, what a status change sends, one change after another, the condition and the three tries after 409 `polish_changed`, what a lost answer means, whether a write landed |
| Off the wishlist | `inventory/off-wishlist.ts` | Where the polish is back, what a removal takes |
| Dupes and the add guard | `color/dupe-words.ts`, `color/new-shade-dupes.ts` | "Similar to 3 you own", what may stop an add, the time limit, the check of a polish that does not exist yet, "you own this name" |
| Adding by hand | `manual-add/`, `money/typed-price.ts` | What a scan hands to the form, finish options, which case a save came to, typed prices |
| Looks | `looks/saved-look.ts`, `looks/swaps.ts`, `looks/included-polish.ts`, `looks/detail.ts` | Saved looks and their facts, names waiting on the device, swaps, the polish a link names, the card's main button, the stored skin tone |
| Manis | `manis/` | Days, entries and roles, the form's check, one-tap attempts, the same mani, what a delete loses for good, wear stats |
| Photo Match, colors in words | `color/photo-palette.ts`, `color/color-name.ts` | Which photo colors take part, percentages, "coral" |
| Pick for me | `pick/pick-for-me.ts` | Weights, the draw, reasons |
| Stats and money | `stats/collection-panels.ts`, `money/price-text.ts`, `money/wishlist-value.ts` | Currency groups, bars, shares, months, prices, the wishlist's value |
| Gap Map | `color/gap-map.ts` | Placing polishes, how well a square is covered, what to add next, readable text |
| CSV import | `import/import-review.ts` | The whole review |
| Rapid Add | `capture/frame-queue.ts`, `capture/bottle-answer.ts`, `capture/shelf.ts` | The photo queue, what is sent, what a refusal means, what a bottle check comes to, what the two shelves have in common |
| Small ones | `constants/filter-params.ts`, `account-menu.ts`, `contact-email.ts`, `types/collection-export.ts`, `private-image.ts` | Filters in a link, the account menu, the feedback mail, the export's file name, the outcome of a private image |

The web's copies of what was in shared already (`featureGateView`, `collectionReadyText`, `listPriceOf`, `formatListPriceAsOf`) are gone too. Files that moved whole are thin re-exports in the apps, so imports did not change.

## What had drifted apart, and what holds now

"Web" and "app" say whose behaviour was kept.

| Rule | It differed in | Kept | Seen by users |
|---|---|---|---|
| Typed price | The web read "1,234" as 1.23 and refused "1,234.56" and "$12.50"; the app read "12.345" as 12345 | Neither: one comma before three digits is thousands, one point before three digits is refused | **Web:** ¥1,500 is saved as 1500, and the field says what is wrong with a price. **Both, and the CSV import:** "12.345" is "Use at most 2 decimal places. For thousands, type 1500." |
| A rename the account did not take | The web put the old name back, the app kept the new one and sent it again | App: a typed name is not lost, and the web did this already for a name given during an upload | **Web:** the look has its new name with "New name not in your account yet"; the form stays open only when the API refuses the name, with the API's reason. A waiting name it refuses is dropped and said once |
| Whether a deleted mani can be put back could not be checked | The web deleted and offered an Undo that might fail | App: it asks | **Web:** a question first |
| `removalText` without details | The web's question had an empty text | App | **Web:** the question says that everything goes |
| `applyWearStats` | The web did not work out "untried" again | App | No: no list on the web shows it from there |
| `defaultRoleFor` | The app ignored the product category | Web | **App:** a base coat or treatment is logged as Base, a top coat as Topper |
| `findOwnedSameShade` | The app compared names letter by letter | Web: by the name's key, as the server compares names (not the rest of its rule, see the findings) | **App:** "Do You Lilac It" finds the owned "Do You Lilac It?", and asks |
| `formatWornOn` | The app left out the year of another year | Web | **App:** "Sun, Oct 12, 2025" in the log and in messages |
| Dates and months | The app had `en-US` fixed | Web: the device's own | **App:** on a phone set to another region |
| Reason of a pick | The app said "Fills a gap in your collection" | Web | **App:** "Fills a gap: deep teal" |
| What a bottle check comes to | In the app weak candidates that are not shown kept the create card away | Web | **App:** the prefilled card instead of "not found" |
| `hasLanded` | The web looked at the status, the count and the tried date, but took any other field for saved; the app looked at the status or the count, not both | Web, and never yes for a field it does not compare (notes, a rating, a price) | **App:** after a lost answer an edit is looked up by everything it sent (`isPatchSaved`): saved when it is all there, else the form comes back with what was typed. When another device changed the count at the same moment: "This changed somewhere else. Check the count.", and trying again adds no second bottle |
| `addSavedLook` | The app cut the list at 50 | Web: only the API knows (#992) | No |
| `openSavedLook` | The app dropped the saved brand and name of a polish that is gone | Web | Not yet: "What to add" does not show them |
| `savedCase` | The order of the cases; a "move" to where the polish is | Web | No |
| Color words | The app had no "unknown color" | Web | **App:** only for a broken color code |
| `startsWithOneBottle` | A polish on no list | Web | No |
| `findNotLoggable` | A failed read: "none" on the web, an error in the app | App | No: where it only explains a refusal, the web still falls back to the API's words |
| Notes of a mani | The app counted the spaces around them | Web | **App:** 2,000 characters and a trailing space can be saved |
| Limits of the add and edit forms | Notes 2,000 characters in the app and 10,000 on the web, bottles 99 and 9,999 | The API's, which are the web's: `inventory/limits.ts`, imported by the API too | **App:** a long note no longer blocks an edit. "Edit details" sends only what was changed: a new rating on 150 bottles used to send 99 |
| Categories in a link (`parseProductCategoryParam`) | The web dropped `top-coat`, `topcoat` and `toppers` | App: read as the API does | **Web:** such a link filters |
| Order of the mani form's checks (`maniFormProblem`) | The app named "Add at least one polish" first | Web: the date first | **App:** with a bad date and no polish, the date is named first |
| Which polishes the Gap Map counts (`placePolishes`) | The web left it to the caller to pass color polishes only | App: it leaves the others out itself | No: the web's page asks for color polishes |
| A photo sent again (`framesReducer`) | The app took it from every state but "uploading" | Web: only a photo that failed | No: only a failed photo has the button |

Smaller: counts of polishes in the app have a separator ("1,234 polishes"), and in a language other than English the web writes the days of a saved look like its other dates ("24. Dez. 2026").

## What stays in the apps, and why

- **API clients, caches, stores, the private image loader:** transport and storage. What an answer means is shared.
- **`isPrivateImageUrl` / `resolvePrivateImageUrl`:** the same rule, but one needs the browser's `URL` and the page's origin, and the other has to work without them. A mistake would send a token to another host, so they were not touched.
- **The shelf's reducer and entries, the verdict types:** the web's shelf has inventory runs, holds and the server's undo; the web adds first and offers an undo, the app checks first.
- **`changeFreshPolish` / `changePolish`, `deleteShownMani` / `createManiDelete`, `takeOffWishlist`:** the flows. They call the shared rules; when each asks, and what it says, is its own. "The change before this one failed" is the web's only: the app does not draw a change before it is answered.
- **`validateManualAdd` and the edit forms:** other fields and other words.
- **Sentences without a decision** (`statusNow` / `placeNow`, shelf labels).
- **Color Search:** palettes and harmonies on the web, one color in the app; both use the shared `nearestDistance`.

## Findings, not changed

- **"You own this" in the add form, in both apps:** the name is compared as the server does it; the brand's other names, whether the picked finishes fit, and "two matches count as none" are not. Owning "OPI X" as a shimmer and typing "OPI X" as a glitter, the form offers another bottle, and the server saves another polish. Older than this change; the server would have to be asked.
- **A waiting look name the account refuses** is dropped in the app without a word when it is sent again by itself. The web says it.
- **CSV import in the app** does not say that it sets a bottle count, nor that a row is skipped as a duplicate, and does not refuse a file that is not text. The functions are shared now (`importRowPlans`, `importPlanText`, `looksLikeText`); the screen has to use them.
- **The dupe check of a polish that does not exist yet** ignores the second color of an owned thermal, in both apps. The API's check knows it.
- **"What to add" in the app** could name a polish that left the catalog, from `savedAs`.
- **Retry in "Looks with this polish":** the web asks again when the connection is back, the app only when asked to.

## Verified

- Unit tests: shared 706, web 1,561, mobile 584, functions 5,265, none failed; every case of both apps moved with its rule or stayed. Type check of the four packages, lint without errors, `npm run build`, `expo export` for iOS and Android.
- 103 mutations, at least one for each rule that moved, in a copy of `packages/shared`: each makes the rule's own test fail. One was missed at first (the role in `maniMatchesRequest`), and its test has the case now. One makes a loop that never ends (`createQuickLogAttempts`), which was stopped by hand and counted as caught.
- The browser specs of the touched pages (writes, wishlist, looks, manis, the add form, Rapid Add with inventory mode, Color Search, Photo Match, Gap Map, stats, import, polish list and page) on a static export against a host and a database of their own, with `AI_REPLAY_MODE=replay`: 537 passed, 8 skipped (cases for one screen size). Then the new case about a mani that cannot be checked. CI runs the whole suite.
- After the review: each of its points has a test that failed before the fix; 27 more mutations of the changed rules, all caught; the specs of the add form, the polish page, looks, the import, Rapid Add, writes and manis again on the same setup: 343 passed, 5 skipped (one of them expected the old wording for a wrong price and passed after it was corrected).

**Not verified:** a phone or a simulator, Safari, a phone set to another language (the date and price formats are tested in Node only, with `en-US` and `en-GB`).
