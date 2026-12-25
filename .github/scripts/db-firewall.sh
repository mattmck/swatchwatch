#!/usr/bin/env bash
# Lets a deploy job reach the Postgres server before it runs migrations (#599).
#
# The server's firewall has one rule, AllowAzureServices. GitHub-hosted runners
# are not always in Azure: a job that lands in a region such as us-east-1 or
# us-west-2 is dropped by the firewall, and `npm run migrate` dies after about
# 130 seconds with `connect ETIMEDOUT`. A retry on the same runner cannot help,
# because the runner's address does not change.
#
#   db-firewall.sh open   Probe the server. If it answers, do nothing. If not,
#                         and DB_FIREWALL_MAY_OPEN=true, add a firewall rule for
#                         this runner's address and wait until the server
#                         answers. Otherwise fail at once and say to re-run.
#   db-firewall.sh close  Delete the rule that `open` added.
#
# Environment:
#   DATABASE_URL           connection string; only its host and port are read.
#                          Empty: nothing to do (the migration step skips too).
#   DB_FIREWALL_MAY_OPEN   "true" to allow adding a rule (dev). Anything else:
#                          never change the firewall (prod, where the delete
#                          lock on the server would keep the rule for good).
#   DB_FIREWALL_RULE_NAME  name of the rule; unique per run, so two deploys at
#                          once do not overwrite each other's rule.
#   DB_RESOURCE_GROUP      resource group of the server.
#   GITHUB_OUTPUT          `open` writes `rule=<name>` here before it adds the
#                          rule, so the close step runs even if `open` fails.
#
# Needs node and, to change the firewall, an Azure CLI login.
set -euo pipefail

MODE="${1:-}"
PROBE_TIMEOUT_MS=5000
PROBE_TRIES=3
WAIT_SECONDS=300
# The firewall rule is managed with the generic `az resource` commands and its
# resource id. The `az postgres flexible-server firewall-rule` arguments were
# renamed in Azure CLI 2.87 (--name became the rule, --server-name the server),
# so a command written for one CLI version fails on the other.
FIREWALL_API_VERSION=2024-08-01

if [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL not set; nothing to do."
  exit 0
fi

# Host and port only. The URL holds the password, so it is never printed.
read -r DB_HOST DB_PORT < <(node -e '
  const u = new URL(process.env.DATABASE_URL);
  console.log(u.hostname + " " + (u.port || "5432"));
')
if [ -z "${DB_HOST:-}" ]; then
  echo "::error::Could not read a host from DATABASE_URL." >&2
  exit 1
fi

probe() {
  DB_HOST="$DB_HOST" DB_PORT="$DB_PORT" PROBE_TIMEOUT_MS="$PROBE_TIMEOUT_MS" node -e '
    const net = require("net");
    const socket = net.connect({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT) });
    const done = (code) => { socket.destroy(); process.exit(code); };
    socket.setTimeout(Number(process.env.PROBE_TIMEOUT_MS), () => done(1));
    socket.once("connect", () => done(0));
    socket.once("error", () => done(1));
  '
}

server_name() {
  case "$DB_HOST" in
    *.postgres.database.azure.com) echo "${DB_HOST%%.*}" ;;
    *)
      echo "::error::$DB_HOST is not an Azure Database for PostgreSQL host; cannot manage its firewall." >&2
      return 1
      ;;
  esac
}

# Resource id of the firewall rule named $DB_FIREWALL_RULE_NAME.
rule_id() {
  local server subscription
  server="$(server_name)"
  subscription="$(az account show --query id --output tsv)"
  echo "/subscriptions/$subscription/resourceGroups/$DB_RESOURCE_GROUP/providers/Microsoft.DBforPostgreSQL/flexibleServers/$server/firewallRules/$DB_FIREWALL_RULE_NAME"
}

runner_address() {
  local url address
  for url in https://api.ipify.org https://checkip.amazonaws.com https://ifconfig.me/ip; do
    address="$(curl -fsS --max-time 10 "$url" 2>/dev/null | tr -d '[:space:]' || true)"
    if [[ "$address" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
      echo "$address"
      return 0
    fi
  done
  echo "::error::Could not find this runner's public IPv4 address." >&2
  return 1
}

open_firewall() {
  local try
  for try in $(seq 1 "$PROBE_TRIES"); do
    if probe; then
      echo "Database answers on $DB_HOST:$DB_PORT; no firewall change needed."
      return 0
    fi
    echo "No answer from $DB_HOST:$DB_PORT (try $try of $PROBE_TRIES)."
  done

  if [ "${DB_FIREWALL_MAY_OPEN:-}" != "true" ]; then
    echo "::error::This runner cannot reach the database: the server's firewall admits Azure services only, and this runner is outside Azure. Re-run the failed job to get another runner."
    return 1
  fi

  : "${DB_FIREWALL_RULE_NAME:?DB_FIREWALL_RULE_NAME is required to add a firewall rule}"
  : "${DB_RESOURCE_GROUP:?DB_RESOURCE_GROUP is required to add a firewall rule}"
  local id address
  id="$(rule_id)"
  address="$(runner_address)"

  # Recorded first: if the create below is interrupted, the close step still runs.
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    echo "rule=$DB_FIREWALL_RULE_NAME" >> "$GITHUB_OUTPUT"
  fi

  echo "Adding firewall rule $DB_FIREWALL_RULE_NAME on $DB_HOST for $address."
  az resource create \
    --id "$id" \
    --api-version "$FIREWALL_API_VERSION" \
    --properties "{\"startIpAddress\":\"$address\",\"endIpAddress\":\"$address\"}" \
    --output none

  # A new rule can take a few minutes to take effect. SECONDS is bash's own
  # clock, so the limit is real elapsed time however fast a probe fails.
  local deadline=$((SECONDS + WAIT_SECONDS))
  until probe; do
    if [ "$SECONDS" -ge "$deadline" ]; then
      echo "::error::The database still does not answer ${WAIT_SECONDS}s after firewall rule $DB_FIREWALL_RULE_NAME was added for $address."
      return 1
    fi
    sleep 5
  done
  echo "Database answers on $DB_HOST:$DB_PORT through rule $DB_FIREWALL_RULE_NAME."
}

close_firewall() {
  : "${DB_FIREWALL_RULE_NAME:?DB_FIREWALL_RULE_NAME is required to delete a firewall rule}"
  : "${DB_RESOURCE_GROUP:?DB_RESOURCE_GROUP is required to delete a firewall rule}"
  local id try shown
  id="$(rule_id)"

  for try in 1 2 3; do
    # `open` can stop before the rule exists, and a delete of a rule that is
    # not there is not a failure: look first.
    if shown="$(az resource show --ids "$id" --api-version "$FIREWALL_API_VERSION" --output none 2>&1)"; then
      if az resource delete --ids "$id" --api-version "$FIREWALL_API_VERSION" --output none; then
        echo "Deleted firewall rule $DB_FIREWALL_RULE_NAME on $DB_HOST."
        return 0
      fi
    elif [[ "$shown" == *NotFound* ]]; then
      echo "Firewall rule $DB_FIREWALL_RULE_NAME is not on $DB_HOST; nothing to delete."
      return 0
    else
      echo "$shown"
    fi
    echo "Could not delete firewall rule $DB_FIREWALL_RULE_NAME (try $try of 3)."
    sleep 10
  done
  echo "::error::Firewall rule $DB_FIREWALL_RULE_NAME is still on $DB_HOST. Delete it by hand: az resource delete --ids $id --api-version $FIREWALL_API_VERSION"
  return 1
}

case "$MODE" in
  open) open_firewall ;;
  close) close_firewall ;;
  *)
    echo "Usage: db-firewall.sh open|close" >&2
    exit 2
    ;;
esac
