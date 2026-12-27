# `dev` merged into `dev-future`

- ✅ Merge of `origin/dev` at `f94389b3` into `dev-future` (#1030, PR #1032, 2026-12-27). 23 commits came in: the new look, Rapid Add's undo and resume, adding an owned polish again by name, the catalog color chart, finishes read from the photo, ingestion, deploy and alert fixes. 71 files conflicted, and 5 more when `dev` gained its last commit (#1034).

**The rule for the merge:** `dev`'s look is the look (`docs/agents/design.md`). `dev-future`'s structure and behaviour stay where they add something: the bottom bar, the safe areas, the toast place, the focus after a dialog, page titles, 4.5:1 contrast, one switch per feature. Where neither was plainly right, the beta's pages follow `dev` and the hidden features follow `dev-future`.

## What both lines had changed, and the one rule now

- **Undo of a scan.** There were three undos on one row: `POST /api/capture/{id}/undo`, inventory mode's `auto-add` and the review's `take-back`. Whichever comes first closes the others. None deletes a row that carries the user's own notes, rating, size, tags, price or photo (`ROW_BARE_SQL`), and a shade made by the scan stays while a saved look names it.
- **Adding a polish the user owns.** By brand and name it is another bottle and what is written on it is kept (`dev`); by `shadeId`, or on a destash row, the count is kept (`dev-future`); a retry adds nothing, unless its scan shows that the first try was not saved; no create lowers a count. Named again for the wishlist or the destash list it stays owned, and the page says so. `saved.anotherBottle` says that a bottle was added. The whole rule: `docs/agents/inventory-and-wear.md`.
- **Rapid Add's "add it as new" for an owned polish** shows the saved line with Undo ("Another bottle added, you now have 4"), not a second card.
- **Hourly photo limit.** The kept photo is sent by itself when the hour allows it; during an inventory run it waits for a tap, because nothing in a run may start unseen. Switching the mode off after the wait sends it.
- **Reading a shared page.** The web sends the token in the body of `POST /api/shared-wishlist` / `shared-look`. `GET /api/wishlist/shared` and `/api/look/shared` with `Authorization: Share <token>` stay for pages of the first beta that are still open; they can go after the join. A token in the path is no longer accepted.
- **Questions before something is lost.** `useConfirm()` everywhere; `ConfirmDialog` only for a form that the phone's Back would close. `window.confirm` is gone from the web app.
- **Dashboard.** `dev`'s page (the newest 20 polishes, numbers from the stats answer) with `dev-future`'s stats that keep the old numbers on screen, the Untried tile and the next steps.
- **Finish names.** Stored finishes, the trend palettes and the landing page's sample say `creme`; `cream` is still read (an old value, a typed one) and means the same.
- **CI.** `dev`'s pinned actions and database settings with `dev-future`'s triggers, share flags and 40 minutes.

## Migrations: one thing to do before `dev-future` goes into `dev`

The merged chain runs up, down 12 and up again on an empty database. It also ran up on a copy of the shared local catalog (7,574 shades), after which 0 shades say `cream`. That copy first needed `20261224053903000_shade-name-key` marked as run by hand, because the shared local database had run it under an older name (`20261126120000000_shade-name-key`); no other database is known to have that. On a database that has `dev`'s migrations, `npm run migrate` (what `deploy.yml` runs) stops before it changes anything:

```
Error: Not run migration 20261226232106956_feature-flags is preceding already run migration 20261227002300000_split-brand-vendor-aliases
```

- **Recommended:** in the pull request into `dev`, rename that one file to a time after `dev`'s newest migration and before the next one of `dev-future` (tried with `20261227030000000`: the ordinary command passes and the schema is the same). It has run only on local databases, and `scripts/forget-renamed-migrations.cjs` has a precedent. Look again on that day: every migration `dev` gains until then can put more files out of order.
- **Turning the order check off for one deploy** also works, but the next ordinary run fails with the same error until `run_on` is corrected by hand.
- **A new migration that repeats it** does not help: the check compares the lists of names.
- A local database that ran `dev-future` stops in the same way at `20261226223956000_restorable-color-functions`. Make a new one, or run once with `--no-check-order`.

The seed of `feature_flag` turns every feature on except inventory mode. So after the join the hidden features show at once, unless they are switched off in `/admin?tab=features`.

## What still looks different from the new look

All pages of `dev-future` use the new tokens, type and painted tips, are readable in light and dark, and fit 375 px. Left as they were:

- **Looks:** the page title keeps its purple icon, and the strip above a look is flat color blocks.
- **Photo Match:** each match is a flat pair (photo color beside polish color) on purpose: a painted tip would change the color that is compared.
- **Dashboard lists** (most worn, cost per wear) and the "Near dupe owned" label use the round dot, on `dev` too.
- **Admin, Review Queue:** square swatches; the row actions "Recalc" and "Accessory" that only admins see are 24 px high on a phone, on `dev` too.
- **Landing page:** "In the works: Not in the beta yet" names the Gap Map, which is built here. Change it when the lines are joined and it is switched on.

## Known, not fixed

- A toast can lie over the end of the mani form on a phone for the few seconds it shows (`manis.spec.ts` works around it).
- The mobile app's add screen sends no `retry`. It looks at the owned list first and opens a polish that is there; if that read fails too, a repeat by name after a lost answer could add a bottle.

## Verified

- Unit tests of all packages, type check, lint, and the builds; the API suites (248, one skipped as before: it needs a private image URL) against a local host with CI's placeholder AI settings and `AI_REPLAY_MODE=replay`.
- The whole browser suite on the static export. It found two mistakes in the app: both lines had added a layout for `/admin`, and the tab lost "· SwatchWatch"; and with the taller filters of the new look a toast lay over the last items of an open "More actions" menu on a computer (an open menu now lies above toasts, `globals.css`). The other specs that changed had asserted the old words, the old share address, the browser's own question box, or a pick that is now loaded on demand.
- By hand at 375 × 812 and 1280 × 800, in light and dark: every page and every admin tab (no sideways scroll; text at 4.5:1, except one shortcut key hint in Hex Labeling at 4.42 in dark), and as a plain user: the wishlist link made, opened as a stranger and turned off, Photo Match with a photo, an owned polish added by name (2, 3, 4 bottles), a look saved and opened.

**Not verified:** a real iPhone, the native app beyond its unit tests, type check and export, the real sign-in, and any real AI call.
