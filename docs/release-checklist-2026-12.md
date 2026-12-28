# Release checklist: first beta release

For the owner. Work from top to bottom and tick each line.

- **Describes `dev` at `9f716484` (2026-12-24)** against `main` at `20b4b546`. If `dev` has moved, see what is new and read those PRs:

  ```bash
  git fetch origin main dev
  git log --first-parent --oneline 9f716484..origin/dev
  ```

- Written from the PRs, the code, the GitHub variable names and read-only Azure checks. **Nothing here has been run on production.** "Not tried" means exactly that.
- Background: [`mvp-launch-plan.md`](mvp-launch-plan.md) (sections 5, 6 and 8), [`beta-invite.md`](beta-invite.md), [`agents/auth-telemetry-backups.md`](agents/auth-telemetry-backups.md), [`../infrastructure/README.md`](../infrastructure/README.md).

**Three things that are easy to miss**

1. **The release PR will conflict** until `main`'s history is recorded on `dev`. The last release was squash-merged. The fix changes no files (section 5, step 1).
2. **Sign-up is open to anyone in production** until you change the tenant (section 2).
3. **The production catalog is nearly empty** until you run ingestion (section 6). Do not invite anyone before that.

## 1. What is in this release

51 PRs since the last release (#545). One of them, #562, is already in production as #563.

### What a user will notice

| Area | Change | PRs |
|---|---|---|
| Rapid Add on the phone | In the phone navigation and the main add action. Waits for a steady hold. Answers as soon as brand and exact name are read. "Add to collection" is the main button | #557, #559, #573, #574, #590 |
| Rapid Add matching | More bottles matched, and a question when front and bottom disagree. The create card no longer suggests a finish as the name | #572, #583, #585, #627, #641 |
| Slow connections in Rapid Add | Every request has a time limit and a message that says what to tap | #645 |
| Photo limit | 300 photos per person per hour, then a clear message. Admins are exempt | #575 |
| Account menu | Sign out, Privacy, Terms and Delete account on the phone. Send feedback only when an address is set | #593 |
| Account deletion | A person can delete their own account and data | #576 |
| Privacy and terms | Two new public pages | #579 |
| Sign-in | An invited-beta notice for refused accounts. "unknown" is no longer shown as a name | #580, #603 |
| Simpler navigation | Looks, Photo Match, Gap Map, Mani Log and wear statistics are hidden. Their addresses still work | #588 |
| Home screen app | Opens on the dashboard, which also offers the install hint | #595 |
| Landing page and `/polishes` | Invented quotes and numbers removed. One Import button | #571, #639 |

### What you will notice as admin

| Area | Change | PRs |
|---|---|---|
| Catalog rules | Fewer duplicate shades. Mystery bags, stickers and merch skipped. Real polishes no longer hidden as accessories | #577, #626, #634 |
| Ingestion | Stranded jobs can be recovered | #635 |
| Scan records | Each scan records how it ended and where it failed | #617, #620 |
| Evaluation | An admin can choose the label reader for one test run | #629 |
| Infrastructure | Database check before migrations, optional sign-in app settings in Terraform, publisher-domain file, nail-photo vault backup off | #600, #610, #637, #562 |
| Tests and tooling | Rapid Add browser test, separate e2e data, one file per shipped feature, Next.js 16.4.5 | #616, #633, #615, #604 |
| Docs | Launch plan updates, invite draft, evaluation timeouts | #581, #586, #591, #596, #597, #598, #601, #605, #609, #628, #642 |

### In the code, but not delivered by this release

- **Mobile app** (#554, #555, #603, #619, #624). It ships through TestFlight, not through this deploy.

### Do not expose in production yet

- [ ] **Shared wishlist and look links.** Both flags are **on** in production today. The plan (B7) says off for the beta. See section 3.
- [ ] **Nightly catalog refresh.** Leave off until the first full ingestion run is clean (section 6).
- [ ] **Evaluation label readers.** Leave `AZURE_OPENAI_EVAL_LABEL_DEPLOYMENTS` undefined.
- [ ] **Looks, Photo Match, Gap Map, Mani Log.** Already hidden from navigation. Nothing to do.

## 2. Before merging: open decisions

| Decision | If you do nothing | If you choose otherwise |
|---|---|---|
| **Who can sign up** | Anyone can create an account with an email address and a password (Google and Facebook were removed from the sign-in flow on 2026-12-25) | Turn sign-up off in the tenant (steps below) and create each invited person's account yourself |
| **Feedback address** | Send feedback is hidden. Privacy and terms say to reply to the invitation | Set `NEXT_PUBLIC_CONTACT_EMAIL` before the deploy |
| **Label reader model** | Production keeps `gpt-4o-mini`. This is also the plan's current advice: measure again first | A better model needs a Terraform-managed deployment first, then `OPENAI_LABEL_DEPLOYMENT_NAME`. The release creates `rapid-add-reader`, the same model with its own rate limit. A better model is not part of this release |
| **Duplicate-shade repair** (two jobs) | Existing duplicates stay. New ones are mostly prevented | Read the dry-run report, then apply (section 6, steps 7 and 8) |
| **Signing in again after deleting an account** | The person is asked whether to start a new, empty account; a device that was still signed in is refused (since 2026-12-28) | Nothing to do |
| **Admin records after deletion** | Kept. They can hold an old handle or email address | Needs new code and a change to the privacy page |
| **Photo limit** | 300 per person per hour, about 75 to 100 bottles | Set `CAPTURE_FRAMES_PER_HOUR`. `0` turns the limit off |
| **Share links** | Stay on | Set both flags to `false` (section 3) |
| **Sign-in app settings in Terraform** | Stay hand-managed. Three stale redirect addresses remain | Set `MANAGE_CIAM_APP_REGISTRATION` after reading a plan (section 3) |

### Restrict sign-up (needed before inviting anyone)

- [ ] Do it on **dev** first. Follow "Runbook: dev first" in [`agents/auth-telemetry-backups.md`](agents/auth-telemetry-backups.md), steps 1 to 9.
- [ ] Look through the existing users in the production tenant. Turning sign-up off removes nobody.
- [ ] After this release is deployed, repeat steps 2 to 4 there with the production tenant:

  ```bash
  TENANT=$(gh variable get CIAM_TENANT_ID --env prod)
  ```

- [ ] **Worked when:** the list in step 4 ends in `false` on **every** line, the Quickstart flows included. An existing account can still sign in. A new address cannot.
- [ ] Create an email-and-password account for each invited person in the production tenant, as in step 5 of the runbook. They cannot sign up themselves, and there is no Google or Facebook sign-in.
- [ ] Not known yet: exactly what a refused person sees. Step 6 of the runbook finds out.

## 3. Production configuration to create first

No missing variable makes a deploy step fail: each one has a default in the workflow. A missing one can hide something, or leave a feature off.

Check the names yourself. This prints names only:

```bash
diff <(gh variable list --env dev --json name -q '.[].name' | sort) \
     <(gh variable list --env prod --json name -q '.[].name' | sort)
```

On 2026-12-24, four names were in `dev` and not in `prod`. They are the first four rows.

| Variable | What it does | Default if unset | For production |
|---|---|---|---|
| `INGESTION_STRANDED_SWEEP_ENABLED` | Hourly timer that recovers stuck ingestion jobs | Off | **`true`** |
| `INGESTION_STRANDED_SWEEP_SCHEDULE` | When that timer runs | Hourly, at 45 minutes past | Keep the default |
| `INGESTION_STRANDED_AFTER_MINUTES` | How long without progress counts as stuck | 6 hours | Keep the default |
| `MANAGE_CIAM_APP_REGISTRATION` | Terraform manages the sign-in app's privacy and terms links, redirect addresses and email claims | Off | Leave unset for this release. Turn on later, after a plan |
| `NEXT_PUBLIC_CONTACT_EMAIL` | Shows Send feedback, and the address on privacy, terms and sign-in notices. **Read when the web app is built** | Hidden | **Set it before the deploy.** Not in `dev` either |
| `CAPTURE_FRAMES_PER_HOUR` | Photo limit per person | 300 | Keep the default. Not in `dev` either |
| `CATALOG_REFRESH_ENABLED` | Nightly ingestion of every enabled source | Off | Leave off now, `true` in section 6. Not in `dev` either |
| `AZURE_OPENAI_EVAL_LABEL_DEPLOYMENTS` | Label readers an admin test may choose | Off | Leave unset |
| `OPENAI_LABEL_DEPLOYMENT_NAME` | The deployment Rapid Add's reads use | `rapid-add-reader`: same model as today, own rate limit | Leave unset |
| `MONTHLY_BUDGET_AMOUNT` | Monthly spend that triggers a warning email | 200 | Keep the default, or set your own amount |

`NEXT_PUBLIC_BUILD_ID` is made by the deploy. Do not create it.

- [ ] Set what this release needs. The second command asks for the value:

  ```bash
  gh variable set INGESTION_STRANDED_SWEEP_ENABLED --env prod --body true
  gh variable set NEXT_PUBLIC_CONTACT_EMAIL --env prod
  ```

- [ ] Optional: add the other two `INGESTION_STRANDED_*` names, so both environments list the same variables.
- [ ] Turn share links off, if you follow the plan. The variables exist already:

  ```bash
  gh variable set SHAREABLE_WISHLIST_ENABLED --env prod --body false
  gh variable set SHAREABLE_LOOKS_ENABLED --env prod --body false
  ```

  Links already sent stop working. The privacy page still describes share links. It would then describe a feature nobody can use, which is untidy but not wrong about their data.
- [ ] **Worked when:** `gh variable list --env prod` shows the names.

Already present and on in production, so nothing to do: `BOTTLE_CAPTURE_ENABLED`, `ENABLE_DOCUMENT_INTELLIGENCE` (the new name matching needs it), `HEX_DETECTION_BATCH_ENABLED`, `HEX_DETECTION_SNAP_ENABLED`, `ALERTS_ENABLED`.

The mobile build has its own values in `apps/mobile/eas.json`. They do not matter to this release.

### Read the Terraform plan before you merge

- [ ] Run a plan against production from `dev`. It changes no Azure resource. It does refresh the stored Terraform state.

  ```bash
  gh workflow run deploy-infra.yml --ref dev -f environment=prod -f apply=false
  gh run list --workflow deploy-infra.yml -L 1
  gh run watch <run id>
  ```

  "Deploy Infrastructure Prod" with "apply" unticked does the same, but **only on a branch that has the fix for #922**. Without it, that workflow applies even when the box is unticked.
- [ ] **Worked when:** the plan adds five Function App settings (`CAPTURE_FRAMES_PER_HOUR`, `AZURE_OPENAI_EVAL_LABEL_DEPLOYMENTS` and the three `INGESTION_STRANDED_*`), plus any flag you changed, and destroys nothing. That was the first release (#658). **For the next one (#908)** expect instead: the `rapid-add-reader` model deployment and the monthly budget created; the Function App, the Static Web App, the sign-in app's privacy and terms links, the web uptime check and its alert changed in place; nothing destroyed.
- [ ] **Stop** if it destroys or replaces anything, or changes Azure OpenAI or the sign-in app in any way not listed above. `hex-detector`, `hex-detector-batch` and the OpenAI account must not change.

## 4. Migrations

Three are new. The deploy runs them by itself, in this order, before it publishes the new API code.

| Order | Migration | What it does | Locking |
|---|---|---|---|
| 1 | `20261224021540982_capture-frame-attempt` | New table for the photo limit | None that matters |
| 2 | `20261224053903000_shade-name-key` | Adds a computed name key to every shade, and an index | **Rewrites the `shade` table under a full lock.** Expect seconds. Catalog pages wait meanwhile |
| 3 | `20261225013559877_capture-session-outcome` | Two columns on scans, a check and an index | Short |

- [ ] Release **before** filling the catalog, so migration 2 meets a small table.
- [ ] Make sure no ingestion job is running: `/admin?tab=admin-jobs`, nothing `queued` or `running`.
- [ ] Know the likely failure. The database accepts only Azure addresses, and a GitHub runner is sometimes outside Azure. On dev the deploy opens the firewall for a moment. **On production it does not.** The step "Reach the database from this runner" fails within about 15 seconds and changes nothing. Re-run it to get another runner, as often as needed:

  ```bash
  gh run rerun <run id> --failed
  ```

- [ ] Re-run promptly. The web app deploys separately, so for that time the new web app talks to the old API.

## 5. The release itself

### Step 1: record `main`'s history on `dev`

Release #545 was squash-merged, so git does not know that `dev` already holds everything on `main`. A test merge on 2026-12-24 conflicted in many files. The same thing was fixed the same way in October (#458, #485).

This was checked: `main` holds nothing that `dev` lacks. #545 equals `dev` at `256bef09`, and #563 equals #562. With the step below, a test merge had no conflict and gave exactly `dev`'s files.

- [ ] Confirm nothing new reached `main`. This must print nothing. If it prints a commit, **stop** and bring that change to `dev` first, because the next step would drop it:

  ```bash
  git fetch origin main dev
  git log --oneline 20b4b546..origin/main
  ```

- [ ] Do not merge Dependabot PR #514 into `main` before the release.
- [ ] Make the sync PR in its own worktree:

  ```bash
  git worktree add ../swatchwatch-sync -b chore/sync-main-into-dev origin/dev
  cd ../swatchwatch-sync && npm run setup:worktree
  git merge -s ours origin/main -m "chore: record main's history on dev"
  git push -u origin chore/sync-main-into-dev
  gh pr create --base dev --title "chore: sync main into dev before the release" --body "Records main's history on dev. Changes no files."
  ```

- [ ] Merge it with a **merge commit**. A squash undoes the point of it.

  ```bash
  gh pr merge <n> --merge
  ```

- [ ] **Worked when:** this prints one line and no `CONFLICT`:

  ```bash
  git fetch origin main dev && git merge-tree --write-tree origin/main origin/dev
  ```

### Step 2: open the release PR

- [ ] Deploy Dev is green on the head of `dev`:

  ```bash
  gh run list --workflow deploy-dev.yml -L 3
  ```

- [ ] Open the PR:

  ```bash
  gh pr create --base main --head dev --title "chore: release dev → main" --body "First beta release. Checklist: docs/release-checklist-2026-12.md"
  gh pr checks <n> --watch
  ```

- [ ] Green before merging: **Unit Tests** and **CodeQL** (GitHub requires these), and also **Lint & Typecheck**, **Build**, **API E2E** and **Mobile** (GitHub does not stop you, but they should pass). A CodeRabbit review is not needed.

### Step 3: merge and watch

- [ ] Note the current production commit for a rollback: `20b4b546`.
- [ ] Merge with a **merge commit**, never a squash. GitHub allows both, so check the button.

  ```bash
  gh pr merge <n> --merge
  ```

- [ ] The merge starts **Deploy Prod** by itself. Watch it. The last one took about 8 minutes:

  ```bash
  gh run list --workflow deploy-prod.yml -L 1
  gh run watch <run id>
  ```

| Job, in order | What it does | If it fails |
|---|---|---|
| Detect Infra Changes | Sees that Terraform changed | Re-run |
| Deploy Infrastructure First | Applies Terraform to production | Nothing else runs. Read the plan in the log |
| Resolve Infrastructure Outputs | Reads names from Terraform | Re-run |
| Deploy Static Web App | Builds and publishes the web app | Re-run the failed job |
| Deploy Functions | Database check, **migrations**, then the API | See section 4 |
| Verify Function App Settings | Compares the live settings with Terraform | Something else wrote settings during the deploy. Run Deploy Infrastructure, then re-run the job |

- [ ] Do not start another infrastructure run, or change a setting by hand, while this runs.
- [ ] **Worked when:** all jobs are green, and the "Run database migrations" step names the three migrations.
- [ ] The API answers. `401` is right here, because you are not signed in:

  ```bash
  API=https://$(az functionapp list -g swatchwatch-prod-rg --query "[0].defaultHostName" -o tsv)/api
  curl -s -o /dev/null -w '%{http_code}\n' "$API/polishes?pageSize=1"
  ```

- [ ] The account menu on `www.swatchwatch.app` shows a build id that starts with the new `main` commit.
- [ ] No alert email for 30 minutes.

### If you set the feedback address after the deploy

- [ ] The web app must be built again:

  ```bash
  gh workflow run deploy.yml --ref main -f environment=prod
  ```

### Close the issues

- [ ] Look at the open issues named in the merged PRs. GitHub may close some by itself. Close the rest by hand, naming the release PR.
- [ ] Leave open: #529, #530, #531, #532, #538, #539, #543, #548, #640, and #552 (its last step is not built).

## 6. After the deploy, in order

### How to run a job

Use `/admin?tab=backfills`, signed in as admin. The jobs below have a card there, except product categories (`/admin?tab=review-queue`, "Product categories") and ingestion (`/admin?tab=admin-jobs`). Do the dry run, read it, then apply.

For a report you can keep, use the command line instead. Copy an admin token from the browser: developer tools, Network, any API request, the `Authorization` header without the word `Bearer`. It expires after a while, so copy a fresh one if you get `401`. Never save it in a file.

```bash
export API_BASE_URL=https://$(az functionapp list -g swatchwatch-prod-rg --query "[0].defaultHostName" -o tsv)/api
read -rs ADMIN_BEARER_TOKEN && export ADMIN_BEARER_TOKEN
```

**Without `-- --write` every command below is a dry run and changes nothing.** Run them from an up-to-date checkout with dependencies installed.

### Why this order

- The wishlist cleanup goes first. A shade on anyone's wishlist counts as held, and later jobs leave held shades alone.
- Stuck jobs next. A stuck job blocks its store from being read again.
- Ingestion before the repairs, so they run once over the full catalog.
- Junk listings before categories. The category job respects what the junk job hid.
- Both use rules fixed in #626 and #634. **Never run the category job on code older than #634:** on dev it would have hidden 92 real polishes.
- Renames before merges. The rename job makes some duplicates visible.
- Barcodes last, when each shade is settled.

### Status

| Step | Job | Run on dev? | Approved for production? |
|---|---|---|---|
| 1 | Imported wishlist cleanup | Yes (the calls are in dev telemetry; no written result) | **Not recorded** |
| 2 | Open scans | Yes, applied | Not needed: the hourly timer does the same |
| 3 | Stranded jobs | Not found in the records | Timer does the same once switched on |
| 4 | Ingestion run | Yes: 61 of 64 sources succeeded | Yours to start (plan, A5) |
| 5 | Junk listings | Yes, 24 hidden (recorded in #634) | **Not recorded** |
| 6 | Product categories | Dry run numbers only | **Not recorded** |
| 7 | Code-named shades | Dry run only | **No.** Read the report first |
| 8 | Same-name duplicates | Dry run only | **No.** Read the report first |
| 9 | Barcodes | Not found in the records | **Not recorded** |

"Not found in the records" means no PR or plan entry gives a result. Dev telemetry was also cut off for part of 2026-12-25. Check the job's card on dev: a dry run that finds nothing to do means it was run.

### Step 1: imported wishlist cleanup

An old ingestion bug added every shade to the wishlist of the admin who ran the job. It may have happened on production too: ingestion ran there in October.

- [ ] Dry run, then apply:

  ```bash
  npm run backfill:imported-wishlist --workspace=swatchwatch-functions
  npm run backfill:imported-wishlist --workspace=swatchwatch-functions -- --write
  ```

- [ ] **Sane result:** only admin user ids, and sources you ran. Dev had about 6,600 rows on one admin. Zero is fine.
- [ ] **Stop** if a tester's user id is listed. **Deleted rows cannot be brought back** except from a database backup.

### Step 2: open scans

- [ ] Nothing to do. The hourly timer closes scans with no activity for 24 hours. To do it now:

  ```bash
  npm run backfill:capture-sessions --workspace=swatchwatch-functions
  npm run backfill:capture-sessions --workspace=swatchwatch-functions -- --write
  ```

- [ ] **Sane result:** few or none. The plan found no scans on production in the 45 days before 2026-12-23. Dev closed 616, almost all `abandoned`. Inventory never changes.

### Step 3: stranded jobs

- [ ] Dry run, then apply if it lists any:

  ```bash
  npm run backfill:stranded-jobs --workspace=swatchwatch-functions
  npm run backfill:stranded-jobs --workspace=swatchwatch-functions -- --write
  ```

- [ ] **Sane result:** none, or old jobs with an age in days. An old one marked `failed` sends one alert. That is expected.
- [ ] After applying, `/admin?tab=admin-jobs` shows no old `running` job.

### Step 4: fill the catalog

This costs money for AI color detection. On dev, 64 sources were queued together.

- [ ] Check the store list first: `/admin?tab=sources`. Run only sources that are already turned on. Do not turn on a pending one.
- [ ] Start small. `/admin?tab=admin-jobs`, "Bulk Ingestion Run": pick two or three stores, with
  - Create catalog shades: **Yes** (this fills the catalog, not anyone's collection),
  - Detect hex from image: **Yes**,
  - Overwrite detected hex: **No**.
- [ ] When those succeed, "Select all" and run. Sources already running are skipped.
- [ ] **Do not deploy during the run.** A restart in the middle can interrupt a job.
- [ ] **Sane result:** nearly all jobs succeed. On dev two failed for their own reasons: Potion Polish (unexpected answer) and Open Beauty Facts (time-out). "Store closed" is not a failure.
- [ ] No database connection errors. Dev had none, with a peak of 28 of 35 connections. In production Application Insights, Logs:

  ```kusto
  union exceptions, traces
  | where timestamp > ago(1d)
  | where * has "53300" or * has "remaining connection slots" or * has "too many connections"
  | count
  ```

- [ ] **Done when** (plan, A5): searching ILNP, KBShimmer, Holo Taco, Mooncat, OPI and essie gives over 100 results each, and over 80% of color shades have a measured color. KBShimmer was marked blocked on dev and Mooncat had a stuck job, so check those two by name.

### Step 5: junk listings

- [ ] Dry run, read the names, then apply:

  ```bash
  npm run backfill:brand-store-rejected --workspace=swatchwatch-functions
  npm run backfill:brand-store-rejected --workspace=swatchwatch-functions -- --write
  ```

- [ ] **Sane result:** a short list of mystery bags, stickers and merch. Dev had 24. A production catalog filled only by the new code may have none.
- [ ] **Stop** if you see real polish names. Each change is logged.

### Step 6: product categories

- [ ] Dry run, read the file, then apply:

  ```bash
  npm run backfill:product-category --workspace=swatchwatch-functions -- --out category-dry-run.json
  npm run backfill:product-category --workspace=swatchwatch-functions -- --write --out category-applied.json
  ```

- [ ] **Sane result:** few shades newly hidden. On dev the new rules would hide 3 and move about 160 from accessory back to polish.
- [ ] **Stop** if it wants to hide dozens. Each change is logged with its old value.

### Steps 7 and 8: duplicate shades (not approved yet)

A wrong merge tells someone they own a polish they do not. Read both reports first.

- [ ] Dry run of the renames:

  ```bash
  npm run backfill:retailer-code-names --workspace=swatchwatch-functions -- --out code-names-dry-run.json
  ```

- [ ] **Sane result:** names that are real shade names, and "Repeated new names: 0". Dev listed 16.
- [ ] If you approve, run it again with `--write` and a new file name.
- [ ] Then the dry run of the merges:

  ```bash
  npm run dedupe:name-duplicates --workspace=swatchwatch-functions -- --out name-duplicates-dry-run.json
  ```

- [ ] Read every merge with a `review` flag, using the table "Check before --write" in PR #577. Dev: 124 of 278 groups would merge, 0 collection rows moved, 22 with a color distance above 0.06, 73 with no product line to compare.
- [ ] If you approve, run it with `--write` and a new file name. **Keep the file.** There is no undo button.
- [ ] Skipping both is safe. The cost is some shades listed twice.

### Step 9: barcodes

- [ ] Dry run, then apply:

  ```bash
  npm run backfill:barcodes --workspace=swatchwatch-functions
  npm run backfill:barcodes --workspace=swatchwatch-functions -- --write
  ```

- [ ] **Sane result:** nearly all OPI. Dev had 572 barcodes, all OPI. Ingestion adds barcodes itself, so there may be nothing left to add.

### Step 10: nightly refresh

- [ ] Only after step 4 is clean, and with the stranded-job timer on. A full night has not been measured on dev, so consider one night there first.

  ```bash
  gh variable set CATALOG_REFRESH_ENABLED --env prod --body true
  gh workflow run deploy-infra.yml --ref main -f environment=prod -f apply=true
  ```

- [ ] **Worked when:** jobs appear in `/admin?tab=admin-jobs` after 07:30 UTC, two nights in a row, with no alert.

### Not sure these are needed

- [ ] **Earlier repair jobs.** The October and November releases also asked for product text, finishes and prices (`docs/overnight-2026-10-23-release-runbook.md`, section 6; PR #545). No record says they were run on production. A dry run in the Backfills tab shows whether anything is left.
- [ ] **MakeupAPI duplicates.** Only if production still holds MakeupAPI shades. This job deletes shades for good. Dry run first.
- [ ] **Publisher domain** (#637). Tidiness in the Entra admin center only. It will probably fail for `swatchwatch.app` until the redirect below is fixed, because the redirect drops the path.
- [ ] **Address redirect** (#531). `https://swatchwatch.app/rapid-add` still lands on the home page through plain http. This is a DNS setting, not part of the deploy. Until it is fixed, share only `https://www.swatchwatch.app` links.

## 7. Smoke test on production

About ten minutes on a phone. Do it after step 4 of section 6: before that, scans and searches find little.

Use a throwaway account, not your admin account. An admin cannot delete their own account and has no photo limit. If sign-up is already off, create the account in the tenant first. The exact taps are in "What to try" in [`beta-invite.md`](beta-invite.md).

- [ ] **Sign in** at `https://www.swatchwatch.app` in a private window. You land on the Dashboard. Note whether a new password is asked for: the invite text needs it.
- [ ] **Add to home screen.** Open it from the icon. It opens the Dashboard, not the landing page. An icon from an older version may need to be added again.
- [ ] **Navigation.** Dashboard, Polishes, Rapid Add and Color Search. No Looks, Photo Match, Gap Map or Mani Log.
- [ ] **Import** a short CSV. Columns are recognised, and the rows appear in Polishes.
- [ ] **Scan a bottle** from a store you ingested. The camera opens, waits for a steady hold and gives an answer. "Add to collection" is the highlighted button. Tap it and find the polish in Polishes.
- [ ] **Upload a photo** instead of the camera, once.
- [ ] **Duplicate check.** Scan the same bottle again. It says "You own this".
- [ ] **A bottle that is not in the catalog.** It asks or offers to add it as new. It must not name a wrong shade.
- [ ] **Color search.** Tap a color, then My Collection, then a palette. Results change.
- [ ] **Account menu.** Your name, Send feedback (if the address is set), Privacy, Terms, Delete account, Sign out, and the build id.
- [ ] **Send feedback.** An email opens with the page and the build.
- [ ] **Privacy and Terms** open, also when signed out.
- [ ] **Delete the throwaway account.** Two confirmations, then the landing page. Signing in again gives an empty account.
- [ ] **Afterwards**, delete the throwaway user in the tenant, and look for errors in Application Insights:

  ```kusto
  union requests, exceptions
  | where timestamp > ago(1h)
  | where itemType == "exception" or toint(resultCode) >= 500
  | project timestamp, itemType, name, resultCode, type, outerMessage
  | order by timestamp desc
  ```

## 8. Rollback

### The code

Fixing forward through `dev` is usually safer. To go back quickly, deploy the old commit from a branch. **Not tried.**

- [ ] Publish the old code:

  ```bash
  git push origin 20b4b546:refs/heads/rollback/pre-beta
  gh workflow run deploy.yml --ref rollback/pre-beta -f environment=prod
  ```

- [ ] This leaves the database and the Terraform settings as they are. The three migrations only add things, so the old code should work with them. That was read from the migrations, not tested.
- [ ] `main` still holds the new code. The next push to `main` deploys it again.
- [ ] Reverting the merge on `main` also works, but the next release must then revert the revert. Avoid it if you can.
- [ ] The old version has no privacy page and no account deletion. Do not leave testers on it.

### One feature

- [ ] Often enough: change the variable, then run Deploy Infrastructure for production (command in section 6, step 10). Examples: `BOTTLE_CAPTURE_ENABLED`, `CATALOG_REFRESH_ENABLED`, `INGESTION_STRANDED_SWEEP_ENABLED`, the two share flags.

### The migrations

All three have a Down section. **Leave them in place.** They do no harm to the old code, and going down loses data:

| Migration | What going down loses |
|---|---|
| `capture-session-outcome` | How every scan ended |
| `shade-name-key` | Nothing (computed), but it locks the table again, and the new code fails without it |
| `capture-frame-attempt` | The photo counts of the last hour |

`npm run migrate:down` undoes one migration at a time, and your computer cannot reach the production database. A firewall rule added for it cannot be deleted while the delete lock is on.

### The jobs

| Job | Can it be undone? |
|---|---|
| Junk listings, product categories | Yes, by hand. Old and new values are in `shade_category_change`, by run. There is no undo button |
| Code-named shades | Yes, by hand. The old name stays as an alias, and the change is in `admin_audit_event` |
| Same-name duplicates | **Hard.** Merged shades are kept, and logged in `admin_audit_event`. Combined collection rows do not split again by themselves |
| Imported wishlist | **No.** Rows are deleted. Database backup only |
| Open scans | No, and no reason to |
| Stranded jobs | No. Run the source again |
| Barcodes | By hand. The rows are marked with where they came from |
| Ingestion | Not as a whole. Turn a source off to stop it |
| MakeupAPI duplicates | **No** for deleted shades. Database backup only |

### What cannot be undone

- A deleted account. Its data exists only in backups.
- Everything written since a restore point, if you restore the database. Point-in-time restore goes back 35 days, to a **new** server. See "Restore procedures" in [`../infrastructure/README.md`](../infrastructure/README.md).
- Emails and invitations already sent.
- A deleted sign-in user, after 30 days in the tenant's deleted list.

## 9. Known gaps going in

Nobody has verified these. Watch them first.

**On a real phone**

- [ ] The Rapid Add camera on a real iPhone and Android phone (#325). The steady-hold rule was set from one recording.
- [ ] The home screen app on a real iPhone.
- [ ] Send feedback opening in a phone's mail app.
- [ ] The new Rapid Add time limits (#645) on a real phone and a poor connection. After a time-out on "Add it as new", the page may ask the tester to check My Collection and scan again. The server could add a bottle twice if two saves ran at once. That was found by reading the code, not seen.

**Accounts**

- [ ] Deleting a real account on a deployed site. It is tested in CI, where photo storage is not included.
- [ ] What a person without an account sees when they try to sign in.
- [ ] Whether a new invited person must change the password at first sign-in, and whether "Forgot password?" works.
- [ ] An email-and-password account's email being stored at its next sign-in, so admin search by email finds it (#661). It needs Deploy Infra to have run for production, so tokens carry the email. Not seen on a deployed site.
- [ ] A device that is still signed in after its account was deleted says "Your account was deleted" and starts a new one only when asked. Tested with signed test tokens, not with a real Microsoft sign-in on a deployed site.

**Matching**

- [ ] The best measured run matched 66 of 83 catalog bottles, with no wrong match. Those were careful photos. #641 has only been estimated (about 68), not measured.
- [ ] Real handheld scans in November did much worse: 11 of 48 matched.
- [ ] Nobody has put in a whole collection. The largest is 24 bottles.

**Catalog and ingestion**

- [ ] A full run has never happened on production. Connections were measured on dev only.
- [ ] One night of the nightly refresh has not been measured anywhere.
- [ ] Recovery of a real stuck job had not been seen when #635 merged.
- [ ] A job stuck in `queued` is not recovered by the timer. Cancel it in the Jobs tab.

**Watching it**

- [ ] The failure event `capture.stage_failed` and its saved query have not been seen working. `docs/queries/capture-failures.sql` answers most of the same questions from the database. It needs a connection from inside Azure, such as Cloud Shell (not tried).
- [ ] Telemetry stops for the day at a size limit: 2 GB on production by default. Dev reached its smaller limit during testing. There is an alert for it.

## Then

- [ ] Do the dry run with a throwaway account (L1). Section 7 covers most of it, with 10 bottles and a 20-row file.
- [ ] Work through "Before sending" in [`beta-invite.md`](beta-invite.md).
- [ ] Send the invitations.
