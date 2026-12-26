#!/usr/bin/env bash
# Makes a Flex Consumption app replace its instances in batches on a deploy ("rolling"), instead of
# stopping them all at once ("recreate", Azure's default). Does nothing when it is on already.
#
# Usage: ensure-rolling-updates.sh <resource group> <Function App name>
# Needs an Azure CLI login and Azure CLI 2.87 or later.
set -euo pipefail

strategy() {
  az functionapp update-strategy config "$1" --resource-group "$RESOURCE_GROUP" --name "$APP" "${@:2}" --query type -o tsv
}

RESOURCE_GROUP="$1"
APP="$2"

current="$(strategy show)"
if [ "$current" = "RollingUpdate" ]; then
  echo "Rolling updates are on for $APP."
  exit 0
fi

echo "$APP uses '$current'; turning on rolling updates."
strategy set --type RollingUpdate > /dev/null
current="$(strategy show)"
if [ "$current" != "RollingUpdate" ]; then
  echo "::error::Could not turn on rolling updates for $APP (it still says '$current')."
  exit 1
fi
