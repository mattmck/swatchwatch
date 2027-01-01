- ✅ Thermals in two colors (#1070, 2026-12-28; migrations 20261228230000000_multi-color-feature, 20261228230100000_shade-extra-color, 20261228230200000_shade-extra-color-checked-first; feature `multiColor`, **off**)

A thermal polish has one color when cold and another when warm. The app stored one. Now an admin picks the second by hand, a search by color finds the polish by either, and every page draws both as two flat halves. The rules are in `docs/agents/color.md` (Two colors), labeling in `hexes-and-images.md`, the drawing in `design.md`; the design is `docs/designs/multi-color-shades.md`, option B, first slice.

**With the feature on** a thermal has a thermometer beside its name ("Thermal: changes color with temperature"), from its finish alone. A labeled one is two halves in every list, on the polish page, in looks, on the Gap Map, in the mani log, the wear panels, the dupe lists and Rapid Add's card; its name in words is "Dark purple when cold, pale pink when warm"; Color Search says "Matches when warm" on a row found by the second color. With it off the pages are as before.

**In the Expo app** the same, behind the same feature: `Swatch` and `ColorDot` in two halves from two plain views, both colors named on the polish screen and in each row's accessibility label, "Matches when warm" in By color. Seen only as rendered screens in tests: nobody has looked at it on a phone.

**Whatever the feature says** `nearHex=`, `within=` and `nearest-colors` go by either color. So a user can meet a labeled thermal in a search for its second color without being told why. Set the feature to "admins" while labeling and to "everyone" when enough are done.

## The owner's part

Labeling is by hand, on purpose: about 64 polishes. On a phone or a computer:

1. **Admin → Hex Labeling → "Thermals, two colors".** "To label" lists what is left, the polishes most people own first. The numbers on the three buttons say how many are left, labeled, and without a usable picture.
2. **Label.** "Cold" is chosen first: tap the polish on the picture where it is cold. "Warm" is then chosen: tap where it is warm. On a nail the tip is usually the cold color and the part near the skin the warm one; the bottle in a room is usually cold. The two colors may come from two pictures.
3. **Look.** Both points stay on the picture. The two colors, their names, and the swatch as users will see it are beside it (under it on a phone). For glitter, raise "Area to average" to 41 or 61 pixels, or the point may be one flake. Wrong way round? "Swap cold and warm". To correct one, choose it and tap again, or type its code.
4. **"Main color"** is the one the Gap Map and the color families go by. The page proposes the one nearer to the color the polish has today, so nothing moves on people's Gap Maps. Leave it unless the other one is plainly how the polish is known.
5. **Save both colors.** Users see them at once (if the feature is on), up to 90 seconds later on a page they had open. "Undo" in the message takes the whole change back.
6. **No picture shows both colors?** Say so with that button. The polish moves to "No picture", where those without any picture are too; "Put back" returns it. **With the bottle at hand** label it there all the same: "Label", then type the two color codes. On a computer with Chrome or Edge, "Pick from the screen" takes them from a photo of yours that is open beside the page. No point is kept, and the check says so.
7. **Correct later:** "Labeled", search by brand or name, "Change" or "Remove". Remove takes only the second color; the main color stays. Each has one Undo, which brings back exactly what was there, and is one line in the audit log. Undo says no when the colors were changed again since.
8. **Check a batch:** "Check 12 one by one" shows each label not yet checked with its picture and points: "Looks right" (kept with your name and the date), "Fix", or "Later". It is unchecked again as soon as one of the two colors is another, also when a detection run changed it. If the two have become nearly the same, the polish is back under "To label" and says so.

**How many there are** (local copy of the catalog, 2026-12-28, so dev and prod differ): 64 thermals. 15 have no picture at all (Bee's Knees 11, Holo Taco 2, Cracked 2). 49 have pictures: 30 more than one, 19 exactly one. Which of those show both states has to be seen: the picture files of 42 are missing on this machine, and of the 7 that could be looked at, 3 show both states clearly (Swamp Gloss Gwenom, Jetskis Are Awesome!, Weapon of Choice) and 4 do not clearly.

## Decided while building

- **The second color belongs to the label.** The plain labeler, which knows one color, keeps it when it saves a thermal, drops it on any other polish, and names it before it publishes it.
- **Saving, removing and Undo** are one transaction and one audit row each. The row keeps how the first color, the second and the label were, and Undo puts back exactly that. Nothing there touches a first color the admin did not change, or makes one the brand's that nobody picked (review of #1083: the first version undid the whole promotion).
- **Two colors within 0.05 OKLAB are refused** in words, and drawn as one if the first color later moves that close.
- **A merge** keeps the survivor's second color or takes the copy's. Not when the survivor's own measured color is that state already: "warm" would then name the wrong half. It is back on the list.
- **No index.** The large catalog answers as fast as before (`color.md` has the numbers).
- **Other finishes that change:** the catalog has `magnetic`, `multichrome` and `duochrome`. They have no mark and no second color.

**Not in this slice:** those three, gradients, AI labels, colors set by users, a second Gap Map square, dupes by both colors, Photo Match and the bottle matcher by both colors, shared pages (a test holds that they do not carry it).

**Tests:** `packages/shared/src/color/extra-colors.test.ts`; `packages/functions/tests/multi-color.e2e.test.cjs` and `multi-color-remove.e2e.test.cjs` on a live host, `vendor-hex`, `near-hex` and `hex-labels` unit tests; `apps/mobile/tests/thermals.test.tsx`; `apps/web/e2e/thermals.spec.ts` and `admin-thermals.spec.ts` at 375 px and 1280 px.

## Changed after

- **#1112:** when a save, a removal or an Undo went through but the second color could not be read back, the admin got a bare server error and no Undo. The answer is now 200 with the `undoId`, without `extraColor`: the page says it is saved, offers Undo and reloads the list.
