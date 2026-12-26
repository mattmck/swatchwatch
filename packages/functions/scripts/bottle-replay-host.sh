#!/usr/bin/env bash
#
# bottle-replay-host.sh — a local Functions host on the replay database (#543).
#
#   scripts/bottle-replay-host.sh <replay|record|record-missing> <recording dir>
#
# replay          answers every AI call from <dir>/ai; no Azure access, no spend.
# record          makes real calls to dev's Azure OpenAI and Document Intelligence and stores them.
# record-missing  same, but reuses what is already stored.
#
# The record modes read what the deployed dev app uses with the signed-in `az` CLI (list / show
# commands only) and hand it to the host process as environment variables, which win over
# local.settings.json. Keys are never printed or written; the non-secret settings that are part of
# a recorded request (deployment names, image detail) go to <dir>/host.env, which replay reads back.
#
# Environment: REPLAY_PORT (7171), REPLAY_PGDATABASE (swatchwatch_replay), REPLAY_PGPORT (55432),
# DEV_RESOURCE_GROUP / DEV_FUNCTION_APP (record modes).
set +x
set -euo pipefail

MODE="${1:-}"
DIR="${2:-}"
case "$MODE" in replay | record | record-missing) ;; *) sed -n '2,18p' "$0"; exit 1 ;; esac
[ -n "$DIR" ] || { sed -n '2,18p' "$0"; exit 1; }
mkdir -p "$DIR/ai"
DIR="$(cd "$DIR" && pwd)"
cd "$(dirname "${BASH_SOURCE[0]}")/.."

# Settings that end up in a request, so in its fixture key. All non-secret.
SHAPE=(AZURE_OPENAI_DEPLOYMENT AZURE_OPENAI_DEPLOYMENT_HEX AZURE_OPENAI_DEPLOYMENT_LABEL AZURE_OPENAI_VISION_DETAIL
  AZURE_OPENAI_REASONING_DEPLOYMENTS AZURE_OPENAI_REASONING_EFFORT)

if [ "$MODE" = replay ]; then
  [ -f "$DIR/host.env" ] || { echo "no recording in $DIR (host.env is missing)" >&2; exit 1; }
  while IFS='=' read -r name value; do
    case " ${SHAPE[*]} " in *" $name "*) export "$name=$value" ;; esac
  done < "$DIR/host.env"
  # `.invalid` never resolves, so a call without a recorded answer fails instead of reaching Azure.
  export AZURE_OPENAI_ENDPOINT=https://ai-replay.invalid AZURE_OPENAI_KEY=replay
  export AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT=https://ai-replay.invalid AZURE_DOCUMENT_INTELLIGENCE_KEY=replay
  export AI_REPLAY_MODE=replay
else
  GROUP="${DEV_RESOURCE_GROUP:-swatchwatch-dev-rg}"
  case "$GROUP" in *-dev-*) ;; *) echo "refusing: $GROUP is not a dev resource group" >&2; exit 1 ;; esac
  APP="${DEV_FUNCTION_APP:-$(az functionapp list -g "$GROUP" --query "[0].name" -o tsv)}"
  case "$APP" in *-dev-*) ;; *) echo "refusing: '$APP' is not a dev Function App" >&2; exit 1 ;; esac

  # Only the named setting is taken out of the response; a Key Vault reference is resolved.
  setting() {
    local raw vault secret
    raw="$(az functionapp config appsettings list -g "$GROUP" -n "$APP" --query "[?name=='$1'].value | [0]" -o tsv)"
    case "$raw" in
      @Microsoft.KeyVault\(*)
        [[ "$raw" =~ SecretUri=https://([^./]+)\.vault\.azure\.net/secrets/([^/\)]+) ]] || {
          echo "cannot read the Key Vault reference of $1" >&2
          return 1
        }
        vault="${BASH_REMATCH[1]}" secret="${BASH_REMATCH[2]}"
        case "$vault" in *dev*) ;; *) echo "refusing: $vault is not a dev vault" >&2; return 1 ;; esac
        az keyvault secret show --vault-name "$vault" --name "$secret" --query value -o tsv
        ;;
      *) printf '%s' "$raw" ;;
    esac
  }
  for name in AZURE_OPENAI_ENDPOINT AZURE_OPENAI_KEY AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT AZURE_DOCUMENT_INTELLIGENCE_KEY; do
    value="$(setting "$name")"
    [ -n "$value" ] || { echo "$name is empty on $APP" >&2; exit 1; }
    export "$name=$value"
  done
  unset value
  : > "$DIR/host.env.new"
  for name in "${SHAPE[@]}"; do
    shape="$(setting "$name")"
    export "$name=$shape"
    echo "$name=$shape" >> "$DIR/host.env.new"
  done
  if [ "$MODE" = record-missing ] && [ -f "$DIR/host.env" ] && ! cmp -s "$DIR/host.env" "$DIR/host.env.new"; then
    rm "$DIR/host.env.new"
    echo "dev's deployments or image detail changed since this recording: record from scratch" >&2
    exit 1
  fi
  mv "$DIR/host.env.new" "$DIR/host.env"
  export AI_REPLAY_MODE=record
  if [ "$MODE" = record-missing ]; then export AI_REPLAY_RECORD_MISSING_ONLY=true; fi
fi

unset DATABASE_URL
export AI_REPLAY_DIR="$DIR/ai" FUNCTIONS_WORKER_RUNTIME=node FUNCTIONS_CORE_TOOLS_TELEMETRY_OPTOUT=1
export AUTH_DEV_BYPASS=true BOTTLE_CAPTURE_ENABLED=true
export PGHOST=localhost PGPORT="${REPLAY_PGPORT:-55432}" PGUSER=postgres PGPASSWORD=swatchwatch_dev
export PGDATABASE="${REPLAY_PGDATABASE:-swatchwatch_replay}"
# Only the routes the eval calls: without timers and queues the host needs no storage emulator.
# REPLAY_FUNCTIONS=all starts everything (the e2e suites; needs AzureWebJobsStorage / Azurite).
FUNCTIONS="${REPLAY_FUNCTIONS:-capture-start capture-frame capture-check capture-status config-flags reference-finishes bottle-eval-admin-samples}"
if [ "$FUNCTIONS" = all ]; then exec func start --port "${REPLAY_PORT:-7171}"; fi
# shellcheck disable=SC2086
exec func start --port "${REPLAY_PORT:-7171}" --functions $FUNCTIONS
