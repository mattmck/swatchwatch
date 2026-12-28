# The browser suite runs on three runners (`dev`)

- ✅ CI checks a PR into `dev` or `main` in a little over 5 minutes instead of 7 to 8 (#1097, 2026-12-28). The behaviour of #1059 (`dev-future`), applied to `dev`'s own workflow and suite. No application code or test changed; in `playwright.config.ts` only the CI reporter did (blob, so the runners' results can be merged).

## Before and after

Wall time is the whole workflow, from its start to its last job. Runner time is the E2E jobs only (in brackets: each job rounded up to a minute, as GitHub bills a private repository; this one is public, where standard runners are free).

| | Run | Wall time | E2E runner time |
|---|---|---|---|
| Before, one runner | [52379544631](https://github.com/mattmck/swatchwatch/actions/runs/52379544631) | 6 min 39 s | 6.4 min (7) |
| | [52379373215](https://github.com/mattmck/swatchwatch/actions/runs/52379373215) | 7 min 32 s | 7.0 min (8) |
| | [52380908833](https://github.com/mattmck/swatchwatch/actions/runs/52380908833) | 7 min 54 s | 7.3 min (8) |
| After, three runners | [52383578769, attempt 1](https://github.com/mattmck/swatchwatch/actions/runs/52383578769/attempts/1) | 5 min 13 s | 10.9 min (14) |
| | [the same, attempt 2](https://github.com/mattmck/swatchwatch/actions/runs/52383578769/attempts/2) | 5 min 19 s | 11.8 min (14) |

The gain is smaller than on `dev-future` (23 to 26 minutes down to 7 to 9), because `dev`'s suite is: 191 browser tests that take 4 to 5 minutes, against 667 that take over 20. The same tests run as before: 191 browser tests, and 160 API tests of which 1 is skipped. #1086 then made it 211 and 175, on one runner 8 min 35 s ([52386282480](https://github.com/mattmck/swatchwatch/actions/runs/52386282480)).

**What the split does not fix:** slow downloads. Two runs before it took 10 min 41 s ([52376004622](https://github.com/mattmck/swatchwatch/actions/runs/52376004622)) and 12 min 45 s ([52377121845](https://github.com/mattmck/swatchwatch/actions/runs/52377121845)), because installing Chromium took 135 and 320 s instead of 20. Three runners meet that three times as often: in one of the first runs after it, Ubuntu's package mirror held one runner for almost 7 minutes and the check took about 11 ([52386918098, attempt 2](https://github.com/mattmck/swatchwatch/actions/runs/52386918098/attempts/2)). Caching the downloads is #1095. The Core Tools download failed on 3 of about 190 runners that day, so its install is now tried three times.

## How it is cut

- Three Playwright shards: when it was measured, 71, 59 and 61 tests, about 75, 90 and 135 s of tests (71, 70 and 70 since #1086). The first is the lightest and also runs the functions `test:e2e` suites (about 10 s).
- Four shards would be slower: Playwright cuts by number of tests, and shard 3 of 4 would hold five `rapid-add-*` files, about 145 s. Two would leave one runner with about 200 s of tests.
- No file has a runner of its own. The slowest, `rapid-add-phone.spec.ts`, takes about 50 s.
- Each runner builds shared types, functions and the static export itself, and fetches Azurite, Core Tools and Chromium at the same time.

## The "API E2E" check

A small job after the three, with the old name, which is a required check on `dev` and `main`.

| The run | "API E2E" |
|---|---|
| All three passed | passes (4 s) |
| One failed | fails, prints the failures, and uploads one merged `playwright-report` with traces and screenshots (about 20 s) |
| Cancelled | fails, where the old job said "cancelled": it runs on `always()`, because GitHub counts a skipped check as passing |
| Docs only | skipped, as before |

How to read a failure, run one shard locally and change the split: `docs/agents/dev-commands.md`, The E2E runners in CI.

## When `dev` is next merged into `dev-future`

Both lines now have this split, cut differently, so `ci.yml` will conflict. Keep **`dev-future`'s** copy of:

- the triggers, the concurrency group and the "Detect changes" job (it also runs on pushes to `dev-future`);
- the `e2e` matrix: five parts, the runner for `rapid-add-inventory`, the `files` patterns, and `FILES` in the "Browser tests" step; the API suites on its last shard (`dev`: on its first);
- the test host's settings: its extra flags, `BARCODE_PROMOTION_MIN_USERS` and `AZURE_STORAGE_CONNECTION`;
- "five" in the comments, and the matching lines in `README.md`, `apps/web/README.md`, `packages/functions/README.md` and `docs/agents/dev-commands.md` (one section "The E2E runners in CI", not two).

Take from **`dev`**: the three tries around the Core Tools install, the note that "API E2E" is required, and newer action pins if `dev` has them by then. The `api-e2e` job, the blob reporter and `.gitignore` are the same on both. When the join brings the bigger suite to `dev`, `dev-future`'s matrix is the one that fits it.
