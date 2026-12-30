# A Core Tools install try counts only when `func` runs (`dev`)

- ✅ On the E2E runners a try at installing Azure Functions Core Tools now counts only when `func --version` works, and a failed try is removed before the next one (#1170, 2026-12-29). The lines `dev-future` has had since #1100, applied to `dev`'s workflow. Workflow only.

## Why

The install is tried up to three times since #1097, because its installer gives up at the first network error (about 1 install in 60). A try counted as soon as `npm i -g` exited 0. The first run that needed a second try (on `dev-future`) got a `func` from it that could not be executed (exit 126), and the job failed later, in "Start the Functions host", with an error that did not name the install.

## What changed

In `.github/workflows/ci.yml`, step "Start Azurite, install Core Tools and Chromium":

- a try is `npm i -g azure-functions-core-tools@4 && func --version`;
- after a failed try, `npm rm -g azure-functions-core-tools` before the next;
- three failed tries still fail the step with "Azure Functions Core Tools did not install".

## Checked, and not

- The PR's own run ([52653505727](https://github.com/mattmck/swatchwatch/actions/runs/52653505727)): all three runners installed at the first try and the suites passed.
- **Not seen:** a run on `dev` where a retry was needed. It happens about once in 60 installs and cannot be forced from a PR.
