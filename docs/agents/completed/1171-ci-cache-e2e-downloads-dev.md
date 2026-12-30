# The E2E runners take their downloads from a cache (`dev`)

- ✅ On `dev` and `main`, Azure Functions Core Tools, Playwright's Chromium and the Ubuntu packages Chromium needs come from the Actions cache, and a small workflow stores them and `node_modules` where PRs can read them (#1171, 2026-12-29). The port of #1095 (`dev-future`). No test, app or test-host setting changed.

## What changed

- `.github/actions/setup-e2e-tools/action.yml`: copied from `dev-future` unchanged. What it stores, its keys, what it does on a miss or with a restored copy that does not run, and the measurements: `docs/agents/completed/1095-ci-cache-e2e-downloads.md` on `dev-future` (it comes to `dev` with the join).
- `.github/workflows/ci.yml`: the step "Start Azurite, install Core Tools and Chromium" calls that action. CI never stores: a PR's own entries are seen by that PR alone.
- `.github/workflows/warm-ci-caches.yml`, new: on a push to `dev` or `main`, two jobs that run only the setup actions. One stores `node_modules` (web, functions, shared), Core Tools and Chromium; the other stores the Mobile job's `node_modules`. With everything stored it restores and stops.
- **Core Tools was `@4`, now 4.17.0**, because a cache key needs a version. Raise `CORE_TOOLS` in the action by hand.
- The install tries from #1170 are in the action in the same form (a try counts when `func --version` answers the pinned version).

## Why a workflow of its own, not CI on push

A PR reads the caches of its own runs, of its base branch and of the default branch (`main`). CI runs on PRs only, so nothing was ever stored on `dev`: each PR downloaded the tools on all three runners, and stored about 970 MB of `node_modules` for itself (eight such entries filled most of the repository's 10 GB on 2026-12-29, which pushes other entries out). `dev-future` stores from a full CI run on push because nothing else would show that a merge broke it. `dev` deploys on push, so here the run on push only fills the cache: restores only when everything is stored (not timed yet), downloads after the lockfile, Playwright, the pinned Core Tools or the runner image changed.

A release PR (`dev` into `main`) reads `main`'s entries, which is why the workflow also runs there. Until the first release with this file, such a PR downloads as before.

## Checked, and not

- This PR's own run: nothing is stored for `dev` yet, so every runner took the miss path (download, three tries for Core Tools) and the suites passed.
- **Not seen before the merge:** the warm workflow itself (it runs on a push to `dev` only), and a hit on `dev`. The first push to `dev` after the merge stores; the PR after that should restore. The hit path was measured on `dev-future` with the same file.
- The repository's cache limit (10 GB, least recently read goes first) still applies. These entries are about 280 MB plus two `node_modules` entries per lockfile.
