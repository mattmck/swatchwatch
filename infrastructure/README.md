# Infrastructure — Terraform

All Azure resources for SwatchWatch are defined in this directory using Terraform (azurerm ~4.50).

## Quick Start (Bootstrap)

**First-time setup:**

```bash
cd infrastructure
./bootstrap.sh
```

The interactive script handles everything:
- Prerequisites check (Azure CLI, Terraform)
- Configuration prompts (environment, region, GitHub repo, remote state backend)
- Secure password input (stored in Key Vault)
- Terraform backend init/reconfigure + plan/apply
- Outputs GitHub Secrets for CI/CD

Bootstrap writes environment-specific variable and plan files:
- `terraform.<environment>.tfvars` (gitignored)
- `tfplan.<environment>` (gitignored)


**Seed data:** The dev database is seeded with realistic polish/brand/shade data via `packages/functions/migrations/003_seed_dev_data.sql`.


**Time:** ~5-10 minutes (Postgres provisioning is slow)

Bootstrap expects an existing Terraform state resource group + storage account and creates the state container automatically if needed. By default, it suggests `swatchwatch-tfstate-rg` and `<environment>.terraform.tfstate`.

See full bootstrap guide at end of this file.

## State Migration: OpenAI count → for_each

The OpenAI resources were refactored from `count`-based to `for_each`-based (keyed by region) in the multi-region PR. Existing stacks whose state still references the old indexed addresses (`[0]`) must be migrated before running `terraform apply`, or Terraform will try to destroy and recreate the resources.

Run these commands once per environment, substituting your primary OpenAI region:

```bash
PRIMARY_REGION="centralus"  # replace with your actual primary region

terraform state mv \
  'azurerm_cognitive_account.openai[0]' \
  "azurerm_cognitive_account.openai[\"${PRIMARY_REGION}\"]"

terraform state mv \
  'azurerm_cognitive_deployment.openai_hex[0]' \
  "azurerm_cognitive_deployment.openai_hex[\"${PRIMARY_REGION}\"]"

# Only if a separate batch deployment exists in state:
terraform state mv \
  'azurerm_cognitive_deployment.openai_hex_batch[0]' \
  "azurerm_cognitive_deployment.openai_hex_batch[\"${PRIMARY_REGION}\"]"

terraform state mv \
  'azurerm_monitor_diagnostic_setting.openai[0]' \
  "azurerm_monitor_diagnostic_setting.openai[\"${PRIMARY_REGION}\"]"
```

After migration, run `terraform plan` — it should show no destructive changes to OpenAI resources.

## GitHub Infra Deployment (Dev + Prod)

Terraform infrastructure deploys in CI via:
- `.github/workflows/deploy-infra.yml` (reusable)
- `.github/workflows/deploy-dev.yml` (on `dev`, runs infra first when `infrastructure/**` or the infra workflow changed, then app deploy)
- `.github/workflows/deploy-infra-dev.yml` (caller, `dev`, manual infra-only)
- `.github/workflows/deploy-infra-prod.yml` (caller, `prod`, manual infra-only)
- `.github/workflows/deploy-prod.yml` (on `main`, runs infra first when `infrastructure/**` or the infra workflow changed, then app deploy)

### Deploy ordering

Function App app settings are Terraform-managed (`azurerm_linux_function_app.main`), but the code deploy writes them too: `Azure/functions-action` reads the full settings when it starts and, on Linux Consumption, PUTs that whole set back with the new `WEBSITE_RUN_FROM_PACKAGE` (and `WEBSITE_ENABLE_SYNC_UPDATE_SITE`) about a minute later. A Terraform apply that lands in between is silently reverted. On 2026-10-23 the #408 merge started Deploy Infrastructure Dev and Deploy Dev in the same second; the action read the settings at 00:57:19Z, Terraform wrote `SHAREABLE_LOOKS_ENABLED` at 00:57:20–49Z, and the action's write after 00:57:40Z dropped it again.

Rules:

1. **Infra runs before the code deploy, in one workflow.** `deploy-dev.yml` and `deploy-prod.yml` run `deploy-infra.yml` first when infra files changed and start `deploy.yml` only after it succeeds. Each looks at every commit since its own last successful run (`.github/scripts/detect-infra-changes.sh`). When that starting commit can't be resolved, they treat infra as changed rather than skip it. The `Deploy Infrastructure Dev` / `Prod` workflows are manual-only. Don't dispatch one while a Deploy Dev / Deploy Prod run (or a manual `Deploy Application`) is in progress for the same environment.
2. **Each key has one owner.** Terraform declares every app setting, including `FUNCTIONS_NODE_BLOCK_ON_ENTRY_POINT_ERROR` (previously set only by `deploy.yml`, so every apply removed it). The keys the deploy action writes (`WEBSITE_RUN_FROM_PACKAGE`, `WEBSITE_ENABLE_SYNC_UPDATE_SITE`) and `WEBSITE_MOUNT_ENABLED` are in `lifecycle.ignore_changes`. `deploy.yml` still sets `AUTH_DEV_BYPASS=false` and the `AZURE_AD_B2C_*` values from the same GitHub settings Terraform reads; `deploy-infra.yml` pins `TF_VAR_auth_dev_bypass` to `false` for the same reason, so the two writers can't disagree and trip the check.
3. **Both sides check.** `.github/scripts/check-function-app-settings.sh` compares the live app (`az functionapp config appsettings list`) with `azurerm_linux_function_app.main` in the Terraform state, and the Flex app the same way when there is one (#885), and fails when a setting is missing or has another value (names only, never values; ignored keys skipped). Deploy Infrastructure runs it after `terraform apply`; `deploy.yml` runs it in the `Verify Function App Settings` job after the code deploy. If it fails, re-run Deploy Infrastructure for that environment.

4. **The site goes last.** In `deploy.yml` the web job waits for the migrations and the API (Flex app included). When one of them fails, the old site stays, which works with the old and the new API; a new page would call routes or fields that are not there. The API package is built from `package-lock.json` (`.github/scripts/build-functions-package.sh`), so a deploy installs what CI tested.

**Rolling deploys (Flex app, #885).** `deploy.yml` keeps the Flex app on the `RollingUpdate` strategy (`.github/scripts/ensure-rolling-updates.sh`; the `azurerm` provider has no argument for it): instances are replaced in batches and running requests finish, instead of all instances stopping at once. It is not free of waiting yet: see the first test in `docs/flex-consumption-plan-2026-12.md`. Two consequences:

- Migrations run before the code goes out, and old and new code then run side by side for a short while. **A migration must work with the code that is already live:** add columns and tables first, and drop or rename the old ones in a later release.
- The smoke check after the deploy can still be answered by the old code. It proves that the app is up, not that the new version is.

Deploy Dev and Deploy Prod each run one at a time (`concurrency` groups `deploy-dev` and `deploy-prod`). GitHub keeps one waiting run per group and a newer push replaces it, so a burst of merges ends in at most the running deploy plus one deploy of the newest commit; the replaced runs show as cancelled. A replaced run's Terraform change is not lost, because the next run checks everything since the last successful deploy. To deploy again, dispatch Deploy Dev on `dev` or Deploy Prod on `main`; don't re-run an old run, which deploys its old commit and can replace the waiting one.

These groups don't include a manually dispatched infra workflow or a manual `Deploy Application`, so rule 1 still applies to those.

State is stored in Azure Blob Storage using Terraform's native `azurerm` backend (configured in `main.tf` with `backend "azurerm" {}`).

Required GitHub Actions configuration (per GitHub environment):
- Secrets: `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`
- Variables: `TFSTATE_RESOURCE_GROUP`, `TFSTATE_STORAGE_ACCOUNT`, `TFSTATE_CONTAINER` (recommended: `tfstate`), `TFSTATE_BLOB_NAME` (recommended: `<environment>.terraform.tfstate`)
- OpenAI mode variable: `CREATE_OPENAI_RESOURCES` (`true` to let Terraform manage OpenAI account/deployment; default in workflow is `true`)
- **OpenAI region (required when `CREATE_OPENAI_RESOURCES` is true):** `OPENAI_LOCATION` (single region the environment's account already lives in: **prod `centralus`, dev `eastus`**; exported as `TF_VAR_openai_location`) or `OPENAI_REGIONS` (JSON list, takes precedence; single-region e.g. `["centralus"]`, multi-region opt-in e.g. `["centralus","southcentralus","eastus","eastus2"]`). The workflow has **no default region** and fails before `terraform init` when neither is set. See [Azure OpenAI region and replacement guard](#azure-openai-region-and-replacement-guard)
- OpenAI deployment variables (exported as `TF_VAR_*`): `OPENAI_DEPLOYMENT_NAME` (default `hex-detector`), `OPENAI_BATCH_DEPLOYMENT_NAME` (default `hex-detector-batch`), optional `OPENAI_COLOR_MODEL_NAME` + `OPENAI_COLOR_MODEL_VERSION` (the model that reads polish colors), `OPENAI_BATCH_MODEL_NAME`, `OPENAI_BATCH_MODEL_VERSION`, `OPENAI_BATCH_DEPLOYMENT_SKU_NAME`, `OPENAI_BATCH_DEPLOYMENT_CAPACITY`
- Rapid Add deployment: `OPENAI_LABEL_DEPLOYMENT_NAME` (default `rapid-add-reader`; no default when `CREATE_OPENAI_RESOURCES` is `false`; set it to `hex-detector` to go back to sharing, which needs `allow_openai_replace=true` because the plan guard sees the deleted deployment) and `OPENAI_LABEL_DEPLOYMENT_CAPACITY` (default `100`)
- Optional variables for shared/external OpenAI accounts (used when `CREATE_OPENAI_RESOURCES=false`): `OPENAI_ENDPOINT`, `OPENAI_ACCOUNT_NAME`
Recommended auth config (propagated to Terraform `TF_VAR_*` inputs):
- Secrets: `AZURE_AD_B2C_CLIENT_ID`
- Variables: `AZURE_AD_B2C_TENANT` (falls back to `NEXT_PUBLIC_B2C_TENANT` if unset). An `AUTH_DEV_BYPASS` variable is ignored: the workflow always passes `false`
- Feature flags (default `false`): `SHAREABLE_WISHLIST_ENABLED`, `SHAREABLE_LOOKS_ENABLED`, `BOTTLE_CAPTURE_ENABLED`, `HEX_DETECTION_BATCH_ENABLED`, `HEX_DETECTION_SNAP_ENABLED`, `CATALOG_REFRESH_ENABLED`, `INGESTION_STRANDED_SWEEP_ENABLED` (exported as `TF_VAR_shareable_wishlist_enabled`, `TF_VAR_shareable_looks_enabled`, `TF_VAR_bottle_capture_enabled`, `TF_VAR_hex_detection_batch_enabled`, `TF_VAR_hex_detection_snap_enabled`, `TF_VAR_catalog_refresh_enabled`, `TF_VAR_ingestion_stranded_sweep_enabled`)
- `ENABLE_DOCUMENT_INTELLIGENCE` (default `false`): `true` creates the Document Intelligence account and its Key Vault key and sets `AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT` / `AZURE_DOCUMENT_INTELLIGENCE_KEY` on the Function App, which turns on server-side label OCR in the capture pipeline (exported as `TF_VAR_enable_document_intelligence`)
- Site email (#1081, off by default): variable `EMAIL_ENABLED` (default `false`), secret `RESEND_API_KEY` (a Resend sending-only key, one per environment) and variable `EMAIL_FROM` (default `SwatchWatch <hello@swatchwatch.app>`), exported as `TF_VAR_email_enabled`, `TF_VAR_resend_api_key` and `TF_VAR_email_from`
- `BLOB_STORAGE_MAX_CONNECTIONS` (default `16`): sockets per storage origin in the Function App's pooled Blob Storage HTTP agent (#422), exported as `TF_VAR_blob_storage_max_connections`
- **Function App runtime settings:** every other app setting the Functions code reads is Terraform-managed from the GitHub environment variable of the same name, exported as `TF_VAR_<lowercase name>` with the code default as fallback: `HEX_DETECTION_BATCH_MIN_IMAGES`, `INGESTION_JOB_QUEUE_NAME`, `INGESTION_AI_BATCH_POLL_SCHEDULE`, `INGESTION_AI_BATCH_MAX_POLL_JOBS`, `AZURE_OPENAI_BATCH_API_VERSION`, `AZURE_OPENAI_BATCH_COMPLETION_WINDOW`, `AZURE_OPENAI_VISION_DETAIL`, `AZURE_OPENAI_REASONING_DEPLOYMENTS`, `AZURE_OPENAI_REASONING_EFFORT`, `AZURE_OPENAI_EVAL_LABEL_DEPLOYMENTS`, `CAPTURE_FRAME_SWEEP_SCHEDULE`, `CAPTURE_FRAME_RETENTION_SECONDS`, `CAPTURE_FRAME_SWEEP_BATCH_SIZE`, `CAPTURE_FRAME_SWEEP_MAX_PER_RUN`, `CAPTURE_FRAMES_PER_HOUR`, `BARCODE_PROMOTION_MIN_USERS`, `CATALOG_REFRESH_SCHEDULE`, `CATALOG_REFRESH_STAGGER_SECONDS`, `CATALOG_REFRESH_MAX_SOURCES_PER_RUN`, `INGESTION_STRANDED_SWEEP_SCHEDULE`, `INGESTION_STRANDED_AFTER_MINUTES`, `CORS_ALLOWED_METHODS`, `CORS_ALLOWED_HEADERS`, `CORS_SUPPORT_CREDENTIALS`, `GALLERY_MAX_IMAGES_PER_SHADE`, `HEX_DETECTION_BATCH_MAX_IN_FLIGHT`, `HEX_DETECTION_CONCURRENCY`, `HEX_DETECTION_DELAY_MS`, `HEX_SNAP_MAX_DISTANCE`, `IMAGE_PROXY_ID_TTL_SECONDS`, `IMAGE_PROXY_PRIVATE_ID_TTL_SECONDS`, `IMAGE_PROXY_LEGACY_ID_ACCEPT_UNTIL`, `INGESTION_AI_IMAGE_PROXY_ORIGIN`, `INGESTION_JOB_LOG_MAX_ENTRIES`, `INGESTION_LOG_FLUSH_INTERVAL_MS`, `INGESTION_WORKER_TIME_BUDGET_MS`, `ORPHAN_MEDIA_SWEEP_SCHEDULE`, `ORPHAN_MEDIA_SWEEP_GRACE_SECONDS`, `ORPHAN_MEDIA_SWEEP_BATCH_SIZE`, `ORPHAN_MEDIA_SWEEP_MAX_PER_RUN`, `PG_POOL_MAX`, `PG_IDLE_TIMEOUT_MS`, `PG_CONNECTION_TIMEOUT_MS`, `PG_QUERY_MAX_RETRIES`, `PG_QUERY_RETRY_BASE_MS`, `SHOPIFY_CONNECTOR_REQUEST_TIMEOUT_MS`, `SHOPIFY_CONNECTOR_MAX_RETRIES`, `SHOPIFY_CONNECTOR_RETRY_BASE_DELAY_MS`, `SOURCE_IMAGE_CONTAINER`, `SOURCE_IMAGE_MAX_EDGE_PX`, `SOURCE_IMAGE_MAX_DOWNLOAD_BYTES`, `SOURCE_IMAGE_MAX_PER_PRODUCT`, `SUSPICIOUS_HEX_REPEAT_MIN_RECORDS`, `SUSPICIOUS_HEX_REPEAT_MIN_SHARE`, `SUSPICIOUS_HEX_GRAYSCALE_MAX_CHROMA`. `OPENAI_LABEL_DEPLOYMENT_NAME` sets `AZURE_OPENAI_DEPLOYMENT_LABEL` (`TF_VAR_openai_label_deployment_name`). Leave `IMAGE_PROXY_LEGACY_ID_ACCEPT_UNTIL`, `INGESTION_AI_IMAGE_PROXY_ORIGIN`, `AZURE_OPENAI_REASONING_DEPLOYMENTS`, `AZURE_OPENAI_EVAL_LABEL_DEPLOYMENTS` and `OPENAI_LABEL_DEPLOYMENT_NAME` undefined for their empty defaults (GitHub has no empty variables). The four `CAPTURE_FRAME_*` settings are read by the hourly `capture-frame-sweep` timer (`src/lib/capture-frame-sweep.ts`, bottle recognition design §9.1), which runs whether or not `BOTTLE_CAPTURE_ENABLED` is on. Defaults and ranges: the variable table below and `packages/functions/README.md` → Environment Variables. The `AI_REPLAY_*` record/replay settings are deliberately not Terraform-managed: they are a local test harness, forced off on any hosted instance
- Product feed credentials (`PRODUCT_FEED_AUTH_<SOURCE>`, brand sources plan Task 14): a per-source secret (`user:pass` for HTTP basic auth), not a Terraform variable. When a feed needs one, set it by hand on the Function App as an app setting, preferably a Key Vault reference (`@Microsoft.KeyVault(SecretUri=...)`), and put the setting's name in that source's `data_source.metadata.feedAuthEnv`; most feeds need none. Caveat: Terraform owns the Function App's `app_settings` (only the deploy-written `WEBSITE_*` keys are in `ignore_changes`), so the next apply removes a setting added by hand; the first feed that needs credentials must add it to `main.tf` (a Key Vault reference) or to `ignore_changes`
- External ID service principal (opt-in, see [External ID service principal](#external-id-service-principal-opt-in)): variables `MANAGE_CIAM_SERVICE_PRINCIPAL` (default `false`), `CIAM_TENANT_ID`, `CIAM_TERRAFORM_CLIENT_ID` (exported as `TF_VAR_manage_ciam_service_principal`, `TF_VAR_ciam_tenant_id`, `TF_VAR_ciam_terraform_client_id`)
- External ID app registration (opt-in, see [External ID app registration](#external-id-app-registration-opt-in)): variable `MANAGE_CIAM_APP_REGISTRATION` (default `false`, exported as `TF_VAR_manage_ciam_app_registration`); uses the same `CIAM_TENANT_ID` and `CIAM_TERRAFORM_CLIENT_ID`
- Alerts (observability Phase 3, #281): `ALERT_EMAIL` (**secret** recommended so the address is masked in logs; a variable also works; exported as `TF_VAR_alert_email`, never committed to tfvars) and optional variable `ALERTS_ENABLED` (default `true` for `prod`, `false` otherwise; exported as `TF_VAR_alerts_enabled`). The daily cap and telemetry stopped alerts are created in every environment; they are left out only when both `TELEMETRY_ALERTS_ENABLED` (default `true`, exported as `TF_VAR_telemetry_alerts_enabled`) and `ALERTS_ENABLED` are `false`, so set `ALERT_EMAIL` in `dev` too
- Monthly budget emails: `MONTHLY_BUDGET_AMOUNT` (default `200` for `prod`, `75` otherwise; `0` = off)
The workflow creates the state container automatically if it does not exist.
The workflow reads the `pg-password` secret from Key Vault and exports it as `TF_VAR_pg_admin_password` for Terraform.
In external OpenAI mode (`CREATE_OPENAI_RESOURCES=false`), the workflow resolves the OpenAI account name from `OPENAI_ACCOUNT_NAME`, Terraform output, or endpoint hostname and loads that account key into `TF_VAR_openai_api_key` before Terraform runs.

### Database password for migrations

The `Deploy Functions` job has no `DATABASE_URL` GitHub secret. Before migrating, `deploy.yml` runs `.github/scripts/load-database-url.sh`, which reads the server's host and administrator login from Azure and the password from the Key Vault secret `pg-password` (the one Terraform writes and the Function App reads), and sets `DATABASE_URL` for the steps that follow. A password rotation is therefore one change, in the vault. The job fails if the secret or the Terraform outputs `key_vault_name`, `postgres_server_name` or `postgres_database_name` are missing; it no longer skips the migrations.

### Migrations from a runner outside Azure

The Postgres firewall has one rule, `AllowAzureServices`. A GitHub-hosted runner is not always in Azure: a `Deploy Functions` job whose runner region is, for example, `us-east-1` or `us-west-2` (see `Region:` under "Set up job") is dropped by the firewall, and `npm run migrate` used to fail after about 130 seconds with `connect ETIMEDOUT` (#599). Before migrating, `deploy.yml` runs `.github/scripts/db-firewall.sh open`, which probes the server:

- **It answers:** nothing changes (every runner in an Azure region).
- **It does not answer, on dev:** the script adds a firewall rule `gha-migrate-<run id>-<attempt>` for the runner's public address, waits until the server answers, and the step after the migrations (`db-firewall.sh close`, `if: always()`) deletes the rule. If that delete fails the job fails and names the rule to remove by hand.
- **It does not answer, on prod:** the firewall is not touched, because the `CanNotDelete` lock on the server would keep the rule for good. The step fails within about 15 seconds and says to re-run the failed job, which gets another runner.

### Storage connection strings

The storage account key reaches the Function Apps in two ways, and only one of them is a Key Vault reference:

- **`AZURE_STORAGE_CONNECTION`** (the app's own setting: catalog images, private user media, connector payloads) is a Key Vault reference to the secret `storage-connection-string`, which Terraform writes from the account's primary connection string. After the key is regenerated, the next apply writes a new secret version and the apps pick it up without a change to their settings (the reference has no version).
- **Host storage** stays as the platform sets it: `AzureWebJobsStorage` and `WEBSITE_CONTENTAZUREFILECONNECTIONSTRING` on the Consumption app (from `storage_account_access_key`), and the Flex app's deployment storage (`storage_access_key`). The host reads these before it can resolve references; with a Key Vault reference in the content-share setting Azure skips its validation and an app whose reference does not resolve answers HTTP 500 on every request. Moving these off the account key means managed identity, not Key Vault, and belongs with the move to the Flex app (#885).

### Azure OpenAI region and replacement guard

An Azure OpenAI account's `location` is immutable, so a plan with a different region **destroys the account** (soft-delete, with every model deployment) and creates a new one. On 2026-10-19 a manual `deploy-infra.yml` dispatch for prod did exactly that: the `openai_location` input defaulted to `eastus` (dev's region) while prod's account lives in `centralus`, so Terraform soft-deleted `swatchwatch-prod-openai-*` and its `hex-detector` / `hex-detector-batch` deployments (recovered with `az cognitiveservices account recover`). Three rules now prevent a repeat:

1. **The environment owns the region.** Each GitHub environment sets `OPENAI_LOCATION` (prod: `centralus`, dev: `eastus`) or `OPENAI_REGIONS`. The reusable workflow has no default; when `CREATE_OPENAI_RESOURCES` is true and neither variable nor the input is set, the **Validate Azure OpenAI region** step fails with `::error::` before `terraform init`. Terraform itself refuses to plan `azurerm_cognitive_account.openai` without an explicit `openai_regions` / `openai_location` (precondition in `main.tf`); it never falls back to `location`.
2. **Manual dispatches must not pass a different region.** The `openai_location` input on `Deploy Infrastructure` (manual dispatch and `workflow_call`) is an explicit override with **no default**. Leave it empty. If it is set and differs from the environment's `OPENAI_LOCATION`, the run fails unless `allow_openai_replace` is true (and `OPENAI_REGIONS`, when set, wins over the input anyway). The committed callers (`deploy-prod.yml`, `deploy-infra-prod.yml`: `centralus`; `deploy-infra-dev.yml`: `eastus`) pass the region their environment already uses, which is why they keep working before the variables are set.
3. **Plan guard.** Between `terraform plan` and `terraform apply` the **Guard against Azure OpenAI account replacement** step runs `terraform show -json tfplan` and fails with `::error::` (listing the addresses) if any `azurerm_cognitive_account` or `azurerm_cognitive_deployment` has a `delete` or replace (`delete`+`create`) action. This covers every Cognitive Services account (OpenAI, Speech, Document Intelligence). Only the boolean input `allow_openai_replace=true` lets such a plan apply (with a `::warning::`); it defaults to `false` and the committed callers never set it, so a push to `main` cannot replace an account either.

To move or recreate an account on purpose: change the environment's `OPENAI_LOCATION` / `OPENAI_REGIONS` first, **and** update the hardcoded `openai_location` in the committed callers (`deploy-prod.yml` and `deploy-infra-prod.yml` for prod, `deploy-infra-dev.yml` for dev). Those callers pass their old region as the input on every push, and rule 2 fails a run whose input differs from the variable, so a push-triggered deploy would break after the move (or, with `allow_openai_replace`, move it back). Then dispatch `Deploy Infrastructure` with `allow_openai_replace: true`, and update the Function App's `AZURE_OPENAI_*` settings (Terraform rewires them from the new primary account).

### Function App CORS

`azurerm_linux_function_app.main` keeps a `site_config.cors` block (`local.function_cors_allowed_origins`: the environment's web origins, `http://localhost:3000` outside prod, and `https://*.azurestaticapps.net`). **Do not remove it** while the app reads `CORS_ALLOWED_ORIGINS`: the Azure Functions host reserves that setting name and JSON-parses it as its own origin list. With platform CORS configured Azure supplies a value the host can parse; without it the host reads the app's comma-separated list and throws `JsonReaderException` in `HostCorsOptionsSetup` on every request, so every route answers 500 and code deploys fail with "Failed to perform sync trigger" (dev, 2026-10-23, after #449 removed the block; restored the same day).

The app's `withCors` (`packages/functions/src/lib/http.ts`, driven by the `CORS_*` app settings) still sets CORS headers on every response, and every HTTP route registers `"OPTIONS"` (`tests/http-routes.unit.test.cjs`). With the platform layer in front, App Service answers preflights itself (echoing the requested method and headers) and the app's `Access-Control-Expose-Headers: Request-Context` does not reach the browser. Making the app the only CORS layer needs the app settings renamed to names the host does not read first; then the block can go.

After an apply that changes CORS, check the live app before relying on it:

```bash
az functionapp cors show -g <resource-group> -n <function-app>   # expect the web origins in allowedOrigins
curl -si -X OPTIONS -H 'Origin: https://dev.swatchwatch.app' -H 'Access-Control-Request-Method: PATCH' -H 'Access-Control-Request-Headers: authorization,content-type' https://<function-app>.azurewebsites.net/api/polishes
```

The preflight should return 204 with the app's fixed `Access-Control-Allow-Methods` (`GET,POST,PUT,PATCH,DELETE,OPTIONS`), `Access-Control-Allow-Headers`, `Access-Control-Expose-Headers: Request-Context` and `Vary: Origin`; an origin outside the list gets a 204 without `Access-Control-Allow-Origin`. If `cors show` still lists origins after the apply, clear them with `az functionapp cors remove -g <resource-group> -n <function-app> --allowed-origins <each origin>` (the next plan would otherwise keep proposing the removal).

## Resources Provisioned

| Resource | Terraform Resource | Purpose |
|----------|-------------------|---------|
| Resource Group | `azurerm_resource_group.main` | Container for all resources |
| Key Vault | `azurerm_key_vault.main` | Secure secrets storage (PG password, API keys) |
| Key Vault Secret | `azurerm_key_vault_secret.image_proxy_signing_key` (from `random_password.image_proxy_signing_key`) | 64-char HMAC key exposed to Functions as `IMAGE_PROXY_SIGNING_KEY` (Key Vault reference) to sign `/api/images/{id}` capability URLs. Replace the `random_password` to rotate; previously issued image URLs stop working. |
| Key Vault Secret *(optional)* | `azurerm_key_vault_secret.resend_api_key` | `resend-api-key`, exposed to Functions as `RESEND_API_KEY` (Key Vault reference); created only when `resend_api_key` is set (#1081) |
| Key Vault Secret | `azurerm_key_vault_secret.storage_connection_string` | Connection string of the app's storage account, exposed to Functions as `AZURE_STORAGE_CONNECTION` (Key Vault reference). See "Storage connection strings" below |
| PostgreSQL Flexible Server | `azurerm_postgresql_flexible_server.main` | PostgreSQL 16 with pg_trgm + pgvector; point-in-time restore for `pg_backup_retention_days` (default 35) |
| PostgreSQL Database | `azurerm_postgresql_flexible_server_database.main` | `swatchwatch` database |
| Storage Account | `azurerm_storage_account.main` | Blob storage for images and the Terraform state; blob versioning, change feed, and blob + container soft delete (`blob_soft_delete_retention_days`) |
| Storage Management Policy | `azurerm_storage_management_policy.main` | Expires old blob versions (media `blob_version_retention_days`, tfstate `tfstate_version_retention_days`, connector-raw 7 days) and `pg-restores` dumps after 14 days |
| Storage Container | `azurerm_storage_container.swatches` | Swatch photos |
| Storage Container | `azurerm_storage_container.nail_photos` | Nail photos (private user media). Name exposed to Functions as `USER_MEDIA_CONTAINER`; readable only through owner-scoped `v3` image ids (#227). |
| Storage Container | `azurerm_storage_container.tfstate` | **Live** Terraform remote state for this environment (the azurerm backend points here). Never remove it |
| Backup Vault *(backups)* | `azurerm_data_protection_backup_vault.main` | Azure Backup vault (locally redundant, soft delete 14 days, immutability unlocked); `backup_vault_enabled`, prod only by default |
| Postgres vault backup *(backups)* | `azurerm_data_protection_backup_policy_postgresql_flexible_server.weekly`, `azurerm_data_protection_backup_instance_postgresql_flexible_server.main` | Weekly (Sun 07:00 UTC) full logical backup of the server, kept `pg_vault_backup_retention` (3 months); first of each month kept `vault_backup_monthly_retention` (1 year). Survives server deletion |
| Nail-photo vault backup *(backups)* | `azurerm_data_protection_backup_policy_blob_storage.nail_photos`, `azurerm_data_protection_backup_instance_blob_storage.nail_photos` | The backup instance is **off by default** (`nail_photo_vault_backup_enabled`; its change-feed polling cost about $70/month in prod); the policy is free and always exists with the vault. When on: daily (06:00 UTC) vaulted copy of the `nail-photos` container, kept `nail_photo_vault_backup_retention` (30 days); first of each month kept 1 year. Survives storage account deletion |
| Storage Container *(backups)* | `azurerm_storage_container.pg_restores` | `pg-restores`: target for Postgres vault restores (restored as dump files) |
| Role Assignments *(backups)* | `azurerm_role_assignment.backup_vault_*` | Vault identity: Reader on the resource group, PostgreSQL Flexible Server Long Term Retention Backup Role on the server, Storage Account Backup Contributor on the storage account, Storage Blob Data Contributor on `pg-restores` |
| Delete Locks *(locks)* | `azurerm_management_lock.data["postgres"\|"storage"\|"backup_vault"]` | `CanNotDelete` locks (`delete_locks_enabled`, prod only by default) |
| Log Analytics Workspace | `azurerm_log_analytics_workspace.main` | Centralized log storage/query backend (daily quota = `appinsights_daily_cap_gb`) |
| Application Insights | `azurerm_application_insights.main` | Function telemetry, traces, requests, and exceptions (daily cap = `appinsights_daily_cap_gb`) |
| Action Group *(alerts)* | `azurerm_monitor_action_group.main` | Emails `alert_email` for every alert below. The alerts are prod only by default (`alerts_enabled`), except the daily cap and telemetry stopped alerts, which exist in every environment with this group (`telemetry_alerts_enabled`) |
| API 5xx alert *(alerts)* | `azurerm_monitor_metric_alert.api_5xx` | App Insights `requests/count` with result code `5xx` > `alert_api_5xx_threshold` in 5 min (sev 1). Not `requests/failed`: the Functions host counts a 500 the API answered itself as a successful request |
| Exception spike alert *(alerts)* | `azurerm_monitor_scheduled_query_rules_alert_v2.exception_spike` | `AppExceptions` split by client kind over 15 min: server > `alert_server_exception_threshold`, browser > `alert_browser_exception_threshold` (sev 2) |
| Sign-in alert *(alerts)* | `azurerm_monitor_scheduled_query_rules_alert_v2.sign_in_failing` | In 15 min: `auth.failure` with reason `token_rejected` / `b2c_not_configured` and no `auth.success`, or `auth.sign_in_failed` of kind `failed` from the browser; each from `alert_sign_in_failure_threshold` (sev 1) |
| Photo reading alert *(alerts)* | `azurerm_monitor_scheduled_query_rules_alert_v2.photo_reading_failing` | `capture.read_failed` + `capture.read_timed_out` from `alert_photo_read_failure_threshold` in 15 min (sev 1) |
| Scheduled job alert *(alerts)* | `azurerm_monitor_scheduled_query_rules_alert_v2.timer_failed` | A failed run of a sweep, cleanup, the nightly refresh or the email sender (`failTimerRun`) in 30 min, checked every 15 (sev 2) |
| Ingestion failure alert *(alerts)* | `azurerm_monitor_scheduled_query_rules_alert_v2.ingestion_failed` | Any `ingestion.job_failed` custom event (emitted by `markIngestionJobFailed`) in 15 min (sev 2) |
| Daily cap alert *(alerts)* | `azurerm_monitor_scheduled_query_rules_alert_v2.daily_cap` | The latest `_LogOperation` cap record is `OverQuota`: the workspace daily cap stopped ingestion; stays open until the cap resets (sev 2; `telemetry_alerts_enabled`) |
| Telemetry stopped alert *(alerts)* | `azurerm_monitor_scheduled_query_rules_alert_v2.telemetry_stopped` | No `AppRequests` or `AppTraces` from the Function App for 30 min, for any reason (sev 2; `telemetry_alerts_enabled`) |
| Availability tests *(alerts)* | `azurerm_application_insights_standard_web_test.availability["web"\|"api"]` | Standard tests every `availability_test_frequency_seconds` from `availability_test_locations`: web home page (custom domain) and `GET /api/reference/finishes`; expect 200 and an SSL cert valid for 7+ days. Billed per execution |
| Availability alerts *(alerts)* | `azurerm_monitor_metric_alert.availability["web"\|"api"]` | Fires when the one configured test location fails, or when 2+ fail if `availability_test_locations` has 2 or more (sev 1) |
| Monthly budget | `azurerm_consumption_budget_resource_group.monthly` | Emails `alert_email` (or the subscription Owners when it is empty) at 80% and 100% of `monthly_budget_amount` spent, and when the forecast reaches 100%. A warning only: nothing is stopped |
| App Service Plan | `azurerm_service_plan.main` | Linux Consumption plan (Y1) |
| Function App | `azurerm_linux_function_app.main` | Node 22 function host (Managed Identity enabled, `https_only`: plain HTTP is redirected to HTTPS); platform CORS (`site_config.cors`) must stay while the app uses the host-reserved `CORS_ALLOWED_ORIGINS` name (see [Function App CORS](#function-app-cors)) |
| Flex Consumption app *(optional, #885)* | `azurerm_function_app_flex_consumption.main`, `azurerm_service_plan.flex` (FC1), `azurerm_storage_container.flex_releases` | A possible replacement for the current app, beside it; tried on dev and turned off on 2026-12-26 (`function_app_flex_enabled=true`; see `docs/flex-consumption-plan-2026-12.md`). Node 22, 2 GB, one always-ready HTTP instance |
| Static Web App | `azurerm_static_web_app.main` | Next.js frontend (Standard tier) |
| Document Intelligence *(optional)* | `azurerm_cognitive_account.document_intelligence` | Server-side OCR for capture pipeline label/barcode extraction (`enable_document_intelligence=true`) |
| Speech Services | `azurerm_cognitive_account.speech` | Speech-to-text for voice input |
| Azure OpenAI Account(s) *(optional)* | `azurerm_cognitive_account.openai` | One OpenAI account per configured region for hex color detection (`create_openai_resources=true`; `openai_regions` list) |
| Azure OpenAI Deployment(s) *(optional)* | `azurerm_cognitive_deployment.openai_hex` | `hex-detector` deployment created in every Terraform-managed OpenAI region |
| Azure OpenAI Batch Deployment(s) *(optional)* | `azurerm_cognitive_deployment.openai_hex_batch` | `hex-detector-batch` deployment created in every Terraform-managed OpenAI region when batch deployment name differs |
| Azure OpenAI Rapid Add Deployment(s) *(optional)* | `azurerm_cognitive_deployment.openai_label` | `rapid-add-reader`: the same model as `hex-detector` with its own rate limit, for Rapid Add's label, sticker and glass reads, so bulk ingestion cannot throttle a scan. Billed per token, no standing charge |
| Azure OpenAI Color Deployments *(optional)* | `azurerm_cognitive_deployment.openai_color`, `.openai_color_batch` | `<model>-color` and `<model>-color-batch`: the model that reads polish colors, when `openai_color_model_name` is set |
| Azure OpenAI Diagnostic Setting(s) *(optional)* | `azurerm_monitor_diagnostic_setting.openai` | Sends per-region OpenAI logs/metrics to Log Analytics (when OpenAI resources are provisioned) |
| Custom Domain | `azurerm_static_web_app_custom_domain.dev` | Maps `dev.swatchwatch.app` in dev and `swatchwatch.app` in prod. In prod `www.swatchwatch.app` is the default domain, so the bare domain redirects there keeping path and query; that setting and the `www` domain are not in Terraform (#531) |
| Azure AD Application | `azuread_application.github_actions` | GitHub Actions OIDC identity |
| Service Principal | `azuread_service_principal.github_actions` | Grants GitHub Actions access |
| Federated Credential | `azuread_application_federated_identity_credential.github_actions` | Passwordless OIDC trust |
| External ID enterprise app *(opt-in)* | `azuread_service_principal.ciam_web` (provider `azuread.ciam`) | Service principal of the web sign-in app (`azure_ad_b2c_client_id`) in the External ID tenant, imported by client id. Only `app_role_assignment_required = false` is managed (other attributes are `ignore_changes`); `prevent_destroy` is on. Created only when `manage_ciam_service_principal = true` |
| External ID app registration settings *(opt-in)* | `azuread_application_registration.ciam_web`, `azuread_application_redirect_uris.ciam_web_spa`, `azuread_application_redirect_uris.ciam_web_public_client`, `azuread_application_optional_claims.ciam_web` (provider `azuread.ciam`) | Four settings of the web sign-in app registration: privacy and terms URLs, SPA redirect URIs, the native app's redirect URI, and the `email` / `xms_edov` optional claims on the access token. Existing values are imported; `prevent_destroy` is on for the registration and both redirect lists. Created only when `manage_ciam_app_registration = true` |

**Not in Terraform:** the Entra External ID tenants, their user flows, company branding and identity providers, the CIAM deployer app, and most of the web sign-in **app registration** (app roles such as `admin`, API scopes, API permissions, display name, logo) — all hand-managed in the portal. Terraform manages the web app's service principal where `manage_ciam_service_principal = true`, and four settings of its app registration (privacy and terms URLs, redirect URIs, optional claims) where `manage_ciam_app_registration = true`.

## Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `subscription_id` | *(required)* | Azure subscription ID (required by azurerm provider v4+) |
| `location` | `centralus` | Azure region |
| `openai_location` | `null` | OpenAI region when `openai_regions` is empty; must be the region the environment's account already lives in (prod `centralus`, dev `eastus`) since a change replaces the account. Required (or `openai_regions`) when `create_openai_resources=true`; never derived from `location` |
| `openai_regions` | `[]` | OpenAI regions to provision when `create_openai_resources=true` (takes precedence over `openai_location`); first region is primary for `AZURE_OPENAI_ENDPOINT`/`AZURE_OPENAI_KEY` outputs and Function settings |
| `environment` | `dev` | Environment name (dev, staging, prod) |
| `base_name` | `swatchwatch` | Base name prefix for resources |
| `pg_admin_username` | `pgadmin` | PostgreSQL admin username |
| `pg_admin_password` | *(required)* | PostgreSQL admin password (stored in Key Vault) |
| `github_repository` | `your-github-username/swatchwatch` | GitHub repo for OIDC federation |
| `openai_custom_subdomain_name` | `null` | Optional custom subdomain override for the primary Azure OpenAI account. Additional regions always use generated per-region subdomains. |
| `create_openai_resources` | `false` | Provision Azure OpenAI account/deployment in this stack (disable when quota is unavailable) |
| `openai_endpoint` | `""` | Existing Azure OpenAI endpoint when reusing an external account (`create_openai_resources=false`) |
| `openai_api_key` | `""` | Existing Azure OpenAI API key when reusing an external account (`create_openai_resources=false`) |
| `openai_key_vault_secret_uri` | `""` | Existing Key Vault secret URI for Azure OpenAI key (preferred over `openai_api_key` to avoid passing key through Terraform) |
| `openai_deployment_name` | `hex-detector` | Azure OpenAI deployment name exposed to Functions as `AZURE_OPENAI_DEPLOYMENT_HEX` |
| `openai_batch_deployment_name` | `""` | Optional Azure OpenAI batch deployment name exposed as `AZURE_OPENAI_DEPLOYMENT_HEX_BATCH` (falls back to `openai_deployment_name` when empty). When `create_openai_resources=true` and this is set to a different value than `openai_deployment_name`, Terraform creates `azurerm_cognitive_deployment.openai_hex_batch`; when `create_openai_resources=false` (external OpenAI mode), this only affects the Functions app setting value. |
| `openai_model_name` | `gpt-4o-mini` | Azure OpenAI model name for the hex detector deployment |
| `openai_model_version` | `2024-07-18` | Azure OpenAI model version for the hex detector deployment |
| `openai_color_model_name` | `""` | Model for hex detection, sync and batch (GitHub `OPENAI_COLOR_MODEL_NAME`), e.g. `gpt-5.4-mini`. With `create_openai_resources=true` Terraform adds the deployments `<model>-color` and `<model>-color-batch` beside the older ones and points `AZURE_OPENAI_DEPLOYMENT_HEX` / `_HEX_BATCH` at them. Empty = hex detection uses `openai_deployment_name`. Keep `hex_detection_snap_enabled` off with a model stronger than `gpt-4o-mini` |
| `openai_color_model_version` | `""` | Its version (GitHub `OPENAI_COLOR_MODEL_VERSION`); required with the name. To change model, clear or change both: the plan guard refuses to delete a deployment, so that run needs `allow_openai_replace` |
| `openai_deployment_capacity` | `100` | Provisioned throughput units for the OpenAI deployment (`GlobalStandard` SKU) |
| `openai_label_deployment_name` | `""` (workflow: `rapid-add-reader`) | Deployment for Rapid Add's model calls (`AZURE_OPENAI_DEPLOYMENT_LABEL`). With `create_openai_resources=true` a name other than the hex and batch deployments is **created** by Terraform, so do not use the name of a deployment made by hand (import it first). In external mode it must already exist. Empty = share the hex deployment |
| `openai_label_deployment_capacity` | `100` | Rate limit of that deployment, in thousands of tokens per minute; not billed |
| `openai_batch_model_name` | `""` | Optional model name for the Terraform-managed batch deployment (falls back to `openai_model_name`). Only used when Terraform creates `azurerm_cognitive_deployment.openai_hex_batch` (`create_openai_resources=true` and `openai_batch_deployment_name` set and different from `openai_deployment_name`); has no effect for external OpenAI mode or the shared sync deployment. |
| `openai_batch_model_version` | `""` | Optional model version for the Terraform-managed batch deployment (falls back to `openai_model_version`). Only used when Terraform creates `azurerm_cognitive_deployment.openai_hex_batch` (`create_openai_resources=true` and `openai_batch_deployment_name` set and different from `openai_deployment_name`); has no effect for external OpenAI mode or the shared sync deployment. |
| `openai_batch_deployment_sku_name` | `GlobalBatch` | SKU name for Terraform-managed batch deployment |
| `openai_batch_deployment_capacity` | `5000` | Capacity for the Terraform-managed batch deployment. For `GlobalBatch` this is the enqueued-token limit in thousands (5000 = 5M tokens), not a billed throughput reservation. At `100` (100K tokens) a single 100-image ingestion page was rejected with `token_limit_exceeded`. |
| `enable_document_intelligence` | `false` | Provision Azure AI Document Intelligence for server-side OCR in capture pipeline |
| `is_automation` | `false` | Flag for CI/CD pipelines (skips deployer Key Vault access policy) |
| `domain_name` | `swatchwatch.app` | Root domain name for the application (used for custom domains and CORS; prod allows both apex and `www`) |
| `azure_ad_b2c_tenant` | `to-be-added` | Azure AD B2C/Entra External ID tenant name applied to Function App setting `AZURE_AD_B2C_TENANT` |
| `azure_ad_b2c_client_id` | `to-be-added` | Azure AD B2C/Entra External ID app client ID applied to Function App setting `AZURE_AD_B2C_CLIENT_ID` |
| `manage_ciam_service_principal` | `false` | Import and manage the web sign-in app's service principal in the External ID tenant (sets `app_role_assignment_required = false`). Turn on per environment only after checking that tenant's current setting; see [External ID service principal](#external-id-service-principal-opt-in) |
| `manage_ciam_app_registration` | `false` | Manage four settings of the web sign-in app registration in the External ID tenant: privacy and terms URLs, SPA and native redirect URIs, `email` / `xms_edov` optional claims. Redirect URIs in the tenant that Terraform does not list are removed, so turn on per environment only after reading a plan; see [External ID app registration](#external-id-app-registration-opt-in) |
| `ciam_tenant_id` | `""` | External ID (CIAM) tenant ID for the `azuread.ciam` provider. Required when `manage_ciam_service_principal` or `manage_ciam_app_registration` is `true` |
| `ciam_terraform_client_id` | `""` | Client ID of the deployer app in the CIAM tenant; Deploy Infra signs in to it with GitHub OIDC. Empty = Azure CLI credentials (local runs) |
| `auth_dev_bypass` | `false` | Controls Function App setting `AUTH_DEV_BYPASS`; keep `false` to require JWT validation. Deploy Infra always passes `false` (the code deploy writes the same value and the settings check compares them) |
| `shareable_wishlist_enabled` | `false` | Controls Function App setting `SHAREABLE_WISHLIST_ENABLED` (opt-in public wishlist links, #268). Set the `SHAREABLE_WISHLIST_ENABLED` repository/environment variable to `true` and run Deploy Infra to ship it; app settings are Terraform-managed, so a portal-only change is reverted by the next infra apply |
| `shareable_looks_enabled` | `false` | Controls Function App setting `SHAREABLE_LOOKS_ENABLED` (opt-in public share links for saved looks). Set the `SHAREABLE_LOOKS_ENABLED` repository/environment variable to `true` and run Deploy Infra to ship it; app settings are Terraform-managed, so a portal-only change is reverted by the next infra apply |
| `bottle_capture_enabled` | `false` | Controls Function App setting `BOTTLE_CAPTURE_ENABLED` (guided bottle recognition on the capture API). Set the `BOTTLE_CAPTURE_ENABLED` repository/environment variable to `true` and run Deploy Infra to ship it; app settings are Terraform-managed, so a portal-only change is reverted by the next infra apply |
| `ingestion_job_queue_name` | `ingestion-jobs` | Function App queue name for ingestion worker (`INGESTION_JOB_QUEUE_NAME`) |
| `azure_openai_batch_api_version` | `2025-03-01-preview` | Function App setting `AZURE_OPENAI_BATCH_API_VERSION` for Files/Batch endpoints |
| `azure_openai_batch_completion_window` | `24h` | Function App setting `AZURE_OPENAI_BATCH_COMPLETION_WINDOW` sent during batch creation |
| `azure_openai_vision_detail` | `low` | Function App setting `AZURE_OPENAI_VISION_DETAIL` — image detail level (`low`/`high`/`auto`) for vision hex detection |
| `azure_openai_reasoning_deployments` | `""` | Function App setting `AZURE_OPENAI_REASONING_DEPLOYMENTS` — comma list of deployments that serve reasoning models (gpt-5 / o-series) when the name does not reveal it; names starting with `gpt-5`, `o1`, `o3`, `o4` are detected anyway; `alias=model` (e.g. `vision-prod=o3-mini`) gives the alias that model's effort rules; `!name` forces a matching name to non-reasoning |
| `azure_openai_reasoning_effort` | `minimal` | Function App setting `AZURE_OPENAI_REASONING_EFFORT` — `reasoning_effort` (`minimal`/`low`/`medium`/`high`) sent to reasoning deployments only (`minimal` becomes `low` on o-series and gpt-5.1+; none for `o1-preview` / `o1-mini`) |
| `azure_openai_eval_label_deployments` | `""` | Function App setting `AZURE_OPENAI_EVAL_LABEL_DEPLOYMENTS` — comma list of deployment names an admin's evaluation run may choose as the label reader of its own capture sessions (`eval:bottle -- --label-deployment <name>`, #625); every name must exist on the Azure OpenAI account the app uses; empty = nobody can choose |
| `hex_detection_batch_enabled` | `false` | Feature-flag Function App setting `HEX_DETECTION_BATCH_ENABLED` |
| `hex_detection_batch_min_images` | `5` | Function App setting `HEX_DETECTION_BATCH_MIN_IMAGES` threshold before batch mode |
| `hex_detection_snap_enabled` | `false` | Feature-flag Function App setting `HEX_DETECTION_SNAP_ENABLED` — snap vision-detected hexes to the nearest palette chip measured from the same image (`detected_hex_method = 'vision-snap'`) |
| `blob_storage_max_connections` | `16` | Function App setting `BLOB_STORAGE_MAX_CONNECTIONS` — sockets per storage origin in the pooled keep-alive agent every Blob Storage REST call uses (1–128; #422). Raise together with the plan's outbound SNAT budget |
| `ingestion_ai_batch_poll_schedule` | `0 * * * * *` | Function App setting `INGESTION_AI_BATCH_POLL_SCHEDULE` for timer polling (every minute, the code default) |
| `ingestion_ai_batch_max_poll_jobs` | `10` | Function App setting `INGESTION_AI_BATCH_MAX_POLL_JOBS` per poll run |
| `catalog_refresh_enabled` | `false` | Feature-flag Function App setting `CATALOG_REFRESH_ENABLED` — the nightly catalog-refresh timer (#532) queues one ingestion job per enabled, unblocked catalog source only when `true`; enable on dev first and measure one full pass |
| `catalog_refresh_schedule` | `0 30 7 * * *` | Function App setting `CATALOG_REFRESH_SCHEDULE` — NCRONTAB schedule (UTC) of the catalog-refresh timer |
| `catalog_refresh_stagger_seconds` | `120` | Function App setting `CATALOG_REFRESH_STAGGER_SECONDS` — queue visibility delay per position between refresh jobs (a start delay, not a no-overlap guarantee), 0-3600 |
| `catalog_refresh_max_sources_per_run` | `0` | Function App setting `CATALOG_REFRESH_MAX_SOURCES_PER_RUN` — most sources one refresh run queues, least recently attempted first; 0 = no cap, at most 1000 |
| `email_enabled` | `false` | Feature-flag Function App setting `EMAIL_ENABLED` — site email (#1081) |
| `open_sign_up_enabled` | `false` | Function App setting `OPEN_SIGN_UP_ENABLED` — lets every sign-in start an account, invited or not (#1177) |
| `resend_api_key` | `""` | Resend sending-only key (sensitive), stored in Key Vault and referenced by `RESEND_API_KEY`; empty creates no secret and leaves the setting empty |
| `email_from` | `SwatchWatch <hello@swatchwatch.app>` | Function App setting `EMAIL_FROM`. `PUBLIC_WEB_URL` and `EMAIL_ENVIRONMENT` follow the environment and have no variable |
| `ingestion_stranded_sweep_enabled` | `false` | Feature-flag Function App setting `INGESTION_STRANDED_SWEEP_ENABLED` — the `ingestion-stranded-sweep` timer (#630) recovers ingestion jobs left `running` with nothing to finish them, only when `true`; turn it on wherever `catalog_refresh_enabled` is on |
| `ingestion_stranded_sweep_schedule` | `0 45 * * * *` | Function App setting `INGESTION_STRANDED_SWEEP_SCHEDULE` — NCRONTAB schedule (UTC) of that timer |
| `ingestion_stranded_after_minutes` | `360` | Function App setting `INGESTION_STRANDED_AFTER_MINUTES` — minutes without progress before a running job counts as stranded, 60-10080 |
| `capture_frame_sweep_schedule` | `0 0 * * * *` | Function App setting `CAPTURE_FRAME_SWEEP_SCHEDULE` — NCRONTAB schedule of the capture-frame-sweep timer that deletes Rapid Add frame blobs past their retention |
| `capture_frame_retention_seconds` | `86400` | Function App setting `CAPTURE_FRAME_RETENTION_SECONDS` — Age (seconds since image_asset.captured_at) after which the capture-frame sweep deletes a frame's blob, 3600-604800 |
| `capture_frame_sweep_batch_size` | `200` | Function App setting `CAPTURE_FRAME_SWEEP_BATCH_SIZE` — Capture-frame sweep rows per scan query, 1-1000 |
| `capture_frame_sweep_max_per_run` | `2000` | Function App setting `CAPTURE_FRAME_SWEEP_MAX_PER_RUN` — Capture frames examined per sweep run, 1-20000 |
| `capture_frames_per_hour` | `300` | Function App setting `CAPTURE_FRAMES_PER_HOUR` — Most Rapid Add frames one user may send to the capture API in a rolling hour before it answers 429, 0-100000; 0 turns the cap off |
| `barcode_promotion_min_users` | `0` | Function App setting `BARCODE_PROMOTION_MIN_USERS` — How many users must have learned the same barcode for the same polish before an admin may share it, 2-1000; 0 = off |
| `cors_allowed_methods` | `GET,POST,PUT,PATCH,DELETE,OPTIONS` | Function App setting `CORS_ALLOWED_METHODS` — Access-Control-Allow-Methods sent by the API (lib/http.ts). The app is the only CORS layer (the Function App has no platform `site_config.cors` block), so this is what browsers see |
| `cors_allowed_headers` | `Content-Type, Authorization, traceparent, tracestate, Request-Id, Request-Context` | Function App setting `CORS_ALLOWED_HEADERS` — Access-Control-Allow-Headers sent by the API; keep the trace headers so browser telemetry can correlate. Any other request header fails the preflight |
| `cors_support_credentials` | `false` | Function App setting `CORS_SUPPORT_CREDENTIALS` — Add Access-Control-Allow-Credentials for matched origins. The API uses bearer tokens, so this stays off |
| `gallery_max_images_per_shade` | `0` | Function App setting `GALLERY_MAX_IMAGES_PER_SHADE` — Max source_gallery images one product links per ingest (0 = unlimited) |
| `hex_detection_batch_max_in_flight` | `20` | Function App setting `HEX_DETECTION_BATCH_MAX_IN_FLIGHT` — Pending Azure OpenAI batches per ingestion job before it pauses for awaiting_ai, 1-100 |
| `hex_detection_concurrency` | `4` | Function App setting `HEX_DETECTION_CONCURRENCY` — Parallel sync vision hex detection calls, 1-32; capped by the deployment's TPM quota |
| `hex_detection_delay_ms` | `1000` | Function App setting `HEX_DETECTION_DELAY_MS` — Pause after each sync vision call per slot, 0-60000 (0 disables) |
| `hex_snap_max_distance` | `0.1` | Function App setting `HEX_SNAP_MAX_DISTANCE` — Largest OKLAB distance at which the snap step replaces the model hex with the nearest measured palette chip |
| `image_proxy_id_ttl_seconds` | `259200` | Function App setting `IMAGE_PROXY_ID_TTL_SECONDS` — Minimum lifetime of public v2 image proxy ids, 3600-2592000 |
| `image_proxy_private_id_ttl_seconds` | `3600` | Function App setting `IMAGE_PROXY_PRIVATE_ID_TTL_SECONDS` — Minimum lifetime of owner-scoped v3 image proxy ids, 300-86400 |
| `image_proxy_legacy_id_accept_until` | `""` | Function App setting `IMAGE_PROXY_LEGACY_ID_ACCEPT_UNTIL` — ISO-8601 cutoff for accepting legacy v1 image ids (empty = rejected) |
| `ingestion_ai_image_proxy_origin` | `""` | Function App setting `INGESTION_AI_IMAGE_PROXY_ORIGIN` — Public origin for image proxy URLs sent to Azure OpenAI (empty = https://$WEBSITE_HOSTNAME) |
| `ingestion_job_log_max_entries` | `500` | Function App setting `INGESTION_JOB_LOG_MAX_ENTRIES` — Log entries kept per ingestion job, 100-2000 |
| `ingestion_log_flush_interval_ms` | `10000` | Function App setting `INGESTION_LOG_FLUSH_INTERVAL_MS` — Ingestion job log flush interval, 1000-120000 |
| `ingestion_worker_time_budget_ms` | `240000` | Function App setting `INGESTION_WORKER_TIME_BUDGET_MS` — Wall-clock budget per ingestion worker invocation before it checkpoints, 30000-270000 |
| `orphan_media_sweep_schedule` | `0 17 3 * * *` | Function App setting `ORPHAN_MEDIA_SWEEP_SCHEDULE` — NCRONTAB schedule of the orphan-media-sweep timer |
| `orphan_media_sweep_grace_seconds` | `86400` | Function App setting `ORPHAN_MEDIA_SWEEP_GRACE_SECONDS` — Minimum captured_at age before an unreferenced user media asset is swept, 3600-2592000 |
| `orphan_media_sweep_batch_size` | `100` | Function App setting `ORPHAN_MEDIA_SWEEP_BATCH_SIZE` — Orphan media sweep rows per scan query, 1-1000 |
| `orphan_media_sweep_max_per_run` | `2000` | Function App setting `ORPHAN_MEDIA_SWEEP_MAX_PER_RUN` — Orphan media assets swept per run, 1-20000 |
| `pg_pool_max` | `10` | Function App setting `PG_POOL_MAX` — Postgres pool size per Function instance, 1-100 |
| `function_app_scale_limit` | `3` | Most Function App instances at once (`app_scale_limit`; GitHub variable `FUNCTION_APP_SCALE_LIMIT`). The plan fails unless this × `pg_pool_max` ≤ `pg_app_connection_limit` (#548) |
| `function_app_flex_enabled` | `false` | Create the Flex Consumption app beside the current one (#885; GitHub variable `FUNCTION_APP_FLEX_ENABLED`). Paid |
| `function_app_flex_background_enabled` | `false` | The Flex app runs the timers and queue functions and the current app stops (`BACKGROUND_FUNCTIONS_DISABLED`) |
| `function_app_flex_always_ready` | `1` | Always-ready HTTP instances of the Flex app, 0-5; about $21 a month each |
| `function_app_flex_max_instances` | `1` | Most on-demand instances per Flex scale group, 1-40: all HTTP routes are one group, each timer or queue function its own |
| `function_app_flex_pg_pool_max` | `3` | `PG_POOL_MAX` of the Flex app. Its connections count toward `pg_app_connection_limit` with the current app's |
| `pg_app_connection_limit` | `35` | Postgres connections left for the app (B1ms: 50 minus 15 reserved). Raise it when the server SKU changes |
| `pg_idle_timeout_ms` | `30000` | Function App setting `PG_IDLE_TIMEOUT_MS` — Postgres pool idle client timeout |
| `pg_connection_timeout_ms` | `15000` | Function App setting `PG_CONNECTION_TIMEOUT_MS` — Postgres connection timeout |
| `pg_query_max_retries` | `2` | Function App setting `PG_QUERY_MAX_RETRIES` — Retries for retry-safe queries on connection timeouts |
| `pg_query_retry_base_ms` | `250` | Function App setting `PG_QUERY_RETRY_BASE_MS` — Base delay between Postgres query retries |
| `shopify_connector_request_timeout_ms` | `45000` | Function App setting `SHOPIFY_CONNECTOR_REQUEST_TIMEOUT_MS` — Shopify connector request timeout, 5000-180000 |
| `shopify_connector_max_retries` | `2` | Function App setting `SHOPIFY_CONNECTOR_MAX_RETRIES` — Shopify connector retries per request, 0-6 |
| `shopify_connector_retry_base_delay_ms` | `1000` | Function App setting `SHOPIFY_CONNECTOR_RETRY_BASE_DELAY_MS` — Shopify connector linear backoff base, 100-30000 |
| `shopify_connector_page_delay_ms` | `1000` | Function App setting `SHOPIFY_CONNECTOR_PAGE_DELAY_MS` — Shopify connector pause between page requests to one store, 0-10000 |
| `sitemap_jsonld_max_pages_per_run` | `150` | Function App setting `SITEMAP_JSONLD_MAX_PAGES_PER_RUN` — sitemap + JSON-LD connector product pages fetched per pull, 10-300 |
| `sitemap_jsonld_save_margin_ms` | `20000` | Function App setting `SITEMAP_JSONLD_SAVE_MARGIN_MS` — sitemap + JSON-LD connector time kept before the worker deadline to save the crawl checkpoint and hand off, 5000-120000 |
| `shopify_connector_max_pages` | `30` | Function App setting `SHOPIFY_CONNECTOR_MAX_PAGES` — Shopify connector pages of 250 products per run, 1-200 (a source overrides it with `metadata.maxPages`) |
| `source_image_container` | `source-images` | Function App setting `SOURCE_IMAGE_CONTAINER` — Blob container for catalog images and their thumbnail variants (the only container public v2 ids read) |
| `source_image_max_edge_px` | `2048` | Function App setting `SOURCE_IMAGE_MAX_EDGE_PX` — Long edge above which catalog images are downscaled before storage, 256-8192 |
| `source_image_max_per_product` | `8` | Function App setting `SOURCE_IMAGE_MAX_PER_PRODUCT` — Max images (primary included) ingestion downloads and stores per product per run, 1-50; 0 or invalid = 8, no unlimited value |
| `source_image_max_download_bytes` | `26214400` | Function App setting `SOURCE_IMAGE_MAX_DOWNLOAD_BYTES` — Largest catalog image download accepted before resizing, 5-100 MB |
| `suspicious_hex_repeat_min_records` | `3` | Function App setting `SUSPICIOUS_HEX_REPEAT_MIN_RECORDS` — Records sharing one vendor hex in a source batch before it counts as a store template default |
| `suspicious_hex_repeat_min_share` | `0.1` | Function App setting `SUSPICIOUS_HEX_REPEAT_MIN_SHARE` — Share (0-1) of a source batch sharing one vendor hex before it counts as a store template default |
| `suspicious_hex_grayscale_max_chroma` | `0.02` | Function App setting `SUSPICIOUS_HEX_GRAYSCALE_MAX_CHROMA` — OKLCH chroma below which a vendor hex is flagged as near-grayscale unless the name suggests gray |
| `appinsights_daily_cap_gb` | `null` (→ `appinsights_daily_cap_gb_defaults`) | Daily ingestion cap (GB) for Application Insights and the Log Analytics workspace; telemetry stops for the rest of the day once hit (the daily cap alert reports it) |
| `appinsights_daily_cap_gb_defaults` | `{ dev = 0.5, prod = 2 }` | Per-environment default cap when `appinsights_daily_cap_gb` is null; unlisted environments use the `dev` entry (decision D15) |
| `alerts_enabled` | `null` (→ `true` prod, `false` otherwise) | Create the action group, alert rules and availability tests (decision D16) |
| `telemetry_alerts_enabled` | `true` | Create the action group plus the daily cap and telemetry stopped alerts even where `alerts_enabled` is false; about $1/month per environment (#644) |
| `alert_email` | `""` | Address the action group emails. Comes from the `ALERT_EMAIL` GitHub secret/variable; do not commit it. Empty = alerts fire in the portal only (a `check` warns on plan) |
| `monthly_budget_amount` | `200` (workflow: `200` prod, `75` otherwise) | Monthly spend of the resource group, in the billing currency, that triggers the budget emails; `0` = no budget |
| `alert_api_5xx_threshold` | `5` | 5xx responses (per result code) in 5 min before the API alert fires |
| `alert_sign_in_failure_threshold` | `3` | Refused tokens with none accepted, or failed browser sign-ins, in 15 min before the sign-in alert fires |
| `alert_photo_read_failure_threshold` | `5` | Rapid Add photo reads that failed or timed out in 15 min before the photo reading alert fires |
| `alert_server_exception_threshold` | `10` | Functions exceptions in 15 min before the exception spike alert fires |
| `alert_browser_exception_threshold` | `25` | Browser exceptions in 15 min before the exception spike alert fires |
| `availability_test_frequency_seconds` | `900` | Availability test interval per location (`300`, `600` or `900`); the availability alert window is 5 minutes at `300`, 15 minutes otherwise |
| `availability_test_locations` | East US | Availability test geo location ids. One location means the alert fires on a single failed probe; with 2 or more it waits for 2 to fail |
| `pg_backup_retention_days` | `35` | Postgres point-in-time restore window (7–35 days) |
| `blob_soft_delete_retention_days` | `30` | Days deleted blobs and containers stay recoverable |
| `blob_version_retention_days` | `30` | Days previous swatch / nail-photo blob versions are kept |
| `tfstate_version_retention_days` | `90` | Days previous Terraform state versions are kept |
| `backup_vault_enabled` | `null` (→ `true` prod, `false` otherwise) | Create the Azure Backup vault, policies and the Postgres backup instance (the `nail-photos` instance also needs `nail_photo_vault_backup_enabled`) |
| `delete_locks_enabled` | `null` (→ `true` prod, `false` otherwise) | `CanNotDelete` locks on the Postgres server, storage account and backup vault |
| `pg_vault_backup_retention` | `P3M` | Retention of weekly Postgres vault backups (ISO 8601). Changing it replaces the policy, see [Backups & Restore](#backups--restore) |
| `nail_photo_vault_backup_enabled` | `false` | Daily vaulted backup of `nail-photos` (needs `backup_vault_enabled`). Off because object replication's change-feed polling is billed to the storage account. CI reads it from the `NAIL_PHOTO_VAULT_BACKUP_ENABLED` environment variable |
| `nail_photo_vault_backup_retention` | `P30D` | Retention of daily nail-photo vault backups (ISO 8601) |
| `vault_backup_monthly_retention` | `P1Y` | Retention of the first vault backup of each month (both policies) |

**Sensitive variables** are stored in environment-specific tfvars files (gitignored), for example:
- `terraform.dev.tfvars`
- `terraform.prod.tfvars`

## Security Features

✅ **Key Vault** — All secrets stored securely (PG password, API keys)  
✅ **Managed Identity** — Function App accesses Key Vault without passwords  
✅ **OIDC Federation** — GitHub Actions deploys without stored secrets  
✅ **Access Policies** — Least-privilege RBAC for all principals  
✅ **Audit Trail** — Key Vault logs all secret access  
✅ **OpenAI Observability** — Azure OpenAI diagnostic logs/metrics flow into the shared Log Analytics/App Insights workspace  
✅ **Key Vault References** — Function App settings use `@Microsoft.KeyVault(...)` syntax
✅ **Versionless Secret URIs** — Function App secret references use Key Vault `versionless_id` to avoid app-setting churn on each secret version rotation

## Backups & Restore

What is protected, and how far back you can go:

| Data | Protection | Window |
|------|------------|--------|
| Postgres (all user data, catalog, admin labels) | Built-in point-in-time restore | `pg_backup_retention_days` (35 days), any second |
| Postgres | Backup vault, weekly full logical backup *(prod)* | 3 months weekly, 1 year monthly; survives server deletion |
| `nail-photos` (private user media, the only copy) | Soft delete + versioning; the account delete lock *(prod)* guards against account deletion. Optional daily vaulted backup (`nail_photo_vault_backup_enabled`, off by default) | 30 days locally; with the vaulted backup on, vault 30 days daily, 1 year monthly, surviving account deletion |
| `swatches`, `connector-raw` | Soft delete + versioning | 30 days (connector-raw versions 7 days); regenerable from vendors / connectors |
| Terraform state (`tfstate` container) | Soft delete + versioning | 90 days of prior versions |
| Key Vault secrets | Soft delete; purge protection in prod | 7 days (the window is fixed at vault creation) |
| Delete locks *(prod)* | `CanNotDelete` on Postgres, storage account, backup vault | — |

Nothing is geo-redundant (intentional). Redis (cache), App Insights (logs), and the web/Functions code (git) need no backups.

**First apply.** The vault's role assignments and the delete locks need `Microsoft.Authorization/*/write`, which the GitHub Actions service principal (Contributor) doesn't have. Run the first prod apply of this change locally as a user with Owner or User Access Administrator; later CI applies only read them. Locks also block deleting child resources (storage containers, Postgres firewall rules) until removed: `az lock delete --name <name> --resource-group <rg> --resource-type ... --resource <name>`.

**Changing vault retention.** Backup policies can't be edited in place and can't be replaced while an instance uses them. Add a new policy, point the backup instance at it, apply, then remove the old one.

### Restore procedures

- **Postgres, point in time** (bad migration, bad bulk write within 35 days): restore into a new server, check it, then point `PGHOST` at it (or copy the affected rows back).
  ```bash
  az postgres flexible-server restore --resource-group <rg> --source-server <server> \
    --name <server>-restore --restore-time "2026-10-18T13:00:00Z"
  ```
- **Postgres, from the vault** (server gone, or older than 35 days): Portal → Backup vault → Backup instances → the server → Restore → *Restore as files* → container `pg-restores`. Load the dump files into a new flexible server with `pg_restore --no-owner`. Errors about `azure_pg_admin`/`azuresu` roles are expected and safe to ignore; any other error is not. Compare the row counts of `shade` and `user_inventory_item` with the source before using the server.
  A dump made before migration `restorable-color-functions` (2026-12-26) loses every row of `shade` that way (`function hex_to_oklab(text) does not exist`). Load such a dump in steps, with the Up section of that migration after the first. Run them one by one and read the errors of each: `pg_restore` ends with exit code 1 after the expected role errors too.
  ```bash
  pg_restore --no-owner --section=pre-data -d "$NEW_DB" dump
  psql "$NEW_DB" -v ON_ERROR_STOP=1 -f restorable-color-functions-up.sql
  pg_restore --no-owner --section=data -d "$NEW_DB" dump
  pg_restore --no-owner --section=post-data -d "$NEW_DB" dump
  ```
- **Site email after either Postgres restore** (#1081; skip it where email was never on). The restored database can hold welcomes that were already sent, and yeses that people have since taken back. Before the app uses it:
  1. Set the GitHub variable `EMAIL_ENABLED=false` and run Deploy Infra. The admin Settings tab is not enough: its override is a row in the same database, so the restore can bring back an older one. An override wins over the deployed value, so step 2 removes it.
  2. In the restored database, drop the override and cancel the waiting emails:
     ```sql
     DELETE FROM app_settings WHERE setting_key = 'runtime:EMAIL_ENABLED';
     UPDATE email_message SET status = 'cancelled', error_code = 'restored', finished_at = now()
     WHERE status = 'pending';
     ```
  3. If the old server can still be read, run this there with the restore time filled in, then run the statements it prints in the restored database. They only turn choices off:
     ```sql
     SELECT format(
       'UPDATE user_email_preference SET welcome_opt_in = welcome_opt_in AND %L, newsletter_opt_in = newsletter_opt_in AND %L, source = %L, wording_version = %L, updated_at = %L WHERE unsubscribe_token = %L;',
       welcome_opt_in, newsletter_opt_in, source, wording_version, updated_at, unsubscribe_token)
     FROM user_email_preference
     WHERE updated_at >= '2026-10-18T13:00:00Z' AND NOT (welcome_opt_in AND newsletter_opt_in);
     ```
     If it cannot be read, those opt-outs are lost: people who opted out after the restore point count as yes again.
  4. Point the app at the restored database. Then run step 3 once more: opt-outs still work while email is off, so some can have reached the old server meanwhile.
  5. Switch email on again only when Terraform knows the restored server. Terraform sets `PGHOST` to the server in its state, so a Deploy Infra run after a hand-made change puts the app back on the old database. First make Terraform use the restored server (import it, or change `PGHOST` in `main.tf`) and check that the plan leaves `PGHOST` as it is. Then set `EMAIL_ENABLED=true` and run Deploy Infra.

  A backup from before migration `20261228230000000_site-email` has no email tables. Run the migrations on the restored database before step 2. They give accounts from before 2026-12-29 a yes and a new unsubscribe token, so in step 3 match on the account instead: replace `unsubscribe_token = %L` with `user_id = %L`, and the last argument with `user_id`. A later account's choice is not restored; the person is asked again.
- **A deleted or overwritten blob** (nail photo, swatch): Portal → container → *Show deleted blobs* → Undelete, or the blob → *Versions* → make a previous version current. CLI: `az storage blob undelete --account-name <acct> -c nail-photos -n <blob> --auth-mode login`.
- **A deleted container**: `az storage container restore --account-name <acct> --name nail-photos --deleted-version <version>` (find it with `az storage container list --include-deleted`).
- **Nail photos from the vault** (account gone or past 30 days; only exists when `nail_photo_vault_backup_enabled` is on): Portal → Backup vault → Backup instances → nail photos → Restore, to the same or another storage account.
- **Terraform state**: `az storage blob list --account-name <acct> -c tfstate --prefix <env>.terraform.tfstate --include v --auth-mode login` lists versions; copy the good version over the current blob (`az storage blob copy start --source-uri '<blob-url>?versionId=<id>'`).
- **Key Vault**: a deleted vault, `az keyvault recover --name <vault>`; a deleted secret, `az keyvault secret recover --vault-name <vault> --name <secret>`.

**Restore drill (quarterly, prod).** Do a point-in-time restore to a scratch server and compare row counts for `user_inventory_item`, `manicure` and `color_training_sample`. Undelete one test blob in `nail-photos`, check that the vault's latest Postgres backup job succeeded, and restore that backup as files into a scratch server: a finished backup job does not show that the dump loads. If `nail_photo_vault_backup_enabled` is on, also check the latest blob backup job. Delete the scratch server afterwards.

## Naming Convention

```
${base_name}-${environment}-${resource_type}-${random_8char_suffix}
```

Example: `swatchwatch-dev-function-3fa1c9d2`

The random suffix is generated once via `random_string.suffix` and reused across resources.

## Outputs

Key outputs after `terraform apply`:

| Output | Description |
|--------|-------------|
| `resource_group_name` | Name of the resource group |
| `function_app_name` | Function App name |
| `function_app_hostname` | Function App URL |
| `function_app_flex_name`, `function_app_flex_hostname` | Flex Consumption app (#885); empty while it is off |
| `static_web_app_hostname` | Static Web App URL |
| `postgres_server_name` | PostgreSQL server name |
| `postgres_fqdn` | PostgreSQL connection hostname |
| `postgres_database_name` | Database name (`swatchwatch`) |
| `document_intelligence_name` | Document Intelligence account name (empty when disabled) |
| `document_intelligence_endpoint` | Document Intelligence endpoint URL (empty when disabled) |
| `openai_account_name` | Primary Azure OpenAI account name |
| `openai_account_names_by_region` | Map of OpenAI account names by region |
| `openai_endpoint` | Azure OpenAI endpoint URL |
| `openai_endpoints_by_region` | Map of OpenAI endpoints by region |
| `openai_hex_deployment_name` | Azure OpenAI deployment name used by Functions (empty when OpenAI is disabled) |
| `openai_diagnostic_setting_name` | Primary region Azure OpenAI diagnostic setting attached to Log Analytics |
| `openai_regions_provisioned` | List of regions where OpenAI accounts were provisioned/retained |
| `openai_resources_provisioned` | Whether this stack provisioned Azure OpenAI resources |
| `application_insights_name` | Application Insights resource name |
| `application_insights_connection_string` | *(sensitive)* App Insights connection string, for the web build's `NEXT_PUBLIC_APPLICATIONINSIGHTS_CONNECTION_STRING` |
| `log_analytics_workspace_name` | Log Analytics workspace name |
| `key_vault_name` | Key Vault name |
| `github_client_id` | Azure AD app ID for GitHub Actions *(add to GitHub Secrets as `AZURE_CLIENT_ID`)* |
| `github_tenant_id` | Azure AD tenant ID *(add to GitHub Secrets as `AZURE_TENANT_ID`)* |
| `subscription_id` | Azure subscription ID *(add to GitHub Secrets as `AZURE_SUBSCRIPTION_ID`)* |

The bootstrap script displays these values at the end.

## Manual Deployment (without bootstrap script)

If you prefer manual control:

```bash
cd infrastructure

# Create an environment-specific tfvars file
cat > terraform.dev.tfvars <<EOF
subscription_id   = "your-azure-subscription-id"
environment       = "dev"
location          = "centralus"
github_repository = "your-github-username/swatchwatch"
pg_admin_username = "pgadmin"
pg_admin_password = "your-secure-password"
create_openai_resources = false
# openai_regions = ["centralus", "southcentralus", "eastus", "eastus2"]
EOF

# Initialize remote backend (example values)
TFSTATE_RESOURCE_GROUP="swatchwatch-dev-rg"
TFSTATE_STORAGE_ACCOUNT="swatchwatchdevj5jij0be"
TFSTATE_CONTAINER="tfstate"
TFSTATE_BLOB_NAME="dev.terraform.tfstate"

TFSTATE_ACCESS_KEY=$(az storage account keys list \
  --resource-group "$TFSTATE_RESOURCE_GROUP" \
  --account-name "$TFSTATE_STORAGE_ACCOUNT" \
  --query '[0].value' -o tsv)

az storage container create \
  --name "$TFSTATE_CONTAINER" \
  --account-name "$TFSTATE_STORAGE_ACCOUNT" \
  --account-key "$TFSTATE_ACCESS_KEY" \
  --output none

terraform init -reconfigure \
  -backend-config="resource_group_name=$TFSTATE_RESOURCE_GROUP" \
  -backend-config="storage_account_name=$TFSTATE_STORAGE_ACCOUNT" \
  -backend-config="container_name=$TFSTATE_CONTAINER" \
  -backend-config="key=$TFSTATE_BLOB_NAME" \
  -backend-config="access_key=$TFSTATE_ACCESS_KEY"

# Plan
terraform plan -var-file=terraform.dev.tfvars -out=tfplan.dev

# Apply
terraform apply tfplan.dev

# View outputs
terraform output
```

If you have a legacy `terraform.tfvars`, rename or remove it to avoid hidden overrides.

## Post-Deployment Steps

### 1. Add GitHub Secrets

Go to your GitHub repo → Settings → Secrets and variables → Actions

Add these 3 secrets (from `terraform output`):
- `AZURE_CLIENT_ID`
- `AZURE_TENANT_ID`
- `AZURE_SUBSCRIPTION_ID`

### 2. Run Database Migrations

```bash
cd ../packages/functions

export PGHOST=$(cd ../infrastructure && terraform output -raw postgres_fqdn)
export PGPORT=5432
export PGDATABASE=swatchwatch
export PGUSER="pgadmin@$(cd ../infrastructure && terraform output -raw postgres_server_name)"
export PGPASSWORD="your-password"

npm run migrate
psql -h $PGHOST -U $PGUSER -d $PGDATABASE -f ../../docs/seed_data_sources.sql
```

### 3. Add Remaining Optional Secrets to Key Vault

```bash
VAULT_NAME=$(cd infrastructure && terraform output -raw key_vault_name)

az keyvault secret set --vault-name $VAULT_NAME \
  --name azure-speech-key --value "your-key"
```

Then update Function App settings to reference them:
```bash
FUNC_NAME=$(cd infrastructure && terraform output -raw function_app_name)
RG_NAME=$(cd infrastructure && terraform output -raw resource_group_name)

az functionapp config appsettings set \
  --name $FUNC_NAME --resource-group $RG_NAME \
  --settings \
    AZURE_SPEECH_KEY="@Microsoft.KeyVault(SecretUri=https://${VAULT_NAME}.vault.azure.net/secrets/azure-speech-key)"
```

OpenAI settings are optional:
- If `create_openai_resources=true`, Terraform provisions OpenAI account/deployment resources across `openai_regions` (or `openai_location` when `openai_regions` is empty; one of them is required, there is no `location` fallback, see [Azure OpenAI region and replacement guard](#azure-openai-region-and-replacement-guard)), wires `AZURE_OPENAI_ENDPOINT` and `AZURE_OPENAI_KEY` from the first region in that list, and sets `AZURE_OPENAI_DEPLOYMENT_HEX`/`AZURE_OPENAI_DEPLOYMENT_HEX_BATCH`. If `openai_batch_deployment_name` is set and differs from `openai_deployment_name`, Terraform also provisions `azurerm_cognitive_deployment.openai_hex_batch` in each managed region; otherwise batch detection reuses the sync deployment. Diagnostics flow to Log Analytics/Application Insights.
- If `create_openai_resources=false`, either:
  - set `openai_endpoint` + `openai_api_key`, or
  - set `openai_endpoint` + `openai_key_vault_secret_uri` (preferred).
- Functions always call the Azure OpenAI resource directly with `AZURE_OPENAI_ENDPOINT` + `AZURE_OPENAI_KEY`. The APIM
  gateway path (`apim_enabled`, `openai_gateway_enabled`, the `AZURE_OPENAI_GATEWAY_*` / `AZURE_OPENAI_USE_GATEWAY`
  settings and `azurerm_api_management.main`) was removed on 2026-10-23 ([D25](../docs/decisions-2026-10.md#d25--azure-openai-apim-gateway-removed-2026-10-23));
  removing the resources from the configuration destroys an environment's APIM instance on its next Deploy Infra run.

## External ID service principal (opt-in)

The web sign-in app's enterprise app (service principal) in each External ID tenant can be managed by Terraform, starting with **Assignment required = No** (`app_role_assignment_required = false`). With it set to Yes, every new sign-up fails with AADSTS50105. Admin access is unaffected: it comes from the `admin` app role assignment, which still lands in the token's `roles` claim when assignment isn't required.

This flag manages only the service principal (`azuread_service_principal.ciam_web`, imported by `azure_ad_b2c_client_id`). The app registration has its own flag, see [External ID app registration](#external-id-app-registration-opt-in). Everything except the assignment flag is in `ignore_changes`, and `prevent_destroy` stops a plan from deleting it, because deleting it would drop every app role assignment, `admin` included.

Deploy Infra authenticates to the CIAM tenant with GitHub OIDC, through a federated credential on a deployer app registration in that tenant. No client secret is involved. That app holds the **Cloud Application Administrator** directory role, the role External ID documents for managing apps in external tenants. A directory role assigned to a service principal applies to its app-only Graph calls, so it needs no Graph application permission on top. Graph application permissions haven't been tried in external tenants. `Application.ReadWrite.OwnedBy` would also need the deployer to be an owner of the web app's service principal (it has none today). `Application.ReadWrite.All` is about as broad as the role.

### One-time bootstrap (per environment)

Run as an admin of the External ID tenant who can assign directory roles (Global Administrator or Privileged Role Administrator). Example for `dev`; for prod use the prod tenant and `environment:prod`.

```bash
CIAM_TENANT_ID="<external ID tenant id>"        # dev: 2bff1c8d-f022-45ed-91bf-7485529ba989
WEB_CLIENT_ID="<azure_ad_b2c_client_id>"         # the web sign-in app
GH_ENV=dev
az login --tenant "$CIAM_TENANT_ID" --allow-no-subscriptions

# 0. Check the current setting first (prod: decide whether it should change).
az ad sp show --id "$WEB_CLIENT_ID" --query "{name:displayName,assignmentRequired:appRoleAssignmentRequired}"

# 1. Deployer app + service principal in the CIAM tenant.
DEPLOYER_APP_ID=$(az ad app create --display-name "swatchwatch-$GH_ENV-terraform-ciam" \
  --sign-in-audience AzureADMyOrg --query appId -o tsv)
DEPLOYER_SP_ID=$(az ad sp create --id "$DEPLOYER_APP_ID" --query id -o tsv)

# 2. Trust GitHub Actions OIDC for this repo + GitHub environment (same subject as the workforce app).
az ad app federated-credential create --id "$DEPLOYER_APP_ID" --parameters "{
  \"name\": \"github-actions-$GH_ENV\",
  \"issuer\": \"https://token.actions.githubusercontent.com\",
  \"subject\": \"repo:mattmck/swatchwatch:environment:$GH_ENV\",
  \"audiences\": [\"api://AzureADTokenExchange\"]
}"

# 3. Cloud Application Administrator (role template 158c047a-c907-4556-b7ef-446551a6b5f7), tenant scope.
az rest --method POST \
  --url https://graph.microsoft.com/v1.0/roleManagement/directory/roleAssignments \
  --body "{\"principalId\":\"$DEPLOYER_SP_ID\",\"roleDefinitionId\":\"158c047a-c907-4556-b7ef-446551a6b5f7\",\"directoryScopeId\":\"/\"}"

echo "CIAM_TERRAFORM_CLIENT_ID=$DEPLOYER_APP_ID"
```

Then in the GitHub environment (`dev` or `prod`):

1. Set variables `CIAM_TENANT_ID` and `CIAM_TERRAFORM_CLIENT_ID`. Check that the `AZURE_AD_B2C_CLIENT_ID` secret is the real web client id: a precondition fails the plan if either id isn't a GUID.
2. Set `MANAGE_CIAM_SERVICE_PRINCIPAL=true`.
3. Run **Deploy Infra** with `apply = false`. The plan should show `azuread_service_principal.ciam_web[0]` with `1 to import` and only `app_role_assignment_required = true -> false` changed (or no change if it is already `false`). Then rerun with `apply = true`.

To plan locally instead, leave `ciam_terraform_client_id` empty so the `azuread.ciam` provider uses your Azure CLI login (`az login --tenant <ciam tenant> --allow-no-subscriptions`):

```bash
terraform plan -target=azuread_service_principal.ciam_web -lock=false \
  -var-file=terraform.dev.tfvars \
  -var manage_ciam_service_principal=true \
  -var ciam_tenant_id="$CIAM_TENANT_ID" -var azure_ad_b2c_client_id="$WEB_CLIENT_ID"
```

**To stop managing it**, first take it out of state without deleting it, using `terraform state rm 'azuread_service_principal.ciam_web[0]'` or a `removed { from = azuread_service_principal.ciam_web, lifecycle { destroy = false } }` block. Then set `MANAGE_CIAM_SERVICE_PRINCIPAL=false`. Turning the flag off first makes the plan fail on `prevent_destroy`.

## External ID app registration (opt-in)

Terraform can manage four settings of the web sign-in app registration in each External ID tenant (`manage_ciam_app_registration`, GitHub variable `MANAGE_CIAM_APP_REGISTRATION`). It uses the same `azuread.ciam` provider and deployer app as the service principal above, so that section's one-time bootstrap must be done first.

| Setting | Resource | Value |
|---|---|---|
| Privacy statement and terms of service URLs | `azuread_application_registration.ciam_web` | `https://<site>/privacy` and `https://<site>/terms` (`www.swatchwatch.app` in prod, `dev.swatchwatch.app` in dev) |
| SPA redirect URIs | `azuread_application_redirect_uris.ciam_web_spa` | `<origin>/` and `<origin>/blank.html` for every web origin (`local.web_app_origins`), plus `http://localhost:3000` outside prod |
| Native app redirect URI | `azuread_application_redirect_uris.ciam_web_public_client` | `swatchwatch://auth` |
| Optional claims on the access token | `azuread_application_optional_claims.ciam_web` | `email` and `xms_edov` |

Everything else on the registration stays hand-managed: app roles (`admin`), API scopes, API permissions, display name and logo. That is why the provider's per-setting resources are used and not `azuread_application`, which owns the whole registration and would remove every role and scope the configuration does not list. On `azuread_application_registration` only the two URLs are managed; its other attributes are in `ignore_changes`. On `azuread_application_optional_claims` only the access token's claims are managed; claims on the ID or SAML token are in `ignore_changes`, so ones added by hand are kept.

**The redirect lists are the whole list.** A redirect URI in the tenant that Terraform does not list is removed on the next apply. To add one (a new web origin, another native scheme), change `local.web_app_origins` or `local.ciam_web_public_client_redirect_uris` in `main.tf`; a URI added in the portal is removed by the next Deploy Infra run.

**Why the claims:** the API stores a user's email only when the access token carries it with proof that it is verified (`email` plus `email_verified` or `xms_edov`; `findOrLinkUser` in `packages/functions/src/lib/auth.ts`). Without the claims `app_user.email` stays empty for Entra users and their handle falls back to the Entra object id. An existing user's email is filled in on their next sign-in.

**Imports:** a setting that already has values in the tenant is imported, because the provider refuses to create over existing values; one that is empty is created. The import blocks decide this from the registration as it is at plan time.

`prevent_destroy` is on for the registration (destroying it deletes the app, and nobody could sign in) and for both redirect lists (destroying one removes every URI of that type).

### Turning it on (per environment, dev first)

1. Set `MANAGE_CIAM_APP_REGISTRATION=true` in the GitHub environment.
2. Run **Deploy Infra** with `apply = false` and read the plan. A plan of this section alone, run against each tenant on 2026-12-24 with nothing applied, gave:
   - **dev:** `3 to import, 1 to add, 1 to change, 0 to destroy`. The registration and both redirect lists are imported with no redirect URI changed; the two URLs are set; the optional claims are added.
   - **prod:** `2 to import, 2 to add, 2 to change, 0 to destroy`. The SPA list loses `http://localhost:3000`, `https://swatchwatch.app/auth/callback` and `https://www.swatchwatch.app/auth/callback` (the app only uses `/` and `/blank.html`); `swatchwatch://auth` is added; the two URLs are set; the optional claims are added.

   If the plan removes a redirect URI you do not recognise as stale, or shows a destroy, stop.
3. Rerun with `apply = true`.
4. Sign in on the web (and on a phone, where the mobile app points at that tenant). Then check that the email arrives: the user's `app_user.email` is filled in after that sign-in.

**Dev is on (2026-12-24).** `MANAGE_CIAM_APP_REGISTRATION=true` is set in the `dev` environment and the apply went through with the deployer app's Cloud Application Administrator role: `3 imported, 1 added`, the registration changed, no redirect URI changed. Read back from the tenant, the two URLs and both claims are set and the `admin` role and API scopes are untouched. Prod is not on.

**What the claims turned out to carry.** A fresh access token for an email-and-password account on dev has `email` and `xms_edov`, but `xms_edov` is `false`: the claim means the email's domain owner is verified (Microsoft and Google accounts, or sign-in by emailed code), not that the address was verified at sign-up. On that token alone the API stored no email for email-and-password accounts. Fixed in the API on 2026-12-25: `isEmailVerifiedClaim` (`packages/functions/src/lib/email-claims.ts`) also accepts the tenant's own accounts, whose addresses Entra checks by code at sign-up; see `docs/agents/auth-telemetry-backups.md`. Google accounts were not tried.

Plan-only runs: dispatch **Deploy Infrastructure** (`deploy-infra.yml`), or the `Deploy Infrastructure Dev` / `Deploy Infrastructure Prod` wrapper, with `apply = false`. It changes no Azure resource but does refresh the stored state. Before #922 the wrappers applied even with the box unticked, so use one only from a branch that has that fix.

To plan locally, use the service principal section's command with `-var manage_ciam_app_registration=true` and these targets in place of its one: `-target=azuread_application_registration.ciam_web -target=azuread_application_redirect_uris.ciam_web_spa -target=azuread_application_redirect_uris.ciam_web_public_client -target=azuread_application_optional_claims.ciam_web`.

**To stop managing it**, first take the resources out of state without destroying them (`terraform state rm` for each of the four addresses with `[0]`, or `removed` blocks with `destroy = false`). Then set `MANAGE_CIAM_APP_REGISTRATION=false`. Turning the flag off first makes the plan fail on `prevent_destroy`.

## Destroying Infrastructure

```bash
cd infrastructure
terraform destroy -var-file=terraform.dev.tfvars
```

**Warning:** This permanently deletes all data, including this environment's Terraform state (the `tfstate` container lives in the storage account being destroyed). Key Vault secrets are soft-deleted (recoverable for 7 days).

In prod, destroy is blocked on purpose: the delete locks must be removed first, purge protection means the vault name stays reserved for the soft-delete window, and backup vault data stays in soft delete for 14 days after protection is stopped.

To completely purge:
```bash
az keyvault purge --name $(terraform output -raw key_vault_name)
```
