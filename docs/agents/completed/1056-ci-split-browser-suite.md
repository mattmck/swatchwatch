# The browser suite runs on five runners

- ✅ CI checks a PR in 7 to 9 minutes instead of 23 to 26 (#1056, 2026-12-28, on `dev-future`). No application code or test changed; in `playwright.config.ts` only the CI reporter did (blob, so the runners' results can be merged).

## Before and after

The one "API E2E" job spent 20 to 24 of its 22 to 26 minutes in the browser suite (667 tests, one worker, because they share one dev user and one database).

Wall time is the whole workflow, from its start to its last job. Runner time is the E2E jobs only (in brackets: each job rounded up to a minute, as GitHub bills a private repository; this one is public, where standard runners are free). The other jobs did not change: about 5 minutes of runner time together.

| | Run | Wall time | E2E runner time |
|---|---|---|---|
| Before, one runner | [52359183348](https://github.com/mattmck/swatchwatch/actions/runs/52359183348) | 23 min 8 s | 22.6 min (23) |
| | [52340271455](https://github.com/mattmck/swatchwatch/actions/runs/52340271455) | 23 min 52 s | 23.3 min (24) |
| | [52348639513](https://github.com/mattmck/swatchwatch/actions/runs/52348639513) | 25 min 49 s | 25.6 min (26) |
| After, five runners | [52372690271, attempt 1](https://github.com/mattmck/swatchwatch/actions/runs/52372690271/attempts/1) | 7 min 5 s | 31.2 min (35) |
| | [the same, attempt 2](https://github.com/mattmck/swatchwatch/actions/runs/52372690271/attempts/2) | 8 min 49 s | 34.2 min (38) |

So a PR is checked about three times as fast for about a third more runner time. In attempt 2 Ubuntu's package mirror was slow for one runner (132 s for a step that takes 25); the others were done after 7 min 35 s. Every runner spends 75 to 95 s on setup before its first test or build of the site, and about 25 to 35 s on that build.

## How it is cut

- `rapid-add-inventory.spec.ts` has a runner of its own: 23 tests, almost 5 minutes. Playwright shards by number of tests, so an even split put that file and the other `rapid-add-*` files in one shard of 8 minutes beside others of 4.
- The other 41 spec files are four Playwright shards. The last is the lightest and also runs the functions `test:e2e` suites (15 to 25 s), so they need no runner, and no setup, of their own.
- Each runner builds shared types, functions and the static export itself (about 30 to 35 s). A build job would take about as long as CI's "Build" job (35 to 56 s) plus the upload, the download and the wait for another runner, before any shard could start.
- Azurite, Core Tools and Chromium are fetched at the same time (25 to 34 s; about 45 s one after the other).
- Four runners were tried first: 8.5 and 9.3 minutes. The same tests take up to 20 % longer on a slow runner.

## The "API E2E" check

A small job after the five, with the old name. **A required check should be named `API E2E`**, never one of the "E2E (…)" jobs.

| The run | "API E2E" |
|---|---|
| All five passed | passes (3 s) |
| One failed | fails, prints the failures, and uploads one merged `playwright-report` with traces and screenshots (about 30 s) |
| Cancelled | fails, where the old job said "cancelled": it runs on `always()`, because GitHub counts a skipped check as passing |
| Docs only | skipped, as before |

On 2026-12-28 the rules of `dev` and `main` require only "Unit Tests", so "API E2E" does not block a merge there.

How to read a failure, run one shard locally and change the split: `docs/agents/dev-commands.md`, The E2E runners in CI.
