# Bottle evaluation timeouts of 2026-12-24 (#640)

## Answer

The computer running the evaluation went to sleep in the middle of the run. Its requests were cut
off, and the runner recorded them as timeouts. The API was not slow and returned no error. No
change to hosting, scaling or model quota follows from this.

## What happened

The runner replays 161 labelled bottles, four at a time, and gives each API call 120 s. It does not
retry; failed bottles are repeated by starting the run again. All times are UTC.

| Run | Interrupted period | Failed bottles | Repeat |
|---|---|---|---|
| Repeat run (`4o-mini-b`) | 10:17 to 10:46 | 34: 24 "aborted due to timeout", 10 "fetch failed" | 34 of 34 passed, 10:51 to 10:54 |
| Run after #585 | 13:21 to 13:37 | 10 errors, all timeouts, on 8 bottles (2 failed twice) | all passed by 13:37 |

In the first run, 33 of the 34 failures were in a photo upload step and one was in the session start.
None were in the final check. The other nine full runs in the results folder had no errors.

## Evidence that it was sleep

| Check, first run | Result |
|---|---|
| Computer's power log, 10:17:40 to 10:45:43 | 18 sleeps; awake 369 of 1,683 s (22%) |
| Capture requests reaching the API in that period | 229, all within 3 s of a logged awake period |
| Results of all 842 capture requests, 10:15 to 10:51 | all 200 or 201; slowest 19.5 s |
| Capture sessions started, runner against API | 195 and 195 |
| Photo requests in the 34 failed sessions | the API finished 53; the runner received 22 answers |
| Repeat of the 34 bottles | 234 s with no sleep, no errors |

So the API finished 31 photos whose answers never reached the sleeping computer. The second run
shows the same pattern: 6 sleeps, awake 178 of 970 s, all 90 capture requests inside awake periods
and all successful.

## Other causes, ruled out for this run

| Candidate | Finding |
|---|---|
| Cold start or scale-out | Five instances served the run. New ones started at 10:15 and 10:24, and the slowest session start was 2.7 s. |
| Deploy or setting change | None during the run. The next deploy started at 10:54:31, after the last bottle. |
| Azure OpenAI limits | 983 calls, no client, server or blocked-call errors; average 1.4 to 1.8 s in each 5-minute period. |
| Document Intelligence limits | 878 calls, no server or blocked-call errors and no rate-limit message in our logs. Two calls hit our own 15 s limit at 10:46 and 10:47, which explains the two slowest photos (18.1 s and 19.5 s). Both photos still succeeded. |
| Postgres | No failed connections, at most 21 active, CPU at most 11%. |
| Blob storage | Not measured separately. The API's photo times include its own storage work and stayed normal. The runner also downloads each photo from storage before sending it, and sleep interrupts that too. |
| Runner limit too short | No. 120 s is six times the slowest request. |

## Would a tester hit this?

**Not this failure as such,** but a phone can do something similar: lock the screen or switch apps
during an upload and the browser may drop the request or leave it hanging. How often that happens is
not known.

What Rapid Add does today, from the code (`apps/web/src/app/rapid-add/page.tsx`,
`apps/web/src/lib/rapid-add-flow.ts`):

- **Photo upload, guided bottle flow:** fails after 45 s with "Couldn't upload a frame: it took too
  long. Tap Retry on it." The slowest photo in the stored telemetry took 33.9 s, so 45 s is long
  enough. Retry sends the photo again as a new frame, even if the API had already read it.
- **Session start and final check:** no time limit. If one hangs, the scan could keep waiting without
  a message. This is a gap in the code; it has not been reproduced on a phone.

**First use after a quiet period** is slower, but does not time out. In dev browser telemetry since
2026-12-11, 22 of 42 sign-in checks (`auth/validate`, normally the first call) took over 3 s, and the
slowest took 10.6 s. On the API side, session starts within 20 s of an instance's first request
took 2.7 s at the 95th percentile, against 0.03 s otherwise.

**Several testers at once:** four bottles at a time ran without errors on three instances. More than
that, and scanning during a deploy, were not tested.

## Recommendation

1. **Run evaluations under `caffeinate -is` on a Mac.** Free, and it addresses the cause. Added to the
   evaluation instructions in this change. `-s` works only on mains power.
2. **Give the session start and final check the same 45 s limit and a retry** in Rapid Add. A small,
   separate web change, worth making before the beta. Done in #643.
3. **Leave hosting and quotas alone.** If the first-use delay bothers testers, these are the options
   (Azure retail prices, Central US, 730 hours, before usage charges):

| Option | Approximate cost per month | Note |
|---|---|---|
| Stay on Consumption | $0 extra | First call after a quiet period stays slow |
| Flex Consumption, one always-ready 2 GB instance | $21 | Needs a move to a different plan type |
| Premium, one instance (1 vCPU, 3.5 GB) | $158 | Hard to justify for a free beta |

## Found on the way

Dev telemetry stops for the day when the workspace reaches its 0.5 GB cap. The last request recorded
was at 02:51 on 2026-12-25; the workspace reported "OverQuota" and resets at 05:00. Log lines
(`traces`) made up 424 MB of about 484 MB that day, on a day with many evaluation runs. A tester's
problem during such a gap could not be looked up afterwards.

## Not determined

- Which call each "fetch failed" was in. The runner does not separate the photo download from the
  upload that follows it.
- Client-side times for the failed calls. The runner stores one time per bottle.
- Anything in the API from 02:51 to 05:00 on 2026-12-25, because of the cap. That includes the clean
  run at 04:11, so the comparison with it rests on the runner's own log.

## How to repeat the checks

Power log, on the computer that ran the evaluation (local time):

```bash
pmset -g log | grep -E " (Sleep|Wake|DarkWake)  "
```

Application Insights, with explicit `--start-time` and `--end-time`:

```kusto
// Requests per minute, with failures and instances
requests
| where name startswith "capture-" and name != "capture-frame-sweep"
| summarize n=count(), mx=max(duration), inst=dcount(cloud_RoleInstance), bad=countif(success==false)
    by bin(timestamp, 1m), name

// Photos and checks per session (a session with no check did not finish)
requests
| where name in ("capture-frame", "capture-check")
| extend session=tostring(split(url, "/")[5])
| summarize frames=countif(name=="capture-frame"), checks=countif(name=="capture-check") by session

// Slow first calls seen by browsers
dependencies
| where client_Type=="Browser" and success==true and name has "/api/auth/validate"
| summarize n=count(), over3s=countif(duration>3000), mx=max(duration)
```

Service metrics came from `az monitor metrics list`: `TotalCalls`, `ClientErrors`, `ServerErrors`,
`BlockedCalls` and `Latency` for the two AI accounts; `active_connections`, `connections_failed` and
`cpu_percent` for Postgres. Prices came from the public Azure Retail Prices API.
