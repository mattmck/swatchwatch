# The E2E runners take their downloads from a cache

- ✅ Azure Functions Core Tools, Playwright's Chromium and the Ubuntu packages Chromium needs come from the Actions cache (#1095, 2026-12-28, on `dev-future`). The step "Start Azurite, install Core Tools and Chromium" takes about 18 s instead of 30, and no longer waits for Ubuntu's package mirror or the Core Tools download. No test, app or test-host setting changed.

The logic is in `.github/actions/setup-e2e-tools/action.yml`; `ci.yml` calls it under the old step name.

## What is stored

| | In the cache | Key |
|---|---|---|
| Core Tools | 68 MB | runner OS and architecture, the pinned version (`CORE_TOOLS`, 4.17.0) |
| Chromium and ffmpeg (431 MB unpacked), 12 Ubuntu packages (22 MB) | 212 MB | runner image and its version, architecture, Playwright's version from `node_modules` |

- **Who stores.** Only runs on a push to `dev-future` with a miss. GitHub shows a PR the caches of its own runs, its base branch and the default branch, so what a PR stores helps nobody else and takes room from the rest. The merge of this PR is the first run that stores.
- **On a hit** `dpkg` installs the stored packages, so Ubuntu's mirror is not asked. That mirror was the slow one in the runs that took minutes. Caching the browser alone would not have helped: `--with-deps` runs `apt-get update` and downloads the packages every time.
- **On a miss**, or when `func --version` does not answer 4.17.0, a package does not install or Chromium does not start, everything is downloaded as before, with the three tries for Core Tools. A restore that hangs is given up after a minute (GitHub's default is 10).
- **Core Tools was `@4`, now 4.17.0** (what `@4` gives today), because a key needs a version. Raise it by hand. What a Node app does not run on (the .NET in-process hosts; the Java, PowerShell and Python workers) is removed after the install, on a miss too, so both ways run the same: 68 MB instead of 528.
- **A stored entry never changes.** To drop a bad one, or after changing what is stored, raise `CACHE_FORMAT`.
- **Not covered:** the checks start both programs, they do not read every file. A Core Tools copy that lacks a file only the host needs would pass and the host would not start. An interrupted restore does not get there: the action then reports no hit.

**Azurite is not cached.** On a runner, pulling its image (92 MB) took 4.2 s, and `docker load` of a saved copy 4.1 s, before the time to restore it: the time goes into unpacking 509 MB. It is now the slowest of the three, 8 to 16 s beside the others.

Playwright's documentation advises against caching browsers, because restoring takes about as long as downloading. For the browser alone that is true here; it is stored for the bad days and because the packages need an entry anyway.

## Before and after

Seconds of the setup step on each runner (restoring included), and the whole run.

| | Run | inventory | 1 of 4 | 2 of 4 | 3 of 4 | API, 4 of 4 | Whole run |
|---|---|---|---|---|---|---|---|
| Before | [52401561761](https://github.com/mattmck/swatchwatch/actions/runs/52401561761) | 25 | 24 | 25 | 30 | 32 | 8 min 7 s |
| | [52397556768](https://github.com/mattmck/swatchwatch/actions/runs/52397556768) | 30 | 33 | 24 | 32 | 31 | 7 min 47 s |
| | [52395844787](https://github.com/mattmck/swatchwatch/actions/runs/52395844787) | 27 | 28 | 26 | 36 | 28 | 8 min 14 s |
| | [52392417025](https://github.com/mattmck/swatchwatch/actions/runs/52392417025) | 25 | 34 | 29 | 42 | 24 | 8 min 6 s |
| | [52389774973](https://github.com/mattmck/swatchwatch/actions/runs/52389774973) | 38 | 34 | 27 | 32 | 32 | 7 min 33 s |
| Warm | [52430134624, attempt 1](https://github.com/mattmck/swatchwatch/actions/runs/52430134624/attempts/1) | 19 | 16 | 19 | 17 | 18 | 6 min 53 s |
| | [attempt 2](https://github.com/mattmck/swatchwatch/actions/runs/52430134624/attempts/2) | 21 | 15 | 14 | 18 | 18 | 7 min 11 s |
| | [attempt 3](https://github.com/mattmck/swatchwatch/actions/runs/52430134624/attempts/3) | 21 | 15 | 14 | 25 | 20 | 7 min 7 s |

Mean 30 s before, 18 s after. The whole run was 54 s shorter on average (7 min 57 s, 7 min 4 s), but the setup explains only about 12 s of that; the tests themselves vary by more than a minute between runs. The point is the bad days: 132 s and almost 7 minutes for this step in earlier runs (#1056, #1097).

| Tried | Run | Result |
|---|---|---|
| Nothing stored | [52425873214, attempt 1](https://github.com/mattmck/swatchwatch/actions/runs/52425873214/attempts/1) | 30 to 36 s, stored both, passed |
| A key nothing is stored under | [52433133578](https://github.com/mattmck/swatchwatch/actions/runs/52433133578) | 24 to 35 s, downloaded, passed |
| Restored copies broken, another way on each runner: cut `func.dll` and browser; empty folders; `func` not executable and one cut package; `func` gone and empty packages; another `func` and the "complete" mark gone | [52434240394](https://github.com/mattmck/swatchwatch/actions/runs/52434240394) | each noticed (two warnings per runner), downloaded, passed; 29 to 35 s, and 81 s on one |

The 81 s were Ubuntu's mirror again: 52 s for 29 MB that a warm runner does not ask for.

Every runner ran the same tests as before: 23, 212, 159 (5 skipped), 178 and 165 (3 skipped) browser tests, 309 API tests (1 skipped).

## The repository's cache limit

10 GB for the repository; it is full (10.7 GB on 2026-12-28), and GitHub deletes what was read longest ago first, and whatever was not read for 7 days. These two entries are 280 MB. Every `dev-future` run reads them, but on a day with about ten new PRs into `dev` and none here they can go; the next run then downloads and the next push stores them again. The runner image changes about weekly, which stores a second Chromium entry until the old one expires.

What fills the limit is not this: each PR into `dev` stores about 970 MB of `node_modules` for itself, because no run on `dev` stores them for all.

## For `dev`

`dev`'s `ci.yml` still downloads all three. **Its three tries around the Core Tools install lack the `func --version` check**: a try counts when npm says so, and the one that left a `func` that could not run (exit 126, #1100) would fail the step. To bring this over:

1. Copy `.github/actions/setup-e2e-tools/action.yml` as it is.
2. In `ci.yml`, replace the `run:` of "Start Azurite, install Core Tools and Chromium" and the two comment lines above it ("Three downloads that do not need each other…") with `uses: ./.github/actions/setup-e2e-tools` and `with: save: …`. That step is the only difference this change adds between the two workflows; the others (triggers, matrix, host settings) are older.
3. **Decide who stores.** `dev`'s workflow runs on PRs only, so `save: ${{ github.event_name == 'push' }}` would never store there, and PRs into `dev` do not see `dev-future`'s entries. It needs a run on pushes to `dev` (which would also end the 970 MB per PR above).

Without the cache, the smallest fix for `dev` is `&& func --version` in the retry, with `npm rm -g` after a failed try, as `dev-future` had it.
