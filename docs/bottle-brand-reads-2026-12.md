# Brand reads that cost a match in Rapid Add (D11/D12 remainder, #636, 2026-12-24)

## Question

Launch-plan task D12 left three kinds of brand read uncovered: reads under the confidence gate
("kbs" for KBShimmer), misreads ("HipShimmer") and two-word reads. Which catalog bottles still end
as a question because of the brand, and is there a rule for each cause that finds the right shade
without one wrong match?

## Decision

1. **The target is already met.** The run on today's code and catalog matches **66 of 83** outright
   (target 62), 0 wrong. No brand rule was needed for that.
2. **8 of the 17 bottles that still miss are brand causes.** Four of them have no photo of the front,
   so no rule can find their brand.
3. **Ship one rule, "weak brands".** A brand read under the gate, or a brand printed in the bottom or
   box text, says where to look; only an exact name that no other catalog shade carries matches there.
   In replay it adds 2 bottles on the latest run (samples 212 and 222), so about 68 of 83, and makes no
   wrong match on ten runs.
4. **Leave misread brands as questions** (227, 283, and a fuzzy brand rule), and keep the gate at 0.6.

## Data

- Ten eval runs of 2026-12-24 and 25 on the 1600 px set (161 samples: 83 in the catalog, 78 not). Six use
  the current reader (`gpt-4o-mini`), four use others. The latest is the run after #627.
- Each sample's stored photo reads and resolver audit, and the dev catalog, all read-only.
- The real resolver and brand code re-run offline on those reads. On the latest run the old code gives the
  live verdict for 157 of 157 bottles (the other 4 matched by barcode and are left out).

Why 66 after 59 the evening before (#590): four bottles gained from two catalog names corrected in
between ("Truly Outrageous", "Clockwork Roses"), two from the short-name rule (#627), and a net one from
the reader answering differently (321 and 170 gained, 172 lost).

## Every catalog bottle the latest run did not match

| Sample | Bottle | Cause | Brand text read (confidence) | Should be |
|---|---|---|---|---|
| 215, 216 | ILNP Liberty | brand not read: only a box photo, which prints the name alone | "LIBERTY" (0) | ILNP |
| 318 | Starrily Hera | the same | "HERA" (0) | Starrily |
| 265 | Orly Anything Goes | brand not read: no front photo; the name read is "S30 DINA LLY" (unmatched) | "ANYTHING GOES" (0) | Orly |
| 222 | KBShimmer Just The Coolest | **brand read under the gate** | "kbs" (0.5) | KBShimmer |
| 212 | ILNP Hallucinate | **wrong brand read under the gate**, over a misread front | "Loud Lacquer" (0.5), front "LNP" (0.9) | ILNP |
| 227 | KBShimmer Snow Much Fun | brand misread, resolves to nothing | "Hush Hush" (0.5, then 0) | KBShimmer |
| 283 | Picture Polish Camelot | brand misread as another catalog brand | "Camelia Beauty" (0.9) | Picture Polish |
| 209, 210 | ILNP Curtain Call | name ambiguous: the catalog has the shade twice (13716, 14476) | right | |
| 290 | Picture Polish Morgana | name ambiguous: a neighbour's sticker in the bottom photo | right | |
| 287 | Picture Polish Guinevere | two weak names, a neighbour's sticker | right | |
| 289 | Picture Polish Morgana | color not confirmed (front name only) | right | |
| 230 | Le Mini Macaron Fleur Bleue | sticker read and OCR name differ | right | |
| 284 | Picture Polish Camelot | no name on the bottom photo | right | |
| 171, 172 | Bee's Knees The Right Way Isn't the Only Way | name weak: read with its collection, or marked incomplete | right | |

| Cause | Bottles |
|---|---|
| Brand not read (no front photo) | 4 |
| Brand read under the gate | 2 |
| Brand misread | 2 |
| **All brand causes** | **8** |
| Name ambiguous, or two names compete | 4 |
| Name weak, or not read | 3 |
| Name in the question band, not confirmed | 2 |

No two-word brand read goes unresolved on these bottles: "Loud Lacquer" and "Camelia Beauty" resolve, to the wrong brand.

## Rules compared

All rules act only when the session has no brand and did not match. "Scoped" means: search the pool of the
brands the signal names, accept only a strong name rule (`exact`, `alias`, `ocr_exact`) with all its guards,
and only when no other catalog shade carries the name.

| Rule | Latest run | After #590 | Repeat run (before #583) | gpt-5-mini | gpt-5.4-nano | Wrong, 10 runs |
|---|---|---|---|---|---|---|
| Gate removed: any resolved read is the brand | +1 | +1 | +1 | +2 | 0 | 0 |
| No conflict from a read under the gate | +1 | +1 | +1 | +2 | 0 | 0 |
| No conflict from any unresolved brand text | +1 | +1 | +1 | +2 | +4 | 0 |
| A unique exact name needs no brand | +5 | +5 | +5 | +7 | +8 | 0 |
| Scoped: an older read that resolves | 0 | 0 | 0 | 0 | +1 | 0 |
| Scoped: nearest brand, edit similarity ≥ 0.66 | +1 | +1 | +1 | +1 | +3 | 0 |
| Scoped: nearest brand, edit similarity ≥ 0.50 | +1 | +1 | +1 | +1 | +5 | 0 |
| Scoped: read under the gate | +1 | +1 | +1 | +2 | 0 | 0 |
| Scoped: brand in the OCR text | +1 | +1 | +1 | +1 | +1 | 0 |
| **The last two together (shipped)** | **+2** | **+2** | **+2** | **+3** | **+1** | **0** |

`gpt-4.1-mini` and `gpt-5.4-mini` gain nothing from the shipped rule. The 78 bottles that are not in the
catalog stay refused under every rule, and so does every bottle whose shade is taken out of the catalog.

**The set cannot tell these rules apart on safety.** With the current reader the shipped rule is not even
tried on one of the 78 bottles, and with the other readers on two. So each rule was also checked against the
whole catalog.

## What the whole catalog says

- **Names are shared across brands.** Of 13,689 names of 5 or more letters, 12.3% belong to another brand too.
  If a bottle's brand is missing from the catalog, its name belongs to exactly one other brand 8.5% of the
  time (6.2% for names of two or more words, 18.8% for single words). That is the wrong-match rate of "a
  unique exact name needs no brand", which looks free on the set.
- **Low-confidence reads are often wrong.** With the current reader over five runs, 18 reads under the gate
  resolved to a catalog brand: 14 right, 4 wrong ("Loud Lacquer" on ILNP). So they cannot be the brand.
- **Every wrong brand, forced.** Each of the catalog's other brands was given as a weak read to each bottle of
  the latest run (16,781 trials): 4 wrong matches (0.02%), on 303, 203, 204 and 325, whose names really
  exist once in the catalog, under another brand. (325 may be a right match: its label has no brand.) Without
  the "no other shade carries the name" condition the same test on the #590 run gave 9 instead of 4. With each
  catalog bottle's own shade taken out: 2 of 8,431 trials (321 Moonflower, 239 Aquarius).
- **One wrong weak brand, a perfect name, and the shade missing from the catalog:** 0.08% of names would match in
  that brand on average, 0.73% in the worst one (ILNP).
- **Short forms.** A text of 3 or more letters that starts one brand's name resolves to it. 66 three-letter
  openings do ("kbs", but also "pol", "min", "pot", "pic"), each to one brand; an opening two brands share
  resolves to none. "kbs" reaches KBShimmer only.
- **Nearest brand.** At 0.66 "HipShimmer" reaches KBShimmer and "LNP" reaches ILNP; "Hush Hush" reaches nothing
  even at 0.50. The gain with the current reader is sample 212, which the OCR
  text already solves.
- **OCR text.** Every catalog brand it spelled on the 161 bottles was the right one (once a second catalog row of
  it, "Lightslacquer.Com"), except the distributor printed on Le Mini Macaron ("Camelia Beauty LLC"). 31 catalog names contain another brand as a word
  ("Peanut Butter"), which is why it only scopes.

## Per cause

| Cause | Recommendation |
|---|---|
| Read under the gate | **Shipped**, scoped. Backed by two bottles over the runs (222, and 220 with `gpt-5-mini`) |
| Wrong read, but the right brand is in the bottom or box text | **Shipped**, scoped. 212, and with other readers 255 (Mooncat) and 315 (Starrily). Names under 4 letters (OPI, CND) are not looked for |
| Misread that resolves to nothing (227) | Stays a question, right shade first. Only "no brand needed" would match it |
| Misread as another catalog brand (283) | Stays a question. With the right brand it would still ask: only the front names it, and the color is far off |
| No front photo (215, 216, 265, 318) | Stays a question. In the app the front is asked for first; the set lacks the photo |
| Fuzzy brand spelling | Not shipped: nothing to gain with the current reader |

## Limits

- **Exact:** the replayed verdicts, given the stored reads. The rule leaves the photo walk unchanged (it reports
  no session brand and no exact name), so the walk would have taken the same photos.
- **Estimated:** "about 68 of 83" for the next run. The reader varies by about 2 bottles between runs, and the
  gain is 2.
- Runs before #585 stored no OCR lines. For those and the other readers, the lines of the same photo from a later
  run were used. The single rules in the table searched the older runs' unsplit OCR text, front included.
- The gain is one bottle per cause on the current reader, two of 44 different shades. How often real scans have a
  weak brand read is unknown; `metadata.resolver.audit.nameRules.weakBrand` now counts it.
- A wrong match remains possible: a weak read or a printed company name must point at the wrong brand, and that brand
  must be the only one with exactly the printed name.

## Better places to look next

- ILNP "Curtain Call" is in the catalog twice (a brand-store and a retailer row). Merging them should match two bottles.
- A collection printed under the name costs one or two bottles per run (170, 171, 172).
