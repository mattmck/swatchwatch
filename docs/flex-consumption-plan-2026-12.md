# Moving the API to Flex Consumption (plan, 2026-12-26)

Status: **tried on dev on 2026-12-26 and turned off the same day (owner's decision).** After quiet spells the new app
was no faster than the current one, so it was not worth about $21 a month. See "Result" below. The Terraform and the
deploy steps stay in the repo, off by default (#885). The rest of this document is the plan as it was written.

## Result (dev, 2026-12-26)

**Quiet spells.** Thirteen rounds, each three requests at once to both apps (`GET /api/reference/finishes`, not signed
in) after about 30 minutes without visitors. Rounds 1 and 2 are left out, because ingestion or a deploy was too close.

| Rounds 3 to 13 | Current app | New app, one always-ready instance |
|---|---|---|
| First requests | 0.36 to 0.64 s | 0.42 to 0.69 s |
| Requests over 1.5 s | 0 of 33 | 0 of 33 |
| Failed requests | 0 | 0 |

**The current app does not go idle.** Its AI batch poller runs every minute, and one instance served everything through
the night. That probably keeps it awake, so this test compared two warm apps. Making that timer rarer, or
stopping it while no job waits, could bring cold starts back on the current app; not tested.

**Signed-in use.** The same afternoon, about two hours after the last request from outside and eight hours after the
last deploy, the owner's session made 74 API calls to the current app in ten minutes. None failed, the slowest took
0.72 s on the server, and one instance served them all.

**Deploys** are now the most likely cause of slow loads on dev. The new app with rolling updates failed no requests, but
still made some wait more than 10 s, with one always-ready instance or two (see "Rolling deploys").

**Not tested:** a Dashboard-sized burst that makes Azure start a second instance, the stats route with a pool of 3,
bottle scans at once, and the timers and ingestion on the new app.

**When to look again:** if slow loads come back without a deploy, if the every-minute timer goes away, or before Azure
ends support for the current plan on 2028-09-30. To turn it on again, follow step 1 below.

## Recommendation (before the test)

Move the Function App from the Linux Consumption plan (Y1) to Flex Consumption with **one always-ready 2 GB
instance for the HTTP routes**. Expected cost: about **$21 a month per environment that keeps the instance on**, plus
usage. Keep it on in prod. On dev, turn it on for the test and then set it to 0.

The move needs a new Function App. Azure cannot convert the existing one, and cannot convert it back, so the old app
stays in place as the way back until the new one is proven.

## Why

After a deploy or a quiet spell, the first Dashboard load on dev is slow because calls wait for a server, not because
of our code. One load on 2026-12-26 (`GET /api/account`, 11.35 s):

| Part | Time |
|---|---|
| Waiting for a new instance | about 8.5 s |
| Starting the Functions host | 2.2 s |
| Our handler | 0.6 s |

The same Dashboard on a warm app loads in 0.3 to 0.4 s. In 14 days of dev browser telemetry, 45 of 115 matched calls
waited about 3 s for an instance that was already running, and 12 waited longer than 4.5 s, nearly all for a new one.

Flex should fix both: the always-ready instance does not go away when idle, and a 2 GB instance takes 16 HTTP requests
at once by default, so a whole page load fits on it. This was Azure's documented behavior, not yet measured by us.
Azure also ends support for the current plan on 2028-09-30, so the move has to happen at some point.

## Cost

Azure list prices for Central US, 730 hours, with dev's usage of the last 14 days scaled to a month.

| Item | Per month |
|---|---|
| One always-ready 2 GB instance | $21.02 |
| HTTP work on it (about 148,000 GB-s) | about $2.40 |
| Timers and ingestion (about 137,000 GB-s, 100,000 free) | about $1 |
| **Total** | **about $25** |

- Dev's usage included heavy bottle-evaluation runs, so a small beta should use less.
- The free amount is shared by every Flex app in the subscription.
- The minute-by-minute AI batch poller alone uses about 86,000 GB-s, because each run is billed for at least 1 s.
  The new app polls every 5 minutes instead, which cuts that by 80%. Only catalog ingestion uses these batches;
  bottle scans, photo uploads and spreadsheet imports never wait for them. The current app keeps polling every minute,
  because that timer is probably also what keeps one of its instances awake.
- While both apps exist, the old one costs next to nothing.

## The main risk: database connections

The database (B1ms) allows 50 connections, 35 of them for the app. Dev already peaked at 29 on 2026-12-25.

Today the limit is simple: 3 instances x 10 connections = 30. Flex scales differently. All HTTP routes share one group,
but **each timer and queue function gets its own instances**, and the instance limit applies to each group. We have 9
such functions (7 timers, the ingestion worker and its poison queue).

| Setting | Most instances at once | Connections |
|---|---|---|
| Pool of 10, as today | 1 always-ready + 1 extra HTTP + 9 others = 11 | 110: too many |
| **Pool of 3** (`PG_POOL_MAX`) | 11 | **33: fits** |

So the plan starts with `maximum_instance_count = 1` and `PG_POOL_MAX = 3`.

Two things to watch:

- The stats route runs 6 queries at once and would queue for 3 connections. Measure it.
- Azure warns that an instance limit below 40 can cause refused HTTP requests under load. Two instances at 16 requests
  each should be plenty for a small beta, but the load test below has to show it.

If a pool of 3 is too slow, the alternative is a bigger database (B2s, about $56 instead of $14 a month).

## Other things that change

| What | Why it matters | What to do |
|---|---|---|
| New API address | The web app gets it at build time; the phone app has the dev address in `apps/mobile/eas.json` | Rebuild the web app; keep the old app answering until installed phone builds are replaced |
| Timers and queue | With both apps running, each timer fires twice and both take ingestion jobs | `BACKGROUND_FUNCTIONS_DISABLED=true` on one app leaves all 9 out of it. Azure's own `AzureWebJobs.<name>.Disabled` does nothing on Linux for names with a hyphen, and all of ours have one |
| Connections during the overlap | The old app alone may use 30 | Before the switch: old app at 2 instances (20) + new app without timers (6) = 26. After it: old app at 1 instance and a pool of 5 (5) + new app (33) = 38. Terraform refuses anything above 35, so **the switch as written here would now be refused** (the `email-sender` timer, #1081, added 3). One way is a pool of 2 for the old app (2 + 33 = 35); the owner decides when Flex is taken up again |
| Local sign-in bypass | It is refused in Azure by looking for `WEBSITE_INSTANCE_ID` or `WEBSITE_HOSTNAME` | Confirm on dev that a `dev:1` token gets 401 before anything else |
| CORS | The app relies on the platform CORS block (2026-10-23 outage) | Keep the same `cors` block; check a preflight and a real call |
| App settings | Flex rejects or ignores `FUNCTIONS_WORKER_RUNTIME`, `FUNCTIONS_EXTENSION_VERSION`, `WEBSITE_RUN_FROM_PACKAGE` | Leave them out |
| Key Vault | The new app has a new identity | Add its access policy before the first deploy |
| Host storage | The new app can reach its storage account with its identity; the old one cannot fully | Move it to managed identity as part of the switch: see "Host storage with managed identity" below |
| Batch AI jobs | Jobs under way hold image links to the old address | Keep the old app up until they finish |
| Rollback of a bad deploy | Flex has no deployment slots | Redeploy the previous commit |

## Steps on dev

Each step is its own PR into `dev` unless it says otherwise. The Terraform apply creates paid resources, so **each apply
needs the owner's yes**.

1. **Add the new app beside the old one.** Terraform: an `FC1` plan, a private container for deploy packages, and an
   `azurerm_function_app_flex_consumption` named `swatchwatch-dev-flex-<suffix>`. Node 22, 2048 MB, instance limit 1,
   `always_ready { name = "http", instance_count = 1 }`, `https_only`, the same CORS block, publishing passwords off.
   Both apps read one shared list of app settings. It is behind a variable (`function_app_flex_enabled`, default off),
   so merging it creates nothing. The timers and queue functions start left out of the new app. The connection check
   counts both apps and every scale group. **Done in #885.** To create the app, with the owner's yes: set the GitHub
   `dev` variables `FUNCTION_APP_SCALE_LIMIT=2` and `FUNCTION_APP_FLEX_ENABLED=true`, then run Deploy Infrastructure Dev.
2. **Deploy code to both.** `deploy.yml` puts the same package on the new app once it exists, after the current one, and
   then checks that it answers and refuses a `dev:1` token (`smoke-check-flex-app.sh`).
   `check-function-app-settings.sh` compares both apps with the Terraform state. **Done in #894.** The Azure deploy action
   recognizes a Flex app by itself with our sign-in method, according to its documentation; not tried yet.
3. **Test the new app directly**, before any user reaches it (checks below).
4. **Switch.** In one deploy: move the timers and queue to the new app (`FUNCTION_APP_FLEX_BACKGROUND_ENABLED=true`,
   with `FUNCTION_APP_SCALE_LIMIT=1` and `PG_POOL_MAX=5` for the old one), point
   `NEXT_PUBLIC_API_URL`, the availability test, the alert's app name and the Terraform outputs at the new app, and
   change `eas.json`. Do it with no ingestion job running.
5. **Run for a week.** The old app keeps answering old phone builds and open tabs.
6. **Clean up.** Remove the old app and plan, and update the docs: `infrastructure/README.md`,
   `docs/agents/environment-variables.md`, `docs/agents/auth-telemetry-backups.md`. Set dev's always-ready count to 0
   unless you want to keep paying for it. Deleting the old app is final, so it needs its own yes.

## Checks before the switch

| Check | Passes when |
|---|---|
| `dev:1` token | 401 |
| Browser preflight and a signed-in call from `dev.swatchwatch.app` | Both work, with CORS headers |
| First Dashboard load after 30 quiet minutes, 10 times | Every API call under 1.5 s |
| Requests during a deploy, with rolling updates on (the owner's choice, 2026-12-26) | None fail, and none wait long |
| Four bottle scans at once, as in the evaluation runs | No errors, no 429; times no worse than today |
| Stats route with a pool of 3 | Median no more than 0.2 s slower than today |
| Database connections during that load | Never above 35 |
| Each timer once, and one small ingestion job | Runs once, not twice |

## Rolling deploys (dev, 2026-12-26)

Two requests a second went to both apps during two normal dev deploys, the first with one always-ready instance on the
new app and the second with two.

| | Current app | New app, 1 always ready | New app, 2 always ready |
|---|---|---|---|
| Failed requests | 0 | 0 | 0 |
| Slowest answer | 14 to 15 s | 10.8 s | 10.8 s |
| Answers over 2 s | 16 in the first deploy | 23, all within about 18 s | 17 |

**Not passed yet**, for two reasons:

- **Waiting.** The one ready instance was replaced before its replacements were up. Azure does not promise that new
  instances start first. A second always-ready instance (about $21 a month more) did not fix it.
- **More instances than the limit.** About 10 ran during the hand-over and 8 still two minutes later, against a limit
  of 1 always ready plus 1 extra; with two always ready, up to 19 ran. Connections peaked at 26 and 24 of 35, without
  errors, but 10 instances with a pool of 3 can hold 30 on their own, and 19 can hold 57. **The connection check in Terraform does not cover a rolling deploy.** Solve this before the
  switch and before prod.

## Host storage with managed identity (to do at the switch)

Decided 2026-12-28: the storage account key stays in the host's settings until the switch, and the Flex app moves to
its managed identity as part of it. Nothing is changed before then. `AZURE_STORAGE_CONNECTION` is a separate setting
and is already a Key Vault reference (see "Storage connection strings" in `infrastructure/README.md`).

Why not earlier, and not on the old app:

- **The old app is not worth converting.** `Azure/functions-action` (v1.5.7) can deploy to a Linux Consumption app
  whose host storage uses an identity: with `AzureWebJobsStorage__accountName` set it uploads the package as the
  deploy identity and points `WEBSITE_RUN_FROM_PACKAGE` at a plain blob URL, which the app reads with its own
  identity. That path has never run here. It needs blob roles for both identities and the code change below, on the
  app that serves users, and the app is removed in step 6.
- **A Key Vault reference in `AzureWebJobsStorage` is not a stopgap.** The same action passes the setting's raw value
  to the blob client (`websiteRunFromPackageDeploy.ts`), so with a reference there the first deploy fails. Today's
  deploys also leave a SAS URL in `WEBSITE_RUN_FROM_PACKAGE`, signed with the account key.
- **There is no Flex app to test on** while `FUNCTION_APP_FLEX_ENABLED` is off.

What the change needs, all checked on dev's Flex app before it carries traffic:

1. **Deployment storage:** `storage_authentication_type = "SystemAssignedIdentity"` on
   `azurerm_function_app_flex_consumption.main`, without `storage_access_key`.
2. **Host storage:** `AzureWebJobsStorage__accountName` (and `AzureWebJobsStorage__credential = "managedidentity"`)
   in place of the `AzureWebJobsStorage` connection string. Provider 4.61 gets in the way: with identity
   authentication it still writes `AzureWebJobsStorage` as a connection string with an empty key
   (`ExpandSiteConfigFunctionFlexConsumptionApp`), and the host reads that string first. Check what the provider
   version in use writes, and if it is still the string, remove it after each apply or manage the setting another way.
3. **Roles for the app's identity on the storage account:** Storage Blob Data Owner (host locks and timers, the
   release container), Storage Queue Data Contributor (the ingestion queue) and Storage Table Data Contributor (host
   diagnostics). The deploy identity can create role assignments on dev but not on prod, where the apply that adds
   them has to be run by the owner.
4. **Code:** `src/lib/queue-management.ts` and `src/lib/ingestion-continuation.ts` build their queue client from the
   `AzureWebJobsStorage` connection string. They need a path that uses the account name and the app's identity
   (`@azure/identity`), keeping the connection string for local runs against Azurite. The queue trigger's
   `connection: "Storage"` resolves through the host and needs no code change.
5. **Checks to add to the table above:** each timer runs once, an ingestion job is queued from the API and picked up,
   and a deploy succeeds, all with no storage key in the app's settings.

## Going back

- **Before the switch:** nothing to undo; set `function_app_flex_enabled` to off.
- **After the switch, within the week:** revert the switch PR. That points the web app at the old address and moves the
  timers back. No data moves, because both apps use the same database and storage.
- **After clean-up:** the old app would have to be created again.

## Prod

Not before the beta is open. Then the same steps, once dev has run for a week without problems, through the normal
release from `dev` to `main`. Keep the
always-ready instance on. Do it at a quiet time, tell testers to reload, and keep the old app until any phone build
that points at it is gone. The delete locks cover the database, storage and backup vault, not the Function App.

## Decisions (owner, 2026-12-26)

1. Go ahead on dev, starting with the Terraform change. Creating the app still needs its own yes.
2. Prod waits until the beta is open.
3. Check AI batches every 5 minutes, as long as nothing a user waits for is held up. It is not, so the new app does.
4. Turn the new app off on dev after the test, and keep the code.
5. (2026-12-28) Host storage moves to managed identity at the switch, on the Flex app only; until then the key stays
   in the host's settings.

## Sources

- Timings: Application Insights on dev, 2026-12-12 to 2026-12-26, and signed-in loads in a browser on 2026-12-26.
- Prices: Azure Retail Prices API, 2026-12-26. Earlier comparison: `docs/scan-timeouts-2026-12.md`.
- Limits and behavior: Microsoft Learn, "Flex Consumption plan", "Event-driven scaling" and "Migrate Consumption plan
  apps to the Flex Consumption plan"; the `azurerm_function_app_flex_consumption` page of the Terraform provider (read
  for version 5.16; the repo uses 4.61, so confirm the arguments there).
- Central US offers Flex with Node 22 (checked with the Azure CLI).
