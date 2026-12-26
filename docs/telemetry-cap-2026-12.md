# Dev telemetry stopped on 2026-12-25 (#644)

**What happened.** The dev workspace reached its 0.5 GB daily cap at 02:51 UTC, 77 minutes into a bulk
ingestion of 64 sources. The cap lifted at 05:00 UTC, but nothing from the Function App had been
recorded again by 05:35, when I last looked. The app kept running. The cap alert existed only in prod, so nobody was told.

**Why.** Two kinds of log line made up 71% of the day, and neither was useful:

1. The Functions host logged every storage request it makes for itself (timer locks, queue polls),
   all day, with or without traffic.
2. Ingestion printed several console lines per product, and Node prints an object over many lines.
   Each console **line** is stored as its own row of about 700 bytes, so one 9-field object cost
   11 rows.

## What used the cap

The cap day runs from 05:00 to 05:00 UTC, not from midnight, so the cap had to hold all of
2026-12-24's evaluation runs as well as the ingestion. Cap day 2026-12-24, 542 MB:

| What | MB | Share |
|---|---|---|
| Host storage requests (`Azure.Core`) | 201 | 37% |
| Worker console output (`Host.Function.Console`) | 183 | 34% |
| Function logs (`Function.*`: start, end, `context.log`, job log lines) | 45 | 8% |
| Azure OpenAI diagnostics (`AzureDiagnostics`) | 32 | 6% |
| Metrics | 30 | 6% |
| Performance counters | 12 | 2% |
| Requests | 12 | 2% |
| Custom events | 8 | 1% |
| Dependencies | 1 | 0% |
| Everything else | 18 | 3% |

The ingestion window alone (01:30 to 02:55) wrote 239 MB: 171 MB console output, 29 MB host storage
requests, 21 MB Azure OpenAI diagnostics, and 18 MB for everything else. Of the console output, 82 MB
was per-product lines, 74 MB was the continuation rows of printed objects and 11 MB was per-image
lines. The job log lines that the Job Runs screen shows cost 4 MB: they are stored in Postgres
(`metrics_json.logs`) by a separate path and were never the problem.

## Normal days

| | Dev | Prod |
|---|---|---|
| Idle day | 146 to 152 MB | 147 to 168 MB |
| Busiest day without a bulk run | 382 MB (evaluation runs) | 257 MB |
| Days with a bulk run in the last 30 | 2, both hit the cap (2026-11-25, 2026-12-25) | 0 |
| Host storage requests on an idle day | 107 MB | 107 MB |

2026-12-24 by calendar day is the 382 MB; the cap day above also includes the run that followed.

**Telemetry does not come back when the cap lifts.** After the 2026-11-25 cap it returned about three
hours after the 05:00 reset (07:58 UTC for metrics, 08:52 for logs). On 2026-12-25 the workspace
accepted other data from 05:02, and the app ran about once a minute, but none of its telemetry had
arrived by 05:35, even after a deploy restarted it around 05:00. I did not find out why. So a cap hit
costs hours more than the cap itself.

## Dev versus prod

| Setting | Dev | Prod |
|---|---|---|
| Daily cap (component and workspace) | 0.5 GB | 2 GB |
| Sampling at ingestion | none (100%) | none (100%) |
| Retention (component / workspace) | 90 / 30 days | 90 / 30 days |
| Cap reset | 05:00 UTC (seen) | 11:00 UTC (reported by the workspace; never hit) |
| Built-in cap emails | on | on |
| Cap alert | none before this change | yes |

**Prod has the same cause but not the same exposure.** It runs the same code, and it has never run an
ingestion in the last 30 days, so its run size is an estimate. The dev window covered 52 of 64
catalogs read and 26 of 64 jobs finished, which suggests 0.3 to 0.4 GB for a full run before this
change. With an idle day that is about 0.5 GB of prod's 2 GB. A first run that has every image still
to download would write more.

**The built-in cap emails are on, not off.** The setting is `stopSendNotificationWhenHitCap: false`,
which means "do not stop sending". They cover the component's own cap, and the workspace reaches the
same number first because it also counts Azure OpenAI diagnostics, so they probably never send.

## What alerts do when the cap is hit

Checked in dev between 02:55 and 04:50 UTC, while the cap was in force: request metrics and
availability results kept arriving, and every log table was empty.

| Alert | At the cap |
|---|---|
| API 5xx (metric) | Should still fire |
| Availability (metric) | Should still fire |
| Exception spike (log) | Silent; an open one resolves itself |
| Ingestion job failed (log) | Silent; an open one resolves itself |
| Daily cap (log) | Fires within about 15 minutes. It resolved itself after about an hour, while telemetry was still stopped |

`capture.stage_failed` and failed sign-ins are custom events with no alert; at the cap they are lost.
Nothing reported "no telemetry is arriving".

## What this change does

- **`host.json`:** `Azure.Core` and the health-ping `StatusCodeResult` lines are kept only from
  Warning up. Storage errors are still recorded.
- **Per-item ingestion lines** (`logItem()` in `lib/console-log.ts`) print on a developer's machine
  and not in Azure. Batch summaries, catalog corrections, warnings and errors are unchanged, and so
  is the Job Runs log. Lost: the per-product trail in Application Insights. A shade's detected hex,
  confidence, method, model and prompt version are on the shade.
- **Console objects** print on one line, so one call is one row.
- **Two alerts, in every environment** (`telemetry_alerts_enabled`): the cap alert, which now stays
  open until the cap resets, and "telemetry stopped", when the Function App has sent no request or log
  line for 30 minutes. The second one also covers the hours after the reset. Both queries were run against real data: they match the gap on 2026-12-25, and
  over 30 days the only empty half hours were the 2026-11-25 cap gap. This extends decision D16
  (alerts in prod only) to these two alerts.

Expected effect, from the stored rows (not yet measured after a deploy):

| | Before | After |
|---|---|---|
| Idle day, each environment | about 146 MB | about 35 MB |
| The 2026-12-25 ingestion window | 239 MB | about 41 MB |

No custom event, exception, request or metric is dropped.

## Left for the owner

Prices are Azure's public list for Central US: $2.76 per GB of logs after 5 GB free per billing
account per month, $0.50 a month for a log alert checked every 15 minutes.

| Option | Effect | Monthly cost |
|---|---|---|
| Ship this change | Idle logs for both environments drop from about 9 GB to about 2 GB a month | Two alerts per environment; prod already had one, so $1.50 more. Logs: about $11 less, if nothing else uses the free 5 GB |
| Turn on the nightly refresh in prod | Estimated 50 to 80 MB a run after this change, 0.3 to 0.4 GB before it | About 2 GB, likely inside the free 5 GB (before: 9 to 12 GB, $25 to $33) |
| Keep the caps (0.5 GB dev, 2 GB prod) | Room for a nightly run plus a full day of testers | $0 |
| Raise dev to 1 GB | Only useful for several bulk runs in one day | Up to $41 more, only if it is filled every day |
| Raise prod above 2 GB | Not needed at today's volume | Up to $83 more per extra GB of cap |
| Sample log lines | Drops lines at random, including the one you need | Saves little after this change |
| Turn off performance counters | 9 MB a day less per environment | Saves under $1 |
| Send job logs elsewhere | Already in Postgres; 4 MB per run here | No saving |

**Recommendation:** ship this change, keep both caps, sampling and pricing tier as they are, and look
at the daily volume again after the first nightly run in prod.

After the deploy: check that dev telemetry has resumed, that dev's idle day falls to about 35 MB, and that `ALERT_EMAIL` gets the
action group's confirmation email for dev.

## Not determined

- Why function telemetry returns hours after the cap lifts.
- The size of a complete run: both runs were cut off by the cap.
- Whether anyone received a built-in cap email.
- Why Postgres dependency telemetry stopped in both environments on 2026-12-10 (dev 20:16 UTC, prod
  20:11). It is not a cap problem, but slow queries are no longer visible in Application Insights.
- Why 1,958 color-name AI calls failed during the run: since answered in `docs/color-name-failures-2026-12.md` (#654).

## Queries

Run against the workspace (`az monitor log-analytics query -w <workspace id> -t <start>/<end>`), which
exposes `_BilledSize` per row and `Usage` per day. Sizes are in MB of 1,000,000 bytes.

```kusto
// Per day and table (normal days)
Usage | where IsBillable | summarize MB = sum(Quantity) by bin(StartTime, 1d), DataType

// By table (cap day 2026-12-24T05:00Z to 2026-12-25T05:00Z)
union withsource=T AppTraces, AppRequests, AppDependencies, AppMetrics, AppPerformanceCounters,
  AppEvents, AppExceptions, AzureDiagnostics, AzureMetrics
| summarize MB = sum(_BilledSize) / 1e6, Rows = count() by T

// Log lines by source and severity (cap day, the run, an idle day)
AppTraces
| summarize MB = sum(_BilledSize) / 1e6, Rows = count() by tostring(Properties.Category), SeverityLevel

// Console lines by pattern (the run: 01:30 to 02:55)
AppTraces
| where tostring(Properties.Category) == "Host.Function.Console"
| extend Pattern = substring(replace_regex(Message, @"\d+", "#"), 0, 60)
| summarize MB = sum(_BilledSize) / 1e6, Rows = count() by Pattern | order by MB desc

// When the cap was hit and reset
_LogOperation | where Category =~ "Ingestion" | project TimeGenerated, Detail

// Half hours with nothing from the Function App (30 days)
union AppRequests, AppTraces | where AppRoleName =~ "<function app name>"
| make-series N = count() on TimeGenerated step 30m
| mv-expand N to typeof(long), TimeGenerated to typeof(datetime) | where N == 0
```

Metrics during the gap: `az monitor metrics list --resource <component id> --metric requests/count`
(also `availabilityResults/count`).
