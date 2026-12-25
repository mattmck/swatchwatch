# Color rule for strong names in the bottle matcher (D13, #621, 2026-12-24)

## Question

A printed name that scores in the question band (0.75 up to 0.92) matches only when the measured
glass color is within 0.05 OKLAB (`colorHigh`) of the shade's stored color. Otherwise Rapid Add
asks. Is there a rule that turns some of these asks into correct matches without one wrong match?

## Decision

1. **Leave the color band alone.** Every wider or relative color rule looks free on the labelled
   set, but color hardly tells the right shade from its neighbours, and the set has almost no bottle
   that could show the damage.
2. **Ship one name rule instead.** Two of the four asks were not color problems. The sticker had
   been read letter for letter ("HERA", "E = mc²"), but names under 5 letters never got the `exact`
   rule. Now such a name is `exact` when it spells the verified closed-set pick and no other name of
   the brand is one letter away (`spellsListedName`, `shortNameMinLead` = 0.4).

In replay this gives 2 more correct matches on the latest run, 0 wrong matches on nine runs, and two
photos fewer for each of three bottles.

## Data

- Nine eval runs of 2026-12-24 on the 1600 px set (161 samples: 83 in the catalog, 78 not), five of
  them with the current reader (`gpt-4o-mini`). **The 83 samples are only 44 different shades**,
  most of them photographed twice, so counts below are not independent.
- Each sample's stored photo reads and resolver audit (`capture_frame`, `capture_session`), and the
  dev catalog, all read-only.
- The real resolver code was re-run offline on the stored reads. It gives the live answer for every
  sample of the last three runs once the shades renamed or added on dev that evening are set back.
  Bottles that matched by barcode (3 or 4 per run) are not affected and are left out of the replay.

## Asks of the latest run (after #590)

These four in-catalog bottles asked because the name was in the band and the color did not confirm it.
The runs before #585 had 7 to 9; the OCR rule solved the rest.

| Sample | Bottle | Name score, and why | Color to the right shade | Runner-up by name (score, color) | Wider band 0.16 | Relative color | Score ≥ 0.90 | Short exact name (shipped) |
|---|---|---|---|---|---|---|---|---|
| 319 | Starrily Hera | 0.900, verified pick at the model's own confidence | 0.160 | Heart Breaker (0.11, 0.188) | match | match | match | match, after 2 photos |
| 316 | Starrily E=mc^2 | 0.900, the same | 0.071 | Mocha (0.10, 0.127) | match | match | match | match, after 2 photos |
| 289 | Picture Polish Morgana | 0.750, `front_exact` only | 0.131 | Butterfly (0.13, 0.139) | match | match | ask | ask |
| 284 | Picture Polish Camelot | 0.750, `front_exact` only | 0.397 | none by name; nearest color 0.038 | ask | ask | ask | ask |

Two more bottles sit in the band but ask for another reason, so no color rule applies: 230 (Fleur
Bleue, color 0.037, the sticker read and the OCR name differ; the eval files it under
`color_not_confirmed`) and 287 (Guinevere, two weak signals for two shades).

What happened to 319 and 316: the bottom photo was read exactly ("HERA" at confidence 0.9, "E = mc²"
at 1.0) and the bottle matched there. Without the `exact` rule the early verdict did not end the
walk. The box photo then came back as "HERBA", or the same "E = mc²" at confidence 0.9 instead of
1.0, and the match became a question. In the run after #583 the model said 1.0 and both matched.

## Rules compared

In every rule the name is in the band and the next name scores below 0.5.

- **Wider band (W)**: the color is within Z instead of 0.05.
- **Relative color (R)**: no other of the top five is closer in color by more than 0.05.
- **Score only (S)**: the name score is at least 0.90, whatever the color.
- **No color (N)**: a clear lead is enough. The upper bound.
- **Short exact name (E)**: the shipped rule, replayed photo by photo.

Extra correct matches, and new wrong matches:

| Rule | Latest run (after #590) | Run after #585 | Repeat run before #583 | Wrong, 5 runs of the current reader | Wrong, 4 runs of other readers | Not-in-catalog bottles |
|---|---|---|---|---|---|---|
| W 0.10 | +1 | +1 | 0 | 0 | 1 | all refused |
| W 0.16 | +3 | +3 | +4 | 0 | 1 | all refused |
| W 0.20 | +3 | +4 | +5 | 0 | 1 | all refused |
| W 0.30 | +3 | +4 | +5 | **1** | 2 | 258 and 286 matched wrongly |
| R 0.05 | +3 | +4 | +5 | 0 | 1 | all refused |
| S 0.90 | +2 | +2 | +1 | 0 | 0 | all refused |
| N | +4 | +5 | +7 | **1** | 2 | 258 and 286 matched wrongly |
| **E (shipped)** | **+2** | **+2** | **+2** | **0** | **0** | all refused |

The E row was replayed again with the final, stricter lead (every other shade's name counts) and did
not change. Per run E gains 2, 2, 0, 2 and 2 with the current reader (after #583 both bottles had
already matched) and 2, 2, 1 and 1 with the other readers.

With the right shade taken out of the catalog (so any match is wrong), W, R, S and E still match
nothing on the current reader; N matches one bottle wrongly in three of the five runs.

## Why not a wider color band

- **Color is a weak witness.** Over 71 glass photos (37 shades), and all other shades of the same brand:

  | Color distance within | 0.05 | 0.10 | 0.16 | 0.20 |
  |---|---|---|---|---|
  | the right shade | 10% | 37% | 52% | 56% |
  | any other shade of the brand | 1% | 8% | 22% | 34% |

  At 0.05 a hit is about ten times likelier for the right shade; at 0.16 about 2.4 times.
- **Wrong shades reach the top of the band at the same distances.** Over the nine runs: 0.076 and
  0.129 (Guinevere, read off a neighbouring bottle, for Morgana), 0.085 (My Baby Blue), 0.235,
  0.252 and 0.258. Right shades that asked range from 0.053 to 0.592. With a wider band only the
  front's name would stop 0.076, 0.129 and two of the three 0.258 cases.
- **The set cannot show the risk.** Of the 78 bottles not in the catalog, only 2 or 3 per run have a
  shade in the band at all, so "0 wrong" there is weak evidence.
- **The catalog can.** If a bottle's shade is missing and its name is read perfectly, 47 names point
  by edit distance to a different polish of the same brand (Polly / Lolly, Demon / Lemon, Slay the
  Day / Seas the Day). With the color errors measured above, about 2% of the 36 pairs that have
  colors pass at 0.05 and about 22% at 0.16. Such names are rare (0.3% of the catalog), but the
  launch criterion is no wrong match, and the prize has shrunk: with the short-name rule in, W 0.16
  adds one bottle on the latest run, 289, whose bottom photo shows another bottle's sticker.
- **Score only (S)** trusts the model's own confidence, and with the short-name rule in it adds
  nothing on the latest run.

## Why the short-name rule is safe

- It adds no new kind of evidence. A name of 5 or more letters read letter for letter already matches
  this way, and "HERA" already matched by trigram on the bottom photo alone.
- It needs a complete read that equals the verified pick, one owner of that name in the brand, and a
  lead of 0.4. The lead matters: 63 of the catalog's 364 names of 3 or 4 letters have a sibling one
  letter away (Lila / Mila, No. 44 / No. 24), against 107 of 13,689 longer ones. The guard also counts
  names under 3 letters, label words and names two shades share, so 76 of the 364 keep today's
  behaviour.
- The front's name still vetoes the match, and the walk still ends only once the front was seen.

## Limits

- **Exact:** the replayed decisions, given the stored reads. No model was called.
- **Estimated:** where the new rule ends a walk early. The replay cuts the stored photos at the point
  where the planner would stop, and assumes the earlier reads would have been the same.
- The gain is two samples of two shades from one brand (a third sample, 317, only ends sooner). The
  rule covers 288 catalog names (2%), but how often it helps real users is unknown.
- The set has no bottle whose short name was misread as another real short name. The sibling guard
  comes from the catalog, not from an observed failure.
- The twin pairs were filtered by hand to drop spelling variants of the same polish, and the 22% is
  a simulation, not a measured rate.
- Since the runs, dev renamed "Clockwork Roses - Shimmer" and "Truly Outrageous Topper" to the
  printed names. In replay that alone turns four more asks into matches (312, 313, 193, 194), so the
  next run should rise by about six in all. Only 316, 317 and 319 belong to this change.

Look at the color rule again when stored colors improve, or when the set has at least 30 bottles
whose shade the catalog lacks but whose brand has a near name.
