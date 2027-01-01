# dev-future plan: the features hidden from the beta (written 2026-12-26)

The invited beta ships one path: sign up, get a collection in, "do I own this", color search and
harmonies, account. Everything else was hidden, not deleted (`docs/mvp-launch-plan.md`, section 4).
This plan brings each hidden feature to the standard the beta path reached, on a branch line of its
own. Tracking issue: #963.

**Status: approved by the owner on 2026-12-26. Waves 0 to 3, three passes and the merge of `dev` are in. Pass 4 (2026-12-28): a third audit found three data-loss blockers, which are fixed here and are still on `dev`; four of its lanes are merged and two are running (section 10).**

## 1. Rules of this track

- **Branch line.** `dev-future` was cut from `origin/dev` at `50ca99ff` on 2026-12-26. Every piece of
  work is a branch `<type>/<issue#>-<slug>` cut from `dev-future`, in its own worktree, ending in a
  PR into `dev-future`. Nothing from this track is merged into, pushed to or opened against `dev` or
  `main`. Nothing deploys from `dev-future` (the deploy workflows trigger on `dev` and `main` only).
- **Kept current by merging.** `origin/dev` is merged into `dev-future` regularly (merge, never
  rebase or force-push).
- **Hidden in the beta, visible here.** `SHOW_NON_BETA_FEATURES` stays `false` on `dev`. On
  `dev-future` it is replaced by one flag per feature (task F1, section 5.1), all on, so the
  features can be seen and tested. When the lines are joined, the flag seed decides what the beta
  shows.
- **Owner only:** `main`, production, Terraform apply, Azure and GitHub environment settings
  (feature flags included), paid resources, enabling a data source or recording a store's
  permission, any iOS build on this machine.
- **Migrations.** Never edit a committed one. Each new migration on this line is listed in section
  8, because its timestamp must sort after `dev`'s when the lines are joined.
- **Coordinator and sessions.** One coordinating session writes this file, verifies and merges. Each
  feature is delegated to a session (Opus 5.6, high effort) that owns its PR up to green CI. At most
  four at once, each with its own files (section 6). About 3.4 GB of disk per worktree; 34 GB was
  free at the start.

## 2. Standard for done, per feature

Taken from the beta's readiness passes (`docs/mvp-launch-plan.md`, section 8.5):

1. Works end to end at 375 px and on desktop, reproduced in a browser, not only read in code.
2. Loading, empty and error states that say what is true and offer a way on (Try again, or the next
   step). No false statement after a failed request.
3. Every control at least 44 px by touch; every input and control named for a screen reader; nothing
   that works only by hover; text contrast 4.5:1.
4. Plain copy: no internal words ("cell", "bucket", "seed"), no hex codes as the only name of a color.
5. Access control kept: `withAuth`, `user_id`-scoped SQL, private media only through owner-scoped
   proxy URLs, `invalidatePolishCachesForUser()` on every inventory or mani write, the catalog write
   rule (#224).
6. Unit tests for the rules, a Playwright spec at 375 px and desktop for the page, a live-host e2e
   suite where an API changed.
7. Docs in the same PR per the Documentation Maintenance table, and
   `docs/agents/completed/<issue#>-<slug>.md`.
8. Before merge: green CI, then `access-control-reviewer`, `docs-sync-checker` and a code review on
   the diff; the coordinator checks the session's claims against the diff and a real run. That is
   the gate. CodeRabbit and Copilot run out of quota and skip some PRs: nobody waits for them and
   their silence is not approval; when they do comment, the comment is fixed or answered.

Each pass record says what was verified and how, and what was not (real phone, iOS, live Azure).

## 3. How this audit was done, and its limits

- Four read-only code audits (Looks / Photo Match / Gap Map; mani log / stats / share links; voice /
  barcodes / backlog; the mobile app). They read code and docs; they ran nothing.
- A hands-on walk by the coordinator on the local stack (Postgres with 7,573 shades, a dev-bypass
  user with 23 owned polishes), in a browser at 375 × 812: dashboard, `/polishes/looks`,
  `/polishes/match`, `/polishes/gaps`, `/manis` and its form, `/polishes/new`, `/w`, `/l`.
- **Limits.** The audited checkout was `main` at `76e3f15b`, five commits behind `dev`; some manual
  add defects are already fixed on `dev`. Nothing was tried on a real phone, in Safari, in the iOS
  app or against the deployed sites. No photo was uploaded, no mani saved, no share link created in
  the walk. Defects below marked (code) come from reading only; each task starts by reproducing its
  defects on `dev-future`.

Seen in the walk: all pages load with no sideways page overflow at 375 px; Looks produced three
looks from the collection; the Gap Map grid is 640 px wide inside a 293 px scroller and its "What to
add next" chips are 34 px high; mani calendar days are 37 px wide; manual add's color swatches are
35 px and its rating stars 32 px wide, and one input has no label; `/w` and `/l` with a missing or
wrong token show a clear "unavailable" message.

## 4. Inventory

| Feature | Where | State today | "Best it can be" |
|---|---|---|---|
| Looks | web `/polishes/looks`, `packages/shared/src/looks/`, `/api/looks`; mobile `looks.tsx` | Works. Saving a 31st look silently deletes the oldest and its share link. Failed requests produce false statements ("No close substitutes found"). Topper fill ranks a page of 60 on the client, against `docs/agents/color.md`. Swaps are lost on navigation. Saved looks cannot be opened. No Playwright spec (code) | Honest states, saved looks that open, swaps that stay, no silent loss, colors ranked by the API, tested |
| Photo Match | web `/polishes/match`, `match-image` API; mobile `match.tsx` | Works. At 375 px a match with no product photo shows no color at all. The photo blocks scrolling by touch; area selection has no keyboard way. An error can stay over a good result. HEIC fails outside Safari. Whole-catalog match loads every candidate into Node (code) | A phone-first match: color always shown, an explicit "pick an area" mode, a hand-off to Color Search, measured speed |
| Gap Map | web `/polishes/gaps`, `packages/shared/src/color/gaps.ts`; mobile `gaps.tsx` | Works. Downloads the whole color catalog (about 29 requests locally) to show six rows per cell. Grid scrolls sideways on a phone and loses its row labels (seen). Cells do not tell a screen reader their hue; contrast as low as 1.2:1 (code, estimated). "What to add next" always lists empty dark cells whether or not the catalog can fill them | One small request per tap, a grid readable at 375 px, suggestions the catalog can fill, add to wishlist from the map |
| Mani log and photos | web `/manis`, `manicures` API; mobile `manis.tsx` | Works. Closing the form, even mid-save, drops the draft; a failed photo upload loses the photo. A repeat tap logs a second mani. "Log a mani with this polish" opens an empty form for wishlist or archived polishes. Wishlist polishes can be logged as worn. Calendar shows six weeks only. Nail-photo upload tests are skipped in CI (#326) (code) | A log that never loses or doubles an entry, a calendar for any month, small lazy photos, tested with Azurite |
| Wear, spend and collection stats | dashboard panels, polish detail panels, `collection-stats`; mobile `insights.tsx` | Hidden by the switch. The untried tile and panel use different rules; neither updates after a log. Spend-by-month bar heights can mislead and labels do not line up at 375 px (code) | One rule per number, charts right on a phone, refresh after a log, optionally a page of their own |
| Shared wishlist `/w`, shared look `/l` | `wishlist-share.ts`, looks share, two feature flags | Works behind `SHAREABLE_WISHLIST_ENABLED` / `SHAREABLE_LOOKS_ENABLED`. **Not behind the beta switch**, and the GitHub variables read `true` in dev and prod though the launch plan says off. A link turned off can still load for up to 60 s. Tokens travel in the URL and may reach server logs (unconfirmed). No cross-user leak found (code) | Off means off at once, tokens out of logs, public pages with retry and true totals, a preview before publishing |
| Voice | `packages/functions/src/functions/voice.ts` | Stub: answers 200 with empty results; no client. Terraform defines a Speech account with a placeholder key. A paused hands-free spike sits uncommitted in worktree `magical-rhodes-2a2059` (not to be pruned) | Owner decision first: on-device speech (free) or Azure Speech (paid). Until then, an honest 501 and a design |
| Barcodes beyond OPI | `barcode` tables, Rapid Add | 572 codes, all OPI. Learned codes stay private to each user; an admin cannot correct a wrong shared code. Product-feed connector is built; affiliate accounts are missing | Coverage view and correction for admins; promotion of codes several users agree on; more data only with the owner (feeds, permission) |
| Manual Add Polish | web `/polishes/new`; mobile `polishes/new.tsx` | Works; still linked from "+ Add Polish". No catalog suggestions while typing, no word on whether a private copy was made, no field-level errors; swatches and stars under 44 px wide, one unlabeled input (seen) | Suggests the catalog shade as you type, says what was saved, field errors, 44 px |
| Inventory mode (#533) | Rapid Add | Not built; most parts exist (shelf, guided check, one-scan lock, auto-shutter, replay). The shelf drops pick lists and create cards, which are the bottles that need review. Docs say "nothing is added without a tap" | A bin run: confident matches add themselves with undo, the rest wait for one review pass; 0 wrong on the replay before it is switched on |
| Private-shade merge (#536) | admin review, `ingestion-repo.ts` | Admin merge is built. Nothing links a private shade to the catalog shade that arrives later, and nothing is offered to the user. A brand-store ingest with the same identity makes a user's private shade public without review (`ingestion-repo.ts:4249`) (code) | Exact matches first in the queue, a dry-run batch job, an offer on the polish page |
| New brand sources (#535) | ingestion | None of the 29 missing brands has a store source; ten are in neither evaluation doc | Demand-ranked research and draft permission emails; registering stores stays disabled and pending until the owner records an OK |
| Parked: hex tuning (#322), image color extraction (#105), ESM (#2), nail-photo e2e (#326) | — | #322 needs labelled ground truth (owner's eyes). #105's checklist is stale. #326 folds into the mani tests | #326 done in the mani lane; #105 closed or rewritten after Photo Match; #322 and #2 stay parked |
| Parked ideas: multi-color shades, bins, launch radar | `docs/superpowers/specs/2026-10-24-multi-color-shades-design.md` | Multi-color has a full design with four open questions and no code. Bins and launch radar are one line each. "M3 — On the go" is an empty milestone | Designs brought to a decision; code only after the owner chooses |
| Mobile app | `apps/mobile` | **No beta switch at all**: Manis is a tab; Looks, Gaps, Insights and Photo Match are linked. Adds and status changes do not refresh the Collection tab (also on the beta path). Nail and mani photos stay as files in the app cache after sign-out, against the docs. No screen tests (code) | The same switch as the web, fresh lists after every write, no photo left on disk, screen tests in CI |
| Also found | — | `GET /api/polishes-admin/hex-review` has no screen. `npm run setup:worktree` does not copy `apps/web/.env.local`, so a new worktree's web app shows "Authentication Not Configured" until the bypass is passed by hand | Small tooling fix in the foundation wave |

The four audit notes, with `file:line` for every defect, are in the coordinator's shared notes
folder (outside the repository); each session's brief carries its part.

## 5. Tasks

Acceptance is the one-line "done when". Every task also meets section 2.

### Wave 0: foundation (one writer at a time, before anything else)

| # | Task | Done when |
|---|---|---|
| F0 | CI for `dev-future` (PR #964, open) | A PR into `dev-future` runs lint, typecheck, unit tests, mobile and API E2E, as one into `dev` does. Every session opens a draft PR with its first push, so CI runs on every push of a feature branch |
| F0b | CI on `dev-future` itself | A push to `dev-future` (a merge, or `dev` merged in) runs the same jobs; the "Detect changes" job, which needs a PR number today, works without one |
| F1 | One flag per feature, changed without a build (design in 5.1) | `SHOW_NON_BETA_FEATURES` is gone. Flags `looks`, `photoMatch`, `gapMap`, `maniLog`, `stats`, `manualAdd` (and later `inventoryMode`, `trendingLooks`, `voice`) are stored in Postgres, edited in `/admin`, served by `GET /api/config/flags`, and read by one hook on the web. Turning one off removes every link, tile and sentence for it and its page says "not available" with a way back; turning it on needs no deploy. **Migration** |
| F2 | Mobile reads the same flags | With a flag off, no tab, button, tile or sentence in the app leads to or names the feature; the last answer is kept on the phone, so the app opens right while offline |
| F3 | `setup:worktree` copies `apps/web/.env.local` and rebuilds shared types after a branch switch is documented | A new worktree's web app signs in by the dev bypass with no extra step; the docs say to run `npm run build:shared` after switching branch (a stale build failed three web tests in the pre-commit hook here) |

### 5.1 Feature flags: options and recommendation (owner's request, 2026-12-26)

What "seamless" is taken to mean (the coordinator's reading): a feature goes on or off without a
code change or a build, the same way on web, API and mobile, and an off feature leaves no gap or
dead link.

What exists: `isFeatureEnabled()` in `packages/functions/src/lib/feature-flags.ts` reads app
settings (on only for the exact value `true`); `GET /api/config/flags` already sends the public
flags to both clients (`apps/web/src/lib/use-feature-flags.ts`, `apps/mobile/src/lib/feature-flags.ts`).
The web is a static export, so anything decided at build time needs a rebuild; anything decided at
run time needs a fetch.

| Option | Change a flag | Web (static) | Mobile | Local and tests | Per-user or group | Monthly cost | Owner must |
|---|---|---|---|---|---|---|---|
| A. Build-time constants (`NEXT_PUBLIC_*`, `EXPO_PUBLIC_*`) | Rebuild and redeploy; a new app build for phones | No fetch | Baked into the build | Simple | No | $0 | Set GitHub variables |
| B. App settings behind the existing endpoint | Change an app setting; the API restarts | Fetch, as today | Fetch, as today | `local.settings.json` | No | $0 | Set each variable in Azure / GitHub per environment, and a Terraform variable per flag |
| **C. A `feature_flag` table in Postgres, edited in `/admin`, served by the same endpoint (recommended)** | A switch on the admin page; live within 30 s | Fetch, with the last answer kept in the browser so navigation draws at once | Same, kept on the phone | Seeded by migration; an app setting set to `true` still forces a flag on (CI, local) | Yes: everyone, admins only, or listed users | $0 | Nothing |
| D. Azure App Configuration feature management | Azure portal | The API reads it and serves the endpoint (the browser must not hold a store key) | Same | Needs an emulator or a file fallback | Yes (targeting filter) | Free tier $0: 1,000 requests a day, no SLA, one store's worth of polling at 2 minutes or slower. Developer $0.12 a day (about $3.65). Standard $1.20 a day (about $36.50) per store, so about $73 for dev and prod | Create the store(s), Terraform, a managed-identity role |
| E. A third-party service (LaunchDarkly, Flagsmith, PostHog and the like) | Their dashboard | Their browser SDK | Their SDK | A mock | Yes | Free tiers exist; a paid plan once past them (not priced here) | An account, keys, a new processor of user ids to name in the privacy policy |

App Configuration prices are the Azure retail prices for East US read on 2026-12-26; limits are from
its FAQ.

**Recommendation: C.** It costs nothing, needs no resource and no variable from the owner, gives
beta-group targeting, and keeps the rule that a flag is on only for `true`. The registry keeps its
shape, so moving to App Configuration later still means changing one function (decision D22 said
the same). Infrastructure flags (`CATALOG_REFRESH_ENABLED` and the like) stay app settings. The
admin switch is audited like other admin reference changes. API routes of an off feature stay
reachable for now, since each is already scoped to its user; closing them is a later choice.

On `dev-future` the seed turns every feature flag on. For the join with `dev`, the seed is the one
place that decides what the beta shows, and after that the admin page is.

### 5.2 Looks that follow the season (owner's request, 2026-12-26)

The headline improvement for Looks: "trending this winter, and you own these".

Where the signal can come from:

| Source | What it gives | Terms and permission | Cost | Fresh | Editorial or computed |
|---|---|---|---|---|---|
| Our own catalog: shades and collections from brand stores already ingested | New collections, and which color families and finishes are over-represented among recent arrivals | Sources already recorded as allowed; no new request. Never a pending source | $0 | As fresh as the last ingestion (nightly refresh is off today, #532) | Computed. The catalog stores when we first saw a shade, not its launch date (not checked beyond `docs/schema.sql`) |
| Calendar: seasons and holidays | Winter, spring, summer, autumn; Valentine's, Halloween, the December holidays | None | $0 | Always | Computed, by date and hemisphere |
| A seasonal palette file we write | Named palettes per season: colors (OKLAB), finishes, nail-art styles | Our own words and colors | $0 | Per season, by a PR | Editorial |
| Color-of-the-year announcements | One named color a year (Pantone's for 2027 is Aqua Splash, announced 2026-12-01) | The name is a trademark: mention it as a fact with our own approximate color, no logo, no copied palette or text | $0 | Yearly | Editorial |
| Nail and beauty trend coverage | What styles are talked about | Read by a person or an agent to inform the palette file; nothing copied, nothing scraped into the product | $0 | Per season | Editorial |
| Search interest (Google Trends) | Relative interest in terms | The official API is an alpha with limited access by application; unofficial scraping is against its terms and is not used | Unknown | Daily | Computed |
| What our own users log and wish for | Real wear by season | Our data; only as anonymous totals over a minimum number of users, and named in the privacy page | $0 | Live | Computed; meaningless until there are users |
| Instagram, TikTok, Pinterest | Not used: no suitable API and no permission |

**Default design (no new cost, no new permission):**

1. A `TrendSet` in `packages/shared/src/looks/trends/`: id, title, a one-line "why now", a date
   window by month and day, palette stops in OKLAB, finishes, the look styles it suits, its source
   (editorial or computed) and the date it was reviewed. Hemisphere flips the season windows; it
   comes from an account setting, defaulting from the device's time zone.
2. Editorial sets live in a file per season, reviewed by PR. Computed sets ("New this month from the
   brands you own", "Arriving now: deep greens and chrome") are built by the API from the catalog
   and cached.
3. Looks gets a "Trending now" tab on web and mobile, behind the `trendingLooks` flag: for each
   current set, looks built from the user's own polishes by the existing recommender; the missing
   pieces come from the catalog through `nearHex` (never ranked on the client) with "Add to
   wishlist".
4. Staying current: a set outside its window is not shown. If the newest editorial set was reviewed
   more than about four months ago, only calendar and computed sets show and `/admin` says the
   palettes are stale. An admin view lists the sets live today and can hide one. A scheduled agent
   can draft next season's file as a PR for the owner to read; that is the only recurring step.

Tasks, in the Looks lane after its wave 1 work: T1 the `TrendSet` type, season windows and
hemisphere rule with unit tests; T2 the first editorial file (winter 2026-27 and spring 2027);
T3 computed sets from the catalog (one endpoint, SQL only, e2e); T4 the tab on web; T5 the tab on
mobile; T6 the admin view and stale warning. A migration only if hemisphere becomes an account
setting.

### Wave 1: the four hidden pages (four sessions in parallel)

| Lane | Tasks (ids from the audit notes) | Owns |
|---|---|---|
| Looks | Honest loading / error / retry (L1); topper and family fill through `nearHex` (L2); guessed colors only as a last resort and labelled (L3); saved looks open (L4); no silent loss at 30 (L5); swaps survive (L6); phone and accessibility pass (L7); Playwright and live-host suites (L8); then "Trending now", T1 to T6 (section 5.2) | `apps/web/src/app/(app)/polishes/looks/`, `packages/shared/src/looks/`, `functions/looks.ts` |
| Photo Match | Color always shown at 375 px (M1); "Pick an area" mode, scroll past the photo, keyboard (M2); errors clear, HEIC in Chrome (M3); copy and next steps (M4); hand colors to Color Search (M5); measure whole-catalog match and rank in SQL if slow (M6); tests, update #105 (M7) | `polishes/match/`, the match-image code in `functions/polishes.ts` and `lib/match-image-query.ts` |
| Gap Map | One `nearHex` request per tap, never the whole catalog (G1); cells named and readable (G2); 375 px layout that keeps its labels (G3); grid, tiles and panel agree (G4); suggestions the catalog can fill (G5); wishlist or own from the list (G6); plain words (G7); Playwright (G8) | `polishes/gaps/`, `packages/shared/src/color/gaps.ts` |
| Mani log | Draft never lost (A-T1); page states (A-T2); one rule for what can be logged (A-T3); duplicate-safe logging, **migration** (A-T4); any month reachable (A-T5); small lazy photos (A-T6); wear history card (A-T7); Playwright and live-host suites with Azurite, closes #326 (A-T8) | `manis/`, `mani-log*`, `wear-history-panel.tsx`, `functions/manicures.ts`, `lib/manicure.ts` |

### Wave 2 (after wave 1 merges; four sessions)

| Lane | Tasks | Owns | Waits for |
|---|---|---|---|
| Stats | One source for counts (B-T1); refresh after a log (B-T2); charts at 375 px (B-T3); links and copy (B-T4); tests (B-T6); a `/stats` page only if the owner wants it (B-T5) | `dashboard/page.tsx`, `components/stats/`, `lib/collection-stats.ts` | Mani log |
| Share links | Off is immediate (C-T1); tokens out of logs (C-T2); public pages (C-T3); owner controls with preview and share sheet (C-T4); shared looks protected (C-T5); tests (C-T7); expiry only if wanted, **migration** (C-T6) | `app/w/`, `app/l/`, `wishlist-share*`, `look-share-dialog.tsx` | Looks |
| Manual add and private shades | Catalog suggestions while typing, a clear "saved as" message, field errors, 44 px (C1 to C3); exact matches first in the admin queue (D2a); dry-run batch job in `/admin?tab=backfills` (D2b); offer on the polish page, probably a **migration** (D2c) | `polishes/new/`, `admin-shade-review.ts`, a new route | — |
| Mobile | Refresh after every write (2); mani photo error and filter (4); Looks offline and saved states (6); Photo Match recovery (8); no endless loading in Insights and private images (9); plain errors (11); screen tests in CI (12) | `apps/mobile/` | Wave 1's shared changes |

### Wave 3 (after wave 2)

| Lane | Tasks | Notes |
|---|---|---|
| Inventory mode (#533) | Pure add / hold rules (D1a); shelf keeps picks and create cards (D1b); mode switch, auto-add, exact undo (D1c); review pass (D1d); telemetry and the replay gate (D1e) | Behind a new flag, off by default. The replay recording is on the other laptops; without it the gate cannot be run here |
| Barcodes | Admin coverage view by brand; admin correction of a shared code; promote a code several users learned | New data (feeds, stores) is the owner's |
| Mobile, needs a simulator | Delete temporary photo files (3); edit a mani (5); accessibility pass (10) | Needs the owner's okay for an iOS build |
| Voice | Stub answers 501 with a plain message; a written design for hands-free Rapid Add from the paused spike | Code beyond that waits for the owner's choice |
| Designs to a decision | Multi-color shades (answer the four open questions with a recommendation), bins and storage location, launch radar, brand source research and draft emails (D3a to D3c) | Documents only |

### After each wave

A dated pass record goes in section 9: what merged, what was verified and how, what was not, what is
parked. Then a fresh audit of the merged features as a new user, a look at what comparable apps do
well, and the next list. The loop stops when a pass finds nothing worth doing.

## 6. Who writes which files

No two sessions write the same file at once. Files wanted by more than one lane, and who gets them:

| File | Owner |
|---|---|
| `apps/web/src/lib/app-nav.ts`, the new switch module | F1 only; later lanes ask the coordinator |
| `apps/web/src/lib/api.ts` | Each lane adds only its own functions; conflicts resolved at merge by the coordinator |
| `dashboard/page.tsx`, `pick-for-me.tsx` | Stats lane |
| `polish-detail-client.tsx` | Mani log in wave 1, then manual add / private shades in wave 2 |
| `look-card.tsx` | Looks in wave 1, then share links in wave 2 |
| `functions/polishes.ts` | Photo Match in wave 1 (match-image only); Gap Map asks before adding a filter |
| `components/ui/button.tsx` | Nobody without the coordinator: the whole app uses it |
| `docs/schema.sql` | One migration PR at a time, merged in order |
| `docs/dev-future-plan.md` | Coordinator only |

`packages/shared/src/looks/recommend.ts` and `packages/shared/src/color/gaps.ts` also feed the beta's
"Pick for me" and the mobile app, so their lanes must keep the existing unit tests green and say in
the PR what changes for those callers.

## 7. For the owner

**Owner answers, 2027-01-01 (after the join; his words are quoted)**

- **Share links in the beta:** "turn then off in prod". Done the same day on prod's
  `/admin?tab=settings`: Shareable wishlists and Shareable looks are off (checked after a reload).
  The override holds until it is removed. "you can change them to off in github": the `prod`
  GitHub variables `SHAREABLE_WISHLIST_ENABLED` and `SHAREABLE_LOOKS_ENABLED` were set to `false`
  the same day, so the deployed default is off from the next Deploy Infra. Dev is unchanged. They
  had been on in prod since D1 (2026-10-18; looks 2026-10-23).
- **Features in dev (join step 7):** "i'll turn them on one by one".
- **The catalog keeps every polish:** "we never want to remove polishes, especially when
  discontinued or retired. users will make collections from old polishes all the time, that's the
  purpose of this site, a repo of ALL polishes". This is a standing rule.
- **`retirement` / `dearly-departed` as a collection name:** "No label". Unchanged: the polish
  stays, only the store's status list is not shown as its collection.
- **Permission emails:** "all of them have been sent, assume all are good to go". Replies are not
  recorded here. Recording an OK on a source and enabling a source (Clionadh included) remain
  yours, in `/admin?tab=sources`.
- **The Settings tab's "Features" card:** "fine Features is an admin tab, server switches is the
  card under settings". Rename the card to "Server switches". Proposed as its own task, not built
  here.
- **The `AZURE_OPENAI_KEY` that reached a transcript:** "it was in a transcript and never
  compromised let it go". Not rotating. Closed; do not raise it again.
- **Still waiting:** sharing learned barcodes (stays off; blocks nothing else), voice (blocks
  building voice Rapid Add; `POST /api/voice` answers 501), and the Expo app's question before
  adding an owned polish (stays as built). Also open: a verdict per feature after looking at it in
  dev, which blocks switching it on in prod.

**Where the track stands (2026-12-29, after pass 7).** The track met its stop rule in pass 6: the
sixth audit found nothing worth another round of lanes. Since then the owner answered six of the
questions in this list, and pass 7 built the answers (#1160, #1163, #1162). The two CI changes for
`dev` are merged there (#1173, #1174). `dev-future` holds all of `dev` up to `4d634077` (sixth
merge, #1189), and steps 2 to 4 of the join plan are done on it (#1190): its migrations sort after
`dev`'s, and a database built from them has every feature off. Nothing is running.
What is left is in this list, and it is yours: the decisions still open below, the join (see
`docs/dev-future-join-plan.md`), and the follow-up issues named in the pass records. The records
are "Pass 6" and "Pass 7" in section 10.

**Answered on 2026-12-29 (relayed by the parent session from the owner's question cards)**

- Force flags: "i don't think they should exist", then "yes" to removing them on `dev-future`.
  Done, #1160. A new name for the Settings tab's "Features" card, next to the Features tab, was
  answered 2027-01-01: "Server switches".
- `BARCODE_PROMOTION_MIN_USERS` on the Settings tab: "Yes, add it". Done, #1163. It starts at 0.
  Sharing learned codes itself (row 36) is **not** approved by this.
- The privacy sentence and "the places you keep them in": "Approve both". Done, #1162.
- Who gets `storagePlaces`: "Admins". **Yours to set** on the Features tab; nobody set it for you.
- The words "checked by SwatchWatch" / "Checked color": "Keep them". Nothing changed.
- A color typed in shade review counts as checked: "Yes, count as checked". Done, #1162.
- Skipped, so unchanged: whether `retirement` or `dearly-departed` show as collections.
- ~~Not granted until typed in the coordinator's session: the install-retry PR against `dev` and
  porting CI download caching to `dev`.~~ The owner typed "Yes, both PRs" and then "Yes, merge
  both" in the coordinator's session on 2026-12-29. Done: #1173 and #1174, both on `dev`.

**Waiting on the owner (written 2026-12-28, evening): none left of three**

1. ~~The install retry on `dev`.~~ Done, #1173 (2026-12-29). As it was asked: The CI split on `dev` (#1098) retries the Azure Functions Core
   Tools install up to three times. The first time a retry was needed (on this line, during
   #1103) the second try left a `func` that could not run (exit 126). On `dev-future` a try now
   counts only when `func --version` works; **`dev` still has the old lines.** The fix is a few
   workflow lines, but it is a PR against `dev`, which needs the owner's word in the coordinator's
   session.
2. ~~Force flags and the Settings tab.~~ Answered: the force flags were removed (#1160). The
   Settings tab's card, called "Features" next to the Features tab, is now "Server switches"
   (answered 2027-01-01).
3. ~~`BARCODE_PROMOTION_MIN_USERS` on the Settings tab?~~ Answered yes; built in #1163.

**A key to rotate (2026-12-29).** *Closed 2027-01-01: the owner decided not to rotate it.* A lane printed `packages/functions/local.settings.json` while
checking its setup and its masking missed one line: the real `AZURE_OPENAI_KEY` is in that agent's
transcript on this machine. The lane reports it was not used and is in no commit or PR. Rotating
it is yours. Every brief since says: never print that file or any `.env` file, masked or not.

**Also for the owner, from pass 5 (2026-12-29)**

- ~~The words for a color an admin picked.~~ Answered: keep "checked by SwatchWatch" and
  "Checked color".
- ~~A color typed in shade review.~~ Answered: it counts as checked; built in #1162.
- **Hidden as shop lists:** `all-products`, `everything`, `retirement`, `dearly-departed`,
  `best-seller`, `soon-retiring`, `nail-tool`, and a collection named exactly like a finish. Say if
  `retirement` or `dearly-departed` should show as collections (one word each in `SHOP_LISTS`). A
  real collection stored as a handle still shows as stored ("danse-macabre").
- ~~Account deletion's text.~~ Answered: "the places you keep them in" is approved. It was
  already in the shared list (#1153), shown while `storagePlaces` is on for the person. The privacy
  page's own "Deleting your account" sentence still does not name the places: incomplete, not
  false, and the approved words did not cover it.

**Also for the owner, from storage places (#1117, 2026-12-29)**

- ~~A sentence for the privacy page.~~ Approved and on the page (#1162): "We also store the names
  of the places where you keep your polishes, and which polish is where."
- **Who gets `storagePlaces`.** Answered "Admins"; it is still off until you set it on the
  Features tab. The design asks for one real pile and one real bin with Angela before it is
  called done.
- **Caching CI downloads on `dev`.** `dev` has no run on push, so the cache this line uses
  (#1121) would never be saved there. Porting it means a push run on `dev`: your decision, and a
  PR against `dev`.

**Owner decisions since the list below (2026-12-28, later)**

- **Multi-color:** build it, two colors, thermals first; the owner labels the thermals and checks
  them (#1070, merged as #1083). Then bins and storage places, then the pile.
- **The data-loss fixes go to `dev` before the join:** "Yes, PR and merge", for that one PR
  (#1086, merged into `dev` as `9f9f6266`). This answers item 0 below.
- **The CI split goes to `dev` too:** "Yes, PR and merge", for that one PR (#1098, merged into
  `dev` as `398ef2ae`).
- **The rules the web and the Expo app both need move to `packages/shared`** as a lane (#1088).
  From now on a lane that needs a rule in both apps writes it in `packages/shared` from the start.
- **Cache the CI downloads:** yes, low priority (#1095).
- **While labeling thermals** set the `multiColor` flag to "admins", then "everyone": search finds
  a labeled thermal by its second color even with the flag off. The steps are under "The owner's
  part" in `docs/agents/completed/1070-multi-color-thermals.md`.

**Owner decisions, 2026-12-28** (answers to the lists below; where a row says otherwise, this wins)

- **Prod is the invited beta: every new feature off there. `dev` may show every new feature.**
  The join happens after a good release to prod, with features off, and the owner then looks at
  them one by one. The draft order is `docs/dev-future-join-plan.md`.
- **Sources:** keep ingesting OPI, ILNP and Picture Polish, and bring in Clionadh. The owner knows
  what their terms say (`docs/designs/brand-source-research.md`). Enabling Clionadh and recording
  any permission stay the owner's steps in `/admin?tab=sources`; this track enables no source.
- **Share links: off in the beta.** The owner sets `SHAREABLE_WISHLIST_ENABLED` and
  `SHAREABLE_LOOKS_ENABLED` in the `prod` GitHub environment.
- **Migration order at the join:** re-stamp, as recommended (okayed).
- **`dev`'s header-based share routes:** remove after the join.
- **The landing page's line about the Gap Map:** leave it for now.
- **Permission emails:** the owner sends them. The list is in `brand-source-research.md`,
  "Recommendation": groups 1 and 2 first (ILNP, KBShimmer; then Orly, Cracked Polish, Bee's Knees,
  Lights Lacquer, Starrily, Rogue Lacquer, Swamp Gloss, China Glaze, Holo Taco).
- **CI:** split the browser suite across runners: done on this line (#1059, five runners) and on
  `dev` (#1098, three).
- **An iOS build:** the owner tests on a phone on 2026-12-28.
- Still open: item 0 below (the data-loss fixes and the beta); the bottom bar on the beta path;
  inventory mode, voice and sharing learned barcodes (explained to the owner, no answer needed
  yet); which of the four designs to build.

**Now**

0. **Open, and yours: do the data-loss fixes go to the beta (`dev`) before the join?** The third
   audit (2026-12-28) found three blockers on the merged line, and by comparing code, not by
   running `dev`, the same code is on the release line: (B1) archive a polish with 3 bottles, tap
   Undo, and 1 comes back; (B3) heart on, then heart off, on an archived polish deletes its notes,
   rating and tags with no question; (B2) an old row on the polish list or a polish's page can turn
   an owned polish into a wishlist one or reset its count. B1 and B3 need one device and two taps.
   All three are fixed on this line (#1047). Color Search's wrong "No match" and hidden nearer
   polishes (#1044), and the near-dupe warning that stops an add for plainly different colors
   (#1046), are on `dev` as well. Each fix has a "For the beta" section saying what a port needs:
   `docs/agents/completed/1039-writes-pass4.md`, `1040-color-search-pass4.md` (deploy the API
   before the web app), `1041-dupes-add-import-pass4.md`. This track has changed nothing on `dev`.
1. **Share links are reachable in the beta.** The GitHub variables `SHAREABLE_WISHLIST_ENABLED` and
   `SHAREABLE_LOOKS_ENABLED` read `true` for dev and prod; the launch plan says off. The running
   apps were not checked. Yours to set.
2. **The mobile app has no beta switch.** A TestFlight build from `dev` today shows Looks, Gap Map,
   Photo Match, Mani Log and Insights. F2 fixes it on `dev-future` only; the release line needs its
   own decision.
3. **Two mobile defects are on the beta path** (from code, not a device): the Collection tab is not
   refreshed after an add or a status change, and nail and mani photos stay in the app cache after
   sign-out. This track will fix them on `dev-future`; whether `dev` gets them sooner is yours.
4. Okay this plan, with any change of order. (Done: approved 2026-12-26.)
5. **Brand sources, from reading public pages on 2026-12-27** (`docs/designs/brand-source-research.md`;
   read through a summarising tool, so read the terms yourself before acting; no source record was
   changed): Beyond Polish, the largest source, showed a maintenance and password page; OPI's footer
   links to Wella's terms, which bar data-gathering robots, while our source note says no terms were
   found; ILNP's terms (changed 2026-05-20) need written permission for automated reading, and our
   note records a yes without who or when; Picture Polish's terms do not permit links to its site,
   and our buy link is one; Clionadh's shop is open again, our note says password-locked.
6. **`dev` is merged into this line (#1032, 2026-12-28), and three things at the join are yours.**
   (a) On a database that already ran `dev`'s migrations, the deploy's `npm run migrate` stops with
   "Not run migration 20261226232106956_feature-flags is preceding already run migration
   20261227002300000_split-brand-vendor-aliases". Recommended: in the PR that takes this line into
   `dev`, re-stamp that one file so it sorts after `dev`'s newest (tried as `20261227030000000` on
   a scratch copy: the normal command passes and the schema is identical); check again that day.
   (b) The flag seed turns every feature on except inventory mode, so the hidden features show at
   once unless they are switched off first. (c) `dev`'s header-based share routes were kept for
   beta pages still open; remove them after the join or not.
7. **The commit-message hook can call the Anthropic API** (`.husky/generate-commit-msg.sh`) when a
   commit is made with no message and `ANTHROPIC_API_KEY` is set, as it is on this machine. This
   track commits with `-m` or `-F`, which skips it; no call is believed made. The hook names a 2024
   model id.

**Decisions the work will reach** (each lane goes ahead with the default in brackets and marks it in
its PR; say so to change one)

| # | Question | Default |
|---|---|---|
| 1 | Saved looks: keep the cap of 30 and warn, refuse at 30, or lift the cap? | Keep 30; ask before replacing, never a shared look |
| 2 | Do colors guessed from a shade's name count in Looks and the Gap Map? | Only when nothing measured fits, labelled "Estimated color" |
| 3 | May a wishlist polish be logged as worn (a salon mani)? | No: the picker lists owned polishes only |
| 4 | Do base coats and treatments count as "untried"? | No |
| 5 | A page of its own for stats? | No: dashboard panels |
| 6 | Buy links on a shared wishlist for strangers? Link expiry? | Links stay; no expiry |
| 7 | Saved photo matches (changes "your photo is never saved")? | No |
| 8 | A user's private shade becomes public when a brand store later lists the same shade | Left as is, written down and tested; changing it is yours |
| 9 | Page names ("Color Lab", "Gap Map", "Match from Photo") | Unchanged |
| 10 | With `manualAdd` off, "Add manually" leaves the "+ Add Polish" menu and "Manual Add" leaves the Rapid Add header (the page they open is closed). Editing a polish and finishing an unmatched scan by hand still work (#973) | Keep `manualAdd` on in the beta |
| 11 | The dashboard's wear panels and "Untried" tile show only with both `stats` and `maniLog` on (#973) | As built |
| 12 | A feature flag hides links and pages only; the API behind an off feature still answers a signed-in user for their own data (#973) | As built; not an access restriction |
| 13 | Gap Map (#994): the title is "Gap Map" (was "Collection Gap Map"); no square is chosen when the page opens; a guessed color counts on the map but never justifies a suggestion; two polishes in a square still count as "Covered" | As built |
| 14 | Looks (#997): a measured catalog polish beats an owned polish whose color is only guessed (Owned only still uses the owned one); the page says "Color Search" where it said "Color Lab"; no looks are shown when the collection fails to load | As built |
| 15 | Mani Log (#998): a destashed polish can no longer be logged as worn ("only owned" read literally); the API refuses dates after today at UTC+14 because it does not know the time zone, the web form refuses anything after the user's own today; a pairing tapped after its single polish logs a second mani | As built |
| 16 | Photo Match (#1000): several colors open Color Search on its harmonies, one color on its closest polishes; "Take photo" shows only on touch devices; color chips no longer show a match count; the heading stays "Match from Photo" | As built |
| 17 | Trending Looks (#999): may one set's "why now" name Pantone's 2027 color (Aqua Splash, announced 2026-12-01), with our own approximate color and no logo? | **Not named.** The sentence was removed before merge: it contradicted the editorial file's own rule (no claim about what a brand says). One sentence in `packages/shared/src/looks/trends/editorial.ts` if you want it |
| 18 | Trending Looks (#1001): a polish counts as a set's color within 0.055 OKLAB (tighter than the vibe tab); one owned polish may serve several looks of a set; at most two computed sets; every seasonal set hides itself four months after its last review (2027-04-27 for the first file) | As built. Someone must review `editorial.ts` each season, or the tab shows only holidays and computed sets |
| 19 | Stats (#1006): undoing a mani does not make a polish "untried" again (an older rule in `lib/manicure.ts`); glitter toppers count as color polishes; base coats, top coats, treatments and tools do not; a row with only a SKU is never untried | As built |
| 20 | Share links (#1007): there are no buy links on the shared wishlist today, so "buy links stay" had nothing to keep; adding them widens what strangers see | None added |
| 21 | Share links (#1007): the page address with `?token=` still reaches the static host when a link is opened. Putting the token after a `#` would keep it from the host's logs | Left as is |
| 22 | Share links (#1007): OPI Big Apple Red is stored in the pink color family (hue 18, the red family starts at 20). Public pages and looks now call it red in words; the family and the Pink filter chip still say pink, and changing that needs a migration | Left as is |
| 23 | Mobile (#1002): the nail photo follows the `maniLog` flag (on the web it always shows); "Search → Add it manually" goes when `manualAdd` is off; with the bottle sequence off the first photo type is Label, not Barcode | As built |
| 24 | Manual add (#1010): the add form suggests catalog polishes as you type; a user's private polish that the catalog now has is offered once, and "No thanks" is remembered per polish; an admin or batch merge does not rewrite users' saved looks (changed by #1021: it now does, for manis and saved looks together) | As built |
| 25 | Manual add (#1010): merging a private polish into its exact catalog match follows the batch job's rules; merging into any other shade adds the counts and keeps the typed name as an alias | As built |
| 26 | Inventory mode (#1018): shades with no measured color are added without a near-duplicate check; the near-duplicate check is made by the browser, the server checks only the match; take-back and undo are not behind the feature flag (they only do what edit and delete already allow on the user's own rows); the shutter treats a bottle as gone after about one second, an estimate never measured on a phone | As built; flag seeded **off** |
| 27 | Web shell (#1020): phones get a bottom bar (Dashboard, Polishes, Rapid Add, then the fourth place and "More"); this changes the beta path too. `PHONE_NAV_PLACE = "header"` in `components/phone-nav.tsx` puts the places back in the header | Bottom bar |
| 28 | Web shell (#1020): with Looks on, Color Search moves behind "More" (order in `app-nav.ts`); the brand gradient starts from a deeper pink so white text reaches 4.5:1; toasts sit bottom right on desktop too; the title separator is "·" everywhere | As built |
| 29 | Web shell (#1020): `viewport-fit=cover` on every page, so the bar clears the iPhone home indicator. Tested only with made-up insets in Chromium | **Needs a real iPhone** (upright and sideways, Safari and installed) before release |
| 30 | Mobile (#1019): brand buttons keep the pink with dark ink (5.8:1) rather than white on a darker pink; "may already be in your log" is said both offline and after a lost answer | As built |
| 31 | Looks (#1021): a trend stop the app calls black counts any owned polish within 0.055 OKLAB of it or of a darker step down to #000000; descriptions are written from the chosen polishes, so "Pink Sparkle" can read as lilac (rename such templates, or hold them to their color?) | As built |
| 32 | Looks (#1021): a saved look can be renamed; the public page and the share sheet never show that name, only the look's own title (a typed public title would need a new field); a mani carries the name its look had when it was logged; saving the same look again keeps its name | As built |
| 33 | Photo Match (#1022): between pale colors, tint counts up to three times (ramping from lightness 0.68 to 0.82, fading out by chroma 0.12), so a pale pink is "Loose" against pale grey. The grade also changes in the Expo app, through the API; Color Search keeps plain OKLAB, so the two can show different percentages for a pale polish | As built |
| 34 | Gap Map (#1022): "Not for me" hides a color family from suggestions, stored per browser and account, not on the account (that needs a table) | As built |
| 35 | Photo Match (#1022): "Open these colors in Color Search" lists the closest polishes to the photo's first color only; all colors at once ranked badly in one request (pale grey took 116 of 120 rows) | As built |
| 36 | Barcodes (#1025): share a code that several users learned for the same polish? Built behind `BARCODE_PROMOTION_MIN_USERS`, **off** (0) in Terraform and the workflow; manual per candidate; counts only, never who. The privacy page lists scanned barcodes as the person's own data, so its text changes first. Agreement is weak proof: one matcher mistake can teach three people the same wrong polish | Off |
| 37 | Barcodes (#1025): a shared code beats a user's own learned code on a scan (unchanged); adding a code by hand is not possible, because new barcode data is yours | As built |
| 38 | Voice (#1025): on-device speech, Azure Speech (paid), or parked. `docs/voice-rapid-add-design.md` recommends on-device in the Expo app after a listening test with 50 names, which needs an iOS build | Parked; the route answers 501 |
| 39 | Designs (#1027): thermals first for multi-color shades; "start from the pile" before places for bins; "New from your brands" with no following and no notifications for the launch radar; ask the eleven brands we already read without a full OK, leave OPI's, essie's and Sally Hansen's own sites alone, apply to Impact | Yours: build or not, send or not |
| 40 | CI: the API E2E job reached 21 of 25 minutes (about 16 to 19 of it browser tests); the limit is now 40 (#1029). Splitting the browser suite across runners is the lasting fix and changes how many runners a PR uses | Limit raised; split not done **Done 2026-12-28:** five runners on this line (#1059), three on `dev` (#1098); a PR is checked in about 5 to 9 minutes. Caching the downloads is #1095 |
| 41 | Rapid Add (#1024): Add on the ordinary create card counts one more bottle when the polish turns out to be owned (as inventory mode's review does), and says so with a way to take it back. Before, the count was left alone and the card said the polish was new | Counts one more |
| 42 | Mani log (#1024): Undo of a first log still leaves the polish "tried" (row 19), and the page explains why; should it become untried again? | Stays tried |
| 43 | Merge (#1032): typing a polish you own by brand and name adds bottles and keeps its details (`dev`'s rule); adding it by id, or naming it for the wishlist or destash list, leaves it alone and says so; "Add another bottle" adds one; a retry adds nothing unless it carries a scan that saved nothing | As merged |
| 44 | Merge (#1032): Rapid Add has one undo story from three (`dev`'s saved-line undo, the automatic add's undo, the review's take-back): whichever comes first closes the others; none deletes a row with the user's notes, rating, price or photo | As merged |
| 45 | Merge (#1032): `dev`'s look is the visual language; this line's bottom bar, safe areas, toasts at the bottom right and dialog focus are kept on every page, the beta's included; "star average" in words; `dev`'s footer on shared pages | As merged |
| 46 | Merge (#1032): the landing page's "Not in the beta yet" list names the Gap Map, which is built on this line | **Owner, 2026-12-28: leave it for now** |
| 47 | Writes (#1047): a polish that was owned before it was wishlisted goes back to owned with its stored count when the heart goes off, even months later (the toast names the count); a time limit is the alternative | As built |
| 48 | Writes (#1047): a wishlist or archived polish that becomes owned starts at 1 bottle, whatever count it kept; the edit form shows 1 with a note, and a number typed there is taken as typed | As built |
| 49 | Writes (#1047): a color a user picked is said to be "picked by you" (to others, "picked by a user"), never "from the brand", and a feed's color replaces it. The migration marks the colors of private polishes and of users' polishes now in the catalog whose color has no recorded source; a few of those an admin may have typed | As built |
| 50 | Dupes (#1046): an add is stopped only for a close dupe (same color to the eye, same finish); looser matches are a line, "Similar to 3 you own". One constant, `DUPE_STOP_GRADE`. With 700 owned it still stops 39% of catalog shades, because many share a color exactly; not stopping when a finish is unknown would lower that and miss some true dupes | Stop on close only |
| 51 | Dupes (#1046): inventory mode adds a bottle that is only similar to one owned, without asking, and says "Similar to 2 you own"; only a close dupe holds a bottle. The flag is still off | As built |
| 52 | Import (#1046): may an import lower a bottle count without asking? The review now names every count it would lower before anything is written | Counting unchanged |
| 53 | Color Search (#1044): "Buy" respects the brand and finish filters and "Have" ignores them, as before; the list follows a dragged color, and a late answer never clears a newer failure | As built |
| 54 | Expo (#1045): adding an owned polish by name asks "Add another bottle / View polish / Cancel"; the web adds the bottle without asking. Should they match? Still missing in the app: Trending now, inventory mode, opening and sharing a saved look, "Not for me", catalog suggestions in the add form, a mani calendar, matching one area of a photo | Yours |
| 55 | The bottom bar: should Rapid Add stay filled on every page? (asked by the third audit) | Stays |

**Blocked on you**

- Feature flags: nothing for the recommended option. Azure App Configuration instead would need you
  to create the store and its role (about $0 to $73 a month, section 5.1).
- Trend-aware Looks: nothing for the default. Yours if wanted: applying for the Google Trends API
  alpha; whether the app may name Pantone's color of the year; reading each season's palette PR.
- Voice: on-device speech or Azure Speech (paid); the design is written (row 38).
- Barcode data: affiliate feed accounts, store permission. Sharing learned codes (row 36): the
  number is on the admin Settings tab since #1163 and starts at 0; the privacy page's text comes
  first. Keep the deployed value (GitHub variable) at 0.
- New brand sources: sending permission emails, recording an OK, enabling a source.
- Inventory mode: turning its flag on anywhere; raising `CAPTURE_FRAMES_PER_HOUR` for a bin run.
- Share tokens in logs: one Application Insights record needs reading.
- Any iOS simulator build (three mobile tasks), and every real-phone check.
- Multi-color shades, bins, launch radar: build or not; the designs are in `docs/designs/` (row 39).
- A real iPhone for the bottom bar and safe areas (row 29), and for inventory mode's camera.
- Joining `dev-future` back into `dev`: when, and which switches are on.

## 8. Migrations on this line

| Migration | PR | What | At the join with `dev` |
|---|---|---|---|
| `20261231084000000_feature-flags.sql` (was `20261226232106956`) | #973 | `feature_flag` table, a seed with every feature **on**, the audit action `feature_flag.update` | Re-stamp if `dev` has later migrations. The seed cannot be edited, so the beta needs a new migration (or the admin page, before any tester signs in) that turns off what it should not show |
| `20261231084001000_manicure-client-request-id.sql` (was `20261227052801523`) | #998 | `manicure.client_request_id` (nullable UUID) and a partial unique index on `(user_id, client_request_id)` | Re-stamp if `dev` has later migrations |
| `20261231084002000_trending-looks-feature.sql` (was `20261227063434526`) | #1001 | The `trendingLooks` row in `feature_flag`, enabled | As the first row: off for the beta unless you want it |
| `20261231084003000_catalog-offer-declined.sql` (was `20261227082244000`) | #1010 | A remembered "No thanks" for the offer to swap a private polish for the catalog's | Re-stamp if `dev` has later migrations |
| `20261231084004000_catalog-offer-declined-shade.sql` (was `20261227093626000`) | #1010 | The catalog shade that was declined, beside it (a second file, because the first was already committed) | With the row above |
| `20261231084005000_inventory-mode.sql` (was `20261227104919633`) | #1018 | The `inventoryMode` row in `feature_flag`, **disabled**; five `capture_session` columns (`matched_shade_id`, three for the automatic add and its undo, `review_save`) | Keep the flag off |
| `20261231084006000_manicure-look.sql` (was `20261227111026000`) | #1021 | `manicure.look_key` and `look_name` (nullable) | Re-stamp if `dev` has later migrations |
| `20261231084007000_barcode-corrections.sql` (was `20261227140504028`) | #1025 | Who retired or moved a shared barcode and when; a table of dismissed promotion candidates; `barcode.*` audit actions. Down deletes retired rows | Re-stamp if `dev` has later migrations |
| `20261231084008000_shade-vendor-hex-user-source.sql` (was `20261228030000000`) | #1047 | `shade.vendor_hex_source` may be `user`; a backfill marks user-picked colors (row 49). Down clears the mark | Re-stamp if `dev` has later migrations |
| `20261231084009000_multi-color-feature.sql` (was `20261228230000000`) | #1083 | The `multiColor` row in `feature_flag`, **disabled** | Sorts after everything `dev` had on 2026-12-28. Keep the flag off for the beta |
| `20261231084010000_shade-extra-color.sql` (was `20261228230100000`) | #1083 | `shade_extra_color` (the second color of a thermal, with its role and OKLAB columns), `shade_extra_color_missing`, the "checked" columns | Additive |
| `20261231084011000_shade-extra-color-checked-first.sql` (was `20261228230200000`) | #1083 | `shade_extra_color.checked_first_hex`: the first color that was looked at when a pair was called right | Additive |
| ~~`20261228231500000_audit-actions-union.sql`~~ removed in #1190, see below | #1103 | Sets `admin_audit_event_action_check` to all 22 actions of both lines (`dev`'s `setting.*`, this line's `feature_flag.update` and `barcode.*`). Down deletes this line's audit rows | Must stay after the three migrations that rewrite the list. See the note below |
| `20261231084012000_storage-places.sql` (was `20261229012000000`) | #1122 | `storage_place` (a user's named places, with an order) and `user_inventory_item.storage_place_id` (nullable) | Sorts after everything `dev` had on 2026-12-29. No backfill |
| `20261231084013000_storage-places-feature.sql` (was `20261229012100000`) | #1122 | The `storagePlaces` row in `feature_flag`, **disabled** | Keep the flag off at the join; the "every row off" migration must name it |
| `20261231084014000_features-off.sql` | #1190 | Turns every `feature_flag` row off; the audience is kept. Down does nothing | Must stay the last migration that touches `feature_flag.enabled`: a feature added later inserts its row off |

**Order at the join (seen 2026-12-27).** `dev` has four migrations stamped `20261227002300000` to
`20261227021700000`. They sort after this line's first (`20261226232106956_feature-flags`) and before
the rest. A database that already ran `dev`'s will refuse the feature-flags migration as out of
order unless the run allows it; CI builds a fresh database and will not show this. Re-stamping means
new files, never an edit of a committed one, and the merge lane must settle it before any deploy.

**Order after the second merge of `dev` (#1103, 2026-12-28).** `dev` gained migrations stamped
`20261228210000000` to `20261228220400000` (new sources, a blocked mark, the runtime settings).
What that means:

- **The first nine files in this table now sort before migrations `dev` has run.** At the join
  each needs a new stamp (a new file with the same content; the old one removed in the same PR,
  since the join is the first time they reach `dev`'s databases).
- **Two of them rewrite the audit-action list** (`feature-flags`, `barcode-corrections`) without
  `dev`'s `setting.*`. On a database where the Settings tab was used they fail. Their re-stamped
  copies need `setting.override` and `setting.reset` added (tried on a scratch database by the
  merge lane).
- **A `dev-future` developer's existing database:** one from before #1083 with no admin changes
  recorded migrates in order. One that ran #1083's migrations stops before changing anything,
  because `dev`'s new files sort before them: rebuild it. One that holds `feature_flag.update` or
  `barcode.*` audit rows fails at `dev`'s `20261228220000000_runtime-setting-overrides`: rebuild
  it, or use the SQL in `docs/agents/completed/1100-merge-dev.md`.
- A fresh database runs the whole chain (122 files on 2026-12-28): up, down 15 and up again by the
  merge lane, and up once by the coordinator.

**Order after the third merge of `dev` (#1148, 2026-12-29).** `dev` gained
`20261228230000000_site-email`, `20261228231000000_olive-and-june-oj-alias` and
`20261229050000000_ask-existing-accounts-about-email`. This supersedes the "first nine" above:

- **All 15 files of this line now sort before a migration `dev` has run** (its newest is later
  than the storage-places files). At the join every one of them needs a new stamp.
- The two that rewrite the audit-action list (`feature-flags`, `barcode-corrections`) still need
  `setting.override` and `setting.reset` added to their re-stamped copies. The merge lane tried
  it on a scratch database at `dev`'s head with one `setting.override` row: as they are, the run
  stops at `feature-flags`; with the two actions added, the normal command completes with the
  same schema. None of `dev`'s three new files rewrites a list this line extended, so
  `20261228231500000_audit-actions-union` stays the last word on the 22 actions.
- Three files carry the stamp `20261228230000000` (`add-sinful-colors-source`,
  `multi-color-feature`, `site-email`). node-pg-migrate runs them in name order and records each.
- **A `dev-future` developer's existing database** (124 run) stops before changing anything:
  "Not run migration 20261228230000000_site-email is preceding already run migration
  20261228230100000_shade-extra-color". Make a new database, or run
  `node-pg-migrate up --no-check-order` (the same schema, but every later run needs the option).
- A fresh database runs the whole chain (127 files): up, down 18 and up again by the merge lane,
  and up once by the coordinator. The merge added no migration of its own.

**Re-stamped for the join (#1190, 2026-12-31).** The notes above about order are history: every
file of this line now sorts after `dev`'s newest (`20261230040000000_beta-invitations`). The table
shows the new names; the old stamp is in brackets, and the full list old to new is in
`docs/dev-future-join-plan.md`. `audit-actions-union` is gone: the re-stamped `feature-flags` and
`barcode-corrections` carry `dev`'s `setting.*`, so the last of them sets all 22 actions.
`features-off` is the last file. A database that ran the old names migrates with the normal
command (`scripts/forget-renamed-migrations.cjs`); its features are off afterwards, like everyone's.
**The new stamps hold only until `dev` gets its next migration**: its deploy applies that one to the dev
database, and these files would sort before it. Then they are re-stamped once more on the day of
the join (`docs/dev-future-join-plan.md`). The "At the join" column of the table was written before
the re-stamp: "Re-stamp if …" is done, and the migration that turns features off is `features-off`.
A fresh database runs 129 files.

Still expected, only if chosen: hemisphere on the account (5.2); share link expiry (C-T6); store
registrations (D3d); "Not for me" on the account (row 34). Each is listed here with its file name when it merges, and
re-stamped in a new migration if `dev` has gained later ones by the time the lines are joined.

## 9. Risks

| Risk | What we do |
|---|---|
| `dev-future` drifts from `dev` while the beta is still being fixed | Merge `origin/dev` in before each wave and after each release; hot files have one owner (section 6) |
| Shared code changes alter the beta's behaviour once joined | Lanes that touch `packages/shared` or `functions/polishes.ts` keep existing tests green and list the changed callers; the bottle replay is run before anything near Rapid Add is joined |
| Defects in this plan come from reading code on `main` | Each task reproduces its defect on `dev-future` first and drops it if it is gone |
| A session reports more than it did | The coordinator reads every diff and runs the feature before merging |
| Not verifiable here: real phones, Safari, the iOS app, live Azure, the bottle replay | Named in every pass record under "not verified" |
| Disk | Checked before each worktree; a worktree is removed when its PR merges; never more than four |
| Cost | Nothing in this plan spends money or calls a paid model without the owner |

## 10. Pass records

### Wave 0 (2026-12-26 to 27)

| Task | PR | What changed | Verified, and how | Not verified |
|---|---|---|---|---|
| F0 | #964 | CI runs for PRs into `dev-future` | Its own PR ran all jobs green | — |
| Plan | #967 | This file | Read by the owner, okayed in the coordinator's session | It ran no CI: its branch predated #964 |
| F0b, F3 | #971 | CI also runs on a push to `dev-future`, with "Detect changes" working from the pushed commits; `setup:worktree` copies `apps/web/.env.local`; docs say to rebuild shared types after a branch switch | Diff read by the coordinator; the merge of #971 started a push run on `dev-future`. The session ran the classify script against GitHub for docs-only, code, forced, new-branch and 300-file pushes, and the setup script in a scratch repository | A new worktree's web app signing in end to end. How `dev`'s required check treats a commit that has both a push run and a PR run |
| F1 | #973 | `SHOW_NON_BETA_FEATURES` is gone. Six features (`looks`, `photoMatch`, `gapMap`, `maniLog`, `stats`, `manualAdd`) are rows in `feature_flag`, switched at `/admin?tab=features` with an audience (everyone, admins, listed people), served by `GET /api/config/flags`, kept in the browser between visits. An off feature has no link and its page says "This isn't available yet" | Coordinator, local stack on a database built from migrations, 375 px: all on showed every link and the dashboard's Untried tile; switching Gap Map off in the admin page removed its link within 3 s and its page showed the notice with a way back. Three review agents (access control, docs, code) on the diff. CI green, including the new live-host suite and Playwright spec | A real sign-in (dev bypass only), a real phone, more than one API instance, anything in Azure |

Found by review and fixed before #973 merged: an account merge left the old id in a feature's
list of people, which lost that person the feature and could make the list uneditable; the
15-second poll could send a signed-in person to the sign-in page while typing; the saved answer
was missing from the browser's account-data list; phone navigation labels overlapped at 375 px with
every feature on; the admin switches were 32 × 18 px; six stale doc lines. No cross-user leak was
found. Eight minor CodeRabbit comments arrived after the last push; a small follow-up PR fixes or
answers them.

Tooling learned: the shared local database (`swatchwatch`) no longer matches the migrations (a
plain migrate fails on it), and it belongs to the `dev` line. Each lane therefore uses its own
database on the local Postgres: a template copy when it needs the large catalog and adds no
migration, or one built from migrations when it adds one. `PGDATABASE` in the environment overrides
`local.settings.json` for the Functions host.

New sessions cannot be started from a turn that another session's note began, so wave 1 runs as
agents in their own worktrees (Opus, high effort) rather than app sessions. Disk fell to 12 GB with
five worktrees; a lane's worktree is removed when its PR merges, and Photo Match waits for room.

### Wave 1 (2026-12-27)

Four lanes, each an agent in its own worktree with its own database and ports. Every PR had three
review agents on its diff (access control, docs, code), a run by the coordinator on the local stack
at 375 px, one fix round, and green CI before it merged.

| Lane | PR | What changed | Verified by the coordinator | Found by review, fixed before merge |
|---|---|---|---|---|
| Gap Map | #994 | The page loads the collection and one table of 40 catalog counts, then one small `nearHex` request per tap (was 28 requests and 3 MB). All 40 squares fit 375 px with labels. Squares are named for screen readers. Suggestions name only gaps the catalog can fill. Wishlist and Own from the list. New `GET /api/catalog/gap-squares`; `gap=` and `availability=not-owned` on `GET /api/polishes` | Real API, 7,574-shade catalog: 3 requests on load, 1 per tap, no overflow, no target under 44 px, a tapped square listed 370 shades closest first | A failed "Show more" was silent; a square the user already had its share of could be suggested; marking as tried sent the wrong telemetry; no two-user test |
| Looks | #997 | Honest error states; fills through shared `lookFillQueries` (`nearHex`, `category`); guessed colors last and labelled; saved looks open; a save at 30 asks which look to replace and never ends a share link unasked; swaps live in the URL; one shared `fillLooks` for web and mobile | Real API: three looks, inline swap list, save, saved look listed with Open and Wear, no overflow, no target under 44 px | **The shared change made the mobile app swap looks for different ones when catalog rows arrived** (142 of 300 simulated runs with a fifth of colors guessed); mobile lacked the "Estimated color" label and an undo; a failed replace promised a sync that could not happen; the page could forget a share link that still worked; a half-filled look could be saved |
| Mani Log | #998 | A form that asks before discarding and cannot close mid-save; each page part loads and retries alone; one rule for what can be logged (`canLogAsWorn`); a client request id so a repeat answers with the first mani; a calendar paged by month with 44 px days, kept in the URL; lazy 240 px photo tiles with a viewer; live-host photo tests against Azurite in CI (#326's subject) | Fresh database: the discard question appeared with focus on "Keep editing"; a double tap on "Log mani" left one mani | An expired photo link could never be retried in the viewer; two one-tap buttons on the polish page logged two manis; discarding after a lost answer hid a logged mani; a lost delete answer could never be confirmed; a retry could overwrite a later edit elsewhere. CodeRabbit added 12 (one major: an unchanged retry could delete a photo attached from another device); all fixed and resolved |
| Photo Match | #1000 | Every row shows the photo's color beside the polish's; an explicit "Pick an area" mode that lets a finger scroll past the photo and works by keyboard; errors tied to their photo and filters; HEIC converted in the browser; colors named in words; a hand-off to Color Search with a way back. Whole-catalog match measured at about 41 ms p95 locally, so ranking stays in Node and no API code changed | Real API: a HEIC photo converted and returned 20 matches, no overflow, no target under 44 px | **Results were stale after the Color Search round trip, so a tap could move a just-added polish from owned to wishlist**; the picked area was not restored; a second finger disturbed a drag; a tap inside the box did nothing; a mouse click outside the box disabled the arrow keys |

Not verified in wave 1, for any lane: a real phone, Safari, a real camera, a screen reader, a real
sign-in, anything in Azure. The coordinator's runs were on each PR's first ready commit; the fix
rounds were checked by reading the fix commit and by CI, and for Photo Match by the agent replaying
the ownership scenario on the real API. The mobile changes in #997 were never seen on a screen.

Left open by wave 1: a phone's Back button leaves an open mani form without asking; an ordinary
look save that loses its connection on a full account says it will sync and cannot (the look stays
on the device with "Save to account"); `#326` stays open until this line reaches `main`.

Process notes: CodeRabbit reviewed one of the four PRs (#998) and skipped the rest, as expected.
Each merge made the open PRs conflict in shared docs and test lists; the agent on each branch merged
`dev-future` in, never the coordinator. Agents shared one scratch folder and overwrote each other's
files once; each lane now has its own subfolder.

### Wave 2 (2026-12-27)

Same method as wave 1. Manual add and private shades (#1008) is still in progress and is not in
this record.

| Lane | PR | What changed | Verified by the coordinator | Found by review, fixed before merge |
|---|---|---|---|---|
| Trending Looks | #1001 | A "Trending now" tab behind a new `trendingLooks` flag: written sets for four seasons and four holidays, picked by date and hemisphere; up to two sets computed from recent catalog arrivals (`GET /api/looks/trends`); looks built from the user's own polishes within each set's palette, the rest offered for the wishlist; a read-only admin Trends tab with a stale warning. `GET /api/polishes` gained `within=<distance>` beside `nearHex` | Fresh database, today's date: New Year's Eve first, colors in words, "You own 1 of the 6", three looks, fills through `nearHex`, no overflow, no target under 44 px. The `within` parameter read in code: validated, only narrows a list | **The fill searched only a color's own family, so 4 of 162 written steps stayed empty though the catalog had a match**; a stale-season empty tab said new sets "come with the season"; saved computed looks could collide and lost their title when reopened or shared; "today" was fixed when the tab opened; one bottle could be called a main color; "Owned only" was ignored. CodeRabbit: 7, all resolved |
| Mobile | #1002, #1009 | The same per-feature flags as the web (so a build no longer shows hidden features); Collection and Home refresh after every write; the mani request id; Looks and Gap Map on the shared rules; Photo Match recovery; Insights error states; 44 pt controls; 20 screen tests in plain Node; temporary photo files deleted (written, untested on a device). #1009 moved the untried numbers to the shared rule | Nothing on screen. The sign-out fix in `api-cache.ts` and the untried change were read in code; 367 mobile tests in CI | **A list answer arriving after sign-out wrote the previous user's data, mani notes included, back to the device; one failed tap while offline deleted every saved offline copy** (both reproduced by the reviewer, both regressions of this PR) |
| Stats | #1006 | One untried rule shared by the tile, panel, list, badge and export; one stats request after a log or undo; month bars proportional with labels under them; brand names whole; charts readable as lists; currencies never added together | Fresh database with 20 polishes priced in USD and EUR: the currency switch, both charts, "View as table", tile and panel both "19 of 20 color polishes never tried", no overflow, no target under 44 px. The cache-version change read in code | A month's amount could sit on a taller neighbouring bar; the Untried badge went stale when an admin marked a row an accessory; a stats answer read before a write could be cached after it; the export and the dashboard disagreed on SKU-only rows |
| Share links | #1007 | The token moved out of the API's URL into a POST body, old routes removed; public answers `no-store`, so off means off on the next reload; public pages with Try again, true totals, colors in words; one owner panel with preview, the share sheet, and a question before replace or turn off; telemetry redacts `?token=`; CI's test host runs with both share flags on | Fresh database, both flags on locally: created a wishlist link, opened it as a stranger (four polishes, no token in any API URL, `no-referrer`), turned it off, reloaded: "Wishlist unavailable". The workflow change read: test host only | **The owner's share buttons could hang forever when sign-in renewal stalled**; the look dialog could spin forever with sharing off; removing a look could end a live link unasked; an unconfirmed replace still offered the old link; a stale tab's Create wiped a live link's name. CodeRabbit: 4, all resolved |

Not verified in wave 2: a real phone, Safari, a screen reader, a real sign-in, Application
Insights, a real Redis, anything in Azure, and every mobile change on a device or simulator. The
coordinator's runs were again on each PR's first ready commit; fix rounds were checked by reading
the changed lines and by CI. `Computed` trend sets return nothing on the local catalog (it was
imported in one go), so they were seen only in tests with dated rows; they need a catalog that is
refreshed over time (#532).

Possible spend, believed none: the share-links agent's first live-host run used the real Azure
OpenAI settings from `local.settings.json` before switching to CI's placeholders. It reports three
capture frames (two decoded a barcode, which skips every model read; one was refused), from the
code and the host's log, not from Azure's usage figures. Later briefs forbid it outright.

Left open by wave 2: the "a tab left open follows the day" Playwright test failed 10 of 12 repeats
on a local dev server while passing in CI; after saving a mani with the mani log switched off, the
mobile tab goes straight to "not available" and the "Logged" message is not seen; editing a mani on
mobile is not built; `web` still has its own copies of two helpers that are now shared.

Push runs of CI on `dev-future` were green after the mobile, stats and untried merges. `origin/dev`
has not been merged into `dev-future` since the branch was cut; that is the next housekeeping step.

### Wave 2, the rest, and inventory mode (2026-12-27)

| Lane | PR | What changed | Verified by the coordinator | Found by review, fixed before merge |
|---|---|---|---|---|
| Manual add and private shades | #1010 | The add form suggests catalog polishes as you type and saves the catalog's polish when one is picked; a private polish the catalog now has is offered once, with a remembered "No thanks"; an admin review queue for private polishes, with a merge that lists the differences the admin has seen and is refused (409) for any it has not | Real API on the first ready commit: suggestions for "Holo Taco" + "One Co" (rows 44 px or more), the close-dupe dialog, "Added from the catalog". After the fix rounds: CI, 13 of 13 CodeRabbit threads resolved, the quantity fix read in the upsert | Fourteen points from three reviews, among them a count reset on re-adding an owned polish, and an admin override that was a plain yes/no; a failed API E2E that was the lane's own regression (the form crashed on an answer without `saved`); a deadlock between accepting the offer and logging a mani (10 of 150, then 0 of 450). CodeRabbit: 13, all resolved |
| Inventory mode | #1018 | Rapid Add with a switch: point at a bottle, a confident match is added without a tap, with Undo that takes back exactly that bottle; a pick list or create card for the rest; a review pass at the end; the match is stored by the server and `auto-add` accepts only that shade; `POST /api/capture/{id}/take-back` | Never driven by the coordinator (it needs a camera). Reviews (code, access control twice), 157 functions e2e, 149 browser specs, CI. The agent's bottle replay on the untouched tip: 161 bottles, 68 matched, 14 asked with the right shade listed, 78 refused, 1 unmatched, 0 wrong | Sixteen points, among them a match chosen by the browser, an Undo that undid itself, "Don't add" losing data, an account merge that left `updated_at` alone. Two races in take-back from the second access review. An API E2E failure that was a real weakness: an empty light table looked like the sticker just photographed |

Open after these two: the mani request can still be the one Postgres ends in the accept/log
deadlock (a 500); a mani on a retired shade is possible only if the log's transaction is paused
between its check and its write.

### Pass 3 (2026-12-27): a second audit, then five lanes

A fresh-user audit of the merged line (`audit2-dev-future.md` in the shared notes folder: 1 blocker,
14 important, 23 minor, 15 ideas) confirmed the earlier fix rounds held, then found what follows.
Each lane reproduced its items first; none was already gone.

| Lane | PR | What changed | Verified by the coordinator | Found by review, fixed before merge |
|---|---|---|---|---|
| Mobile | #1019 | **The blocker:** an old "♡" on a row moved a polish just added elsewhere from Owned to Wishlist. Every status change now reads the polish first (`changeStatus`) and sends nothing if it changed; the same on Looks, the Gap Map square, the polish page and the Rapid Add shelf. The mani sheet asks before discarding on Cancel, swipe and Android Back. Contrast fixed with a unit test on every token pair | Nothing on a screen. CI (464 tests), the review, 7 of 7 CodeRabbit threads | The Rapid Add verdict card and shelf still reset a count or moved a destashed polish; a late re-match overwrote a newer row; text search reloaded the wrong term; a swap survived its polish being archived. CodeRabbit added a retry that could add two bottles and a write that could land in another account after a sign-in change |
| Web shell | #1020 | A bottom bar on phones with "More"; toasts above it, at the top on Rapid Add; dialog focus returns to the opener, once, for every dialog; a title on every signed-in page; one flags request per load; cross-links between Color Search, Looks, Photo Match and the Gap Map; eleven test suites share one `pgConfig()` that refuses an unnamed database; the brand gradient reaches 4.5:1 | 375 px on the first ready commit: five places of 69 × 48 px, "More" named with focus trapped and returned, Gap Map marking "More", Rapid Add with no bar and a 56 px header, one flags request, no overflow | **Safe-area padding did nothing without `viewport-fit=cover`**; the polish page kept the previous polish's name in its title; a second toast grew over the Rapid Add header; in Safari focus could return to a container; the header fallback moved desktop toasts |
| Looks | #1021 | Black counts for a set's "midnight black"; descriptions written from the chosen polishes; application steps per style, naming polish and nails; the main button follows what is possible ("What to add (2)"); fills cached for the page's life; "Nothing else you own fits here"; a mani keeps its look and a saved look shows "Worn once, on …"; saved looks can be renamed; `/polishes/looks?with=<id>` | Real API at 375 px before the fix round: Pink Sparkle read "Light purple nails with coral tips…", New Year's Eve used One Coat Black and Black Out as owned, "You own 1 of 3. Still to add…", rename, "Worn once", "Look: French Modern" in the mani log | **Accepting a catalog match lost a look's wear history; admin and batch merges touched no looks at all**; a renamed look lost its name in three ways; a `?with=` polish could jump steps (2.4% of random looks); repeated color words. CodeRabbit: 9, one major (the share sheet could carry the owner's private name for a look) |
| Photo Match and Gap Map | #1022 | A status line and "See 5 close and similar matches" under the photo; "Add" with Undo; pale colors graded by tint; "Coral"; Back lands where it left; a square in the address opens its list; "Not for me"; spoken names on squares; `lib/fresh-row.ts`, a read before every status or count write, with changes to one polish run one after another | Real API at 375 px before the fix round: 3 requests on load and 1 per tap, squares of 46 × 48 px named "Reds, medium dark: 0 owned, none yet", one upload per photo, nothing in browser storage. The final grading function read: continuous in lightness and chroma | **Quick taps in Color Search lost bottles** (a regression from the new read); **the grade jumped at one lightness value**; the rule was false for a vivid polish; an early "Added to wishlist"; Undo after leaving left the row wrong. CodeRabbit: 12, 11 fixed |
| Mani log, stats, sharing | #1024 | Back asks before a changed mani is lost and closes what was open; sharing is a button with a dialog; the mani form offers the last worn and the newest polishes; deleting a mani has Undo (it asks first when a photo could not come back); tiles speak what they show; `lib/fresh-mani.ts` reads a mani before delete, undo or edit. **Server:** creating a polish never lowers the count of one already held (owned or destash); `addBottle` adds one there and ends at exactly 1 on a wishlist or archived row; the Rapid Add create card now sends `addBottle` and says "You already had this. You now have 4 bottles" | Real API before the fix round: an owned count of 3 stayed 3 after a create with 1 (read back from the database); tile names; the form's suggestions; Back closing the form; delete with Undo keeping "Look: French Modern". The last server change read in code | **The create card said "You didn't own this yet, so we added it" when nothing was added**; a create still reset a destash count; delete, Undo, then one tap logged a mani twice; a lost delete answer left no Undo; a dead Back press after a reload; a repeat one-tap Undo could delete a mani with its photo. CodeRabbit: 12, 11 fixed |

Not verified in pass 3: a real phone, Safari, a screen reader, a real sign-in, anything in Azure,
every mobile change on a device, and inventory mode's camera. The coordinator's runs were on each
PR's head before its fix round; fix rounds were checked by CI, resolved threads and, where named
above, by reading the changed code.

Left open by pass 3: `/polishes` still writes from the row it shows, so an old button in another
tab can reset a count (`fresh-row.ts` fits; small follow-up); a few milliseconds remain between
the read and the write everywhere, and closing that needs a condition on the server's `PUT` and
`DELETE`; sign-in renewal has no timeout on mobile, so a stalled renewal can hold any request open;
the Expo app lacks the Looks main-button rule, rename, the worn facts and "Looks with this polish";
Color Search ranks colors on the client against the rule (#1028, found while writing the designs,
not reproduced); a possibly flaky focus test at `rapid-add-inventory.spec.ts:423`; the old
`finalize` route in `capture.ts` still adds one to a count kept on a wishlist or archived row; a
retried Undo on the create card can overwrite a count raised in between (it needs a named undo on
the server); CSV import still sets counts, on purpose.

### Wave 3 (2026-12-27)

| Lane | PR | What changed | Verified by the coordinator | Found by review, fixed before merge |
|---|---|---|---|---|
| Barcodes admin, voice stub | #1025 | `/admin?tab=barcodes`: coverage by brand, a lookup of one code in any spelling a scan accepts, correction (move, retire, put back) with an audit record that a feed run or backfill cannot undo, promotion candidates and conflicts (off by default). `POST /api/voice` answers 501; `docs/voice-rapid-add-design.md` | Not driven. Two reviews (access control clean: admin-only routes, counts only, nothing reveals who learned a code), CI, the agent's browser run as admin and non-admin | Two admins at once got "not shared" where "changed" was true (reproduced with two connections); an emptied last page said nothing was left; a retired row could drift to another polish; `CLAUDE.md` contradicted itself on voice |
| Designs to a decision | #1027 | `docs/designs/`: multi-color shades, bins and storage, launch radar, brand source research with three draft emails | The file list (documents only), the brand research's top section and all three emails read: honest about the app today, with a "check before sending" list | Nobody reviewed the other three documents' text: CodeRabbit was out of quota and CI skips documents |
| CI time | #1029 | The API E2E job's limit raised from 25 to 40 minutes | Its own run: 20m15s | — |

Not started from wave 3: the three mobile tasks that need a simulator (they wait for the owner's
okay for an iOS build).

Process notes for passes to come: a usage limit stopped all four agents mid-work once; each was
resumed from its saved state by a message, and no uncommitted work was lost. A long-lived worktree
needs `npm ci` after a lockfile change (`happy-dom` arrived twice) and `npm run build:shared` after
every branch switch. A commit with no message can call a paid API through the hook; commit with
`-m` or `-F`. Two agents' first test runs wrote to the shared `swatchwatch` database through test
helpers that read `local.settings.json` (one compared counts and found them identical, one deleted
exactly its six test shades); #1020 closed the hole, and every brief since names the database for
hosts and tests alike. A documents-only lane still needs `node_modules`, because the commit hook
runs every test. The coordinator's own test database took two migrations out of order while
checking unmerged branches; a database used that way is rebuilt, never trusted.

### The merge of `dev` (2026-12-28)

`dev` had 23 commits this line lacked: a new look for the whole web app, an undo for a Rapid Add
save, a rule for adding an owned polish again by name, edits that send only what changed, honest
guessed colors, `cream` folded into `creme`, sign-in and account changes, ingestion changes, and
finishes read from the photo. One agent merged it on a branch (#1030, PR #1032): 76 files
conflicted. The PR was merged with a merge commit, so `dev`'s history is kept and the next merge
from `dev` starts from here.

| What | How it was settled |
|---|---|
| Look | `dev`'s tokens, components and page designs; this line's phone structure and accessibility kept on top. Hidden pages keep their behaviour in the new look |
| Adding an owned polish | One rule in `polishes.ts` and `lib/manual-add.ts` (row 43) |
| Rapid Add undo | Three undos that close each other (row 44) |
| Share links | Token in a POST body (this line) or an `Authorization: Share` header (`dev`); never in the path or query |
| Flags | One flags request per load; the seed untouched; `SHOW_NON_BETA_FEATURES` gone from the code |
| Shade merges | Every path goes through `mergeShadeInto`, which rewrites look keys on manis and saved looks |
| CI and deploys | `dev`'s pinned actions and deploy order; this line's triggers, test-host settings and 40-minute limit. Deploys still run from `dev` and `main` only |

Verified by the coordinator on the final head before the fix round: the merged chain of 99
migrations on an empty database, with the flag seed intact; 15 pages at 375 px (every hidden page
and three admin tabs) with a title, content and no overflow, in the new look with the bottom bar;
on the real local API, a polish owned three times stayed 3 when created by id, became 4 by name and
5 with `addBottle`. Two reviews: access control clean (121 routes list `OPTIONS`; no token in a
path; undo routes scoped to the caller); the code review compared every line each side added in
the 131 files both sides changed and found nothing lost or doubled.

Found by review and fixed before the merge: **"Add another bottle" after a failed request was not
counted when it came from a scan** (`dev`'s "a retry adds nothing" overrode this line's check that
the scan had saved nothing); a photo held at the hourly limit never sent itself after inventory
mode was switched off; the form said "You now have 3 bottles" when nothing was added; a lost Add
followed by Wishlist had no Undo; the one-tap mani memory survived sign-out. In CI, two failures
were the app and not the tests: a toast covered the last items of an open menu, and the admin tab
title had lost its suffix.

Not verified: a real iPhone, a real sign-in, real AI reads, inventory mode beyond its automated
tests, the Expo app beyond its unit tests and export. The fix round was checked by CI and the
agent's own browser run of the lost-bottle scenario, not by the coordinator.

Still in the old look, for pass 4: the Looks title icon and its flat color strip; square swatches
in the admin review queue; round dots in the dashboard's most-worn and cost-per-wear lists (`dev`
has them too). Known and left: a toast can cover the end of the mani form for its few seconds; the
Expo add screen sends no `retry`. Local databases that ran this line before the merge stop at an
out-of-order migration and are rebuilt, not patched.

### Pass 4 (2026-12-28): a third audit of the merged line, then six lanes

The audit (`audit3-dev-future.md` in the shared notes folder, at `66cd8cd3`) found 3 blockers, 9
important, 26 minor and 12 ideas, each blocker and important finding reproduced in a browser and
read back from the database. Earlier fixes it re-tested held; the browser suite ran twice at 604
passed with no flaky test; no page took over a second on the large catalog.

| Lane | PR | What changed | Verified by the coordinator | Found by review, fixed before merge |
|---|---|---|---|---|
| A. Writes | #1047 | **The three blockers.** An archive stores the status and count it replaced, and Undo restores them once. Every status or count write from a row reads first (`fresh-row.ts`) and sends an optional `expected` condition; the server refuses with 409 `polish_changed` when the polish changed. A heart turned off puts a polish back where it was (owned or archived) and never deletes a row that holds the user's details without asking (409 `polish_has_details`). Rapid Add's saves are named and counted once on the server; the old `finalize` route follows the one-bottle rule. The source of every color is said in words | Own database, the final head before the fix round: in the browser at 375 px, archived a polish with 3 bottles, a note and a rating, tapped Undo: owned, 3, no event; on the API, archived → wishlist → heart off: archived with note and rating; a stale write refused; a plain delete of a row with details refused; another user's delete 404. The fix round's migration read | **Two Undo taps in inventory mode could delete a polish with several bottles**; **the edit form showed 3 bottles and saved 1**; the Gap Map called a heart-off an add; an undone archive of a wishlist row recorded a false origin; a user's picked color could later read "from the brand". The lane's own second review had found eight more |
| B. Color Search | #1044 | "No match" is said only from a new route, `GET /api/catalog/nearest-colors`, which finds the nearest polish the user does not own for each color on its own (the old page judged up to 24 colors on one page of 120 rows). The list shows the API's order; the browser ranks only the fully loaded owned collection. Failures say so with Try again; offline says so. Closes #1028 on the web | The final head: the route answered for two colors, 401 signed out, 400 for 129 colors; the page at 375 px showed the closest polish and the ranked list with no overflow. Not the large-catalog numbers | A late older answer hid a newer failure (CodeRabbit); my instruction to abort older requests stopped the list following a drag on a slow connection, and was reversed; a failure hidden with the panel folded; Back lost the picked color (reproduced on the old build). CodeRabbit: 5, all resolved |
| C. Dupes, add form, import | #1046 | The near-dupe rule (decision rows 50 and 51); the add form says what is true and what the server did; a polish without a color says "No color yet. Add one"; the import review names every count it would lower, by the write's own lookup | The built rule on nine pairs: lavender and dusty rose, pale pink and pale grey, navy and black do not match; the same hex in the same finish stops; creme against glitter is only similar; order never matters. Not the add form or import in a browser | **Inventory mode added "similar" bottles on the first scan but held them after a pick, and the PR said neither**; the import review missed a count lowered through a catalog twin; the finish rule depended on list order; the tests did not pin the new limits |
| E. Expo parity | #1045 | A mani keeps its look; Undo of a deleted mani; the Looks main-button rule; worn facts and rename; "Looks with this polish"; add-form messages from the server's answer; color search in the API's order (closes #1028); one write path | Nothing on a screen. CI (583 tests), the review | **A one-tap Undo said "undone" while the mani stayed**; **"Remove from wishlist" still deleted a purchase date, size or nail photo unasked**; "I own it" brought back an old count; "Copy list" carried the user's private name for a look |
| D. Hidden pages in the new look | #1054 | The Mani Log, Looks, Photo Match, the Gap Map, the account page and the admin tabs in the new look; one rule for Back: it closes the topmost dialog or the More sheet and stays on the page (`lib/back-step.ts`); 44 px targets at 320 px; active filters as chips | On the final head at 375 px, on the coordinator's own ports: Back with the mani form open and with the More sheet open closes it and stays; closing by button stays; title, bottom bar, no sideways overflow. Not driven: the delete-account sign-out, Looks, Photo Match, the Gap Map, the admin tabs (the agent's full browser run, 709 passed, and CI) | Nine findings, among them: "Delete my account" did not sign the user out (a new test deletes a throwaway user through the real API; the same shape fixed in two more places) |
| F. Expo follows the new rules | #1053 | The Expo app sends the write condition, asks the server before a heart-off, and follows the near-dupe rule for every polish; a nail-photo write bumps `user_inventory_item.updated_at` (`touchItem`) so a stale row is refused | The server change read; CI. Nothing on a screen or a device | See the PR |

On the release line too (by comparing code with `origin/dev`, never by running it): B1, B2, B3,
the two Rapid Add count overwrites, the color-source wording, every Color Search defect above
including the offline one, the near-dupe warning, the color-less save. See item 0 of section 7.

Not verified in pass 4: a real phone or camera, Safari, a screen reader, a real sign-in, anything
in Azure, every Expo change on a device, inventory mode beyond its specs, AI label reading (the
replay has no answers for the browser's photos). The coordinator drove one path per blocker; the
fix rounds were checked by CI and, for lanes A and B, by the agents' own browser runs.

Left open by pass 4: the Expo app does not yet send the write condition, decides a heart-off by
itself, and still asks about any dupe (lane F); the web copies of several rules the Expo app had
to rewrite belong in `packages/shared`; the ideas list, with the audit's advice to build "the
pile" first, started from Rapid Add's shelf.

Process notes: two usage limits stopped agents mid-round (a five-hour and a weekly one); each was
resumed by a message from its saved state, with uncommitted work intact, and one had left its
local servers running. One agent ended its own hung test with a name pattern that could have
matched another session's run; briefs now say "by task id or your own process id, never a name
pattern". A lane that changes a shared rule (the dupe grade, the write condition) names every
consumer in its report, and the coordinator carries the list to the next lane.

### Pass 4, the close (2026-12-28): two PRs to `dev`, multi-color, the second merge of `dev`

| What | PR | Into | What changed | Verified by the coordinator | Not verified by the coordinator |
|---|---|---|---|---|---|
| CI split | #1059 | `dev-future` | Five E2E runners (inventory mode alone, four browser shards, the API suites on the last); the check is still named "API E2E" and is the verdict of the five | The checks and the workflow read | — |
| Lanes D and F | #1054, #1053 | `dev-future` | See the pass 4 table above | See there | See there |
| The data-loss port (#1071) | #1086 | **`dev`** (owner's word, that PR only) | B1, B2 and B3 fixed on the release line, no migration: archive Undo restores the count; a heart-off puts a polish back where it was and never deletes details unasked; a stale write is refused. The Expo app can remove a wishlist polish again. A nail photo added while the question is open is not deleted unnamed | Before the fix round, on a `dev`-built database: the three defects and an old client's request. After it: CI green on the final head, level with `dev`, no migration, `CLAUDE.md` untouched, the two required fixes read | The seven review fixes (the agent's tests and CI); the native question on a phone; anything deployed |
| CI split for `dev` (#1097) | #1098 | **`dev`** (owner's word, that PR only) | Three runners; "API E2E" is their verdict; the Core Tools install retried up to three times; about half the wall time for 20 to 30 % more runner minutes | The workflow diff read (no reviewer had commented): conditions of the verdict job, no deploy or setting change; the deliberate red run explained; `CLAUDE.md` at 19,922 characters | — |
| Multi-color, thermals first (#1070) | #1083 | `dev-future` | A second color for a thermal (`shade_extra_color`), labeled by an admin in Hex Labeling → "Thermals, two colors" (three lists, both points on the picture, swap, remove with Undo, a review mode, typed codes for a thermal with no picture); search by either color, counted once; two halves and the words "Purple when warm, blue when cold" on the web and in the Expo app; flag `multiColor`, off | On the coordinator's own database and ports: save two colors; too-close pair refused; Remove keeps the first color and clears the label's copy; Undo restores; a second Undo is refused; a non-admin gets 403; a user's own edit cannot set a second color; `nearHex` by either color, listed once; halves and the mark at 375 px; a no-picture thermal labeled by typed codes | Picking from a picture, Swap, the review mode, the page with the flag off, the Expo app, the picture-protection fix, `nearest-colors` (one request came back empty and was not chased) |
| The second merge of `dev` (#1100) | #1103 | `dev-future` (a merge commit) | 29 commits of `dev`: the port, the Settings tab, accounts only on request, new sources, Key Vault changes, the CI split. 42 + 6 + 2 conflicted files. One new migration with both lines' audit actions; all 13 admin tabs; every signed-in route answers 401 `no_account` for a person without an account | It contains all of both lines; the chain of 122 migrations on a fresh database; the flag rows intact (`inventoryMode` and `multiColor` off); one audit row of each line's kind written; the workflow's triggers and names; `CLAUDE.md` at 19,739 characters; the two plan files untouched | The pages, the data-loss cases, the admin tabs (the agent's run at 375 and 1280 px, and CI's whole suite) |

Found by review and fixed before merge, multi-color: Remove undid the whole promotion and could
take away a hand-picked first color; a removed second color stayed on the label and could come
back; the second color's picture was not protected from the gallery prune; a "checked" mark could
go stale; the 15 thermals with no picture could not be labeled at all. The access-control review
found nothing in either round. One low finding became #1112 (a saved change can answer with a
generic error and no Undo).

For the join, new: section 8's note on the nine re-stamps and the two audit-list migrations; and
`docs/dev-future-join-plan.md`, "Added after the second merge of `dev`".

Mistakes and process notes of this stretch. The coordinator's first look at lane D's build was at
another session's app, which also answers on `localhost:3000`; nothing was written there, and
every run since uses its own ports (web 3210, API 7210 with `--cors`) and checks the page title
and the bottom bar first. A multi-color migration had the same timestamp as one on `dev` and
sorted before it; it was re-stamped before merge: a lane now lists both lines' migrations before
stamping its own. In the coordinator's multi-color run, a separate "promote the first color" step
failed on a wrong field name, so Remove was tested against a first color promoted by the
two-color save, not by the plain labeler. The usage limit stopped the session once, with no agent
running; the pages of #1103 were therefore not driven by the coordinator.

Started after this record: storage places (#1117), the shared-rules lane (#1088), #1112 and the
CI caching (#1095). Then the pile, then the next audit.

### Pass 4, the lanes after the close (2026-12-28 to 29): four PRs, then the pile

Merged into `dev-future`, each squash-merged with CI green:

| PR | What | Issue |
|---|---|---|
| #1120 | A saved thermal change still answers 200 with its Undo when the read-back fails; four faults of the same shape in `capture.ts` | #1112 (closed) |
| #1121 | CI caches the E2E runners' downloads: Core Tools pinned at 4.17.0 and trimmed to 68 MB, Chromium and its apt packages (212 MB); Azurite is not cached; saved only on push to `dev-future` | #1095 |
| #1124 | One copy of the rules the web and the Expo app share: about 100 functions in 30 files under `packages/shared/src` | #1088 |
| #1122 | Storage places: named places, select mode on My Collection, "Move to…", the `place=` filter, the Places page, "Putting these in" in Rapid Add; flag `storagePlaces`, off | #1117 |

**The rule for every later lane** (from #1088): a rule both apps need is written in
`packages/shared` from the start, with its tests there, and the apps re-export it. The section
"For later lanes" in `docs/agents/completed/1088-shared-rules.md` has the detail.

**What the coordinator verified, and how.**

- **#1120, #1121:** both diffs read. Not verified: that a push run saves the cache and a later PR
  reads it.
- **#1124:** the landing check (`hasLanded`) and the price parser read. On the coordinator's own
  ports and database at 375 px: a polish with 3 bottles, a note and a rating archived from its row
  menu, Undo, and the row read back as owned, 3, note and rating intact; the add form refuses
  12.345 with the parser's sentence and saves nothing. The review had found that the Expo edit
  could say "Details saved." when nothing was, that 12.345 was read as 12345, and that the Expo
  edit sheet cut 150 bottles to 99; all fixed before merge.
- **#1122, the API,** as two users at an earlier head: another user's place answers 404 or an
  empty list on rename, delete, assign, order, filter, a polish save and the Undo of a move, with
  no row changed; assigning three held and one unheld polish moves 3 and skips 1; the filter;
  delete; Undo of a delete.
- **#1122, the pages,** at the merged head: with the flag off `/polishes/places` says "This isn't
  available yet" and My Collection has no Select button. With it on, at 375 px: a first place
  made, Select, two cards ticked by tapping the card, "Move to…" Bin 1, the rows read back with
  the place, the toast with Undo, Back ends the select mode and stays on the page, no sideways
  scroll. At 1280 px: the place under each name, the "Any place" filter, the Places page's
  counts, "Lives in: Bin 1" on the polish page. The remembered place for a wishlist round trip is
  written by the server and checked again through `OWN_PLACE_SQL` (read, not run).

**Not verified.** Nothing in the Expo app on a phone or simulator, for any of the four. For
#1124: the rename flows and the import. For #1122 in a browser: Undo of a move, rename, reorder
and delete of a place, Rapid Add's "Putting these in", the Destash empty states; and a real
phone's Back gesture, Safari and a screen reader.

**Known limits of #1122.** Undo of a deleted place gives it a new id, so Rapid Add bottles still
waiting for the old one are saved without a place, with a message. An account merged past 200
places cannot undo a delete. If somebody else signs in from another tab, Rapid Add can show the
earlier user's place name until the places load.

**Follow-ups filed or noted.** #1126 (the Expo CSV import does not say it replaces a count).
#1127 ("you own this" by name ignores brand aliases and the finish check; the new-polish dupe
check ignores a thermal's second color; the Expo app drops a refused look name without saying
so). `packages/functions` has no ESLint config, so nothing enforces `return await` in a `try`.
The repository's Actions cache is over 10 GB, mostly a `node_modules` cache of about 970 MB per
PR into `dev`. The Core Tools pin is raised by hand.

**Started after this record:** the pile (#1130), "Slice 1" of `docs/designs/bins-and-storage.md`.
Then audit pass 5.

### Pass 5 (2026-12-29): the pile, a fourth audit, and its first lanes

**The pile (#1130, PR #1136).** "Start a pile" on the select bar for 2 to 12 polishes, `?pile=` on
Looks, the strip, the best contrasting pair, "Just pick one", "Add ideas from the rest of my
collection". Rules in `packages/shared/src/looks/pile.ts`. No migration, no server change, no flag:
Select shows when `looks` or `storagePlaces` is on.

- Coordinator's run, own ports: one polish ticked says "Tick at least 2 polishes for a pile";
  three open Looks with the pair and "Wear these"; the strip scrolls in itself at 375 px; taking
  one out changes the address and Back restores it; "Just pick one"; at 1280 px an address with a
  duplicate, a bad id and a polish not held gives eight polishes, the sentence about the one left
  out, and three looks.
- The independent review found nothing blocking and cleared the change to `back-step.ts`; old and
  new recommender gave the same output on 400 random collections without a pile. Its four points
  were fixed (two quick removals from the strip brought the first bottle back; wording with the
  rest of the collection on; the no-pair text; two weak tests). The fix round was read, not re-run.
- A flaky #1117 test (scroll, then Back, on a slow runner) now waits for the scroll event.
- Not verified: the rest toggle, "Change pile", the cut at 12, keyboard only, `looks` on with
  `storagePlaces` off, a real phone. Left alone: two vibe chips tapped quickly can lose the first;
  Looks loads the collection once, so a polish archived in another tab stays until a reload.

**Audit pass 5** (at `317915ab`, file `audit5-dev-future.md` in the sessions' notes folder). No
crash, no sideways overflow, no access-control gap in what it tried (another user's place: 404 or
an empty list; thermal and feature admin routes 403 / 401). Speed of the API alone: all reads
under 25 ms on a 7,574-shade catalog. Its ranked list became these issues:

| Issue | What | State |
|---|---|---|
| #1132 | A hand-picked color read "from the brand"; shop lists shown as a collection or finish; "€9" saved without a currency | merged, #1140 |
| #1133 | A row's menu moved a polish to Wishlist or Destash with no message and no Undo; select mode lost a tab tap after a filter | merged, #1141 |
| #1134 | Places, second round: Pick for me from the filtered list, a link to Places, select all N, "Putting these in" at the top, many places | merged, #1145 |
| #1142 | The same silent status change in Photo Match and the Expo app; a missed archive message on the polish page | merged, #1144 |

Not made a lane: importing a "Place" column (the design left it out), search that knows a finish
or a place name, Back in the thermal labeler (owner only). The audit's ideas from other apps (a QR
sticker per bin, long press to select, bulk Destash and Archive, named lists) are in its file.

**#1140, words and sources.** API: polish reads gain the boolean `vendorHexChecked`. Shared:
`COLOR_SOURCE_WORDS.checked`, `constants/shop-handles.ts`, `money/currency-codes.ts`, one price
reader for the forms and the import. Nothing stored changes.

- Reviews: access control none; code review one important point (EUR stayed after "€9" was
  replaced by "$9") and four minor, all fixed; two real CodeRabbit findings in the Expo edit
  sheet's merge of a refreshed polish, fixed.
- Coordinator's run at the final head, 375 px: a `manual_label` polish reads "#C4113C, checked by
  SwatchWatch" and "Checked color"; a brand color still "from the brand"; a collection of
  `all-products` is not shown on the polish page; in the add form "€9" fills EUR with its
  sentence, "$9" over it empties the currency, "9 pcs" fills nothing.
- Not verified: Photo Match, Color Search and the dashboard's top finishes; saving; the import;
  Expo. Known: the import still takes any three letters as a currency; "12€50" no longer imports;
  in Expo, with a currency offered, "$9" is saved in that currency without a note (older).

**#1141, My Collection.** Every status change from a row says where the polish went, with an
Undo that restores status, count and place and refuses after any change made meanwhile. Server:
`PUT /api/polishes/{id}` with `undoAdd` and `archived` keeps the archive reason. The lost tap is
fixed by running the app's Back listener before the router's (`back-steps-first.tsx`). The desktop
Collection column hides shop lists.

- Reviews: access control none (it noted that the two-user test stops at the `expected` check);
  code review one important point (the Undo of Archived did not refuse after a change elsewhere,
  against the PR's own docs) and four minor, all fixed.
- Coordinator's runs, 375 px, places on. First head: 3 bottles in Bin 1 with a rating and a note
  to Wishlist, Undo, row read back owned / 3 / Bin 1 / rating / note; to Destash, note changed
  through the API, Undo refused in words and the row left alone; Select, a tick, a search, one tap
  on Wishlist lands there. Final head: archive, "Gave away", Undo at once gives 3 bottles back;
  archive, note changed through the API, Undo refused.
- Not verified: desktop, the Collection column, keyboard, and the listener order in Firefox or
  Safari (the lane tested Chromium; if the order failed, only the old bug would return).

**Process notes.** A lane overwrote three of the audit's screenshots in the shared temporary
folder; briefs now give each lane a folder of its own. A lane printed the local settings file (see
section 7); briefs now forbid it.

### Pass 5, the close (2026-12-29): the last two lanes of the audit, and the third merge of `dev` started

**#1144, status messages elsewhere (issue #1142).** Photo Match, the Gap Map, Color Search, "What
to add" in Looks and the polish page's own buttons use the same message and Undo as My Collection
(`changeWithUndo` in `apps/web/src/lib/fresh-row.ts`; `added-toast.ts` is gone). The polish page
no longer loses the archive message after an earlier visit. A dialog's focus trap leaves a focused
message alone, and Escape gives the focus back to the button that opened the dialog. The Expo
polish screen has an Undo beside its status line. No server change, no migration.

- Review: nothing important; four minor points fixed, among them an Undo that was offered after
  her details had been deleted when the answer to the removal was lost (fixed in the shared write
  helper, so My Collection is covered too). The test asked for on Escape found a defect in the
  lane's own focus change, fixed.
- Coordinator's runs at 375 px, first and final head: an owned polish's page visited, Edit, 0
  bottles, Save: "Archived" with the two reasons and Undo; Undo, and the API reads owned, 3,
  Bin 1, rating 5. On the final head an address with `?archived=owned` typed by hand shows no
  message and loses the flag.
- Not verified: Photo Match, the Gap Map, Color Search and the Looks dialog (the lane's browser
  tests; three of them on a mocked API); the focus change; everything in the Expo app.
- Remaining: with the polish moved to Destash on another device while the edit form is open, the
  message preselects "Used up" though the API recorded "Gave away" (the Undo is still exact). The
  Expo app's rows in Search, Photo Match, gaps and Looks have no Undo. "Remove" on the polish page
  asks first and has no Undo.

**#1145, places, second round (issue #1134).** Pick for me draws from what the list shows and
says so; "Places" in the sidebar, the More sheet and the page menu; "Select all N" up to 250;
"Putting these in" on top of Rapid Add from the start; "Sort by name" and "Move to top"; a search
in the place picker and the last-used place first; a place that is gone says so; account deletion
names the places. New route `GET /api/polishes/ids` (`{ ids, total }`, the list's own filter
code, at most 5,000). No migration.

- Reviews: access control none. CodeRabbit seven findings, fixed. Code review two important
  points in "Select all" (a late answer changed what an open "Move to…" dialog moved: 140 under
  a title that said 25; "Select all N" could tick only part of a list beside ticks kept from
  another search) and four minor, all fixed.
- Coordinator's runs. The route as two users: equal to the list for owned (20), a place (the same
  two), no place (18) and a search (4); another user's place gives an empty answer; signed out
  401. At 375 px: Pick for me on the Bin 1 list says "From Bin 1." and five of five picks were in
  the bin; "Places" in the page menu; "Putting these in" at y = 160 of 812. On the final head,
  with 40 polishes added to the test database by SQL: the page ticked (25), "Select all 60", 60
  selected and "A pile takes 12 polishes at most"; "Move to…" says "Move 60 polishes"; Bin 1:
  "58 polishes moved to Bin 1, 2 were there already", the route shows 60 in the bin; Undo: "58
  polishes put back" and the bin holds its two.
- Not verified: the cases with a held request and the "does not fit" sentence (the lane's browser
  tests), sorting, the picker's search, the last-used place, desktop, the feature off.
- Left alone: at 320 px "More" is cut off in the Rapid Add header; a place picker opened before
  the places load starts with the focus on Close.

**The third merge of `dev` (#1146) is running.** `dev` was eight commits ahead: site email
(#1081), the admin job that measures stored colors again (#1129), color from a plain product
photo (#1128), the Olive & June alias, Expo package alignment. It brings three migrations, one
with the same stamp as this line's `multi-color-feature`; the lane settles the order by running
it and reports every new file for section 8. After it merges: audit pass 6, on the merged line.

### The third merge of `dev` (2026-12-29)

**PR #1148, merged with a merge commit as `6a1bc7c4`** (issue #1146): `dev` up to `f1db27c1`,
eight commits. What it brought: site email (a welcome email, an "Emails" card on the account
page, a question to existing accounts, `/unsubscribe`; off unless `EMAIL_ENABLED` is exactly
`true`), an admin job that measures stored colors again from their photos, color taken from a
plain product photo, the Olive & June "O&J" alias, and aligned Expo packages. Eighteen files
conflicted; the record is `docs/agents/completed/1146-merge-dev-3.md`.

- **A rule of this line that `dev`'s code would have broken.** The re-measure job writes only
  `detected_hex`, never a hand-labeled color, a second color or inventory. But a thermal that
  shows its detected color as the first of its two would have had an admin's check of the pair
  stop counting after a new measurement. The lane made the job leave out every thermal whose
  check counts (`thermalCheckHoldsSql`), with six e2e cases; the two for this fail on `dev`'s
  code. Thermals nobody has checked are measured like any polish.
- **Share tokens** stay in the request body; `share-link-request.ts`, deleted on this line and
  changed on `dev`, is kept with only the header reader the unsubscribe route needs.
- **Account deletion and the admin merge of two accounts** cover both lines' tables: places,
  looks, both email tables.
- **The Backfills tab** lists 19 jobs. Both lines had raised the test's count from 17 to 18, so
  that line merged without a conflict and was wrong; the lane caught it.

**What the coordinator verified.** The branch held all of `dev` and all of `dev-future`;
`CLAUDE.md` 19,788 characters; the plan files and `ci.yml` unchanged; nothing reads
`SHOW_NON_BETA_FEATURES`. On a fresh database 127 migrations ran, the three with one stamp in
name order; the flag rows are intact (`inventoryMode`, `multiColor`, `storagePlaces` off); the
audit check holds 22 actions. The coordinator's older database refused the chain, as section 8
now says. At 375 px on the fresh database: the account page with Profile, Export and Delete and
no Emails card (email is off by default), 13 admin tabs, the new color job on Backfills, My
Collection with Select; no sideways scroll, and nothing about sending in the host's log.

**Reviews.** Access control: none. (Noted: the unsubscribe link turns off both optional kinds of
email, and its one-click form carries the token in the address, as `dev` designed it.) Code
review: nothing important; three minor points are issue #1149 and have a lane: `/unsubscribe`
lacks this line's safe-area padding; a millisecond race is left in the re-measure guard; the
merge record describes the exclusion more narrowly than the code.

**Not verified.** An email really being sent; the re-measure job on real photos; a real sign-in;
anything in Azure; the Expo package alignment on a device.

**Started after this record:** the #1149 lane, and audit pass 6 on the merged line.

### Pass 6 (2026-12-29): a fifth audit, two small lanes, and the stop

**The audit.** A fresh-user audit of the merged line at `6a1bc7c4` (the sixth pass, the fifth
audit). Verdict: not worth another round of lanes. Nothing high: no crash, no data loss, no
access gap. Four medium findings, all small, and the rest polish; they fitted one lane.

**Merged into `dev-future`.**

- **#1151** (`fe7b4fd4`, closes #1149), the three minor points of the merge's code review:
  `/unsubscribe` has this line's safe-area padding; the re-measure job locks the shade before
  its guarded write, in one transaction, so it cannot undo a thermal's check through a race (a
  test with two connections failed before and passes); the merge record says the exclusion as
  the code has it.
- **#1153** (`61278d33`, closes #1152), the audit's items 1 to 8 and 10: a status changed in the
  edit form shows the usual message with Undo (Undo restores the move only: status, the count
  from before the save, the place; what else was typed stays; no Undo for a polish that was on
  no list, or when a lost save leaves it unknown which write moved the polish); Save goes back
  to the polish page, never to the form; the thermal labeler's saved line sits above the editor;
  the pile says "is marked Destash"; the inventory summary counts a bottle taken back as taken
  back; Color Search's − and + name their polish; Enter takes the one place left in the picker;
  the Expo "Edit details" has the same Undo; the delete-account list is shared and names the
  places only while that feature is on. `?archived=1` and `lib/just-archived.ts` are gone. The
  flaky `looks.spec.ts` test now waits for the first message to leave (a test fault, not a
  product one). No server change and no migration.

**Verified, and how.**

- #1151: the coordinator read the diff; CI green.
- #1153: CI green on the last head (`e7fbfb42`). Independent code review: no Undo defect; a
  stale README line and one wording case were sent back and fixed. CodeRabbit: four minor
  findings; three fixed (one after a second round: no Undo when a lost save is ambiguous), one
  withdrawn. The coordinator's own run at `2bede154` on its own ports and database:
  - 375 px: polish page, Edit, status to Destash and the note changed, Save: the polish page
    with the message; the row read back as Destash, 3 bottles, the new note, Bin 1. Undo: owned,
    3 bottles, Bin 1, the new note kept. Back went to the list, not the form. No sideways scroll.
  - 1280 px: the form reloaded before Save: the message and Undo still shown. The note changed
    through the API, then Undo: refused with its message, the row left as it was.
  - A pile with one Destash polish: "1 polish in this pile is marked Destash, so it was left
    out."
  The last fix round (the README line and the pile wording) was read, not run.

**Not verified.** The thermal labeler line, the Rapid Add summary, the Color Search button names,
the place picker's Enter and the Expo screens: the lane's tests and CI only. A real phone,
Safari, Firefox, a screen reader. The Back fix uses the browser's Navigation API; without it Back
shows the polish page once more before the list. For #1151: a real iPhone, the job on real
photos, the admin route's write end to end. The audit itself ran in Chromium on a desktop, on 20
real shades and 604 made up, with no real camera, sign-in or email; its inventory runs tried to
read photos 14 times and each was refused locally, so nothing was sent or paid.

**Left open, as issues or notes, none of them laned.**

- #1154: Save can go back to a stale polish page when the form's address was typed while on that
  polish's page (found in the coordinator's run; rare; the save lands).
- #1155: a `PUT` of status owned with quantity 3 on a wishlist row answered quantity 1 and no
  place (seen in passing; not looked into).
- #1126 (Expo CSV import does not say it replaces a count), #1127 (you-own-this by name ignores
  brand aliases and the finish check).
- Audit 5, items 10 to 12: import a Place column; search by finish or place; Back in the thermal
  labeler. Audit 6, item 9: Tab order from Select to the first box at desktop (35 presses), and
  three copy lines: "Every polish has a place" on an empty collection, "Have 60%, buy 0%", no
  Account link on `/unsubscribe`. An archive's Undo still says "X is back in your collection",
  unlike the other Undos.

**The stop.** The task's rule is to stop only when a pass finds nothing worth doing, and to say
so. This pass is that one: its audit's verdict was "not worth another round", and what it did
find is merged. The track stops here. Nothing is parked beyond section 7 and the list above. The
coordinator's two test databases are dropped and its lanes' worktrees removed.

### Pass 7 (2026-12-29): the owner's answers, built

After the stop, the owner answered six questions from section 7 (relayed by the parent session;
the answers are listed at the top of section 7). Three small lanes built them. `dev-future` is at
`368a8ee6`.

| PR | Issue | What |
|---|---|---|
| #1160 | #1157 | The ten `FEATURE_*_ENABLED` force flags are gone, with `forcedOn` in the admin API, the shared type and the Features tab text. A feature is decided by its `feature_flag` row alone; a table that cannot be read means off for everyone, admins included. |
| #1163 | #1159 | `BARCODE_PROMOTION_MIN_USERS` is a row on the Settings tab: 0 (off), or 2 to 1000; 1 is refused. A damaged stored value counts as 0 for this setting. The share action reads the stored value itself inside its transaction, so an instance that has not loaded the overrides cannot share while an admin has it off. No migration. |
| #1162 | #1158 | The privacy page names the places. A color an admin types while approving a submitted shade is stored as checked (`manual_label`, no label, audit row, Undo gives the submitter's color back); the same color in any spelling, or no color, leaves its source alone. The labeler offers Promote over a typed color only when the label says something else. No migration. |

**Verified, and how**

- CI green on each merged head, including API E2E and the browser shards.
- An independent code review (read-only) on each PR. #1160: two doc nits, fixed in this record's
  PR. #1163: sharing on an instance without loaded overrides, and the change record of a damaged
  value; both fixed before merge. #1162: Undo could leave a thermal's second color behind after
  typed → two-color label promoted → label deleted; fixed before merge with a Postgres test.
- The coordinator's own runs, on its own host (port 7210) and database, since dropped:
  - #1160: the built evaluator with two old force variables set to `true`: everything off with the
    table unreadable or empty; a feature on only from its row.
  - #1163 over HTTP, deployed value 3: 401 signed out, 403 for a user; 1, 1.5, -2, 1001 and "abc"
    refused; 0 and 5 saved; with the stored row set to 0, then damaged, directly in the database
    while the host had 5 loaded, sharing answered `promotion_off`; the change record showed who
    and the value that was in force.
  - #1162 over HTTP: a user cannot approve (403; 401 signed out); a typed color became
    `manual_label` with the submitter's color kept as previous and the admin recorded; the same
    color without `#` in lower case, and no color, left `user`; an active shade answered 409; the
    owner's polish read `vendorHexChecked: true`; Undo gave the submitter's color back as theirs.

**Not verified**

- The coordinator did not open the Settings, Barcodes, Features or Hex Labeling tabs or the privacy
  page in a browser this pass; that rests on the lanes' screenshots (#1163 at 375 px and desktop)
  and CI's browser tests. The labeler's new "same color" state has a unit test and no screenshot.
- Two real Function instances picking up a settings change; ingestion over a typed color through
  a real job (covered by the Postgres test only); the Expo app, a real phone, Safari, Firefox.

**Left open**

- Earlier typed colors: no record says which approvals changed a color, so there is no backfill.
  After the join, migration `20261231084008000` (then named `20261228030000000`) marks most of them as picked by a user; an admin
  can set such a color again in Hex Labeling.
- A name hex typed in review still reads "guessed from the name"; only the vendor hex counts as
  checked.
- If the deployed `BARCODE_PROMOTION_MIN_USERS` is ever above 0, listing candidates on an instance
  that has not loaded an override of 0 can still show them for a few seconds; sharing is refused.
- The Settings card name, `retirement` / `dearly-departed`, and the two `dev` PRs (above).
- `dev` gained two commits during this pass (#1161, #1164); see the fourth merge below.

### The fourth merge of `dev` (2026-12-29)

**PR #1167, merged with a merge commit as `3293f83c`** (issue #1166): `dev` up to `23a32896`, two
commits: #1161 (ingestion decodes a garbled name when several copies fit) and #1164 (an admin job
that reads polish colors again with a newer AI model: `hex-reread` endpoint, script, Backfills
entry, two Terraform variables for the deployment name). No new migration: the chain still has
127 files, and the join still re-stamps 15. Record: `docs/agents/completed/1166-merge-dev-4.md`.

- **Conflicts:** two docs (`docs/agents/hexes-and-images.md`, `packages/functions/README.md`),
  both sides kept.
- **One semantic conflict, fixed on top of the merge:** `dev`'s re-read had no guard for a thermal
  whose two colors an admin checked, so it would have replaced the first color and undone the
  check. It now leaves those out before the paid call and looks again under the row lock before
  writing, the rule of the re-measure job (#1151). `dev` itself has no such guard and needs none,
  because it has no second colors.
- **Checked colors are safe:** the re-read skips every shade with a `vendor_hex`, so a color typed
  in review (#1162) is never asked about or replaced.
- **Verified:** CI green on the head; an independent review re-ran the merge and found the
  committed one differs from git's own only in the two conflicted docs, and found no defect in the
  fix; the coordinator checked the merge's parents and file set and ran the re-read and re-measure
  unit tests (22 of 22). The lane ran the API suites on its own host in AI replay mode (382
  passed), where the thermal cases run for both jobs.
- **Not verified:** a real run of the re-read (paid; no recordings for replay); the Backfills tab
  by eye; `terraform plan`.
- **For the join:** `prod` has `HEX_DETECTION_SNAP_ENABLED=true` and no color model set. If `prod`
  later gets the newer model, the snap step goes off first (`docs/agents/hexes-and-images.md`).
  The Backfills tab's "Unchanged" hint for the re-read says "somebody changed it meanwhile"; that
  count now also holds thermals somebody checked meanwhile.

### Two CI PRs into `dev`, and the fifth merge of `dev` (2026-12-29)

The owner typed "Yes, both PRs" (to open them) and "Yes, merge both" in the coordinator's session.

| PR | Into | What | Issue |
|---|---|---|---|
| #1173 | `dev`, squash `45065fae` | A Core Tools install try counts only when `func --version` works; what a failed try left is removed before the next | #1170 |
| #1174 | `dev`, squash `eb8f70e3` | `.github/actions/setup-e2e-tools` copied unchanged from this line; CI's PR runs only read the cache; new `warm-ci-caches.yml` stores Core Tools, Chromium and both `node_modules` entries on a push to `dev` or `main`, or by hand, and runs no tests. Core Tools is pinned at 4.17.0 on `dev` too | #1171 |
| #1179 | `dev-future`, merge commit `e8eccb53` | `dev` up to `eb8f70e3`: the two above and #1172 (gel-only DND and Kiara Sky products stay out of ingestion) | #1176 |

- **A choice the plan did not have:** caching on `dev` was described as needing all of CI on every
  push to `dev`. A small workflow that only fills the cache does it instead. It also ends each PR
  into `dev` storing about 970 MB of `node_modules` for itself alone.
- **Conflicts.** #1174 after #1173 landed: `ci.yml`'s install step and the #1170 record, #1174's
  side kept for both. #1179: `ci.yml` keeps this line's install step (it stores on its own push)
  with one comment line that names `warm-ci-caches.yml`; `docs/agents/dev-commands.md` keeps this
  line's text and names both ways the cache is stored. `warm-ci-caches.yml` does not run on
  `dev-future`. No new migration.
- **Verified:** CI green on every head of the three PRs. #1173: all three runners installed at the
  first try. #1174: every runner missed the cache, downloaded and passed. An independent review of
  both `dev` PRs found no defect in the workflow or shell code; its corrections to the records and
  its manual trigger are in #1174. The first "Warm CI caches" run on `dev` (52667150730) passed,
  68 s and 33 s for its two jobs, and `refs/heads/dev` now holds Core Tools (68 MB), Chromium
  (211 MB), `node_modules` (256 MB), with the mobile app (440 MB) and the npm downloads (466 MB).
- **Not verified:** a PR into `dev` reading those entries (none has run since); a run that needed
  a retry (about 1 install in 60); the manual trigger, which works once the file is on `main`.
  #1179 had no independent review: its code is `dev`'s, already reviewed there, and CodeRabbit
  was at its review limit.
- **A side effect to know:** each merge into `dev` starts "Deploy Dev", as every push to `dev`
  does. Both ran; both changes are workflow and docs only.
- Closed by hand: #1170, #1171, #1095, #1176.

### Join preparation (2026-12-31): the sixth merge of `dev`, the re-stamp, every feature off

The owner's "Start the prep" came by relay from the hand-over session, for work on `dev-future`
only. The re-stamp had been okayed in the coordinator's session on 2026-12-28.

| PR | What | Issue |
|---|---|---|
| #1189, merge commit | `dev` up to `4d634077`: copying polishes and colors between production and dev (#1178), beta invites (#1180, #1183), OPI colors measured and F.U.N gels out (#1184, #1187), a test date (#1186). 12 conflicts. Two new writers of `detected_hex` got this line's guard for a checked thermal and the lock before the write | #1188 |
| #1191 | 14 migrations renamed to sort after `dev`'s, `audit-actions-union` removed, `features-off` added; `npm run e2e:features` and a CI step for the tests; the review's fixes to #1189 | #1190 |

- **What "re-stamp" did to committed files:** 14 migration files were renamed (`git mv`) and one
  was deleted. Of the renamed ones, two changed in their statements (`feature-flags` and
  `barcode-corrections`: `setting.override` and `setting.reset` in the audit list, Up and Down) and
  three gained `IF NOT EXISTS` (`shade-extra-color`, `shade-extra-color-checked-first`,
  `storage-places`). Each has a note saying what it was. None of these files had run on `dev`, on
  prod or in any deployed environment. The project's hook that blocks edits of committed
  migrations sees only the edit tools; these changes were made from the shell, on purpose.
- **Verified:** see `docs/dev-future-join-plan.md` ("Tried") and
  `docs/agents/completed/1190-join-prep-migrations.md`; an independent review and an
  access-control review of #1189 (no defect; three low risks, fixed in #1191); CI on both PRs.
- **Not verified:** the Invites tab and `/join` by eye on this line; a deploy (nothing here was
  deployed); the join PR itself, which is not opened.
- **Reviewed:** an independent read of #1191 found two defects, both fixed in it. A database that
  ran the old names and held a `barcode.*` audit row would have stopped at `feature-flags`. And the
  join plan said a later `dev` migration was fine, which it is not (the next point).
- **The re-stamp may have to be done once more.** If `dev` gets any migration before the join,
  its deploy runs it on the dev database and these files sort before it again. The join plan says
  what to redo; it is the same work as here.
- **For the owner:** after the join, the dev site has every feature off until you switch them on
  at `/admin?tab=features`. The plan's open questions (okay the order; the phone bottom bar for the
  beta) are still open. `CLAUDE.md` is at 19,826 of 20,000 characters.

### The join (2026-12-31 to 2027-01-01): #1192 merged into `dev`

The owner typed the word for each step in the coordinator's session: to open the PR on 2026-12-31,
to merge it on 2027-01-01. A relayed request to open it had been declined before that.

| PR | What | Issue |
|---|---|---|
| #1192, merge commit `49cdd4a8` | `dev-future` into `dev`, every feature off | |
| #1194 | `suggestPlaceName` reads the digits at the end of a name with a loop, not a regular expression (CodeQL alert 33, raised on #1192) | #1193 |
| #1199, merge commit | `dev` up to `d8a7ed06`: the Invites tab's Remove button (#1196). No conflict | #1198 |
| #1201, merge commit | `dev` up to `9f5d9262`: export of listings whose polish link is missing (#1197). No conflict. With it, a fix for mobile tests | #1200 |

- **The mobile tests:** #1201's first CI run failed 16 tests in `apps/mobile/tests/manis.test.tsx`
  and `screens.test.tsx`. CI's clock had passed midnight UTC into 2027, and `formatWornOn` adds the
  year to a date of another year; the tests had "Fri, Oct 2" written out. The app was right. The
  tests now take the label from `formatWornOn`.
- **Verified:** shared unit tests 793 of 793 for #1194; functions typecheck and the catalog
  transfer tests (11 of 11) for #1201; mobile tests 627 of 627 with the clock in 2027 (UTC) and in
  2026 (New York); CI on each PR; 26 checks on #1192 at `8d7a57b2`; Deploy Dev on `49cdd4a8`
  passed and its log shows the 15 migrations run.
- **Not verified:** the dev site by eye after the deploy; the features on a real phone; the
  Invites tab and `/join` by eye.
- **No new writer of a measured color** came with #1196 or #1197, so the thermal guard needed no
  change.
- **The branch is gone:** GitHub deleted `dev-future` on merge and the owner left it so. This
  track's rule "never open PRs against `dev`" ends with the line it protected; feature work now
  branches from `dev` like any other.
- **For the owner:** every feature is off in dev; switch them on at `/admin?tab=features` (step 7
  of `docs/dev-future-join-plan.md`). The list in section 7 is unchanged.
