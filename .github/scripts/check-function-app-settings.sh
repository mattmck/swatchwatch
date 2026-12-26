#!/usr/bin/env bash
# Fails when a live Function App is missing a Terraform-managed app setting,
# or holds a different value for one. Compares azurerm_linux_function_app.main,
# and the Flex Consumption app when there is one (#885), in the Terraform state
# (`terraform show -json`) with
# `az functionapp config appsettings list`. Prints setting names only, never
# values (several are secrets).
#
# Catches a deploy that writes back a stale copy of the settings, e.g.
# Azure/functions-action PUTs the full set it read when it started, so a
# Terraform apply in between is silently reverted (2026-10-23, dev).
#
# Usage: check-function-app-settings.sh [terraform dir, default infrastructure]
# Needs an initialized Terraform backend and an Azure CLI login.
set -euo pipefail

TF_DIR="${1:-infrastructure}"

# Keys in the resource's lifecycle.ignore_changes: written by the code deploy,
# not owned by Terraform.
IGNORED='["WEBSITE_RUN_FROM_PACKAGE","WEBSITE_MOUNT_ENABLED","WEBSITE_ENABLE_SYNC_UPDATE_SITE"]'

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

terraform -chdir="$TF_DIR" show -json > "$work/state.json"

FLEX_ADDRESS='azurerm_function_app_flex_consumption.main[0]'

# check_app <resource address>. Every command says `|| return 1`: bash ignores `set -e` inside a
# function that is called with `||`, and a failed read must not pass as a match.
check_app() {
  jq --arg address "$1" '[.values.root_module.resources[]? | select(.address == $address)][0].values
      | {name, resource_group_name, app_settings: (.app_settings // {})}' \
    "$work/state.json" > "$work/want.json" || return 1

  local app_name resource_group problems count
  app_name="$(jq -r '.name // empty' "$work/want.json")"
  resource_group="$(jq -r '.resource_group_name // empty' "$work/want.json")"
  if [ -z "$app_name" ] || [ -z "$resource_group" ]; then
    echo "::error::$1 is not in the Terraform state; cannot check its app settings."
    return 1
  fi

  az functionapp config appsettings list \
    --name "$app_name" \
    --resource-group "$resource_group" \
    -o json > "$work/live.json" || return 1

  # A null live value means the API did not return it: check presence only.
  problems="$(jq -r -n \
    --slurpfile want "$work/want.json" \
    --slurpfile live "$work/live.json" \
    --argjson ignored "$IGNORED" '
    ($live[0] | map({key: .name, value: .value}) | from_entries) as $have
    | $want[0].app_settings
    | to_entries[]
    | .key as $k
    | select($ignored | index($k) | not)
    | if ($have | has($k) | not) then "missing: \($k)"
      elif $have[$k] != null and $have[$k] != .value then "differs: \($k)"
      else empty end')" || return 1

  count="$(jq '.app_settings | length' "$work/want.json")"
  if [ -z "$problems" ]; then
    echo "All $count Terraform-managed app settings are present on $app_name with the applied values."
    return 0
  fi

  echo "Live app settings on $app_name do not match the Terraform state:"
  echo "$problems"
  echo "::error::$app_name is missing Terraform-managed app settings or holds other values (listed above). Something wrote a stale settings set after Terraform's apply, usually a code deploy that overlapped it. Re-run Deploy Infra for this environment (it rewrites them), and check that no deploy ran at the same time. See infrastructure/README.md \"Deploy ordering\"."
  return 1
}

failed=0
check_app azurerm_linux_function_app.main || failed=1
if jq -e --arg address "$FLEX_ADDRESS" 'any(.values.root_module.resources[]?; .address == $address)' "$work/state.json" > /dev/null; then
  check_app "$FLEX_ADDRESS" || failed=1
fi
exit "$failed"
