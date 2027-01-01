- ✅ Dupes, the add form, import and account, pass 4 (#1041, 2026-12-28; no migration)

**What stops an add (I3).** The dupe rule graded plain OKLAB distance with Photo Match's limits, so a lavender (`#B4A7D6`) was a "near dupe" of a dusty rose (`#D4A0A0`) and a dialog stopped the user for it. Now only a close dupe does (`DUPE_STOP_GRADE`, one constant), and "close" is what a person calls the same color (`dupeDistance`, `dupeFinishes`). A looser match is a line on the page, "Similar to 3 you own": on a row of `/polishes`, on the polish's page under the result of the add form, on Rapid Add's card and in the line of an inventory run. The rule and its numbers are in `docs/agents/color.md`, section Dupes.

How it was judged:

- *The old grades.* For a collection of 100 catalog polishes, 20 adds that triggered each grade were rendered as two colors side by side, with their best match. "Close": about 10 of 20 look the same; the others were pink and peach, grey and lilac, silver and pale blue, dark green and teal. "Near": 1 of 20 looks the same (one hex, a thermal and a holo); among the others brown and red, slate and brown, turquoise and blue.
- *The limits.* 80 more pairs of catalog colors, 20 each of dark, pale, muted and vivid, 0.012 to 0.06 apart, were judged before any formula was tried: 20 the same, 14 hard to say, 46 different. The old "close" limit takes in all 20 and 31 of the 46. The new one takes in 16 of the 20 and none of the 46. The 4 it misses are called similar. The pairs are in `packages/shared/testdata/dupe-judged-pairs.json`, and `npm run eval:dupe-pairs` draws them and the two sets of 20.
- *The new grades*, on the first test again: "Close": 18 of 20 look the same (the two others: a peach and a pale pink, two dark browns). "Similar": 11 of 20 are one color in another finish, the other 9 neighbouring shades.
- One person's eye (the agent's, on a rendered PNG), not a user test. A hex is not a bottle either: many catalog hexes are read from photos and snapped to common colors.

Trigger rates (`npm run eval:dupe-rates`, five random collections of each size; catalog colors only):

| Owned | Asked before (close or near) | Asks now | Only similar now |
|---|---|---|---|
| *of the 4,348 shades with a measured hex* | | | |
| 23 | 64% | 7% | 19% |
| 100 | 94% | 23% | 43% |
| 700 | 100% | 70% | 26% |
| *of all 6,534 color shades, as the audit counted* | | | |
| 23 | 36% (the audit: 28%) | 3% | 10% |
| 100 | 60% | 11% | 25% |
| 700 | 66% (the audit: 64%) | 39% | 23% |

**Inventory mode adds a similar color without asking (the coordinator's decision, for the owner to know).** Until now a bottle "close to one you own" waited for the review, whichever grade. Now a confident match the user does not own is added, and only a close dupe holds it, by one rule on the first scan, after a pick and after "Look it up again" (`shelfDupeFromHint`, `withDupeHint`). What it resembles is said, not dropped: "Added OPI Big Apple Red. Similar to 2 you own", with Undo beside it, "Similar to 2 you own." on the ordinary card and in the review's question.

**For the owner to decide: when to stop.** Built as recommended: only "close". With 700 polishes that is still many adds, because the catalog's measured colors are 1,112 different hexes and such a collection has most of them. If it is too often, the next step is not to stop when one side's finish is unknown: 45% instead of 70% with 700 owned, 12% instead of 23% with 100, at the price of saying nothing before some true dupes (they stay visible on the page). To be asked about similar colors too, set `DUPE_STOP_GRADE` to `"medium"`.

**A polish without a color (I8).** "Brand, name and color are enough" was true of saving only. The form now says that a word for the color is enough to save, marks the swatch as optional and says what it is for. The result says "No color yet. Add one", and the link opens the edit form at the swatches. Nothing is guessed from the word. Checked with such a polish on the real API: it is found by name, counted in the totals, in no color family, last in a search by color, left out of the Gap Map with a line that says so, and in no look; nothing crashed.

**The add form's messages (M1, M2).** Each was driven on the real API and the row read back. The answer of a create has `saved.movedFrom`, so a polish named again says "Moved from your wishlist" (or archive, or destash list) instead of that nothing was added. An owned one says "You now have 4 bottles". One that stays although another list was asked says so, for the archive too, which was silent. A repeat after a lost answer adds nothing and says where to add a bottle that is missing. A picked polish the user owns has the button "Add another bottle", as typing its name always did. Found on the way: an archived polish with 3 bottles, named again with 1 in the box, came back with 3; the form now sends the number it shows.

**Import (M23).** The review names every polish whose count the sheet lowers, with both numbers, on its row and above the table, before anything is written; the summary says what each count was. The review finds the polish of a "new private shade" as the write does, with the same SQL (`lib/shade-identity.ts`): one that exists already, the catalog's too, is what the import changes, and its count is named like any other (`createTarget`). A second row of one polish says that it is skipped. The counts are read again when a review is resumed, and at the commit for matched rows and for new private shades alike, so the summary names the count that was replaced. What an import does is unchanged. **Open question for the owner:** may an import lower a count without being asked? Recommended: yes, as now that it is said in the review, because the sheet is the user's own inventory and importing it twice must give the same result; add a choice "Keep the higher count" for the whole file only if people report lost bottles.

**Account (M16).** `/account` has "Export your polishes" (CSV and JSON) with what the file leaves out, and the first step of "Delete account" offers the same.

**Not done here, because other files own it:** a shelf row does not show its `similarCount` yet, and a barcode scan's own look for dupes (`checkShelfDupe`) does not keep it; `/polishes` rows and the polish page do not show `<NoColorNote>` yet; the Expo app asks for any match and calls it a close dupe (`confirmDupes`, `withDupes`). The call sites are in the PR.

**For the beta** (compared with `origin/dev` at `f94389b3` by diff, not run there):

| Defect | On `dev`? |
|---|---|
| I3, the dialog for plainly different colors | Yes. `dupes.ts`, `thresholds.ts`, `add-guard-dialog.tsx` and the API are the same files. The fix needs `paleNeutralShare`, whose file `photo-match-distance.ts` is not on `dev`: bring that file along |
| I8, "Brand, name and color are enough" | Yes, the same sentence, on the form a scan leads to |
| M1, M2, and the archived polish's old count | No. The suggestions and the page after a save are only on this line, and `dev`'s form always sends the number |
| M16, no export on Account | Yes, the same page |
| M23, a count lowered without a word | Yes, the same import |

Tests: `packages/shared/src/color/dupe-distance.test.ts` (the audit's pair, the judged pairs, one pair for each constant, no jumps, finishes as sets), `packages/functions/tests/dupes.unit.test.cjs`, `private-matches.e2e.test.cjs` (moves, held counts, and that another user's private polish is in no suggestion, dupe list or hint), `apps/web/src/lib/{add-guard,capture-verdict,dupes,inventory-mode,inventory-run,manual-add-form,no-color,polish-import,rapid-add-shelf}.test.ts`, `apps/web/e2e/{polish-form,import,account,rapid-add-similar}.spec.ts`.
