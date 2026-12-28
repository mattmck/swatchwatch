#!/usr/bin/env bash
# Builds DATABASE_URL for a deploy job from Key Vault, so the Postgres password
# lives in one place (the vault's `pg-password` secret, which Terraform writes
# and the Function App reads) and not also in a GitHub secret.
#
# Environment:
#   DB_KEY_VAULT_NAME   vault that holds `pg-password`.
#   DB_RESOURCE_GROUP   resource group of the server.
#   DB_SERVER_NAME      name of the PostgreSQL flexible server.
#   DB_NAME             database to migrate.
#   GITHUB_ENV          DATABASE_URL is written here for the later steps.
#
# Needs node and an Azure CLI login that may read the server and get secrets
# from the vault. The password and the URL are masked and never printed.
set -euo pipefail

: "${DB_KEY_VAULT_NAME:?DB_KEY_VAULT_NAME is required}"
: "${DB_RESOURCE_GROUP:?DB_RESOURCE_GROUP is required}"
: "${DB_SERVER_NAME:?DB_SERVER_NAME is required}"
: "${DB_NAME:?DB_NAME is required}"
: "${GITHUB_ENV:?GITHUB_ENV is required}"

# The generic `az resource` command, for the reason given in db-firewall.sh.
read -r DB_HOST DB_USER < <(az resource show \
  --resource-group "$DB_RESOURCE_GROUP" \
  --name "$DB_SERVER_NAME" \
  --resource-type Microsoft.DBforPostgreSQL/flexibleServers \
  --query "join(' ', [properties.fullyQualifiedDomainName, properties.administratorLogin])" \
  --output tsv || true) || true
if [ -z "${DB_HOST:-}" ] || [ -z "${DB_USER:-}" ]; then
  echo "::error::Could not read the host and administrator login of server '$DB_SERVER_NAME' in '$DB_RESOURCE_GROUP'." >&2
  exit 1
fi

DB_PASSWORD="$(az keyvault secret show \
  --vault-name "$DB_KEY_VAULT_NAME" \
  --name pg-password \
  --query value --output tsv)"
if [ -z "$DB_PASSWORD" ]; then
  echo "::error::Key Vault secret 'pg-password' is empty in vault '$DB_KEY_VAULT_NAME'." >&2
  exit 1
fi
echo "::add-mask::$DB_PASSWORD"

# The password is percent-encoded, so one with `@`, `/` or `:` still parses.
ENCODED_PASSWORD="$(DB_PASSWORD="$DB_PASSWORD" node -e 'process.stdout.write(encodeURIComponent(process.env.DB_PASSWORD))')"
echo "::add-mask::$ENCODED_PASSWORD"

DATABASE_URL="postgres://$DB_USER:$ENCODED_PASSWORD@$DB_HOST:5432/$DB_NAME?sslmode=require"
echo "::add-mask::$DATABASE_URL"
echo "DATABASE_URL=$DATABASE_URL" >> "$GITHUB_ENV"

echo "DATABASE_URL set for database '$DB_NAME' on $DB_HOST from vault '$DB_KEY_VAULT_NAME'."
