# `dev` merged into `dev-future`, the fourth time

- ✅ Merge of `origin/dev` up to `23a32896` into `dev-future` (#1166, 2026-12-29). 2 commits: a garbled name is decoded when several copies fit (#1161), and polish colors are read with a newer AI model, with a job that reads stored ones again (#1164). 2 files conflicted, both docs. The merge before this one: `1146-merge-dev-3.md`.

## Conflicts

- **`docs/agents/hexes-and-images.md`:** this line's snap-step paragraph (with the thermal rule of the re-measure job), then `dev`'s new "Which model, and when not to snap", then this line's paragraphs on promoting and on the colors of a thermal. `dev` had not changed its shorter "Promote to vendor hex", so nothing of it is lost.
- **`packages/functions/README.md`:** the row of `hex-remeasure` says both what this line added (a checked thermal is left out) and what `dev` added (409 while the snap step is off). `dev`'s row of `hex-reread` is new.

## What merged without a conflict and was wrong

**1. The re-read job undid an admin's check of a thermal.** It had no guard, as the re-measure job had none before the third merge. A thermal without a `vendor_hex` shows its detected color as the first of its two, so a new one there makes the check stop counting (#1070). `lib/hex-reread.ts` now takes the rule of `lib/hex-remeasure.ts`: a thermal whose check counts (`thermalCheckHoldsSql`) is left out before the AI is asked, so it costs nothing, and the write locks the shade first and looks at the check again, because a check can be saved while the AI answers (#1149). `tests/hex-remeasure.e2e.test.cjs` runs its thermal cases for both jobs; the three about a check fail with `dev`'s code. The text of the job on the Backfills tab says so too.

**2. The count of the Backfills tab.** Both lines had raised it from 18 jobs and 88 numbers to 19 and 92, which merges without a conflict. It is 20 and 96.

## Looked at, and fine

- **Checked colors** (`manual_label`, also without a label, #1158). The re-read skips every polish with a `vendor_hex`, whatever set it, and writes `detected_hex` and its provenance only. It never reads a label. One typed while the AI is asked stays the color shown. Tested.
- **The re-measure job** now answers 409 while `HEX_DETECTION_SNAP_ENABLED` is off. Its thermal guard is unchanged.
- **Flags and settings.** #1164 adds no flag and no app setting, only two GitHub / Terraform variables (`OPENAI_COLOR_MODEL_NAME`, `OPENAI_COLOR_MODEL_VERSION`) that decide the value of `AZURE_OPENAI_DEPLOYMENT_HEX` and `_HEX_BATCH`. A deployment name stays out of `RUNTIME_SETTINGS`, so nothing to add there.
- **Prompt versions.** Neither line changed a vision prompt; `ai-color-detection.ts`, `hex-provenance.ts` and `hex-snap.ts` are the same on both. The re-read goes by the deployment that read a color, not by `PROMPT_VERSION`.
- **The garbled name.** `lib/brand-store-correction.ts` is `dev`'s. The new rename comes after the check for a protected polish, which covers every `manual_label` color, with or without a label, so a checked polish is still never renamed by an import.
- **CI** is this line's, unchanged. **Terraform and the deploy workflow** are `dev`'s, plus `BARCODE_PROMOTION_MIN_USERS` as before.

## Migrations

**None new.** The chain has 127 files, as after the third merge, and what the join needs is the same.

## Verified

- The build, type check and lint; unit tests of all packages (shared 790, functions 5,488 with 2 skipped, web 1,617, mobile 627, devtools 164 with 1 skipped); the API suites, 382 passed and one skipped as before, on a database built from the merged chain, with CI's placeholder AI settings, `AI_REPLAY_MODE=replay` and no background functions.
- On that host: `hex-reread` answers 401 without a sign-in, 403 to a user and a dry run to an admin; `hex-remeasure` answers 409 with the snap step off.
- The browser suite, with the new count of the Backfills tab, only in CI.

**Not verified:** a real run of the re-read job (it is paid, and replay has no recordings for it), the job on a phone or by eye on the Backfills tab, `terraform plan`, anything in Azure.
