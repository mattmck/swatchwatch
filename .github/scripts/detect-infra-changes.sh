#!/usr/bin/env bash
# Prints infra_changed=true|false for Deploy Dev and Deploy Prod: did any commit
# since the last successful run of that workflow touch infrastructure? Everything explanatory goes to stderr.
#
#   LAST_DEPLOYED_SHA  head commit of the workflow's last successful run ("" if unknown)
#   CURRENT_SHA        commit being deployed
#
# It compares with the last deploy, not the previous push: each workflow runs one at a
# time and a newer push replaces the waiting run, so a replaced (or failed) run's infra change has to
# be picked up by the next run. When unsure it answers true; an unchanged plan applies nothing.
set -euo pipefail

LAST="${LAST_DEPLOYED_SHA:-}"
CURRENT="${CURRENT_SHA:?CURRENT_SHA is required}"
PATTERN='^(infrastructure/|\.github/workflows/deploy-infra\.yml$|\.github/scripts/check-function-app-settings\.sh$)'

if [ -z "$LAST" ] || ! git merge-base --is-ancestor "$LAST" "$CURRENT" 2>/dev/null; then
  echo "Last successful deploy '$LAST' is unknown or not behind $CURRENT; treating infrastructure as changed." >&2
  echo "infra_changed=true"
  exit 0
fi

# Every commit's files, not the net diff: a change that was applied by a run that failed later
# and then reverted has no net diff but still has to be applied. The git call is kept out of
# the grep pipeline so a failure stops the job instead of reading as "no changes".
FILES="$(git log -m --no-renames --name-only --pretty=format: "$LAST..$CURRENT")"
CHANGED="$(printf '%s\n' "$FILES" | grep -E "$PATTERN" | sort -u || true)"

if [ -n "$CHANGED" ]; then
  printf 'Infrastructure changes since %s:\n%s\n' "$LAST" "$CHANGED" >&2
  echo "infra_changed=true"
else
  echo "No infrastructure changes since $LAST." >&2
  echo "infra_changed=false"
fi
