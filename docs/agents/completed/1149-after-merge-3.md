# After the third merge of `dev`

- ✅ Three findings from the review of that merge (#1149, 2026-12-29; the merge: `1146-merge-dev-3.md`).

**1. `/unsubscribe` and the notch.** `dev`'s page had no `pt-(--safe-top)`, so its logo link was under the status bar of an iPhone held upright (12 px from the top, 47 needed). It has it now, and is in `e2e/safe-area.spec.ts`. The screens before the app (`account-gate.tsx`, with the name form and the email question) have no header and stay as they are: they center their content with 40 px above it. On a screen of 375 × 812 the tallest of them starts 106 px down; sideways the status bar takes nothing.

**2. A check of a thermal while the color job writes.** The check locks the `shade` row and changes only `shade_extra_color`. An UPDATE of the job that waited for that lock did not look at the check again, because the row it waited for had not changed, and wrote a new first color, so the check stopped counting. `lib/hex-remeasure.ts` now locks the shade first and then runs the guarded UPDATE, in one transaction. `tests/hex-remeasure.e2e.test.cjs` does it with two connections and fails with the code before. What the job may write is unchanged.

**3. The record of the merge** said that only thermals without a `vendor_hex` are left out of the job. The code leaves out every thermal whose check counts; the record and `docs/agents/hexes-and-images.md` now say so, with what it costs.

**Not verified:** a real iPhone, the job on real photos.
