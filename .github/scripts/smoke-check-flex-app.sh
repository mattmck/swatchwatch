#!/usr/bin/env bash
# Checks a freshly deployed Flex Consumption app (#894): it answers with data from the database, and
# it refuses the local-development token. The API recognizes Azure by environment variables that the
# hosting plan sets, so a new plan has to prove it.
#
# Usage: smoke-check-flex-app.sh <API base URL, ending in /api>
set -euo pipefail

API_BASE="$1"
ATTEMPTS="${SMOKE_ATTEMPTS:-6}"
DELAY="${SMOKE_DELAY_SECONDS:-10}"

status() {
  curl -sS -o /dev/null -w '%{http_code}' --max-time 60 "$@" || true
}

# The new package takes a moment to start answering.
for attempt in $(seq "$ATTEMPTS"); do
  code="$(status "$API_BASE/reference/finishes")"
  [ "$code" = "200" ] && break
  echo "Attempt $attempt: GET /reference/finishes answered $code"
  [ "$attempt" = "$ATTEMPTS" ] || sleep "$DELAY"
done
if [ "$code" != "200" ]; then
  echo "::error::The Flex app does not serve GET /reference/finishes (last answer: $code)."
  exit 1
fi
echo "The Flex app answers and reads the database."

code="$(status -H 'Authorization: Bearer dev:1' "$API_BASE/account")"
if [ "$code" != "401" ]; then
  echo "::error::The Flex app answered $code to a local-development token; expected 401. Send no users to it."
  exit 1
fi
echo "The Flex app refuses a local-development token."
