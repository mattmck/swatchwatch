# Multi-color shades: design for a decision

Status: **option B's first slice is built** (#1070, 2026-12-28), behind the feature `multiColor`, which starts off. The owner
decided: thermals first, two flat colors with nothing in between, and labels every second color by hand. What was
built and how to use it: `docs/agents/completed/1070-multi-color-thermals.md`; the rules: `docs/agents/color.md`, Two
colors. Still open: everything under "Leave out of the first slice".

**What the code showed differently** (this text was written before #1040 to #1047 merged):

- `GET /api/catalog/nearest-colors` (#1044) is a second search route. It goes by either color too, and answers with
  the color that matched.
- The dupe rule is no longer plain OKLAB (#1046). It compares first colors, as planned; the second one is passed on
  to be drawn.
- `vendor_hex_source` has a third value, `user` (#1047). Undo gives a user's pick back as theirs, with or without a
  second color.
- The local catalog has 64 active color thermals (65 with another category), as counted here.
- "A save from the labeler writes one hex" was not enough: the plain labeler knows nothing of the second color and
  must keep it, so a request that leaves it out keeps it. On a polish that is no thermal it is dropped.
- A merge can take the copy's color only when the survivor's own color is not that state already.
- "Promote writes both colors with one audit row and one Undo" holds for the plain labeler. The Thermals page has a call
  of its own for save, remove and undo: the Undo of a promotion takes the first color with it, and that one may have
  been picked long before the second.
- A detection run can still move the first color of a polish whose color no admin picked (a merge can leave such a
  one). The check then ends by itself, and a pair within 0.05 is listed to be labeled again, as planned below.
- The label's second picture needs the same protection from the gallery cleanup as its first.
- A polish without any picture can be labeled by typing the two codes.
- One small table more, for "no picture shows both states", and three columns for who checked a pair, when, and
  with which first color.
- The finish is painted on swatches since the new look. Over two halves it hides them, so it is left out there.

This takes the earlier plan, `docs/superpowers/specs/2026-10-24-multi-color-shades-design.md` ("the
October plan"), answers its four open questions, checks it against the code on `dev-future` at
`1a9df886`, and cuts it down to a first slice. The October plan stays as the long-term picture.

**In one line:** build thermals first. Give each thermal one second color, picked by hand, show both, and
let color search find either. Leave magnetics and multichromes for later.

## Problem and who has it

A thermal polish is two colors: one when cold, one when warm. Multichromes shift with the angle.
Magnetics show a bright line over a base. The app stores one color per shade, so:

- A search for the second color misses the polish.
- The swatch shows half of the polish, with no hint of the rest.
- Looks, the Gap Map and duplicate warnings judge it by the one color a photo happened to show.

**Who has it.** Collectors of indie polish. Counts of active color shades in the shared local catalog
(read 2026-12-27; it was imported in November, so dev and prod differ):

| Kind (from `shade.finishes`) | Shades | With a measured color | Also tagged as another kind |
|---|---|---|---|
| Thermal | 64 | 50 | 6 |
| Magnetic | 473 | 395 | 98 are also multichrome or duochrome |
| Multichrome or duochrome | 287 | 249 | 98 are also magnetic |
| Any of the three | 720 | | |

The thermals come from nine brands: Mooncat 19, KBShimmer 12, Bee's Knees 11, Cirque Colors 9, Swamp
Gloss 7, and six more shades from four brands. We do not know how many of these the key user owns.

## What exists today

| Piece | Where | State |
|---|---|---|
| One display color | `resolveDisplayHex`: vendor, then detected, then a guess from the name | Unchanged since the October plan |
| Stored forms of it | `shade.color_family`, `shade.oklab_l/a/b`, `shade.hex_agreement`, all generated columns in `docs/schema.sql` | Unchanged |
| Finishes `thermal`, `magnetic`, `multichrome`, `duochrome` | `packages/shared/src/constants/finishes.ts` | Exist. An admin can set them in Hex Labeling |
| Color family `multichrome` | `shade_color_family()` in SQL, `classifyColorFamily` in TypeScript | Already set by the finish, whatever the color. A multichrome is under the Multichrome chip only |
| Hand labels | `color_training_sample`, one manual label per shade, one `hex`; "Promote to vendor hex" in `lib/vendor-hex.ts` | Exist. The local database has **no** manual label |
| A second color anywhere | — | **None**: no table, no column, no code |

**Where the October plan no longer matches the code**

| October plan says | Now |
|---|---|
| About 43 files use the display color | 63 source files without tests: web 28, mobile 13, functions 11, shared 11. Its conclusion holds more strongly: add beside the one color, do not replace it |
| React Native has no gradients, so add `expo-linear-gradient` | React Native's current documentation gives `backgroundImage: linear-gradient(…)` on a plain view without the "experimental" name used up to 0.87. The app is on 0.88.0 with the new architecture on. So a new package is probably not needed. **Not tried on a device** |
| `nearHex` can change on the server and old clients just ignore the new fields | **Not enough.** Both apps rank the rows again themselves from the one display color (next section). A thermal found by its cold color would drop to the bottom of the list with a low grade |
| Five surfaces need a rule | Since then: `within=`, `tone=`, `gap=`, trending Looks (`countsAsColor`), and Rapid Add's glass color check. All are in the table below |
| `buildNearHexDistanceSql` serves color search | It also feeds `buildMeasuredHexDistanceSql`, which the **bottle matcher** uses (`lib/bottle-resolver.ts`). Changing it changes what Rapid Add matches, and that needs the bottle replay |
| One `color_kind` per shade | 98 shades are magnetic and shift color, and 6 thermals are also one of the others. One kind with fixed roles cannot describe them |
| The warm state is "the room-temperature state the bottle shows" | Probably the wrong way round. See question 2 |

### Where each app ranks colors itself

`docs/agents/color.md` says: clients never rank a fetched page by color; they may rank only the fully loaded
owned collection. Checked by reading the code on `dev-future` at `1a9df886`; nothing was reproduced in a
browser or on a phone.

| Place | What it ranks | Within the rule? |
|---|---|---|
| Web Color Search, My Collection (`sortedPolishes` in `apps/web/src/app/(app)/polishes/search/page.tsx`) | The whole owned collection | Yes |
| Web Color Search, whole catalog | Nothing since #1040: the API's rows in the API's order, asked for with the colors the list is ranked by | Yes, **fixed by #1040** (was: the owned collection plus fetched rows, sorted again) |
| Web Have / Buy and palette snapping (`apps/web/src/lib/color-search-match.ts`) | Owned polishes; for the catalog the API's nearest polish per color (`GET /api/catalog/nearest-colors`) | Yes, **fixed by #1040** (was: the nearest of the same mixed rows) |
| Mobile By color, collection (`apps/mobile/src/components/color-search-panel.tsx:153`) | The whole owned collection (`listOwnedColorPolishes` loads every page) | Yes |
| Mobile By color, catalog (`matchesInOrder` in `apps/mobile/src/lib/color-search.ts`) | Nothing since #1043: the API's rows in the API's order | Yes, **fixed by #1043** (was: one fetched page of 50, sorted again) |
| Mobile "Goes with" (`apps/mobile/src/lib/goes-with.ts:59`) | Owned polishes | Yes |
| Web polish page, similar colors (`polish-detail-client.tsx:256-264`) | Nothing: it keeps the API's order and `colorDistance` | Yes |
| Photo Match, Looks | Ranked by the API, or chosen among its nearest rows, as `color.md` describes | Yes |

**For the coordinator: defects against that rule. Not fixed here.**

(1 to 3 were fixed by #1040, 4 by #1043.)

1. **Web, a chosen recommended palette can miss nearer polishes** (`page.tsx:721-724` with
   `apps/web/src/lib/color-search-nearby.ts:50-55`). The list is ranked against the palette's colors, but
   `listNearbyTargets` never asks the API for them. The rows come only from the shared context request: one
   page of 120 for up to 24 colors, without the tone or Wishlist filter. The page does not mark the list as
   provisional, because it only watches the list's own request (`:601-602`). The same mismatch exists when
   harmony colors are snapped to polishes: the request uses the colors before snapping, the ranking the ones
   after (`:729-730`). This one can show a wrong list.
2. **Web, Have / Buy can be wrong with several palette colors** (`color-search-nearby.ts:62-70`). The request
   stops at 24 colors. Three palette colors through six harmonies make 42, so later slots are judged on rows
   fetched for other colors.
3. **Web, the whole-catalog list is ranked again on the client** (`page.tsx:734-759`). Usually harmless: the
   rows were fetched for the same colors and the rule is the same. Until they arrive the page says so.
4. **Mobile, the catalog list is ranked again on the client** (`color-search-panel.tsx:155`, `:160`). Usually
   harmless for the same reason. Only ties differ (brand and name, against the API's shade id), and after a
   color change the old rows are shown in the new order, with a spinner, until the new ones arrive.

A small fix for 3 and 4 would be to keep the API's order and use each row's `colorDistance`. Merging that with
the owned list needs one shared function, which this design needs anyway (`nearestDistance`).

## Options

### Option A: say it, do not store it (small)

Use the finishes we already have. No migration.

- **Phone, 375 px:** a small mark on the swatch and a line on the polish page: "Changes color with
  heat", "Shifts color with the angle", "Magnetic: a line you pull with a magnet".
- **Desktop:** the same, and the words are also in the row for a screen reader.
- **Data and API:** none.
- **Rules kept:** no color rule changes.
- **Expo:** the same shared words function.
- **Could go wrong:** the finish itself is wrong. It comes from product text.
- **Main pieces:** one shared function from finishes to words, the web swatch pieces, mobile `Swatch`.

### Option B: thermals get a second color (medium, recommended)

- **Phone, 375 px:** the round or square swatch is split diagonally into two flat halves. The polish
  page names both: "Deep plum when cold, soft pink when warm". In color search a result found by its
  second color says "Matches when cold".
- **Desktop:** the same. The admin's Hex Labeling tab has a second eyedropper point for a thermal.
- **Data model:**

  ```sql
  CREATE TABLE shade_extra_color (
    shade_id  BIGINT NOT NULL REFERENCES shade(shade_id) ON DELETE CASCADE,
    position  SMALLINT NOT NULL CHECK (position BETWEEN 1 AND 3),   -- the first slice writes only 1
    hex       TEXT NOT NULL CHECK (hex ~ '^#[0-9A-F]{6}$'),
    role      TEXT NOT NULL CHECK (role IN ('cold', 'warm')),       -- widened when another kind comes
    label_id  BIGINT REFERENCES color_training_sample(training_sample_id) ON DELETE SET NULL,
    set_by_user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL,
    set_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    oklab_l DOUBLE PRECISION GENERATED ALWAYS AS ((hex_to_oklab(hex))[1]) STORED,  -- and oklab_a, oklab_b
    PRIMARY KEY (shade_id, position)
  );
  ```

  It holds only the **extra** color. The first color stays the display color. The October plan copied
  the first color into the stops too, so it needed a rule that one stop is never stored, a `color_kind`
  column with its own source column, and a deferred database trigger to keep them in step. None of that
  is needed here. The role says which state the extra color is; the display color is the other one.
- **API:** polish answers gain an optional `extraColors: { hex, role }[]`. A `nearHex` row gains an
  optional `colorDistanceRole`. The label routes under `/api/hex-labels-admin` accept the second point,
  and Promote writes both colors with one audit row and one Undo.
- **Rules kept:** `vendor_hex` is still written only by ingestion and Promote (D12). Ingestion never
  writes an extra color. The catalog write rule (#224) holds: users cannot set it. Every answer keeps
  the visibility of the shade itself, so a private shade's second color is not shown to others.
- **Expo:** `Swatch` and `ColorDot` draw two halves with two plain views. No package, no native change.
- **Migration and backfill:** one migration, no backfill. A thermal without a second color looks as
  today plus the mark from option A.
- **Could go wrong:** nobody labels, so nothing changes (see the owner's part below). A later detection
  run could change the first color to the other state; Promote prevents this because it pins the first
  color. When the two colors are within 0.05 of each other, draw one color and list the shade for
  relabeling. A shade merge must keep the survivor's extra color, or take the copy's when it has none.
- **Main pieces:** the migration; the label and promote routes; the Hex Labeling tab; one shared
  `nearestDistance(polish, target)`; `nearHex` and `within`; the swatch pieces on web and mobile.

### Option C: the October plan in full (large)

All kinds, up to four stops, gradients, matching everywhere, then AI labels.

- **Phone and desktop:** gradients for multichromes, a soft bright band for magnetics.
- **Data model:** `shade_color_stop`, `color_kind`, `color_kind_source` and the trigger.
- **API, rules, Expo:** as in the October plan.
- **Could go wrong:** 720 shades need labels before it shows much. The shades of two kinds (about 100)
  do not fit. A gradient between two unlike colors has a muddy middle that is on neither nail.
- **Size:** four pieces of work of about option B's size each, the last one with paid AI calls.

## How each surface treats a shade with two colors (option B)

| Surface | Found | Sorted | Counted | Drawn |
|---|---|---|---|---|
| Vendor, detected and name colors | Unchanged. The extra color is a fourth fact, never written into the three | — | `hex_agreement` unchanged | Two halves when an extra color exists |
| Color search, catalog (`nearHex=`) | By either color | By the nearer color, inside today's tiers: measured before guessed. The first color wins a tie | Total unchanged | Two halves, "Matches when cold" |
| Color search, own collection (client) | By either color | The same shared function as the server, or the order is wrong | — | Same |
| `within=` | A shade is in when either color is within the limit | — | Total counts it once | — |
| Color family chips, tone filter | First color only | — | Once | — |
| Gap Map squares, "What to add next" | First color only (`gap=`) | — | Once, on the first color's square. "Every owned color polish counts once" (#993) stays true | Two halves in the list |
| Looks, trending Looks, Pick for me | First color only | — | Once | The step shows two halves |
| Photo Match | Either color (slice 2) | By the nearer color, in `rankPolishMatches` | Once | Two halves |
| Duplicate warnings (`gradeDupe`) | First color only in slice 1. Slice 2: two thermals are duplicates only when both colors are close | As today | As today | Two halves |
| Rapid Add's glass color | First color only, on purpose | — | — | The result card shows both |
| Shared wishlist and shared look | Not a search | — | — | One color in slice 1. The public answers are allowlists, so nothing leaks by accident |
| Export | One column "Other colors" at the end, ignored on import | — | — | — |

## Recommendation

**Build option B, with option A inside it.** The first slice, in this order:

1. The words and the mark from the finishes (option A). Useful alone, no migration.
2. The table, the second eyedropper point and Promote, for thermals only.
3. Two halves on the polish page, the lists and color search, on web and mobile.
4. `nearHex`, `within` and both clients' own ranking by either color, through one shared function.

Why thermals: the two colors are truly different, the count is small enough to do by hand, and the
result is easy to check. In the local catalog 30 of the 64 have more than one picture, 19 have one,
and 15 have none (Bee's Knees 11, Holo Taco 2, Cracked 2). A shade whose pictures do not show both
states waits.

**Leave out of the first slice:** magnetics and multichromes, gradients, `color_kind`, AI labels, a
second Gap Map square, duplicate rules, Photo Match, the bottle matcher, and letting users set a color.

**The owner's part.** Someone has to pick the second color for up to 64 shades, by eye, in Hex Labeling.
Without that, only the mark and the words change. This is the real cost of the feature.

## Open questions for the owner

The first four are the October plan's.

1. **Is a magnetic's pulled line a real second color to search by?**
   *Recommended: no, it is decoration, and not in the first slice.* The line moves with the magnet and
   covers part of the nail. Magnetics are the largest group (473), so a wrong line color would spoil
   many searches. When magnetics come, draw the line and leave it out of matching. The 98 magnetic
   multichromes should then be treated as multichromes.
2. **Is the warm state a thermal's first color?**
   *Recommended: neither state by rule.* Keep whatever the measured color is now, and record which state
   the second color is. The October plan says the bottle shows the warm state at room temperature. Two
   product listings found on 2026-12-27 give about 28 °C as the change point
   (<https://shop.app/products/9714537759027/broken-promises>,
   <https://shop.app/products/8791226745139/never-found-it>). A bottle in a normal room is colder than
   that, so it should show the **cold** state. This is reasoned from two shades, not measured, and
   formulas differ. Moving the first color for 64 shades would also move their family, their Gap Map
   square and their duplicate warnings, for no gain.
3. **A smooth gradient or a hard split?**
   *Recommended: a hard diagonal split for two colors.* It reads at 16 px, both colors are true, and it
   needs no new package. Use a gradient later for multichromes, where the in-between colors are real.
4. **Do thermals belong to two color families?**
   *Recommended: one, the first color's, for both the Gap Map and the filter chips.* The Gap Map's
   squares, tiles and lists agree because each polish counts once. Two families would make the totals
   disagree with "My Collection". Color search already finds the second color. If people miss it in the
   chips, widen `family=` later: a filter does not count, so that is safe.
5. **Will you, or the key user, label the thermals?**
   *Recommended: decide this first.* If the answer is no, build only option A.
6. **May the Mooncat and KBShimmer thermals go first?**
   *Recommended: yes.* They are 31 of the 64, and 29 of those have more than one picture.

## How it would be tested

- **Shared unit tests:** `nearestDistance` with no, one and equal colors; the tie rule; the words from
  finishes; two colors closer than 0.05 drawn as one.
- **SQL and TypeScript agree:** extend `tests/near-hex.unit.test.cjs` with shades that have an extra
  color, for the order, for `within=`, and for a page past the end (its count is a separate query).
- **No change for everyone else:** the same `nearHex` request on a catalog without extra colors gives
  the same rows in the same order as before.
- **Live-host e2e:** label, promote, read, undo; a private shade's extra color is not visible to a
  second user; a shade merge keeps the right color.
- **Playwright at 375 px and desktop:** a thermal searched by its second color is first, shows both
  halves and says which state matched.
- **Bottle replay:** still 0 wrong. It should not change at all, because the matcher keeps using the
  first color only.
- **By eye:** the split at 16, 24 and 48 px in light and dark, on a real phone.

**Not checked for this document:** dev or prod counts, whether the finishes tagged `thermal` are right,
any thermal's pictures, gradients on a device.
