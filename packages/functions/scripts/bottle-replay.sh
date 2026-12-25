#!/usr/bin/env bash
#
# bottle-replay.sh — score the bottle resolver on recorded AI answers (#543).
#
#   npm run eval:bottle:replay --workspace=swatchwatch-functions                    # score; no Azure, no spend
#   npm run eval:bottle:replay --workspace=swatchwatch-functions -- record          # new catalog snapshot + new recording (paid)
#   npm run eval:bottle:replay --workspace=swatchwatch-functions -- record-missing  # only calls without a recorded answer (paid)
#
# Loads the recording's catalog snapshot into a local replay database, starts a Functions host on it,
# runs eval:bottle on the local photos and stops the host. A replay is compared bottle for bottle
# with the recording's baseline (baseline.json, written by the first replay after a recording) and
# exits 1 when a call had no recorded answer.
#
# Environment:
#   BOTTLE_EVAL_PHOTOS   eval:bottle:import folder (default ~/Pictures/swatchwatch-bottle-eval/2026-11-1600)
#   BOTTLE_REPLAY_DIR    recording: catalog/, ai/, host.env, baseline.json (default <photos>-replay)
#   REPLAY_SOURCE_PSQL   record: psql command for the catalog to snapshot (default psql with PG*)
#   REPLAY_PORT, REPLAY_PGDATABASE, REPLAY_PGPORT   7171, swatchwatch_replay, 55432 (npm run dev:infra)
# Arguments after the mode go to eval:bottle (--only, --limit, --verbose).
set -euo pipefail

MODE=replay
case "${1:-}" in
  replay | record | record-missing) MODE="$1"; shift ;;
  -h | --help) sed -n '2,20p' "$0"; exit 0 ;;
esac

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
PHOTOS="${BOTTLE_EVAL_PHOTOS:-$HOME/Pictures/swatchwatch-bottle-eval/2026-11-1600}"
DIR="${BOTTLE_REPLAY_DIR:-$PHOTOS-replay}"
export REPLAY_PORT="${REPLAY_PORT:-7171}" REPLAY_PGDATABASE="${REPLAY_PGDATABASE:-swatchwatch_replay}" REPLAY_PGPORT="${REPLAY_PGPORT:-55432}"
API="http://localhost:$REPLAY_PORT/api"

[ -d "$PHOTOS" ] || { echo "no photo folder at $PHOTOS (set BOTTLE_EVAL_PHOTOS)" >&2; exit 1; }
if curl -s -m 2 -o /dev/null "http://localhost:$REPLAY_PORT/"; then
  echo "port $REPLAY_PORT is in use (set REPLAY_PORT)" >&2
  exit 1
fi
# Sleep cuts requests off and they are recorded as failures (#640).
if command -v caffeinate > /dev/null; then caffeinate -is -w $$ & fi

(cd "$ROOT/../.." && npm run build:shared > /dev/null && npm run build --workspace=packages/functions > /dev/null)

if [ "$MODE" = record ]; then
  if [ -d "$DIR/ai" ]; then
    echo "$DIR already holds a recording: move it away, or set BOTTLE_REPLAY_DIR" >&2
    exit 1
  fi
  "$HERE/bottle-replay-db.sh" snapshot "$DIR/catalog"
fi
"$HERE/bottle-replay-db.sh" load "$DIR/catalog"

LOG="$DIR/host-$MODE.log"
"$HERE/bottle-replay-host.sh" "$MODE" "$DIR" > "$LOG" 2>&1 &
HOST_PID=$!
trap 'kill "$HOST_PID" 2> /dev/null || true; wait "$HOST_PID" 2> /dev/null || true' EXIT
for _ in $(seq 1 90); do
  kill -0 "$HOST_PID" 2> /dev/null || { echo "the host stopped; see $LOG" >&2; tail -n 5 "$LOG" >&2; exit 1; }
  curl -sf -m 5 -o /dev/null "$API/reference/finishes" && break
  sleep 2
done

RESULTS="$DIR/results/$MODE-$(date -u +%Y%m%dT%H%M%SZ)"
CODE=0
(
  cd "$ROOT"
  env -u DATABASE_URL PGHOST=localhost PGPORT="$REPLAY_PGPORT" PGUSER=postgres PGPASSWORD=swatchwatch_dev PGDATABASE="$REPLAY_PGDATABASE" \
    API_BASE_URL="$API" ADMIN_BEARER_TOKEN=dev:2 \
    node dist/eval/bottle/cli.js --frames-dir "$PHOTOS" --results-dir "$RESULTS" "$@"
) || CODE=$?
REPORT="$(ls "$RESULTS"/*.json 2> /dev/null | head -n 1 || true)"
[ -n "$REPORT" ] || { echo "no report was written" >&2; exit 1; }

if [ "$MODE" = replay ]; then
  MISSES="$(grep -oE '[0-9a-f]{64}\.json' "$LOG" | sort -u | wc -l | tr -d ' ' || true)"
  if [ "$MISSES" != 0 ]; then
    echo "" >&2
    echo "$MISSES AI call(s) had no recorded answer, so this table is not a measurement. Run it with" >&2
    echo "record-missing (paid, dev), or record after a prompt or reader change. Details: $LOG" >&2
    exit 1
  fi
  if [ $# -gt 0 ]; then exit "$CODE"; fi
  if [ ! -f "$DIR/baseline.json" ]; then
    cp "$REPORT" "$DIR/baseline.json"
    echo "Saved as the baseline of this recording: $DIR/baseline.json"
  else
    echo ""
    echo "Against the baseline ($DIR/baseline.json):"
    node "$HERE/bottle-replay-diff.cjs" "$DIR/baseline.json" "$REPORT" || true
  fi
fi
exit "$CODE"
