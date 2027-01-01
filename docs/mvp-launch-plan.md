# MVP launch plan: invited beta (written 2026-12-23)

This supersedes `docs/ship-plan-2026-11-25.md` as the list of what is being worked on. Open issues
from that plan are carried over here by number. History for Rapid Add and the catalog stays in
`docs/plan-2026-11-10-rapid-add-and-catalog.md`.

## 1. What we are launching

| Question | Answer (owner, 2026-12-23) |
|---|---|
| Who | Invited collectors: Angela plus a handful of people invited personally |
| Platform | Web app on the phone (`www.swatchwatch.app`). iOS TestFlight only as a parallel track that delays nothing |
| Date | Mon 2027-01-18, soft. The point is to get it in front of beta users and collect defects and suggestions |
| Price | Free, no revenue |
| Success | (1) a whole collection gets in, (2) no wrong matches, (3) people come back weekly |
| Must-haves beyond add and browse | Dupe check before buying; color search and harmonies |

## 2. Would collectors use this? (research, 2026-12-23)

Short answer: the problem is real and well evidenced, but the space is no longer empty, and one of
the three success criteria is weakly supported.

- **What they use today.** Spreadsheets are the baseline (Google Sheets, Notion, Airtable).
  Lacquergram is the incumbent app (iOS 4.7 from 233 ratings; recent Android reviews average 3.3).
  LacquerStash launched around March 2026 (iOS 4.7 from 68 ratings, free up to 50 polishes).
  NailPal is a free browser app with barcode and AI label reading. Polish Index does color-based
  dupes against a catalog and is criticised for its price.
- **Best-evidenced pains.** Accidentally buying dupes; paywalls on collection size; time to enter a
  large stash; missing indie and limited-edition shades.
- **Where SwatchWatch fits.** Free with no cap, camera add, an ingested indie catalog, and a
  color-based near-dupe check against your own collection. No competitor found combines camera add
  with a color near-dupe check on your own stash.
- **Where it does not.** Color harmonies, the color wheel and the gap map were not asked for in
  anything read. Competitors keep people coming back with untrieds, mani logging, destash lists and
  community; a dupe check is only used when buying. "Comes back weekly" is the criterion least
  supported by evidence.
- **Not verified.** Reddit could not be read, so there is no count of how often collectors ask for
  an app or answer "spreadsheet". User numbers for LacquerStash and NailPal are unknown.

Verdict: worth putting in front of invited collectors now, because only real use will answer the
weekly-return question. Expect them to compare it with LacquerStash and Lacquergram.

## 3. Audit (2026-12-23, `dev` at `1f2d4ea`)

How it was checked: unit tests, typecheck and lint run locally; the deployed dev site walked at
phone width as a signed-in user; real labelled bottle photos uploaded through Rapid Add on dev;
dev and prod app settings, AI deployments and telemetry read from Azure; the dev database queried
directly. Prod was looked at only (public endpoints, settings, telemetry). Not run: a local stack
(no `func` on the audit laptop), the API end-to-end suite, the native app on a device, the camera
path on a real phone, and the full 176-take bottle eval (its staged photo set is on another machine).

### 3.1 Numbers

| Check | Result |
|---|---|
| Unit tests | functions 3,997 pass / 2 skipped, web 917, mobile 243, shared 297. Typecheck clean. Lint 0 errors, 12 warnings |
| Dev catalog | 14,487 active shades, 129 brands, 88% with a measured color; 431 color shades have no image |
| Dev ingestion | 50 of 57 enabled sources have run; last run 2026-11-25; nightly refresh off; job 46 stuck in `running` since February |
| Dev barcodes | 572, all OPI. Every other brand has none |
| Prod catalog | Nearly empty for indie brands: KBShimmer 0, Bee's Knees 0, Picture Polish 0, ILNP 3, essie 3, OPI 4 search results |
| Prod use, 45 days | 1 signed-in user, 0 capture requests, 0 polishes created; last signed-in session 2026-11-29 |
| Dev use, 45 days | All real Rapid Add use was 27–29 Nov by at most 2 users: 48 scan checks → 11 matched, 23 asked a question, 14 unmatched. 83 capture sessions, 2 finished |
| Largest collection anywhere | 24 owned bottles |
| Sticker-read model | `gpt-4o-mini` in dev and prod. `gpt-5-mini` is deployed on dev but `AZURE_OPENAI_DEPLOYMENT_LABEL` is empty; prod has no `gpt-5-mini` deployment |
| Release state | `dev` is 39 commits ahead of `main`, including the 27–28 Nov Rapid Add fixes (#557, #559) |

### 3.2 Scan test on dev (uploaded photos, 2026-12-23)

| Bottle | In catalog | Result |
|---|---|---|
| ILNP High Dive (front, bottom, glass) | yes | Matched correctly; added to collection |
| ILNP High Dive again | yes | "You own this", after tapping Find match (it asked for an optional third photo first) |
| KBShimmer Sleet Deal | yes | Matched correctly |
| I Scream Nails Pink Diamond | no | Pick list of five wrong shades with "None of these"; then a create card with the right brand but the shade name prefilled as "Holographic" (the finish word) |

No wrong shade was added without asking. Each photo took about 4 s in November telemetry (up to 9 s).

### 3.3 Feature status

Working = ran end to end on dev. Code only = implemented and unit-tested, not exercised in this audit.

| Feature | Status | Notes |
|---|---|---|
| Sign-in / sign-up (web) | Working | Open to anyone: "Create one" on the sign-in page. Email and password only since 2026-12-25 (Google and Facebook removed from the user flow in both tenants). No invite gate |
| Dashboard, collection list, filters, detail | Working | |
| Manual add | Working | |
| Rapid Add: guided bottle photos → verdict → add | Working | Not in the phone navigation; reached only from the manual add page. Verdict card's highlighted button is "Scan next", not "Add to collection" |
| Rapid Add: already-owned check | Working | |
| Rapid Add: not-in-catalog create card | Partial | Shade name prefilled with the finish word |
| Rapid Add: camera and auto-capture on a real phone | Not verified | #325 owner checklist still open; #556 and #558 fixes are on `dev` only |
| Rapid Add: barcode | Partial | Works only where a barcode row exists (OPI) |
| Rapid Add: inventory mode | Missing | #533 |
| Dupe check ("Similar", add guard, near-dupe verdict) | Code only | Depends on hex coverage; fine on dev, not on prod's thin catalog |
| Color search and harmonies | Working | Copy says "Hover to preview" on a phone |
| Gap map | Working | |
| CSV import | Code only | Page loads; 1,000 rows, 1 MB, CSV only |
| Export (CSV / JSON) | Code only | |
| Looks, Photo Match, mani log, nail photos | Code only | Pages load |
| Shared wishlist / look links | Code only | Flags on in both environments |
| PWA install | Partial | Install hint only on `/rapid-add`; `start_url` is the marketing page |
| Sign-out on a phone | Missing | User card exists only in the desktop sidebar |
| Feedback or help link | Missing | |
| Privacy policy, terms | Missing | No routes |
| Account deletion | Missing | No endpoint, no UI |
| Voice | Stubbed | `voice.ts` returns empty; no client uses it |
| Landing page | Partial | Shows invented testimonials, "Trusted by collectors and creators" and "500+ shades cataloged" |
| Nightly catalog refresh | Off | `CATALOG_REFRESH_ENABLED=false` in both environments |
| Rate limit on capture routes | Missing | Open sign-up plus paid AI calls per photo |
| Browser or device end-to-end tests | Missing | #534 |
| Native iOS app | Code only | Screens exist. No `eas.json`, EAS project, build number or prod env wiring; no build has been made |

## 4. Smallest MVP worth launching

One path that works end to end on prod, on a phone:

1. Invited person signs up.
2. Gets their collection in: CSV import if they have a spreadsheet, Rapid Add by photo otherwise,
   manual add as the fallback.
3. Checks a bottle before buying: "you own this" or "you own something close".
4. Searches their collection by color and sees harmonies.
5. Can tell us what broke, sign out, and delete their account.

### Cut or hide for launch

| Item | Action |
|---|---|
| Looks, Photo Match, Gap Map | Hide from navigation; routes stay reachable |
| Mani log, nail photos, wear and spend stats | Hide from navigation and trim from the dashboard |
| Shared wishlist and look links | Turn both flags off |
| Voice | Leave unadvertised; remove the claim from any copy |
| Barcode promise | Remove "scan a barcode" from Rapid Add copy until barcodes exist beyond OPI |
| Inventory mode (#533), private-shade merge (#536), new brand sources (#535) | After launch |
| Hex model tuning (#322), multi-color shades, bins, launch radar | Stay parked |
| Native iOS app | Parallel track C below; never blocks launch |

## 5. Tasks

One PR each unless marked owner. Priority: P0 blocks inviting anyone, P1 should land before the
18th, P2 can follow launch. "Deps" lists task ids.

### Track A — prod is real (P0)

| Id | Task | Acceptance criteria | Deps | Who |
|---|---|---|---|---|
| A1 | Fix duplicate shades from retailer plus brand-store listings (#552) | Re-running Harlow & Co and a brand store on dev creates 0 new duplicate shade rows; `docs/queries/retailer-duplicates.sql` returns no new pairs | — | agent |
| A2 | Confirm a full ingestion run no longer exhausts Postgres connections (#548) | Bulk run of every enabled source on dev finishes with 0 `53300` errors in telemetry | — | agent |
| A3 | Clear stale dev state before copying the process to prod | Job 46 no longer `running`; the 6,601 wishlist rows left on admin user 3 by the old ingestion bug are removed; a query for the same leftovers is ready to run on prod | — | agent |
| A4 | Release `dev → main` | Prod runs `dev`'s head; all migrations applied; smoke: sign in, list, Rapid Add upload, add. If a P0 task lands on `dev` after this release, a second release follows before L1 | A1, A2, B1–B12, D10 | **owner merges** |
| A5 | Fill the prod catalog (#529) | Prod search returns >100 results each for ILNP, KBShimmer, Holo Taco, Mooncat, OPI, essie; >80% of active color shades have a measured hex | A4 | **owner starts runs**, agent fixes breaks |
| A6 | Turn on nightly catalog refresh in prod (#532) | `CATALOG_REFRESH_ENABLED=true`; two consecutive nights queue and finish jobs with no alert | A5 | **owner sets variable** |
| A7 | Fix `swatchwatch.app` redirect dropping the path (#531) | `https://swatchwatch.app/rapid-add` lands on `https://www.swatchwatch.app/rapid-add` over https | — | **owner (DNS)** |

### Track B — first-run path on a phone (P0 unless marked)

| Id | Task | Acceptance criteria | Deps | Who |
|---|---|---|---|---|
| B1 | Remove invented testimonials and stats from the landing page | No named quotes, no "Trusted by", no shade count that is not read from the API; a visible "invited beta" line | — | agent |
| B2 | Put Rapid Add in the phone navigation and make it the main add action | Rapid Add reachable in one tap from every app page at 375 px; dashboard and list "+ Add Polish" open a choice of Scan / Import / Manual | — | agent |
| B3 | Verdict card: make adding the default | On a `matched` not-owned verdict the highlighted button is "Add to collection"; "Scan next" without adding asks nothing but is visually secondary; telemetry `rapid_add.verdict` carries `kind` and `outcome` | — | agent |
| B4 | Give the verdict as soon as brand and exact printed name are read | Front plus bottom with an exact name returns the verdict without tapping Find match or a third photo; unit test for the flow rule; no change to the color rule for weak signals | — | agent |
| B5 | Create card: never prefill the shade name with a finish or product word | For the I Scream Nails Pink Diamond photos the name field is "Pink Diamond" or empty, never "Holographic"; unit test with that sticker text | — | agent |
| B6 | Sign-out and account menu at phone width | Menu with user name, Sign out, Send feedback, Privacy, Terms, Delete account reachable at 375 px | B8, B9, B10 for the links | agent |
| B7 | Hide non-MVP navigation and turn share flags off | Phone nav shows Dashboard, Polishes, Rapid Add, Color Search, account menu only; hidden routes still load by URL | B2 | agent; **owner sets flags** |
| B8 | Feedback link | "Send feedback" opens a prefilled email or form with app version and page; one telemetry event per open | — | agent; **owner chooses the address or form** |
| B9 | Privacy policy and terms pages (#539) | `/privacy` and `/terms` routes with owner-approved text, linked from the landing footer and account menu | — | agent drafts; **owner approves text** |
| B10 | Account deletion (#539) | `DELETE /api/account` removes the user's inventory, captures, photos and blobs, then the user row; UI confirms twice; e2e test proves another user's data is untouched | — | agent |
| B11 | Rate-limit capture routes per user | More than N frames per user per hour returns 429 with a clear message; N is a setting; unit test | — | agent |
| B12 | Enforce "invited only" in Entra (decided 2026-12-23: restrict sign-up in the tenant, no API allowlist) | In the prod tenant, self-service sign-up is off or limited to invited addresses, for email and for Google / Facebook; a stranger who taps "Create one" cannot reach the dashboard and sees a message that says the beta is invite-only; the steps are written in `docs/agents/auth-telemetry-backups.md` | — | **owner changes the tenant**; agent documents the steps and fixes the web message for a refused sign-up |
| B13 | PWA: start in the app and offer install from the dashboard (P1) | `start_url` is `/dashboard`; the iOS add-to-home-screen hint shows once on the dashboard | — | agent |
| B14 | Fix phone copy that assumes a mouse (P2) | No "hover" wording at touch widths on Color Search | — | agent |

### Track D — match quality: "no wrong matches" (P0 for D1–D3)

| Id | Task | Acceptance criteria | Deps | Who |
|---|---|---|---|---|
| D1 | Bring the labelled photo set to where the eval can run | `eval:bottle:import` has loaded the 176 takes into the dev database (today it holds 3 samples); the set is stored somewhere both machines reach | — | agent, by re-staging from the iCloud Desktop folders (`261108 Capture` and `November 9, 2026`, each with its `_classification.csv`), which are on every machine. Fallback: **owner** copies `~/Pictures/swatchwatch-bottle-eval` off the other laptop. To check when re-staging: the November label corrections (`&` / "and", shade ids) may exist only in the other laptop's copy |
| D2 | Re-baseline the bottle eval on the dev catalog with both readers | Table in this doc: matched / asked-with-right-shade / unmatched / wrong for `gpt-4o-mini` and `gpt-5-mini`; wrong = 0 for the one chosen; replay fixtures re-recorded (#543) | D1 | agent |
| D3 | Switch the sticker reader to the chosen model in dev, then prod | `AZURE_OPENAI_DEPLOYMENT_LABEL` set in both; prod has the deployment; D2's numbers reproduced on dev after the switch | D2, D10 | agent for dev; **owner approves prod deployment and cost** |
| D10 | A front name that disagrees with the bottom name asks, even when the front name is not a catalog shade (P0, from D2) | Sample 285 (Picture Polish Eventide, whose bottom photo shows a neighbouring bottle's "morgana" sticker) ends as a question or a create card, not a match, on every reader; no in-catalog sample that matched in the 2026-12-24 runs becomes unmatched; unit test | D2 | agent |
| D11 | Use the OCR text lines as a name source (P0, from D2) | `matchBottleText` (shared, no production caller today) or the same rule feeds the resolver; on the 1600 px set matched-outright is at least 62 of 83 on the current reader with wrong = 0 (OCR alone, brand given, found 69 of 83 exactly) | D2 | agent |
| D12 | Brand fallback when the read brand is not a catalog brand (P0, from D2) | A brand read as its name minus a generic word ("Cracked" → Cracked Polish), a logo short form ("kbs"), or a shade name printed large ("Liberty", "Hera") still scopes to the right brand or asks with the right shade listed; `brand_not_in_catalog` outcomes on the 1600 px set fall by half; no new wrong match | D2 | agent |
| D13 | Decide the color rule for strong names (P1, overlaps B4) | A name scoring 0.75–0.90 whose glass color is outside the confirm band asks today (7–10 bottles per run); a rule is chosen from the eval, with its effect on wrong matches shown | D11 | agent |
| D14 | Measure resolver changes without model noise (P1, #543) | Replay fixtures re-recorded for the 1600 px set; `eval:bottle` in replay mode gives the same table twice in a row; needs a local Functions host | D2 | agent; **owner decides how the Functions host gets installed on the audit laptop** |
| D15 | Let an eval choose the reader per request (P2) | An admin-only eval option picks the label deployment for one capture session, so comparing models needs no app-setting change (a hand-changed setting fails the deploy's "Verify Function App Settings" step) | — | agent |
| D4 | Report failure stages from real scans (#537) (P1) | `capture.stage_failed` with stage and brand; a saved query shows match / ask / unmatched per day and "not in catalog" by brand | — | agent |
| D5 | Mark capture sessions finished or abandoned (P1) | A session ends as added, wishlisted, dismissed or abandoned; the 81 `processing` rows on dev are backfilled | — | agent |
| D6 | Playwright smoke for Rapid Add with a fake camera (#534) (P1) | CI job uploads two fixture photos, gets a verdict, adds, and sees the polish in the list | — | agent |
| D7 | Real-phone Rapid Add checklist (#325) | The 10-minute checklist passes on one iPhone and one Android phone against prod, including #556 and #558 behaviours | A4 | **owner** |
| D8 | Clean junk catalog names (P2) | The 74 active shades named like phone numbers, mystery bags or stickers are recategorised or hidden; filter rule added to the source that produced them | — | agent |
| D9 | Barcode backfill beyond OPI (P2) | `backfill:barcodes` run on dev and prod; coverage by brand recorded; Rapid Add copy mentions barcodes again only if coverage justifies it | A5 | agent |

### Track C — iOS TestFlight (parallel, never blocks launch)

| Id | Task | Acceptance criteria | Deps | Who |
|---|---|---|---|---|
| C1 | Apple Developer account, App Store Connect app record, `swatchwatch://auth` redirect in the prod tenant | All three exist | — | **owner** |
| C2 | EAS build config | `eas.json` with preview and production profiles; EAS project id; `ios.buildNumber`; encryption declaration; prod `EXPO_PUBLIC_*` values supplied by the profile | C1 | agent |
| C3 | Remove debug rows from the Profile screen; add Delete account, Privacy, Feedback | Matches the web account menu | B8, B9, B10 | agent |
| C4 | First TestFlight build (#538) | Build installs from TestFlight; sign-in, list and Rapid Add work against prod | C2, C3, A5 | **owner submits** |

### Launch and after

| Id | Task | Acceptance criteria | Deps | Who |
|---|---|---|---|---|
| L1 | Owner dry run on prod with a throwaway account (#530) | Sign up on an iPhone, import a 20-row CSV, scan 10 bottles, check a dupe, search by color, send feedback, delete the account | A5, A7, B1–B12, D3, D7 | **owner** |
| L2 | Invite note and one-page "what to try" | Short text with the link, how to add to the home screen, what works, what does not, where to send feedback | L1, L3 | agent drafts; **owner sends** |
| L3 | Ask Angela what stopped her | Her answers recorded as issues before L2 goes to anyone else | — | **owner** |
| L4 | Weekly beta review | Each week: sign-ups, bottles added per user, match / ask / unmatched, feedback items, returning users | D4 | **owner**, agent prepares the query |
| P1 | Inventory mode (#533) | After launch, once D2 holds wrong = 0 | D2 | agent |
| P2 | Weekly-return experiment | Pick one from beta feedback (untrieds nudge, destash list, storage location) | L4 | **owner decides** |

### Tooling (found while working, 2026-12-24)

| Id | Task | Acceptance criteria | Deps | Who |
|---|---|---|---|---|
| T1 | Upgrade Next.js past 16.4.3 (P1) | **Done 2026-12-24 (#602).** `next` (pinned in the root and in `apps/web`) and `eslint-config-next` went from 16.4.3 to 16.4.5, the lowest release with no npm advisory; no code changes. The notice only stopped commands run by an agent: Next.js asks the npm advisory service about the installed version, fails once, and allows one retry within five minutes. Checked: build and `next dev` without the notice, lint, typecheck, web tests, and the pre-push build on the first try; the built site at 375 px (`/`, `/privacy/`, `/terms/`, `/polishes/` with seeded rows, `/rapid-add/`); then the dev deploy, where all five pages load and report 16.4.5. Not checked: signed-in pages on the deployed dev site and the camera flow in Rapid Add | — | agent |
| T2 | Stop every PR conflicting in `docs/agents/completed-work.md` (P2) | **Done 2026-12-24 (#607, PR #615).** GitHub does not honour `merge=union` when it merges a PR: with it set, the second of two test PRs that appended a line was marked conflicting, though the same merge was clean locally. Each shipped feature is now its own one-line file, `docs/agents/completed/<issue#>-<slug>.md`; `completed-work.md` keeps the older entries and takes no new lines. Two test PRs that each added a file merged with no merge commit. `CLAUDE.md` was over its 20,000-character limit (20,072) and is now 19,993, so the next addition needs a trim | — | agent |
| T3 | Terraform 1.7 or newer on every machine that pushes (P1) | The pre-push `terraform validate` passes on the audit laptop (**done 2026-12-24:** it has 1.17.3 and validates with the locked providers; `infrastructure/main.tf` requires 1.7.0), and `CONTRIBUTING.md` says how. `terraform init -upgrade` would move the lock file from azurerm 4.61.0 to 4.81.0 and random 3.8.1 to 3.9.1; that change is not made, it is its own PR if wanted | — | **owner** |
| T4 | Dev deploy's migration step runs from any GitHub runner (P1) | **Done 2026-12-24 (#599).** The cause was not a slow connection: of the last 30 `Deploy Functions` jobs on `dev`, all 8 that failed at `Run database migrations` ran on a runner outside Azure (`us-east-1`, `us-west-2`), which the server's `AllowAzureServices` firewall rule drops, and all 22 that passed ran in an Azure region. `deploy.yml` now probes the database first; on dev it adds a firewall rule for the runner's address and deletes it after the migrations, and on prod it changes nothing and fails in about 15 seconds with a message to re-run the job (the server's delete lock would keep the rule). Tried against the dev server from the audit laptop: every path of `.github/scripts/db-firewall.sh`. On a real runner: six deploys in a row drew Azure regions and passed with no firewall change; a seventh, from a throwaway branch that made the first probes fail, added `gha-migrate-<run id>-1` with the deploy's own identity, migrated, and deleted the rule. Not yet seen: a deploy that really lands outside Azure | — | agent |

### Order

1. Done or in review (see section 8): A1 · B1, B2, B3, B5, B9, B10, B11, B12 · D1 · D2 measured, open until D10.
2. Now: D10, D12, then D11 · A2, A3 · B4, B6, B7, B8 · D4, D5, D6.
3. Then: A4 release → A5 prod catalog → A6 · D3 · D7.
4. Then: L1 dry run → L2 invites.
5. Track C whenever C1 is done; it waits on B8–B10 only for C3.

## 6. Only the owner can do

- Merge the release to `main` (A4) and start prod ingestion runs (A5).
- Set prod variables and flags (A6, B7) and approve the prod `gpt-5-mini` deployment (D3).
- DNS for the apex redirect (A7).
- Restrict sign-up in the prod Entra tenant (B12, decided).
- Choose the feedback destination (B8): set `NEXT_PUBLIC_CONTACT_EMAIL`, which also puts the address on the privacy and terms pages (B9, text approved 2026-12-24).
- Only if re-staging from the Desktop folders fails: copy the staged bottle photo set off the other machine (D1).
- Real-phone checklist (D7) and the prod dry run (L1).
- Apple Developer account and App Store Connect (C1), and the TestFlight submission (C4).
- Talk to Angela (L3), send the invites (L2), run the weekly review (L4).
- Added 2026-12-24:
  - Whether Azure Functions Core Tools may be installed on the audit laptop from the
    `azure/functions` Homebrew tap (D14). (Terraform there is 1.17.3 since 2026-12-24, T3.)
  - Privacy and terms (PR #579, merged to `dev`): the text is approved as drafted. It names no
    operator, has no governing-law or liability-limit clause, and promises the retention periods
    the infrastructure has today (database backups up to 1 year, logs 90 days). Changing any of
    the 18 decisions listed at the top of that PR is a new edit to the two pages.
  - Account deletion (PR #576, merged to `dev`): the same sign-in started a new empty account by itself (changed
    2026-12-28: only when the person asks); keep or scrub `admin_audit_event` rows; suspended users
    and admins cannot delete themselves.
  - Invited-only sign-up (PR #580, merged to `dev`; the tenant change is still to do): follow the runbook in `docs/agents/auth-telemetry-backups.md`;
    look at the existing tenant users first (dev 4, prod 2); invited people sign in with email
    and password, not Google or Facebook.
  - GitHub variables: `NEXT_PUBLIC_CONTACT_EMAIL` and, if 300 frames per hour is wrong,
    `CAPTURE_FRAMES_PER_HOUR`, in `dev` and `prod`.
  - Duplicate-shade jobs (PR #577): read the dry-run output before either job is run with `--write`.
  - Invite note (PR #609): fill `[FEEDBACK ADDRESS]` and `[YOUR NAME]` in `docs/beta-invite.md`, and
    work through its "Before sending" list.
  - Mobile build (PR #619, PR #624): after C1, run `eas login` and `eas init` and commit the project
    id; fill the four `REPLACE_WITH_` values in `apps/mobile/eas.json` (prod Function app host, prod
    tenant id, prod and dev web client ids); register `swatchwatch://auth` in the prod tenant; set
    `EXPO_PUBLIC_CONTACT_EMAIL` if Send feedback should show on the Profile screen.
  - CodeRabbit keeps "learnings" from review replies posted under the owner's account (several,
    each scoped to one or two files from PR #617 and PR #619); delete them there if unwanted.
  - Release PR #658 is open: review and merge it with a merge commit, following
    `docs/release-checklist-2026-12.md`.
  - On the audit laptop the repository's local git config still names "Test User" as the author
    (left by an old test, #656): `git config --unset user.name` and `git config --unset user.email`
    in the primary checkout.
  - Before the release: the stranded-job sweep variables for `prod` (the three named in 8.4), and
    whether to pay for CodeRabbit reviews past its hourly limit ($0.25 a file) or leave it as is.
- Still open from November: the permission emails to Picture Polish, Painted Polish, Potion Polish,
  Harlow & Co and Beyond Polish for the record.

## 7. Risks

| Risk | Why it matters | What reduces it |
|---|---|---|
| Nobody has put a real collection in yet | The largest collection is 24 bottles; "whole collection in" is untested | L1, L3, CSV import as the fast path, P1 after launch |
| Real scans in November matched 23% outright | Clean desk photos match well; handheld phone use was much worse | D2, D3, D4, D7 |
| Weekly return has no evidence | A dupe check is used only when buying | L4, P2 |
| A retired limited edition is never in the catalog | The create card is a main path, and it prefills the wrong name | B5 |
| Open sign-up plus paid AI per photo | Cost and abuse | B11, B12 |
| Catalog sources enabled without a store's recorded OK | Decisions D27 and D28 are on record; a free invited beta lowers exposure but does not remove it | Owner's permission emails |

## 8. Progress (2026-12-24)

### 8.1 Task status

| Task | State |
|---|---|
| B1 landing page | Merged to `dev` (#571), checked on dev at 375 px |
| B2 phone navigation | Merged to `dev` (#573), checked on dev at 375 px. Correction to 3.3: Rapid Add was already in the phone header, as the ninth icon in a scrolling row, off-screen at 375 px |
| B3 verdict card | Merged to `dev` (#574). Not yet run end to end on the real `/rapid-add` page |
| B5 create-card name | Merged to `dev` (#572). Not yet run against the live label reader |
| B11 capture frame cap | Merged to `dev` (#575), migration applied; 300 frames per user per hour, admins exempt |
| A1 duplicate shades | Merged to `dev` (#577) and deployed. Both repair jobs ran on dev as dry runs on 2026-12-24: 16 code-named shades would be renamed, and 124 of 278 same-name groups would merge (103 into brand-store shades, 0 inventory rows moved; 22 merges have a color distance above 0.06, 73 could not be checked for product line). **No `--write` until the owner has read the dry-run report**. **Applied on dev 2026-12-25 with the owner's go-ahead**, after a fresh dry run: 16 code-named shades renamed (1 skipped); 133 same-name groups merged (111 into brand-store shades), 140 listings re-pointed, 0 inventory rows moved, nothing deleted; 52 shades kept apart and 98 groups skipped by the job's rules. All 38 merges whose names differ come down to punctuation, accents or a trademark sign, and no merged pair is far apart in color. A second dry run finds nothing left. Not yet run on prod |
| B10 account deletion | Merged to `dev` (#576) on 2026-12-24 with every review thread answered: `DELETE /api/account` and the `/account` page, row-driven only. The account menu's Delete account entry is on. Checked on dev at 375 px: `/account` loads, the menu shows Delete account and Sign out (44 px each), and the button is disabled for an admin with the reason shown. Not yet tried: deleting a real throwaway account on dev |
| B12 invited-only sign-up | Merged to `dev` (#580) on 2026-12-24: the invited-beta notice for a refused sign-in and the tenant runbook. **Sign-up is still open in both tenants** until the owner runs the runbook (dev first) |
| B9 privacy and terms | Merged to `dev` (#579) on 2026-12-24 after the owner approved the text as drafted (the 18 decisions at the top of the PR stand as written). Checked on dev at 375 px: `/privacy/` and `/terms/` load with "Last updated: December 24, 2026", the footer links to both, and the account menu shows Privacy and Terms (44 px each). With no contact address set, the contact sentences say to reply to the beta invitation |
| D1 photo set | Done. 161 bottles (83 in the dev catalog, 78 not) staged twice, at 480 px and 1600 px, under `~/Pictures/swatchwatch-bottle-eval/2026-11` and `2026-11-1600`, and imported into dev |
| D2 re-baseline | Measured (8.2). Wrong = 0 is met on the current reader in two fresh runs after D10 (8.2, second table). Still open only for the replay fixtures (D14) |
| D10 front/bottom disagreement | Merged to `dev` (#583). Sample 285 is no longer matched; one known cost: a misread front label can turn a correct match into a question |
| D12 brand fallback | Merged to `dev` (#583) in part: "Cracked" → Cracked Polish, bracketed reader notes stripped, brand text that spells a shade is listed as a question. Not covered: brand reads below the confidence gate ("kbs"), misreads ("HipShimmer"), two-word reads |
| D11 OCR name source | Merged to `dev` (#585). 55 of 83 matched outright on the live run, up from 50; the target of 62 is not met |
| D3 reader switch | Not done. On the current reader (`gpt-4o-mini`) the run of 2026-12-25 matched 66 of 83 with 0 wrong, past the target of 62, so the case for switching is weaker; still the owner's decision |
| B4 early verdict | Merged to `dev` (#590). The sequence ends once the brand is resolved, the front is photographed or skipped, and the name matched exactly; on the live run a matched bottle takes 2.1 photos instead of 3.0, with no wrong match. Not yet tried with a real camera |
| B7 non-beta navigation, B14 hover copy | Merged to `dev` (#588), checked on dev at 375 px. One switch, `SHOW_NON_BETA_FEATURES` in `apps/web/src/lib/app-nav.ts`, brings Looks, Photo Match, Gap Map, Mani Log and the wear statistics back. The share-link flags (owner) are unchanged |
| B6 account menu, B8 feedback link | Merged to `dev` (#593), checked on dev at 375 px: a 44 px account button opens a menu with the user's name and Sign out. Delete account is on since #576, Privacy and Terms since #579. Send feedback stays hidden until the owner sets `NEXT_PUBLIC_CONTACT_EMAIL` for the build |
| B13 installed app | Merged to `dev` (#595). The manifest starts at `/dashboard/` (`id` and `scope` `/`), and the install hint also shows on the dashboard, sharing its 14-day "Not now" with `/rapid-add`. Not tried on a real iPhone; an icon added before this change probably keeps opening the landing page until it is re-added |
| D5 capture session outcomes | Merged to `dev` (#606, PR #617) on 2026-12-24 and deployed, migration `20261225013559877_capture-session-outcome` applied. A scan now ends as `added`, `wishlisted`, `dismissed` or `abandoned` (new `capture_session.outcome` and `ended_at`; `status` keeps its meaning): the save routes write the first two from the status actually stored, "Scan next" or leaving a verdict writes `dismissed`, and the hourly sweep marks a scan `abandoned` after 24 hours without activity. An access-control review found no way to set or probe another user's session; its three accuracy points were fixed. Backfill run on dev: 616 old open scans closed (614 `abandoned`, 2 `added`), none left. Most of the 614 were eval scans, and old scans are `abandoned` even where the polish was added, because the old add never named its scan. Not looked at: the web and mobile screens running; the leave-the-page dismissal has no test |
| D6 Rapid Add browser smoke test | Merged to `dev` (#534, PR #616) on 2026-12-24. Two Playwright tests at 375 px run in CI's "API E2E" job (about 57 s more): camera refused then two uploaded photos, and a barcode read live from Chromium's fake camera by the zxing fallback. Each reaches a matched verdict, taps Add, checks the shelf after a reload and finds the polish owned on `/polishes`. No live model calls and no secrets: the API runs in replay mode and the match comes from the barcode. The fixture images are generated drawings. Passed again on the Rapid Add code after D5. Not covered: reading a label through the model, and iOS Safari |
| C3 mobile Profile | Merged to `dev` (#618, PR #619) on 2026-12-24. Profile drops user id, role, API URL and sign-in mode, keeps one Version line, and gains Send feedback, Privacy, Terms and Delete account (a typed confirmation on a new `/account` screen; admins cannot start it). Feedback shows only when `EXPO_PUBLIC_CONTACT_EMAIL` is set, Privacy and Terms only when `EXPO_PUBLIC_WEB_URL` is a plain web origin, so C2 must set both. The contact-address parser and the deletion messages moved to `packages/shared`, re-exported by the web. Seen only in Expo's web preview against a stub API: no simulator or device, no deletion against a real API, no real sign-out after deletion |
| L2 invite note | Draft merged to `dev` (#608, PR #609) on 2026-12-24 as `docs/beta-invite.md`: the note, a 15-minute "what to try" page, what works and what does not. It describes `dev`, and lists at its top what must be settled before sending (the release and catalog fill, restricted sign-up, the feedback address, L1, L3). Placeholders `[FEEDBACK ADDRESS]` and `[YOUR NAME]` are the owner's to fill; what the first sign-in asks for is not confirmed |
| A2 full ingestion run | **Done (2026-12-25): connection limit passed and the stranded job recovered.** 64 enabled sources queued together on dev (jobs 286–349): 62 succeeded (61 in the run, job 325 after the sweep) and 2 failed for other reasons (Potion Polish returned an unexpected response shape, Open Beauty Facts timed out). The server's active connections peaked at 28 against the 35 left for the app (scale limit 3 × pool 10), measured for the whole run. Telemetry holds 0 records with `53300`, "remaining connection slots" or "too many connections", but only up to 02:52 UTC: the dev telemetry daily cap (0.5 GB) was reached then, so the last 40 minutes of the run left no telemetry. That window does include the busiest stretch (26 jobs at once). One job was stranded: Olive & June (job 325) logged that it was waiting on an Azure OpenAI batch and its row still says `running` at an earlier stage, so the batch poller never picks it up. The cause was most likely a late log write overwriting the saved stage, not the deploy restart first suspected. Fixed by #630 (PR #635, merged, sweep on in dev). The sweep recovered job 325 on its own: at 08:45 UTC on 2026-12-25 it handed the job to the batch poller ("stopped at materialize_inventory with 1 AI batch(es) pending"), the worker resumed at 08:47 and the job finished as `succeeded` at 08:55 UTC with one recovery counted. Job 46 was recovered earlier the same day (see A3). Not in the run: KBShimmer (source marked blocked) and Mooncat (job 46) |
| D4 scan failure stages | Merged to `dev` (#537, PR #620) on 2026-12-24 and deployed. One `capture.stage_failed` event per scan that ends anywhere but a clean match, with the stage (barcode not found, brand not read or not resolved, photos unfinished, name not read / not found / weak / ambiguous, color not confirmed) and the brand; sent only by the write that first records the scan's outcome. Saved queries: `docs/queries/capture-failures.sql` (verdicts per day, misses by brand; needs no event) and `docs/queries/capture-stage-failed.kql`. Not verified: the KQL, an event arriving in Application Insights, a real scan. Scans saved before this change count as `unknown`, and the first sweep reports the old scans it closes |
| C2 iOS build config | Merged to `dev` (#623, PR #624) on 2026-12-24: `apps/mobile/eas.json` with `preview` (internal, dev) and `production` (store, prod) profiles, EAS-managed build numbers, the export-compliance declaration, and a build that stops if a `REPLACE_WITH_` value remains. No build was run and the EAS tool has not checked the file. The owner's steps are in `apps/mobile/README.md` and in section 6 |
| D8 junk catalog names | Merged to `dev` (#622, PR #626) on 2026-12-25. 81 junk shades found on dev (stickers and merch 21, mystery or grab bags 19, multi-polish boxes 18, other products 12, "Custom Polish" 10, a donation 1). The classifier, the shared Shopify gate and the store filters now skip them. Repair run on dev (`backfill:brand-store-rejected`): 24 hidden at first, then 234 more once the A3 wishlist cleanup removed the rows holding them; 1 stays because someone owns it. The job covers Shopify and Big Cartel listings only |
| Polishes classed as accessories (found during D8) | Merged to `dev` (#631, PR #634) on 2026-12-25. Of 353 rule-made accessories on dev, 163 were real polishes: stock notes such as "(FINAL 3 BOTTLES)" 67, the word "stamping" 85 (84 Maniology), others 11. Rules fixed in the audit query and the classifier. Category backfill applied on dev: 163 back to a real category, 65 to accessory (none a single polish), 33 hidden, 35 colors to topper by the existing rules; a second dry run is clean. The restore path only undoes this backfill's own exclusions. Left as accessories, undecided: four Color Club "Nail Art Striper" shades and a Cracked Polish lip gloss |
| A3 dev cleanup | Wishlist rows done on 2026-12-25 with the owner's go-ahead: `imported-wishlist/backfill` removed 7,284 untouched imported entries on dev (6,600, 634 and 50 on three accounts); owned rows untouched. Job 46 recovered on 2026-12-25: the stranded-job job marked it `failed` with its unrecorded error, so Mooncat is no longer skipped. Still to do: the same two jobs on prod |
| D9 barcode backfill | Dev half done 2026-12-25: nothing to write, all 572 barcodes in stored store data are already linked. Coverage is OPI only (537 of 743 active color shades); every other brand has none, about 4% of 12,786 active color shades. Rapid Add should keep not mentioning barcodes. Prod waits on A5 |
| D13 color rule | Merged to `dev` (#621, PR #627) on 2026-12-25; write-up `docs/bottle-color-rule-2026-12.md`. The color band stays: widening it gains 3 to 5 matches but gives wrong matches on other readers. Shipped instead: a name under five letters can be an exact match when the independent read spells the picked shade letter for letter and no other shade of the brand is within about one letter |
| D11/D12 remainder | Merged to `dev` (#636, PR #641) on 2026-12-25; write-up `docs/bottle-brand-reads-2026-12.md`. Of 17 in-catalog bottles that miss an outright match, 8 are brand causes (4 have no front photo in the set, 2 read under the confidence gate, 2 misread). A weak brand read now scopes the search and matches only an exact name no other shade carries; misreads stay questions. Confirming run on 2026-12-25 (8.2): 69 matched; one of the two under-the-gate bottles now matches, the other still asks |
| D15 reader per evaluation | Merged to `dev` (#625, PR #629) on 2026-12-25: an admin can name the label reader for one capture session from an allow-list (`AZURE_OPENAI_EVAL_LABEL_DEPLOYMENTS`, empty = off); a non-admin gets 403. The allow-list is not set on dev yet. Not verified: a live evaluation using it |
| Scan timeouts (from 8.3) | Explained 2026-12-25 (#640, PR #642, `docs/scan-timeouts-2026-12.md`): the Mac running the evaluation slept; the API answered all 842 requests that reached it, slowest 19.5 s. Evaluations now run under `caffeinate`. Follow-up shipped (#643, PR #645): every Rapid Add request has a time limit (45 s uploads and matching, 30 s the rest) and a message that keeps the photos. The server side followed (#648, PR #652): finalize, answer, create and the polish save routes lock the scan first and return the already-saved polish to a second request, so a retry cannot add a bottle twice. Left open: a replayed save shows a polish as added when it was archived or destashed elsewhere in between |
| First-run web fixes (from 8.3) | Merged to `dev` (#638, PR #639) on 2026-12-25: one Import button in the empty collection view; a build id (short commit and date) at the bottom of the account menu and in the feedback email. Seen with mocked API responses at 375, 768 and 1280 px, not on a real deploy |
| Test isolation | Merged to `dev` (#632, PR #633) on 2026-12-25: the e2e suites create the shades they use. Confirmed cause of an "API E2E" failure that passed on re-run: two suites sharing "the newest shade". 6 of 6 runs passed afterwards |
| Telemetry daily cap (from 8.3) | Merged to `dev` (#644, PR #649 and #653) on 2026-12-25; write-up `docs/telemetry-cap-2026-12.md`. The 0.5 GB dev cap was used up by the Functions host logging its own storage requests (37%) and console output from ingestion (34%); both are cut, with the admin Job Runs log unchanged. Two alerts now exist in dev and prod: daily cap reached, and no telemetry for 30 minutes. Prod's cap is 2 GB with emails on, and a full run is an estimated 0.3 to 0.4 GB, so prod is less exposed. Open: telemetry returns late after the cap resets (about 3 hours in November), cause unknown; Postgres dependency telemetry stopped in both environments on 2026-12-10 |
| Color-name lookups (found during the cap work) | Merged to `dev` (#654, PR #655) on 2026-12-25; write-up `docs/color-name-failures-2026-12.md`. 1,958 of 12,972 name-to-color lookups failed in the A2 run (15%): each page opened up to 100 connections at once (1,689 timeouts) and three workers together drew 269 rate-limit answers. Now 16 at a time per worker with one retry. 45 active shades lack a name color because of it; the next ingestion of those stores fills them. Not tested on a deployed run. Owner decision before the nightly refresh: each run repeats about 14,000 lookups for colors already stored (about $55 a month if nightly); reusing stored answers is not built |
| Tests and the shared git config (tooling) | Merged to `dev` (#656, PR #657) on 2026-12-25. A commit attempted on an eleven-month-old branch ran that branch's tests from the pre-commit hook; git hands hooks a pointer to the real repository, and an old test wrote `core.bare=true` and a "Test User" identity into the config every worktree shares. Current tests do not leak. A shared helper, a regression test, and both hooks now drop git's repository variables first. Six older branches still carry the leaky test: do not commit on them from a worktree |
| Release preparation | Checklist merged (#646, PR #647): `docs/release-checklist-2026-12.md`. `dev` and `main` re-synced with a no-file-change merge (PR #651), because release #545 was squash-merged. Release PR opened for the owner on 2026-12-25: #658, to be merged with a merge commit |
| D14 replay fixtures | Merged to `dev` (#543, PR #659) on 2026-12-25. `npm run eval:bottle:replay --workspace=swatchwatch-functions` scores the 161 labelled bottles on recorded model and OCR answers in about 35 seconds, with no Azure access and no spend. Two replays gave identical results for every bottle: 70 matched, 12 asked with the right shade listed, 1 unmatched, 0 wrong, 78 of 78 not-in-catalog bottles refused. Against the live run of the same day (69 matched) six bottles changed outcome, all because the reader returned different text; 36 more differ only in details such as candidate order, not traced. Re-recording (`-- record`, about 35 minutes, about 750 model and 320 OCR calls on dev) is needed after any prompt-version or reader-model change. The recording (7 MB) and catalog copy (5 MB) are on the audit laptop beside the photos, not in git. Not verified: replaying on a second machine |

### 8.2 Reader comparison (D2)

Live dev API, 1600 px photos, four bottles at a time, 83 bottles in the catalog and 78 not.
"Asked" means the app shows a short pick list instead of matching.

| | gpt-4o-mini (current) | same, second run | gpt-4.1-mini | gpt-5-mini | gpt-5.4-mini | gpt-5.4-nano |
|---|---|---|---|---|---|---|
| Matched outright | 51 | 49 | 56 | 51 | 58 | 36 |
| Asked, right shade listed | 27 | 29 | 24 | 30 | 21 | 39 |
| Asked, right shade not listed | 1 | 2 | 1 | 0 | 1 | 3 |
| Unmatched | 4 | 3 | 2 | 2 | 3 | 5 |
| Wrong match, bottle in catalog | 0 | 0 | 0 | 0 | 0 | 0 |
| Wrong match, bottle not in catalog | 1 | 1 | 1 | 1 | 1 | 1 |
| Median seconds per bottle | 14.9 | 15.6 | 13.2 | 13.5 | 16.6 | 17.0 |

- **Photo size matters more than the model.** At 480 px the current reader matched 41 of 86, left
  10 unmatched and made 3 wrong matches.
- **Run-to-run noise is about 2 bottles.** Two runs of the current reader differed on 3 of 83
  bottles. `gpt-4.1-mini` (+5) and `gpt-5.4-mini` (+7) are a little better than noise;
  `gpt-5-mini` is not; `gpt-5.4-nano` is clearly worse.
- **The models disagree bottle by bottle.** 23 bottles matched in all five models, 68 in at least
  one, 15 in none. Summed over the five model runs, the reasons a catalog bottle did not match
  outright were: name read only partly (43), brand text not resolved to a catalog brand (42),
  name good but glass color not confirmed (35), name fits two shades (22).
- **The one wrong match is the same bottle every time** (sample 285): a neighbouring bottle's
  sticker is in the bottom photo. No model fixes it; D10 does.
- **OCR alone reads the name well.** Document Intelligence text matched with `matchBottleText`,
  with the brand given, found 69 of 83 exactly at 1600 px (64 of 86 at 480 px) with the same one
  false match. It cannot find the brand on about half the bottles.

Recommendation: keep `gpt-4o-mini` until D10–D12 land, then re-measure and consider
`gpt-4.1-mini` (more matches and slightly faster; needs a Terraform-managed deployment in dev and
prod). The deterministic rules are worth more than a model change.

After the resolver changes, same photos, current reader (`gpt-4o-mini`), live dev API:

| | Before (two runs) | After D10 + D12 (#583) | After D11 (#585) | After B4 (#590) |
|---|---|---|---|---|
| Matched outright | 51, 49 | 50 | 55 | 59 |
| Asked, right shade listed | 27, 29 | 27 | 25 | 21 |
| Asked, right shade not listed | 1, 2 | 1 | 2 | 2 |
| Unmatched | 4, 3 | 5 | 1 | 1 |
| Wrong match, bottle in catalog | 0, 0 | 0 | 0 | 0 |
| Wrong match, bottle not in catalog | 1, 1 | 0 | 0 | 0 |
| Photos per matched bottle (mean) | 3.0 | 3.0 | 3.0 | 2.1 |
| Median seconds per matched bottle | | | 13.9 | 11.9 |

Run of 2026-12-25 after #627, on a dev catalog refreshed by a full ingestion run (one run; earlier
repeats varied by a few bottles): 66 matched outright, 15 asked with the right shade listed, 1 asked
without it, 1 unmatched, 0 wrong, all 78 bottles not in the catalog refused; 2.0 photos per matched
bottle. Three of the seven extra matches come from the short-name rule, four from shade names the
ingestion run corrected.

Run of 2026-12-25 after #641 and the catalog repairs (A1 merges, category backfill), with the laptop
kept awake: 69 matched outright, 12 asked with the right shade listed, 1 asked without it, 1 unmatched,
0 wrong, all 78 bottles not in the catalog refused; 2.1 photos per matched bottle, median 13.5 s per
bottle, no request errors. Both "Curtain Call" bottles match now that the duplicate shade is merged.
Still asking: four Picture Polish bottles, two each of ILNP Liberty and Bee's Knees, and four others.

- The OCR rule turned eight asks into matches (for example "Party Fowl", "Sip Back & Relax",
  "Sickeningly Sweet", whose sticker reads had been partial) and made no wrong match.
- What still stops a match, all 28 catalog bottles that did not match outright in the last
  run: brand text not resolved (8), name read only partly (7), name good but glass color not
  confirmed (5, D13), name fits two shades (4), and one each for a color tie broken the wrong
  way, the wrong brand read, no name read, and a right shade ranked first but still asked.
- Two requests in the last run timed out twice and passed on a third try; the cause is not known.


### 8.3 Found along the way, not yet tasks

- Mobile getting-started still says "barcode or label" and leads with import.
- Photo Match links "+ Add Polish" to the manual form; `/polishes` shows the Import button twice.
- Admin merge of two users does not re-point `image_asset.owner_id` or
  `shade.created_by_user_id`; sign-out does not clear pending saved looks; adopting a shade
  ignores product category and line.
- Document Intelligence v4 returns no line confidence, so the OCR step never saves a vision call.
- `docs/agents/capture-barcodes-bottle.md` contradicts itself in places about the front name.
- The repeat eval run had 34 request timeouts in one stretch (all passed on retry); cause not
  looked into.
- The web app exposes no version or build id, so a feedback email carries only the page path.
- Next.js 16.4.3's security notice also stopped `next dev`, and its text told agents to offer an
  upgrade (fixed by T1).
- An ingestion job could be stranded as `running` for good (job 325 on 2026-12-25, most likely a late
  log write overwriting its saved stage; job 46 since February, a failure it could not record).
  Fixed by #630: the known windows are closed and a sweep ends or resumes a `running` job with no
  progress for six hours. The sweep is off by default and on in dev, where it recovered job 325
  without help on 2026-12-25 (handed to the batch poller at 08:45 UTC, `succeeded` at 08:55 UTC).
- Dev telemetry stopped when Application Insights reached its 0.5 GB daily cap on 2026-12-25 (fixed
  by #644, see 8.1). Still unexplained: it returns hours after the cap resets, and Postgres dependency
  telemetry has been missing in both environments since 2026-12-10.
- CodeRabbit's plan allows three reviews an hour, which queued finished PRs for 20 to 40 minutes
  with four agents working. Merges to `dev` no longer wait for it (owner's decision, 2026-12-25).

### 8.4 Left on dev by this work, to clean up

- Postgres firewall rule `claude-mvp-audit-temp`.
- Three hand-made Azure OpenAI deployments outside Terraform: `gpt-4.1-mini`, `gpt-5.4-mini`,
  `gpt-5.4-nano`.
- 322 bottle-eval samples, their frames in blob storage, and several hundred eval capture
  sessions (wanted for D10–D14).
- ILNP High Dive in the admin user's collection.
- An ingestion run on 2026-12-25 (A2) updated the dev catalog from 62 of 64 sources; job 325
  (Olive & June) was stranded as `running` for seven hours until the sweep recovered it.
- Catalog repairs applied on dev on 2026-12-25: 258 junk listings hidden, 265 category changes, 16
  renames and 133 duplicate merges, 7,284 imported wishlist rows removed. Active shades went from
  14,712 to 14,288.
- GitHub variables set for `dev`: `INGESTION_STRANDED_SWEEP_ENABLED`, `INGESTION_STRANDED_SWEEP_SCHEDULE`,
  `INGESTION_STRANDED_AFTER_MINUTES`.
- The D5 backfill closed 616 old capture sessions, the eval sessions among them.

### 8.5 Readiness passes (2026-12-25)

The owner asked for repeated audit-and-fix passes over the whole beta before the release. Each
pass is four sessions, each with its own files, fixing through small PRs into `dev`; a
coordinating session checks the reports against `dev` and writes this section. Pass 2 repeats the
areas with fresh reviewers; a third pass runs only if pass 2 finds launch blockers.

#### Pass 1 (four sessions, 22 PRs, #676 to #709)

| Area | PRs | What changed | Not verified |
|---|---|---|---|
| Rapid Add, web | #690, #706, #708 | With no connection the camera stops after one failed photo and offers "Try again" instead of sending photos until "That's enough photos". "Start over" drops a scan gone wrong. A camera the browser stopped says so. The result is a sheet over the bottom of the screen and Capture sits under the picture, both on screen at 375 px. Saving moves on by itself, so found-and-add, add-as-new and near-duplicate each take 1 tap after the photos (was 2) and "which one is it" takes 2 (was 3). Add and Wishlist cannot both be saving; shelf buttons check the polish first; the bottle still in view is not scanned again for 4 seconds; "More options" no longer adds a bottle without asking | A real phone, iOS Safari, the installed app, real sign-in, the deployed site by hand. The "before" tap counts come from reading the code |
| Rapid Add, API | #678, #687, #699 | All reads for one photo share a 25 s budget that starts when the capture handler starts (`functions/capture.ts:1868`); before, reads and their retries had no shared limit. The client's 45 s limit also covers sending the photo, so reads can still outlast it, and a retry then pays twice, when the upload takes more than 20 s. A photo sent a second time is read and paid for again (left open below). The sticker read runs beside OCR and text parsing, and every stored photo logs its stage times as `capture.frame_timing`. A photo that cannot be decoded gets 400 instead of being stored with its metadata; 50-megapixel and request-size caps | The "after" time per label photo (about 4 s, from 5 to 6 s) is calculated, not measured. **The bottle evaluation was not re-run**: the replay recording was not on that computer, and a read cut off at 25 s can change a result |
| Sign-in, first run, account | #680, #686, #703, #704, #707, #709 | A failed lookup of Entra's sign-in metadata is no longer cached (one hiccup could refuse everybody until a restart); server faults answer 503, not 401. Sign-in screens show progress, explain a refusal, and offer Reload when the sign-in page cannot open. On a shared phone the next person no longer sees, or uploads, the last person's saved looks. A display name is stored: from Entra, else asked for before the app opens, editable on `/account` (migration `20261225222100000_app-user-display-name`). Merging a duplicate account keeps its looks, nail photos, private barcodes and shades, imports and notes; the merge names both people; an admin cannot be suspended by a merge or by a second admin acting at the same moment. Google and Facebook wording removed from the privacy page, invite, admin help and auth docs | Any real Entra account or phone. Most sign-in outcomes were checked by unit tests only |
| Admin and jobs | #676, #679, #684, #688, #691, #693, #695, #697, #700, #702 | Cancelled ingestion jobs stay cancelled and a purged job is not left queued. One failed AI batch check no longer fails a job. The Jobs tab shows failures, polls less and asks before an overwrite. Ingestion settings are validated and admin reference changes are logged. Job Runs pages and filters. A failed queue message waits 30 s before redelivery instead of using all five tries at once. A category change no longer brings back a retired shade. The review queue can no longer approve or merge the wrong shade. Approving "opi" no longer creates a second OPI brand | No screen was clicked through in a signed-in browser. Timer overlap and missed-run behaviour come from Microsoft's documentation |

Checked by the coordinating session: every PR's checks passed before it merged, and CI and Deploy
Dev passed on the last merge commits; three earlier Deploy Dev runs failed at the Static Web App
upload while merges followed each other within minutes (`dc184fdc`, `d40f2ece`, `83439cd4`; cause
not looked into, and each later deploy ships the whole site); the read budget, the photo size cap
and the queue delay are in the code as reported; a local test config that
#706 merged by mistake was removed by #708; the merge handler's diff in #709 was read before it
merged. The four reports are otherwise taken as written until pass 2 tests them.

Stated by the sessions, not re-checked: all 61 admin routes are wrapped in `withAdmin` with
`OPTIONS` and `withCors`; no ordinary signed-in route edits shared shades, reads another user's data
or starts ingestion; the capture code gives one user no way to another's data.

Measurements from pass 1 (dev):

- **Cold start is the tester's longest wait.** Over 30 days the browser's wait on a new server
  instance was 0.68 s at the median and 12.0 s at the 95th percentile (78 of 197 over 3 s), against
  0.13 s and 0.71 s on a warm one. The first request after one deploy took 10.3 s.
- **Time per photo before pass 1**, from 126 dev photos: bottom label 6.0 s median (6.7 s p95),
  front label 5.0 s (6.3 s), glass colour 1.7 s (4.0 s). The sticker read was the largest stage
  (2.9 s and 2.1 s).
- **Model capacity is shared with ingestion.** Label parsing, sticker reads and glass colour all use
  the `hex-detector` deployment (1,000 requests and 100K tokens a minute). It refused 272 calls in
  one minute at 02:28 UTC on 2026-12-25 during bulk ingestion; a tester scanning then would have
  been throttled.

Left open by pass 1, given to pass 2:

- Rapid Add: a 400 or 413 should offer a retake, not Retry; a warm-up call when the page opens;
  Capture needs a scroll with the phone sideways; "Add manually" does not return to Rapid Add; the
  answer route does not check that the chosen shade was one of those offered
  (`functions/capture.ts`, near line 2865); an identical photo is read and paid for twice.
- API: `functions/images.ts:266-276` answers 401 to server faults; `lib/db.ts` sets no statement
  timeout; `lib/auth.ts` writes to the database on every call; `GET /api/auth/config` returns old
  b2clogin values that nothing uses; HTTPS-only is not set on the Function App
  (`infrastructure/main.tf`, near line 980).
- Account merge: a merged mani photo does not show in the mani log and a merged nail photo cannot be
  attached to a mani (`functions/manicures.ts:76`, `:179`); a merge past 30 saved looks loses the
  oldest on the next save.
- Admin, minor: leaving the Backfills tab stops a run without saying so; the Sources tab hides
  polling errors; "Accessory" during a dry run does nothing for a held accessory; a poison-queue
  handler that fails five times leaves its message unread.
- `docs/release-checklist-2026-12.md` still says people can sign up with Google or Facebook.
- GitHub reports 63 dependency alerts on `main`, one critical; dependency PRs #565 and #514 are open.

For the owner, added by pass 1 (also see section 6):

- **Run the bottle evaluation replay on the laptop that holds the recording** before the release;
  expected 70 matched, 0 wrong, 78 of 78 refused.
- Decide: a second model deployment for Rapid Add (`AZURE_OPENAI_DEPLOYMENT_LABEL`), billed per
  token with no standing charge, so ingestion cannot throttle a scan. Until then, no bulk ingestion
  while testers are active.
- Decide, if first scans still feel slow after the warm-up call: Flex Consumption with one
  always-ready instance, about $21 a month by the earlier estimate. Azure ends support for the
  current plan on 2028-09-30.
- Decide: an alert when a nightly timer fails (it is logged, but only failed ingestion jobs and
  exception spikes alert today); it adds an alert rule's cost.
- Decide: "Images allowed too" is on by default when recording a brand store's permission
  (`sources/site-panel.tsx:77`) and can record an OK the store never gave; the session would turn
  it off.
- In the production Entra tenant before inviting: turn sign-up off on every user flow, the leftover
  "QuickStart" ones included; create each tester with the invited email **and a Display name**;
  check that "Forgot password?" sends a code (never confirmed in either tenant).
- In the release: Deploy Infra must run for production so tokens carry the email; approve the
  privacy wording, which now says the name is stored.
- With a real account and phone: first sign-in with a created account; an uninvited address; add to
  the home screen and sign in from the icon; sign out and in as a second person; leave Rapid Add
  open for over an hour and scan; delete a test account and sign in again.
- Before the production repair jobs: deploy code and infrastructure settings first; never run the
  category job on code older than #634; the wishlist cleanup, same-name merges, MakeupAPI duplicates
  and "Remove a source's images" can only be undone from a database backup; keep the Backfills tab
  open during a run; do not deploy or purge the queue during ingestion, because a purge now cancels
  the queued jobs.

#### Pass 2 (2026-12-26, five subagents on the audit laptop, 30 PRs, #728 to #774, and #725)

Fresh reviewers read pass 1's diffs, tested its claims and fixed what it left open. Four agents took
the four areas; a fifth clicked through every admin screen in a browser, which neither pass had done.

| Area | PRs | What changed | Not verified |
|---|---|---|---|
| Rapid Add, web | #731, #733, #737, #749, #760, #764 | **Launch blocker (#731):** when the flags request failed or took over 15 s, Rapid Add fell back to its old flow, whose "Find match" adds a bottle without asking; it now offers "Try again". Capture sits beside the picture with the phone sideways. "Add manually" leads back to Rapid Add. A refused or removed photo leaves no stale error. Coming back after 5 minutes away wakes the server. On screens 768 px and wider a save no longer leaves the camera scrolled off the top | A real phone, a real camera, iOS Safari, the installed app, real sign-in, the deployed site. Checked in Chromium with a fake camera and a mocked API at 375 × 812, 375 × 667, 812 × 375 and 667 × 331 (26 mocked specs pass). The time the wake-up call saves is not measured |
| Rapid Add, API | #736, #738, #739, #761, #762, #768 | **A failed read asks, never matches (#761):** when OCR failed on the photo the name came from, or nothing could read the front, the scan asks with the likely shade first; a glass colour whose model call failed no longer confirms a name. **Deadlock fixed (#768):** dismissing a scan and saving it at the same moment could each wait on the other and one got a 500, which could lose an Add; dismiss now takes the session's lock first. An answer must be a shade the scan offered, or a skip (#738). An identical photo in one session is read and paid for once; the key is a hash of the re-encoded bytes, the frame type and the client's quality value (#739). Private images answer 503 when sign-in cannot be checked and 403 when suspended, not 401 (#736). The size cap holds for the bytes read, not only `Content-Length` (#762) | A real OCR outage on a deployed host (tests simulate it). Azure's front end with a chunked request. How often the 25 s read budget is reached: `capture.read_timed_out` shows 0, but no photo has reached dev since that event shipped |
| Sign-in, first run, account | #730, #735, #741, #743, #755, #756, #757, #767 | Signed-in calls write to the database only when the email or role changed, or hourly; suspension, merge and deletion are still read on every call ("last seen" can lag an hour). Each database statement is limited to 4 minutes (migrations excepted; dev's longest in 30 days took 33 s). A merged account's mani and nail photos show in the mani log and can be attached. A merge past 30 saved looks keeps them all; each new save then drops one at most. Skin tone, checklist state and silenced dupe warnings no longer reach the next person on a shared phone. The account check after sign-in waits 30 s, not 15 (dev's slowest took 20.5 s). The unused `GET /api/auth/config` is removed. A merge recomputes wear counts from the mani log instead of adding the two rows | Any real Entra sign-in, a real phone, a real photo file served after a merge, the deployed site. Accounts merged before #767 are not repaired; their counts correct when the polish, or a mani with it, is next saved |
| Admin and jobs | #728, #732, #740, #747, #750, #753, #754 | Plain Approve joins the catalog's existing brand. A poison-queue handler that cannot handle its message raises the job-failed alert. Leaving the admin console mid-backfill says that it stopped and gives the resume id. The Sources tab shows refresh errors and no longer calls a queued run failed. A held accessory can be confirmed from a dry run. The release checklist no longer offers Google or Facebook sign-up. The Function App is HTTPS only | The poison-queue retry count comes from Microsoft's documentation. HTTPS-only is live on dev (plain HTTP answers 301); production gets it when Deploy Infra runs there |
| Admin screens, clicked through locally | #772, #773, #774 | All nine admin tabs load and work against a local database: Configuration, Job Runs (251 runs, three pages, the status filter covers every page), Jobs, Sources, Backfills (dry runs), Review Queue, Product categories, Users, and partly Hex Labeling and Bottle Eval. Three defects fixed: a slow earlier user search could replace newer results; the Review Queue was cut off at 375 px; details opened from a long list appeared off screen | Native confirm dialogs (replaced by a script that recorded their text), the hex eyedropper on a real image, a source run that returns records, "Remove a source's images", "Catalog thumbnails" (no dry run). Nothing was clicked on the deployed dev site |

Also merged: #725, a stranded-job test that aged only timestamps dated 24 or 25 December 2026 and so
failed on every `Unit Tests` run from 2026-12-26 00:00 UTC, blocking every code PR into `dev`.

Pass 1 claims that pass 2 found wrong:

- "Nothing is added without a tap": false when the flags request failed (fixed, #731).
- "A read that runs out yields nothing; the planner asks again": if only OCR failed, its disagreement
  check was lost and a misread sticker could match without asking (fixed, #761).
- "Approving 'opi' no longer creates a second OPI brand": held only when the brand had been edited
  (fixed, #728).
- "Add-as-new takes 1 tap": it takes 2 (Confirm, then Add) when the brand was read off the bottle
  (`packages/shared/src/capture/create-card.ts:36`). Left as is; see the owner list.
- Skin tone was not always stored per user (fixed, #756). Merged wear counts did not always match the
  mani log (fixed, #767).
- Two "left open" items were already done by #708: the retake on a 400 or 413, and waking the server
  when the page opens. Switching admin tabs never stopped a backfill; leaving the console did.

Checked by the coordinating session:

- **The bottle evaluation replay, four times, on the laptop that holds the recording:** on `dev` at
  `af35945b` (all of pass 1), at `d8afb302` (after #736, #738, #739), on PR #761's head `f73cf9f1`,
  and at `a11c4bc6` (every Rapid Add fix of pass 2). Each was identical to the baseline for all 161
  bottles: 70 matched, 12 asked with the right shade listed, 1 unmatched, 0 wrong, 78 of 78 refused,
  and every call found a recorded answer. Recorded answers return at once, so the replay does not
  exercise the 25 s read budget or a failed read.
- The source diffs of #730, #735, #741, #743, #755, #756, #757, #767 and #754 were read before they
  merged (user-data and infrastructure changes); the other agents merged their own PRs once
  `Unit Tests` and `CodeQL` passed. CodeRabbit reviewed almost none of them: it is limited to one
  review an hour.
- CI and Deploy Dev passed on `dev` at `f30b3a84` and `0653bb8f`; the site and the API answered 200.

Stated by the agents, not re-checked: no way was found for one user to reach another's capture
session, frame or image; all 61 admin routes are `withAdmin` with `OPTIONS` and `withCors` (by
script); the merge is one transaction and refuses ordinary users with 403; cancel, purge, the 30 s
redelivery delay and the batch poll retries hold; the catalog write rule (#224), the `manual_label`
rule and `planListingWrites` hold by reading.

Measurement from pass 2 (dev, 7 days, all traffic from 2026-12-24): 14 of 3,428 label photos had a
failed OCR read (0.4%). Failed glass calls were never logged before; `capture.read_failed` now counts
OCR and glass failures.

Left open after pass 2:

- Rapid Add, web: after a manual save the user lands on the polish page, one tap from Rapid Add
  (`polish-form.tsx:260`); that bottle's shelf entry still offers "Add manually"
  (`rapid-add-shelf.ts:354`); a different barcode in view replaces an unanswered result, which stays
  on the shelf (`rapid-add-flow.ts:506`). The last two were found by reading.
- Rapid Add, API: a repeated photo that reaches another server instance mid-read is still paid for
  twice (`lib/capture-frame-repeat.ts`); when the glass model answers but declines or picks the hand,
  the fallback colour still confirms; when OCR succeeds on the front but its text parse fails, the
  front-name check is skipped silently. HEIC and JPEGs over 50 megapixels are refused (the web camera
  and the mobile code send JPEG). The read budget still starts at the handler, so reads can outlast
  the client's 45 s limit when the upload takes more than 20 s.
- Account: mobile trims its on-screen looks to 30 after a save, deleting nothing
  (`apps/mobile/src/lib/looks.ts:109`); the nightly orphan-photo scan takes 22 to 27 s on dev.
- Admin: confirming a held accessory does not refresh the category list below it
  (`product-category-panel.tsx`); a `queued` job that lost its message blocks its source until
  cancelled by hand (a documented choice, `docs/agents/ingestion-sources.md`, "Stranded jobs").
- Dependency PRs #565 and #514 and the 63 alerts are untouched by this pass.

Pass 2 found three defects of launch-blocker weight (#731, #761, #768), so by the rule at the top of
this section a third pass is due.

For the owner, added by pass 2:

- Done: the replay on the laptop that holds the recording (pass 1's first item).
- Decide: keep the brand Confirm tap when a new shade's brand was read off the bottle (2 taps), or
  drop it (1 tap).
- In the release: Deploy Infra must run for production for HTTPS-only (#754) as well as for the
  email claim.
- Still only yours: Rapid Add with a real camera on an iPhone and an Android phone, real sign-in and
  sign-out, a merge and a deletion on a deployed site, and every decision listed under pass 1.

#### Pass 2, second laptop (2026-12-26, three sessions)

The audit laptop began its pass 2 while the coordinating session on the second laptop was still
waiting for the owner's go-ahead, so two coordinators ran at once. To avoid doing the work twice, the
second laptop dropped its own Rapid Add and sign-in sessions and ran only what the audit laptop did
not cover: UI composition, a security sweep, and the store-SKU rule for #552. Files were divided by
message between the two machines.

| Area | PRs | What changed | Not verified |
|---|---|---|---|
| UI composition | #778, #780, #783, #808, #812, #818, #825, #826, #838, #871 (the last seven merged by the session on the owner's yes) | The phone header names every link and stays in view; buttons, inputs, selects and menu rows are at least 44 px high on touch screens; the theme choice is in the account menu on phones and no longer flashes light (#778). A manual add with no colour picked is saved with no colour, not as black (#780). The dashboard's average rating is right (it showed 0.3 for 4.3) and a new user gets one first step (#783). Polishes are on the first phone screen with the filters folded and search kept on screen (#808); a catalog polish can be added from its page, Related Shades asks for colour polishes only, and a shade with no measured colour says the dupe check could not run (#812); Color Search lists the closest polishes under the wheel (#818); the spreadsheet import fits a phone (#825); the landing page is readable in dark mode (#826); Photo Match labels a guessed colour "Estimated color" and ranks it last (#871) | A real phone. Everything was seen in Chromium with touch emulation, mostly with a mocked API. Photo match was tried with a collection of 20; the camera and cropping were not tried. Rapid Add's unknown-barcode and wishlisted results were not seen with the 44 px controls |
| Security sweep | #781, #784, #791, #792, #809, #820, #833, #835, #840 | Polish, catalog and mani requests have size and length limits (#781). The collection list reads swatch photos for one page only and settles ties by id, which also fixed paging that lost rows (#784). The site sends framing and permission headers (#791). A store image download is limited in what it may fetch and decode (#792). The API checks the database server's certificate (#809). Import rows are matched against one brand's aliases, not the whole catalog's (#820). A shade merge that would drop a nail photo is refused and the run goes on (#833). The Function App refuses requests over 20 MB and its FTP password is off (#835). 40 dependency updates, replacing #565; dependabot's #813 was closed (#840) | A real sign-in after #840, which updates the Microsoft sign-in library. The certificate check against production (tested against dev). The 20 MB limit on the deployed dev API. The session's route table and its statement that no route gives one user another's data were not re-checked |
| Store SKU (#552) | #777 and #874, merged on the owner's instructions | Same-name shades are matched by the brand store's own SKU; a `store_sku_match` entry in the Backfills tab (#777). The job's numbers are explained by hover hints on that tab (#874) | No ingestion and no write was run. Existing duplicates stay split until the name-duplicates job runs: dry run first, then review the `store_sku_match` rows |
| Dev deploys | #873 | Deploy Dev runs wait their turn and the newest commit is deployed last, so an older run can no longer overwrite a newer one | A session that looked at it afterwards reports that `deploy-prod.yml` has the same gap. It was left alone: a change there reaches production with the next release, so it is the owner's call |

Checked by the coordinating session:

- No check failed on any merged PR. #808 and #818 each failed the Rapid Add browser test after `dev`
  was merged in (a search box changed to `type="search"`, and a test that needed #783's headings);
  both were fixed by their session and pass.
- Three of the 21 Rapid Add screenshots taken with the 44 px controls (Capture and "Which one is it?"
  upright, a match sideways) show every button on screen. Stop camera is below the fold on Capture.
- The security session's hold on other agents' files reached it after its PRs had merged, so #781,
  #784, #792, #809 and #833 changed files that other agents held. One conflict followed (#777, one
  import line, resolved). #784's change to the list query was passed to the agent that held that file.
- #777, #835 and #840 were merged, and #813 closed, on instructions the owner typed in those sessions.
- CI and Deploy Dev passed on `dev` at `bf178590` (#783). Between about 02:30 and 03:00 UTC merges
  landed minutes apart and each cancelled the CI run before it, so no commit in that stretch has a
  finished CI run of its own; one Deploy Dev run failed (`a80d7153`) and the next one shipped the
  whole site. The seven UI PRs merged after `bf178590` (03:08 to 03:11 UTC), each with its own
  checks green; #873 and #874 followed at 06:36 and 06:48.

#### Pass 3 (2026-12-26, subagents on the audit laptop; cut off at about 02:58 UTC)

The audit laptop's session started pass 3 itself, on the rule at the top of this section, with agents
on the Rapid Add web flow, the bottle matcher, capture concurrency and the must-have features (dupe
check, colour search, harmonies, gaps, Looks, mani log), and later an account follow-up. Its last
turn ended at 02:57 UTC and the laptop stopped answering remote requests at 02:58. The owner then
asked for all work on that machine to stop; the request was sent at 03:04. The audit session later
answered that every agent, server and background task of its own is stopped, that it will merge
nothing and run no replay until the owner says so there, and listed what its agents left. That list
is the source for the unpushed work below; none of it can be seen from the second laptop. None of
its pull requests changed after 02:56.

Merged before the cut-off (18 PRs, as its agents reported them; the coordinating session on the
second laptop checked their state and checks, not their source). The audit session's own list has
16 and leaves out #858 and #859; GitHub shows both merged, at 02:54 and 02:55 UTC:

| Agent | PRs | What changed |
|---|---|---|
| Rapid Add, web | #806, #816, #821, #836, #842, #858, #859 | A result stays until it is answered; a barcode in view no longer replaces it, so checking bottles by barcode takes one more tap each (#806). A manual save returns to Rapid Add and marks the shelf (#816). A photo of a side picked by hand after every side was skipped is sent (#821). **Of launch-blocker weight:** a double tap on "Which one is it?" could add a bottle; new results ignore taps for half a second (#836). A save that fails after "Scan next" says so (#842). One tap skips one side (#858). A photo still being read at "Start over" stays out of the next scan (#859) |
| Capture concurrency | #810, #829, #830, #834 | A skip made while a photo is being read is kept (#810). A scanned bottle is kept when its polish is deleted at the same moment (#829). A repeated skip gets the same photo ask (#830). The user is locked before the photo-cap ledger (#834) |
| Must-have features | #832, #837, #841, #844, #846, #849 | **Of launch-blocker weight:** searching by brand and name together found nothing (#846); picking a brand in colour search hid every shade the user did not own (#837). Guessed colours no longer raise "Close dupe" warnings (#832) or rank first in photo match (#849). The gap map files colours under the right hue (#841). Looks leaves out coats, treatments and accessories (#844). Its own paging fix (#822) was closed because #784 had fixed the same defect |
| Account | #860 | A merge adds bottle counts only when both rows have the same status; a body that is not a JSON object answers 400; the account page has a "Try again" button |

Dropped when the session was cut off (five more PRs were open then and have since been merged from
the second laptop; they are in the next table):

| What | State on GitHub | What it still needs |
|---|---|---|
| Matcher: ask instead of matching when a front or sticker read failed or the glass colour is a fallback (#814), when two photos show different barcodes (#819), when the name is printed outside the outline (#831), when photos disagree on name or brand (#839), when the name does not say which shade it is (#843), when no brand was read and the colour does not confirm the name (#845), and for toppers and coats with no brand (#847) | 7 PRs open, checks green, each mergeable alone. Held on purpose: each changes when a scan matches | The bottle evaluation replay, which only the audit laptop can run. #814, #819, #831 and #839 all change `lib/capture-evidence.ts`, and #839, #843, #845 and #847 all change `lib/bottle-resolver.ts`, so each merge changes the base of the next. The audit session says its agent had merged all eight held PRs together locally without a conflict (not pushed). The agent was stopped before it reported, so there is no list of which bottles could move from matched to asked |
| Capture brands resolved against the visible catalog only (#863, issue #862) | Open, green. Held for the replay as above; it also changes `lib/bottle-resolver.ts` and `functions/capture.ts` | Replay, then a read of the diff: it passes the user's id into brand resolution |
| The number of photos in one capture session bounded (issue #870) | Half done and not pushed on the audit laptop when it stopped. Since fixed from the second laptop, starting again from the issue: #887, merged (see "After the release") | Nothing |
| Two small input checks in `functions/capture.ts` (a remote image address, a question id) | Not started: no issue, no PR; not in #866 or #869 | The work |
| Rapid Add sideways: long near-duplicate and pick cards hide their buttons at 812 × 375 (issue #856) | Half done and not pushed on the audit laptop when it stopped. Since fixed from the second laptop, starting again from the issue: #889 and #890, merged (see "After the release") | A real phone |
| Left as reported, never worked on: whether iOS can hang on "Starting camera…" (`use-camera-stream.ts:138`); after a photo-only add the bottle's own barcode starts a new scan (`rapid-add/page.tsx`); with `BOTTLE_CAPTURE_ENABLED` off, "Start over" during a slow start can leave "Checking…" up | Nothing | A real iPhone for the first; a decision on the other two |
| The replay on `dev` after pass 3's merged capture and Rapid Add changes | Not run. The last replay was at `a11c4bc6`, before pass 3 | The audit laptop |
| The reports of the matcher, capture and Rapid Add follow-up agents, and this pass's record | Never written: the three agents were stopped before reporting. This section stands in for the record | Nothing more |

Finished from the second laptop after the cut-off (2026-12-26, on the owner's instruction to read
and merge the five PRs that do not change when a scan matches):

| PR | What changed | Not verified |
|---|---|---|
| #852 (issues #850, #851) | Two first adds of one polish at the same moment both succeed (one answered 500). A Wishlist sent with a scan leaves an owned polish owned, with its count; a Wishlist without a scan still moves it on purpose | The Expo app's bottle card also sends the scan with a Wishlist. If it offers Wishlist for a polish that is owned, it would say "wishlisted" while the server keeps the bottle; not looked at |
| #866 (issue #861) | A brand, name, finish or barcode in a scan has at most 200 characters: `start`, `frame` and `answer` answer 400 above that, and text read off a photo is cut to the same length | Nothing beyond its tests |
| #869 (issue #867) | A capture photo's format is checked from the file itself, an instance decodes at most two at once, and one decode may run 10 s at most | Speed with several testers on one instance: a third photo waits for a free slot. One user's photos are sent one after another, so one user does not wait |
| #864 (issue #855) | "Add another bottle" reads the polish first and counts from what is owned now; "Add to collection" and "Add to wishlist" do the same only when the shelf saved that shade during the scan, so a plain Add is as fast as before | A real phone: its browser tests ran in Chromium with a mocked API. The wishlist case has no test of its own |
| #868 (issue #865) | The page scrolls to the line that names a save that failed after "Scan next" | A real phone, as above |

How they were checked: the coordinating session read each diff; brought each branch up to date with
`dev`, so that all ten checks ran on the combined code and passed; and found no review comment on any
of them. For #852 it confirmed that the table has both unique indexes the fix names and that
`functions/capture.ts` already used the same conflict target. #869 conflicted with #866 in
`lib/capture-image.ts` (both add code at the same place); both were kept, and the file's 12 unit
tests pass on the result.

#852, #866, #864 and #868 merged at 06:57 to 06:58 UTC and are in the release: #658 was merged into
`main` at 07:05 UTC from another session, at `dev` commit `d76c443b`. #869 was held at that
session's request until the release was on `main`, merged at 07:06 UTC, and is not in that release.
Nor are two PRs other sessions merged after it: #877, which splits the Rapid Add page into hooks and
components, and #881, which gives Rapid Add its own model deployment and adds a monthly budget
email.

Compared with what is done:

| | Merged into `dev` | Open | Found, no fix started |
|---|---|---|---|
| Pass 1 | 22 (and the record, #710) | 0 | 0 |
| Pass 2, audit laptop | 31 with #725 (and the record, #776) | 0 | 0 |
| Pass 2, second laptop | 22 (UI 10, security 9, store SKU 2, dev deploys 1) | 0 | 0 |
| Pass 3, audit laptop | 23: 18 before the cut-off, 5 afterwards from the second laptop | 8 | 5 items with no issue. #856 and #870 were fixed afterwards from the second laptop |
| After the release, second laptop | 18 (#875 to #897) | 1 (#898) | See that part |

- Every issue filed during passes 1 and 2 has a merged fix. The issues stay open on GitHub until the
  release, because closing keywords fire only on `main`.
- The 8 open issues without a merged fix all come from pass 3: the matcher's seven (#793 to #799)
  and #862, each with an open PR.
- What is merged covers the tap and concurrency defects pass 3 found in Rapid Add and every defect it
  found in the must-have features. What is not merged is of two kinds: the matcher's eight changes,
  which make a scan ask in more cases and cannot go in without the replay; and the two small input
  checks in `functions/capture.ts`, which nobody has started.
- The replay result that this plan relies on (70 matched, 0 wrong, 78 of 78 refused) was last
  confirmed at `a11c4bc6`. `dev` has since gained #777, #810, #829, #830, #834, #852, #866, #869,
  #881 (which changes `lib/glass-color.ts`) and the Rapid Add web changes, #877's page split among
  them; none of the held matcher PRs is in it. #866 and #869 are written to
  leave what an honest scan sends, and the bytes the reader and the model get, unchanged, and #869
  has a test for the bytes; the replay has not confirmed it.

For the owner, added by this part:

- Decide who finishes the rest of pass 3, and where: the eight held PRs (#814, #819, #831, #839,
  #843, #845, #847, #863) and the two small input checks. Only the audit laptop can run the replay.
  Its two half-done branches (`fix/856-buttons-sideways`, `fix/870-capture-session-photos`) and
  their patch copies in `out/pass3-leftovers/` are no longer needed: both were fixed from the second
  laptop. Its session reports nothing running there. #777 has not been replayed either.
- Sign in on `dev.swatchwatch.app` by hand: #840 updated the Microsoft sign-in library.
- The release reached `main` at 07:05 UTC. Once Deploy Prod has finished, check once on production:
  the API answers and `/api/polishes` loads (the database certificate check, #809, was tested
  against dev only); the dashboard's response carries
  `content-security-policy` and `x-frame-options` (#791); the infrastructure plan changes only the
  Function App in place (#754, #835).
- On dev: run the name-duplicates job as a dry run from the Backfills tab and review the
  `store_sku_match` rows before applying it (#777). Delete the two temporary Postgres firewall rules
  `claude-mvp-audit-temp` and `claude-mvp-eval-laptop2-temp` when the evaluations are over.
- Decide, at no cost: Key Vault purge protection (it cannot be turned off again once on); basic
  publishing off for the Function App's deployment site (not tried, so not in a PR); the share links,
  which are on in dev and prod against this plan.
- Still only yours, and still not done by anyone: Rapid Add with a real camera on an iPhone and an
  Android phone, a real sign-in, and the deployed site by hand.

#### After the release (2026-12-26, 07:00 to 08:20 UTC, sessions on the second laptop)

The release (#658) reached `main` at 07:05 UTC from `dev` at `d76c443b`, and Deploy Prod finished
successfully at 07:13 UTC. Work went on in `dev`, which is 19 commits ahead of `main` at `b79198cd`.
None of what follows is in production. What changed is given as the sessions and the PR descriptions
state it.

| Area | PRs | What changed | Not verified |
|---|---|---|---|
| Pass 3 leftovers | #887 (issue #870); #889 (issue #856) and #890 | One scan holds at most 30 photos: the 31st is answered 409 before it is decoded, stored or read, the count is taken again under the session lock, and matching reads the newest 30 (#887). On a phone a long result card scrolls while its buttons stay pinned, sideways (#889) and upright (#890); every result card on a phone now has its buttons on a white bar | A real phone, above all the iPhone home bar and notch. The replay: #887 touches no matching code and its read limit drops nothing from a scan of 30 photos or fewer, but that is argued, not replayed |
| Rapid Add, web | #877, #888 | The Rapid Add page is split into hooks and components, with behaviour meant to be unchanged (#877). Typed hints are cleared on "Scan next", Cancel, a save that moves on and a different barcode; "Start over" keeps them (#888) | Photos, the camera and a real phone. On the dev site the split page was tried with typed hints only |
| Rapid Add, model | #881, #884 | Rapid Add's label, sticker and glass reads use their own model deployment, `rapid-add-reader`, so bulk ingestion cannot use up their rate limit, and a monthly budget email is set ($75 on dev). #884 repaired the dev deploy, which failed on #881's Terraform from 07:07 until 07:18 UTC | A real bottle through the new deployment: one session scanned a drawn bottle on dev and the reads succeeded. Production gets its own deployment and a $200 budget alert with the next release |
| Dashboard speed | #880, #883; #886, #893, #895 | The Dashboard shows as soon as the collection is in (#880) and one page load looks the signed-in user up once, not three times (#883). A Flex Consumption Function App is defined and deployable but switched off (#886, #893, #895): nothing was created in Azure | A timed, signed-in Dashboard load on dev after both fixes. Whether Flex removes the cold-start waits: not measured |
| Admin | #876, #882 | A backfill keeps running, and keeps its results, when the admin console is left (#876). Every backfill job's numbers have hover hints (#882) | A failed batch and Resume on the dev site (tested against a stand-in API). A Catalog barcodes dry run on dev did survive leaving the console |
| Catalog duplicates | #891, #897 | The same-name job merges copies that only look like the brand store's (#891), and a surviving shade with no finish takes its copies' finish when they agree (#897) | Production: the rule is not there until the next release, and its catalog differs |
| Deploys and domain | #875, #896 | Production deploys run one at a time, newest commit last, from the next release on (#875). The site address used for link previews is `www.swatchwatch.app` (#896) | The first production deploy under #875 |

Done outside the repository, as the sessions reported it:

- **Duplicates on dev.** After #891 the owner applied the same-name job on dev: 113 copies merged.
  A fresh dry run then planned 0 merges and kept 55 copies apart (39 for colour, 14 for category, 1
  for product line, 1 for name). Three merged shades lost their finish, because the job did not
  copy it then; an admin set them again by hand (OPI Big Apple Red and Do You Lilac It?, China Glaze
  Ruby Pumps). OPI Funny Bunny and Big Apple Red were merged into the store's Infinite Shine copies;
  one person owns the first and one has saved the second.
- **The 39 pairs kept apart for colour** were compared by picture, read-only: 37 look like the same
  polish with a badly read colour, China Glaze Pool Party is a glossy and a matte version, and OPI
  "OPIcons Spring 2026" is a collection name under which two shades hold about a dozen different
  polishes (the title reader takes the last part of a retailer's title as the shade name).
- **The bare domain.** `swatchwatch.app` was a Squarespace forward that dropped the path and went to
  `http`. It now points at the production site in Azure, with `www.swatchwatch.app` as the default
  domain; #531 is closed. The bare domain had no address for some minutes during the switch.
- **Sign-up on dev** is off on all three user flows, and an address with no account is refused there
  by Microsoft's page with no "Create one" link. Production still has sign-up on.
- `NEXT_PUBLIC_CONTACT_EMAIL` is set for dev and production.

Checked by the coordinating session:

- Each of the 18 PRs above, and #869 and #872, had every check green when it was merged. #887, #889
  and #890 were read as diffs; the others were not.
- Deploy Dev failed at least at `61aaaf4f` and `b0d611e3` on the Terraform error #884 fixed, and has
  succeeded on every finished run since `6791dc66`, last at `d8296ee4` (#896). Deploy Prod succeeded
  at `863caa4c`.
- On the live sites at about 07:50 UTC: `www.swatchwatch.app` serves its home, privacy and Rapid Add
  pages with the security headers of #791; the bare domain goes from `http` to `https` to `www` and
  keeps the path and the `?token=` of a shared link; the mail records are in place (no test mail
  was sent); `dev.swatchwatch.app` loads.
- Issues #850, #851, #855, #861 and #865 were closed by hand, their fixes being on `main`. #856,
  #867 and #870 stay open until the next release.
- The audit laptop's session is idle and still stopped.

Still open:

- The eight held matcher PRs, and #898, which lets an admin merge named pairs the colour check keeps
  apart. The title reader fix exists only as an unpushed commit in a session. (Since settled: seven
  of the eight, #898 and the title reader fix are merged; see the pass 4 part.)
- The replay has not run since `a11c4bc6`. Besides what the pass 3 part lists, `dev` has gained
  #887 and #881 since. (Since run on the second laptop; see the pass 4 part.)
- The two small input checks in `functions/capture.ts`.

For the owner, added by this part:

- **Do not send invites yet: the production catalog is nearly empty.** A search there finds 4 OPI
  shades, 3 Essie, 2 Zoya, 3 ILNP and no KBShimmer, where dev finds 50 or more of each. Filling it
  means running the enabled sources from Admin → Jobs on production (#529), which makes paid model
  calls; start with one or two brands.
- Turn sign-up off on the three production user flows, once your own account has signed in on dev
  with sign-up off there. Consider a line of sign-in page text in the production tenant: a refused
  person stays on Microsoft's page and never sees the invited-beta notice.
- Still not done by anyone: a sign-in on production since the release, and Rapid Add on a real
  phone, now including the pinned buttons and, on dev, the new model deployment.
- At the next release: it creates `rapid-add-reader` and the budget alert in production and is the
  first under #875; check that its Terraform plan only updates the sign-in app and the uptime check
  for #896. Afterwards run the same-name job on production as a dry run and read it before applying.
- Decide: merging #898 and then the 37 pairs; the title reader fix and moving the polishes out of
  the collection-named shades; whether the two OPI merges on dev landed people on the wrong product
  line; turning the Flex app on for dev (about $0.70 a day, and the current dev app drops from 3
  instances to 2 because both share the database's connections).
- The dev account used for testing has several unfinished scans left by sessions' drawn-bottle
  tests.

#### Pass 4 (2026-12-26, 08:20 to 10:05 UTC: the replay, the held matcher PRs, three review sessions)

**The replay now runs on the second laptop.** The recording and its photos were copied from the
audit laptop through the owner's private storage and verified by checksum. They sit beside the
second laptop's own photo set, which is a different import, as `2026-11-1600-first-laptop` and
`2026-11-1600-first-laptop-replay` (`BOTTLE_EVAL_PHOTOS` points the script at the first).

| Replayed | Result against the baseline (161 bottles: 70 matched, 12 asked, 78 refused, 1 unmatched, 0 wrong) |
|---|---|
| `dev` at `6fca9116` | Identical |
| `dev` and all eight held PRs | 68 matched, 14 asked, 0 wrong: Orly "Just Breathe" and Cracked Polish "Dark Like My Heart" go from matched to asked, both at `brand_not_read` |
| `dev` and seven of them, without #845 | Identical; the 4,856 functions unit tests pass on that tree |
| `dev` at `a2836d00`, by the Rapid Add session afterwards | Identical |

On that evidence #814, #819, #831, #839, #843, #847 and #863 were merged at 09:39 to 09:40 UTC, with
the owner's go-ahead, and `dev` then held exactly the tree that was replayed. **#845 stays open and
unmerged, at the owner's word:** it turns two correct matches into questions.

Merged in the same stretch by the sessions already running, each with its checks green: #898 (an
admin can name pairs to merge without the colour check), #899 (a collection after the vendor code is
not read as the shade name), #901 (a job that splits retailer shades named after a collection), #903
and #907 (ingestion reuses stored name colours and asks for a colour by the shade's name, not
"Default Title"), #905 (rolling updates kept on for the Flex app) and #909 (Orly "Breathable
Treatment + Color" filed as a colour; see #910 below). On dev the owner applied the named-pairs
merge for 36 pairs; a production test fill of three brand stores added 1,001 shades for about 30
cents of model calls.

Pass 4 itself was a review of what had been merged with no reading beyond CI. Three sessions, one
draft PR each, **nothing merged overnight**:

| Session | PR | Found and fixed | Left, or not verified |
|---|---|---|---|
| Rapid Add end to end | #919 (draft) | After an Add whose answer was lost, "Add to wishlist" said "Saved to your wishlist" for a bottle the API had kept in the collection (#916). "I didn't buy another" took back a bottle added from the shelf as well (#917). Both web only, each reproduced in a browser first | The create card's buttons start 12 to 20 px below the screen sideways; a hint over 200 characters gets the wrong advice; given back to the session to fix in the same PR. A real phone: camera, Safari's toolbars and home bar, mobile data. The page split (#877) was compared line by line with the old page and differs only in wiring |
| Catalog jobs before production | #921 (draft) | **Since #909 ingestion rejects 183 of Orly's 626 products** (#910): the release must not go out before this. The split job could put a lacquer and an Infinite Shine of one name on one shade (#911). A merge could lose the survivor's colour (#912) or, with a copy held apart for its nail photo, its finish (#920). Resume ran with the form as edited, so a cleared pairs field meant the whole catalog (#913). The report stopped at 200 kept or skipped shades (#914). A mistyped script option widened a run to the whole catalog (#915) | A copy of production's data. Saved and shared looks keep a retired shade's id. Colour guesses stored from "Default Title" before #907 stay, including on the three stores already filled on production. #912 lets the job write a colour to a shared shade that has none: a second exception to the catalog write rule, for the owner to accept or not |
| Release check for #908 | none: nothing in the repository breaks the deploy | Go, once a plan-only Terraform run against production has been read, no ingestion job is queued or running there, and its rollback steps are used in place of the line in #908. Expected plan: 2 to add (`rapid-add-reader`, a $200 budget alert), 5 to change in place, 0 to destroy; nothing Flex-related; no migration; no setting to set | The real production plan. Whether the uptime check updates in place. This month's spend |

Checked by the coordinating session:

- All three reports were read in full, and #919 as a diff. #919, #921 and #918 (a small workflow fix
  from the sign-in session) are drafts with their checks passing or still running; no PR was merged
  between 09:41 and 10:05 UTC, and `dev` stood at `a2836d00` with its deploy succeeded.
- The release check could not find a record of the replay and listed the seven matcher PRs as
  merged without one. The table above is that record.
- Two things the release check found matter beyond this release: the workflow "Deploy Infrastructure
  Prod" applies even with "apply" unticked, and reverting a release that added a model deployment is
  stopped by the OpenAI guard, so the old code never deploys. Its report gives the rollback that
  works: re-run the two code jobs of the last good production deploy.

For the owner, in this order (pass 5 below adds to it and puts one fix first):

1. Read and merge #921, then let dev deploy. Do not Apply "Products a brand store no longer
   accepts" anywhere before that, and refresh Orly on dev afterwards.
2. Read and merge #919 and #918. #908 then carries them.
3. Before merging #908: `gh workflow run deploy-infra.yml --ref dev -f environment=prod -f
   apply=false`, and read the plan against the release check's table; check that no ingestion job
   is queued or running on production; do not merge Dependabot #514 first.
4. After the release: sign in on production, scan one bottle on a phone, then the catalog fill in
   the order of the release check's report. Do not merge into `main` while a fill is running.
5. Still open and yours: #845; sign-up in the production tenant; whether Beyond Polish is closed or
   blocks automated reads (from the second laptop it answers with a bot check, which nobody should
   work around); the Flex test's result; the first-load and phone checks listed in every part above.

#### Pass 5 (2026-12-26, 10:05 to 10:30 UTC, in the pass 4 sessions)

No new session could be started while the owner was away, so pass 5 ran in the three sessions of
pass 4, each on a new branch with a second draft PR. It covered what pass 4 had not: sign-in, first
run and the account; the collection pages and their API. **Nothing was merged.**

| Piece | PR | Found and fixed | Left, or not verified |
|---|---|---|---|
| Collection pages and API | #939 (draft) | **Tapping "Polishes" while another view of the list is open (Wishlist, All, a search, a filter, page 2) makes the page reload without end** (#937): the page's two address effects undo each other, and the list is asked for again each time. The page is the same on `main`, so production has it. After a polish left the list, the next page skipped one (#927). A search could open on a later page (#928). Notes, size or tags emptied on the edit page came back (#924). Colour, finish and name edits of a catalog polish were not saved or made a second polish (#925). Color Search's Wishlist filter looked at 120 shades only (#926), and its "Have" marks counted guessed colours (#929) | #925 removes brand, name, colour, finishes and collection from the edit form of a shared catalog polish, as on mobile: the owner's decision. A manual add with a finish can make a private copy of a catalog polish. Polish-name links and palette rows are under 44 px. A real phone and a collection of several hundred |
| Sign-in, first run, account | #938 (draft) | No blocker. A refused name now says why (#934); sign-out also clears the one Rapid Add line that could reach the next person in the same tab (#935); account deletion gives up after 60 s where it could hang for ever (#936). 24 sign-in paths were run with the real sign-in library against a made-up tenant and API | A real Entra account, a real phone, Safari. The session's report says the owner had trouble with the name screen; the owner says they did not, so #934 stands on its own as a clearer message, not as a fix for a reported problem. The report ends with 12 steps to try by hand before sending invites |
| Rapid Add leftovers | #919 (draft, grown) | Hint fields stop at 200 characters; the new-shade form's buttons stay on screen sideways; the full-scan message names the button that exists | The two small capture input checks, again left alone |
| Infrastructure workflow | #930 (draft) | Unticking "apply" in "Deploy Infrastructure Prod" and "Dev" now gives a plan-only run (#922); both applied whatever the checkbox said | Neither workflow has been run with the fix |

Checked by the coordinating session:

- Both reports were read in full. The reload loop was reproduced independently: with `dev`'s
  `polishes/page.tsx` the four new browser tests count 57 to 65 address changes in half a second
  after one tap on "Polishes"; with the fix, at most 2. Mocked API, Chromium; not tried on the live
  site, which needs a sign-in.
- At 10:30 UTC all six draft PRs (#918, #919, #921, #930, #938, #939) were mergeable with their
  checks green or still running and none failed. A trial merge onto `dev` in the order #921, #939,
  #919, #938, #918 has no conflict; #930 then conflicts with #918 in one checklist file, where both
  changes are to be kept. No PR was merged between 09:41 and 10:30 UTC; `dev` is at `a2836d00`.

For the owner, replacing the order above:

1. **#939 first, and into the next release.** Until it is live, a tester who taps "Polishes" from
   the wishlist or a search gets a page that never settles and an API that is asked about a hundred
   times a second; reloading or leaving the page stops it. Decide on #925's narrower edit form
   while reading it.
2. #921, then let dev deploy and refresh Orly on dev. Then #919, #938, #918 and #930.
3. The three steps before merging #908, as in pass 4.
4. After the release: the 12 hand checks in the sign-in report, with a throwaway tester account and
   an iPhone, before any invite goes out.

#### After pass 5 (2026-12-26, 18:10 to 21:30 UTC, with the owner)

The owner was back and worked through the drafts with the sessions. Fifteen PRs went into `dev`,
which is now at `17336fc1`, 49 commits ahead of `main`. **The release (#908) is not merged.**

| Merged (UTC) | PR | What it is |
|---|---|---|
| 18:10 | #921 | Catalog repair jobs made safe to apply, and ingestion takes Orly's Breathable polishes again (#910) |
| 18:10 | #918 | The deploy workflow finds the last deployed commit among all runs |
| 18:14 | #939 | The Polishes reload loop (#937) and six other collection page defects |
| 18:15 | #940 | 42 Orly polishes the ingestion gate had skipped |
| 18:16 | #942 | The record of the Flex Consumption trial on dev |
| 18:17 | #941 | The collection-name split gives the same result in any listing order (found by review after #921 merged) |
| 20:56 | #930 | Unticking "apply" gives a plan-only infrastructure run (#922) |
| 21:01 | #919 | Rapid Add: the wishlist message and the undo (#916, #917) and three leftovers |
| 21:01 | #938 | Account screens (#934, #935, #936), and the time limits on deleting the account, loading the profile and saving a name now cover the token renewal too |
| 21:02 | #944 | A list sorted by status is read again after a status change; the shared `Polish` type says which of the user's own fields can be null |
| 21:13 | #947 | A "From the vendor" box by the finishes; the Backfills source field suggests stores |
| 21:14 | #953 | Orly gel no longer gets in as toppers and coats (12 items did) |
| 21:19 | #954 | Holo Taco is read through the shared Shopify connector |
| 21:24 | #955 | Every data source has a stored display name |
| 21:26 | #949 | Admin source lists show brand stores first, under the brand's name, then the other sources |

The coordinating session merged #930, #919, #938 and #944 on the owner's word and read #944's
diff first. The others were merged from the sessions that own them; whether each had the owner's
word there was not checked here. #946 was closed as a duplicate of #930, and #943 as a duplicate
of #941. Issue #945 duplicates #922 and is still open.

Review:

- **Copilot review works on this repository** and takes about four minutes
  (`gh pr edit <n> --add-reviewer @copilot`). It was run on four PRs. #939: two findings, both
  real, fixed in #944 (#939 had merged four minutes before the review landed). #938: one finding,
  real, fixed in the same PR; fixing it showed the same gap on first sign-in and on the name
  screen, reproduced with the real sign-in library and fixed too. #919: approved. #930: no code
  finding.
- Not reviewed by Copilot, and not read by the coordinating session: #940, #941, #947, #949,
  #953, #954, #955, and the two later commits of #938.
- CodeRabbit asks for changes on #908 over three known cases, filed together as #948. None
  changed the catalog as counted that morning; the counts were not repeated.

On dev, outside the repository:

- **Flex Consumption is off.** Two infrastructure runs (18:29 and 18:31 UTC) succeeded and the
  Flex app's address no longer resolves (checked). Reported by the session that did it: the four
  Flex resources are deleted and nothing else, the app's instance limit is back to 3, production
  was not touched. Two unused Flex variables remain in GitHub's `dev` environment.
- Orly was refreshed after #921 and #940 (job #353, 18:36 to 18:52 UTC; reported): 648 of 1,051
  products taken, where 423 were taken that morning; 23 new shades; 228 of 229 colours detected.
  One image failed at Azure OpenAI and the owner set that shade's colour by hand. That run was
  before #953, so it still took the 12 gel items.
- The owner applied "Same-name duplicate shades" on dev: the 8 Orly pairs merged, and a fresh dry
  run finds none left (reported).

Left:

- The release: #908 is open, its checks restart with every merge into `dev`, and the session that
  watched it is archived. The three steps before merging it are as in pass 4. The plan-only run
  is now to be started from `dev`, which has #930; `main` still applies with the box unticked.
  What that plan should show was worked out before this afternoon's merges and was not rechecked.
- #954 is in this release: the first Holo Taco run on production retires the listings the store
  no longer sells (the shades stay) and asks the AI for up to about 400 name colours. Its session
  ran both connectors on the whole shop (the same 397 polishes) and reports fixing one difference
  that could have made duplicates of 227.
- On dev after the deploy of #953: a dry run of "Products a brand store no longer accepts" for
  Orly should list up to 12 gel items. Read the list before Apply.
- A token renewal that hangs: Try again and Continue fail again until the page is reloaded, and a
  hang at app start still shows only Reload. Both need a time limit on the renewal itself, which
  every API call uses. Expected to be rare; suggested for after the beta starts.
- The hidden "untried" filter does not read the list again when a polish is marked tried. Fix it
  before the filter comes back.
- Three suggestions from the archived Dashboard session have no issue: dev deploys restart the
  app twice; the content filter of `rapid-add-reader` is not named in Terraform; the AI batch
  check runs every minute even with no jobs.
- #845 stays held: on the 161 labelled bottles it turns two correct matches into questions and
  prevents no wrong match. Whether #798 came from a real wrong match was not checked.
- Still nobody has done the hand checks: a real Entra account, a real phone, Safari.

#### Release #908 and pass 6 (2026-12-26 21:45 to 2026-12-27 02:15 UTC)

**Release.** #908 (`dev` → `main`, 51 commits) was merged at 21:45 UTC as `76e3f15b`, on the
owner's word, after a plan-only Terraform run from `dev` (2 to add, 5 to change, 0 to destroy, as
expected) and the owner's confirmation that no ingestion job was running on production. Deploy
Prod succeeded, Terraform apply included; the public pages answer. It took #845 with it, which had
been merged into `dev` at 21:29 UTC. Nobody has signed in or scanned a bottle on production since.

**Pass 6.** The owner asked for the next full pass and then widened it: "review and improve the
whole app", "everything security performance ui usability looks and design it should look
awesome", and later "keep this review moving forward without me, no more questions on merging,
order, approval". From that point the coordinating session merged pass 6 PRs into `dev` itself.
Five sessions with separate files, each PR read by a second agent (Copilot's review quota ran out
early in the pass; CodeRabbit was rate limited). Twenty-one PRs are on `dev`, which is at
`96e96be2`; none of it is on `main`.

| Merged (UTC) | PR | What it is |
|---|---|---|
| 21:51, 21:56 | #956, #957 | Orly minis are a bottle size, not a second polish; the brand name Olive Ave Polish |
| 22:37 | #959 | Review of the ten unread merges: the mini merge could keep the mini over the regular bottle (fixed), the three cases of #948, input limits on admin routes |
| 22:40 | #960 | Rapid Add: "Add it as new" could fail for good when digits on the label were taken for a barcode (7 of 64 new-shade cards); Cancel sat where Add belongs; one tap fewer on every new shade |
| 22:43, 23:35 | #962, #966 | Signed-in pages: an edit of a polish that failed to load no longer overwrites it; a manual add finds the catalog's polish; the tone filter 44 s → 1 s; lists compressed. #962 was merged before its review fixes were pushed, which left an overwrite on `dev` for 52 minutes; #966 is the fix |
| 23:04 | #961 | Admin questions asked in the page (the browser pane blocks pop-ups, so Apply did nothing there); dry run is the main button; "In the works" strip and live catalog counts on the landing page |
| 23:35 | #958 | Sign-in: a token renewal that never answers gives up after 20 s and a retry starts fresh; public pages paint without waiting for the sign-in library (3.1 s → 1.0 s, slowed phone profile) |
| 00:14 | #965 | Whole-system review: a database dump can be restored (the long-term backup came back with no shades); one lock per brand when imports create a shade; hidden failures reported; 22 tests that never ran |
| 00:39 | #968 | Rapid Add: one-tap Undo, a scan that returns after a reload or Back, "None of these, add it as new", a pre-filled card where "Not found" was empty |
| 00:40, 00:50, 01:59 | #974, #975, #981 | Catalog: batch files expire; a dry-run job that merges shades left under a second spelling of a brand; nine shops whose products the filter dropped (about 1,150 polishes) |
| 00:50, 01:34, 02:00 | #972, #977, #982 | The new look (below); two tabs adding the same polish make one; edits send only what changed |
| 01:19 | #976 | The web deploys after the API and migrations; actions pinned; alerts for sign-in and photo-reading failures (off on dev); an image the AI cannot read is not paid for twice; a report-only CSP |
| 01:35, 01:35, 01:46 | #978, #979, #980 | The new look on Rapid Add, on the landing, share and admin pages, and on the sign-in and account screens |

**The look.** Approved by the coordinating session on the owner's standing word, from before and
after boards (`pass6-design-direction.md` in the sessions' shared notes): neutral surroundings,
every polish drawn as a painted nail tip with its finish, the Dashboard and the landing page open
with a colour chart of real polishes, a polish page opens in its own colour, one deep purple for
actions. Seen by the coordinating session on the deployed dev site in dark mode at desktop width
only. The mobile app keeps its old colours.

**Checks.**

- The Rapid Add replay of the 161 labelled bottles: 68 matched, 14 asked, 78 refused, 1 unmatched,
  0 wrong, with or without each Rapid Add PR. Without #845 it is the old 70 and 12; #845 was kept
  because a silent wrong add costs about four taps to undo and a question costs one, and #798 is
  closed. #798 came from statistics, not from a wrong match anyone saw.
- 13,884 hostile requests against a local copy found no way for one user to read or change
  another's data (the review session's run, not repeated here).
- An integration check of `dev` at `96e96be2` with #983 and #984 merged in locally: every unit
  suite, 152 API end-to-end and 187 browser tests pass, the replay as above, the five migrations a
  release adds take one second on the full catalog copy, a dump restores with equal row counts.
  Verdict: fit to release. Not covered by anyone: the deployed sites, a real sign-in, a phone,
  Safari, live AI answers.
- Every Deploy Dev run after a merge succeeded, including the first under #976's changed workflow.

**The catalog on dev.** The owner asked for the ingestion runs and backfills to be done for them
("do the ingestion jobs yourself and track them", "yes all on you" in the catalog session). That
session runs every enabled store on dev, one at a time, and applies cleanup jobs whose dry runs
are clean; its ledger (`catalog-fill-ledger.md`, shared notes) holds every run. The 114 Orly mini
merges were applied at 22:54 UTC after #959 was live. Dev had 14,137 active shades and 107 brands
before the runs. Production was not touched.

**Left.**

- Open and ready, to go in at the next pause of the imports: #983 (share pages mark guessed
  colours; the landing chart always paints 150 real polishes) and #984 (a test that failed at
  random). In progress: "cream" and "creme" are two finishes on dev (339 polishes missing from the
  Creme filter), and the wording and layout seams the integration check listed.
- The release to `main` is the owner's. Before it: look at Finish Types on production for the
  same cream / creme pair; the Terraform plan should add three alerts and change one.
- Only the owner can: restrict the GitHub `prod` environment to `main` and `dev` to `dev` (any
  pushed branch can use them today); turn on secret scanning and push protection; decide a daily
  limit on photo reading (300 photos an hour per account, about 21,600 AI calls a day at most);
  try one backup restore; add governing-law and liability clauses to the terms; decide whether
  the 392 old batch input files on dev are deleted (batches work either way); record permission
  for the 34 enabled stores that have none and decide on the 15 that are off.
- Production's catalog is still small, so its landing chart is mostly the built-in polishes until
  the fill runs there.
- `dev-future` (#963, PRs #971 and #973) is another session's branch line for the hidden features
  and is not part of this pass. #973's migration is dated before migrations now on `dev`.
- The hand checks on a real phone and a real Entra account, now 13 steps in `pass6-signin.md`.

**Pass 6, closed (2026-12-27, 09:40 UTC).** Seven more PRs went into `dev` after the table above:
#985 (one migration folds the finish "cream" into "creme": 345 polishes, none left, no doubles),
#983, #984, #986 and #987 (the seams the integration check listed: the side menu stays in view on
a computer, no share text on an empty wishlist, "Add to collection" as the one wording, Rapid
Add's pick rows say "Same color as your photo" in words) and #988 (this record). `dev` is at
`0ecb1e55` plus this note, 27 commits ahead of `main`.

- The integration check was repeated on `0ecb1e55`, the deployed commit: 4,996 API, 1,267 web,
  336 shared, 275 mobile and 165 tooling unit tests, 153 API end-to-end and 190 browser tests
  pass; the replay is 68 matched, 14 asked, 78 refused, 1 unmatched, 0 wrong, also on a catalog
  copy with #985 applied; the six migrations between production and this commit take 0.4 s on the
  full catalog copy. Verdict: fit to release, nothing to fix first. The label-reading prompt lists
  the finishes and so no longer contains "cream"; no live AI call was made to confirm that it
  makes no difference.
- The catalog fill on dev finished at 09:38 UTC (ledger, "Final result (27 December)"): 14,137 →
  14,989 active entries, 107 → 104 brands after 85 split-brand merges, 1,170 polishes added
  (1,138 from the nine shops of #981), 1,321 colours found, 293 double entries merged. No colour
  at all: 107 → 82. No finish: 2,358 → 2,595, because most new Glam Polish shades state none.
  Not read: Beyond Polish, Kathleen & Co and Penelope Luz (their shops answer 401), KBShimmer
  (blocked), and the old Potion Polish Shopify source. Not applied: the product category job (34
  rows, all or nothing, a few unconfirmed) and the deletion of 392 old batch files. Production was
  not touched.
- For the owner, unchanged from the list above, minus the look at Finish Types on production
  (#985 handles either case): the release to `main` after reading the Terraform plan, the
  13-step hand check on a phone, the GitHub environment and secret-scanning settings, and
  production's catalog fill.

#### Release #1035 (2026-12-27, 20:00 to 20:40 UTC, on the owner's word)

- The owner asked for the release. A plan-only Terraform run against production from `dev`
  (`b47bf8c5`) showed 3 to add (the photo-reading, sign-in and timer alerts), 4 to change (the 5xx
  alert, a missing `FUNCTIONS_EXTENSION_VERSION` setting, and two provider differences on the
  label deployment and the Static Web App) and 0 to destroy. #1035 was merged into `main` with a
  merge commit (`eb38abfb`); Deploy Prod succeeded, the Terraform apply included. The landing
  page, privacy page, Rapid Add and `GET /api/catalog/stats` answer 200 on www. Nobody has signed
  in or scanned on production since. #985's fold of "cream" into "creme" has run there and cannot
  be undone.
- #1034 (a finish read from the photo is shown, marked as a guess, where a shop states none) was
  merged into `dev` after the release and is not in it. Its mobile screens were typechecked, not
  opened on a phone.
- On dev, by the owner's answers in the catalog session: the 34 product category changes were
  applied, the 392 old batch files deleted, #1033 posted (imports started right after a deploy
  stall for about ten minutes); LOUD Limited and Loud Lacquer are different brands, O&J is
  Olive & June.
- Production's catalog fill began the same evening in the catalog session, on the owner's yes
  there: 18 stores turned off and 10 marked "no permission needed" so that production's store
  settings match dev's, none turned on, then one trial store (Lemming Lacquer) before the other
  60 sources. Its progress is in the catalog ledger, not here. Nothing is merged into `main`
  while it runs.
- Still the owner's: the 13-step hand check on a phone with a throwaway account before any
  invite, a scan of two or three bottles, the GitHub settings (the `prod` environment restricted
  to `main`, secret scanning and push protection), and the governing-law and liability wording
  of the terms. Proposed, not built: a daily cap of 1,000 photo readings per account beside the
  300 an hour.

#### Releases #1123 to #1195 (2026-12-29 to 2026-12-31, on the owner's word each time)

Seven releases to production, each asked for by the owner and each followed by a Deploy Prod run
that succeeded. Merge times are UTC.

| Release | Merged | What production got |
|---|---|---|
| #1123 | 12-29 02:13 | Everything on `dev` up to #1116: OPI names without HTML codes (#1094), the finish guess (#1034), the "O&J" alias (#1116), 15 more stores (none imports by itself), the admin Settings tab (#1093), bulk source actions (#1050), sortable job runs (#1055), accounts created only on request (#1087), archive Undo (#1086), site email switched off (#1106), storage connection as a Key Vault reference (#1084). 20 migrations. |
| #1139 | 12-29 05:41 | Colors from plain product photos (#1128), the re-measure job (#1129, #1138), the first email key no longer breaks the refresh step (#1125). |
| #1135 | 12-29 16:20 | What #1139 left behind: the privacy page and email consent (#1137). |
| #1169 | 12-30 01:16 | Colors read by `gpt-5.4-mini` instead of `gpt-4o-mini` (#1164), garbled store names corrected (#1161). `HEX_DETECTION_SNAP_ENABLED=false` on production. |
| #1182 | 12-30 04:00 | Gel-only DND and Kiara Sky products kept out (#1172), admin copy of polishes and colors between the two sites (#1178), CI fixes (#1173, #1174). One migration. Squash-merged, which split the history of `main` and `dev`. |
| #1185 | 12-31 07:58 | OPI colors measured from the smear of polish behind the bottle, F.U.N Lacquer gels and powders kept out (#1184). Cut from `main` with a cherry-pick because of the squash. The import test's date that had passed was fixed here and on `dev` (#1186). |
| #1195 | 12-31 14:38 | The beta invite list (#1180, #1183) and measured OPI colors kept out of the re-measure backfill (#1187). `dev` joined with `main`, merged with a merge commit, so the two share history again and the next release can be a plain `dev` → `main` pull request. |

- **#1195 on production:** the Terraform apply changed 4 resources and destroyed none: the new
  setting `OPEN_SIGN_UP_ENABLED=false` on the Function App, and three attribute-only differences
  (the two color deployments, the Static Web App). Migration `20261230040000000_beta-invitations`
  ran. Existing accounts need no invitation; a sign-in without an account is refused until its
  address is invited. The coordinating session did not sign in to production or open the Invites
  tab after the deploy.
- **Invites, tested by the owner on dev only** (2026-12-31, before #1183 was deployed): an invited
  address got the email, joined and signed in again; an address that was not invited was refused.
  Left for the owner on production, in this order: turn sign-up on in the tenant (`signupsignin`,
  sign-in method stays "Email with password"), turn site email on, test one address that is not
  invited and one that is, then paste the real list on Admin → Invites.
- **Catalog, as the catalog session reported it** (its ledger has the detail; not re-counted
  here): production's colors were all read again with `gpt-5.4-mini` (11,100 scanned), the 538
  OPI colors were measured from the smear, 19 more stores were turned on with no permission
  recorded, 89 F.U.N gel products and loose powders were hidden on both sites on the owner's yes,
  and 1,246 of the 1,248 listings only dev had were copied to production. Production is the
  ground truth for colors (owner decision, 2026-12-29): its colors are copied back to dev by a
  file the owner carries between the two admin pages.
- **Do not turn `HEX_DETECTION_SNAP_ENABLED` on in production without the owner.** #1187 is live
  there, so the backfill no longer touches the measured OPI colors, but the switch itself is the
  owner's decision.
- **`dev-future`** is another session's line of work and is not in any of these releases. Its
  join into `dev` (#1192) re-stamped its 15 migrations to sort after
  `20261230040000000_beta-invitations`: a new migration on `dev` before that join means the
  re-stamp has to be repeated, so tell the owner and that session first.
- **Still the owner's, unchanged:** the 13-step hand check on a phone, a scan of two or three
  bottles, the GitHub settings (the `prod` environment restricted to `main`, secret scanning and
  push protection), and the governing-law and liability wording of the terms. Still proposed,
  not built: the daily cap of 1,000 photo readings per account.
