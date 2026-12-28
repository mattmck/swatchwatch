# Site Email and Welcome Email Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let SwatchWatch send its own email, starting with a welcome email to new people who leave "Send me tips and news" ticked.

**Architecture:** The account API stores each person's email choices and, in the same transaction, adds a welcome to a to-send table. A timer claims rows from that table and sends them through Resend. Everything is behind `EMAIL_ENABLED`, off by default.

**Tech Stack:** Azure Functions v4 (Node 22, TypeScript), PostgreSQL, Next.js 16 static export, shadcn/ui, Terraform, Resend HTTP API (`fetch`, no SDK).

**Spec:** `docs/superpowers/specs/2026-12-28-site-email-design.md`

## Before starting

- **Accounts are created only by `POST /api/account`** (mattmck/swatchwatch#1087, on `dev`). Tasks 2 and 3 follow "Amendment" below where it differs from their text. Build order: 1, 4, 5, 6, 7, 2, 3, 8.
- Issue: mattmck/swatchwatch#1081. Branch: `feat/1081-site-email` off `origin/dev`. Run `npm run setup:worktree`.
- Read `docs/agents/auth-telemetry-backups.md`, `web-routes.md` and `environment-variables.md`.

## Global Constraints

- `EMAIL_ENABLED` is on only for exactly `true`, read through `isFeatureEnabled("email")`. Off: no question, no queueing, no sending.
- No preference row means no optional email.
- One checkbox, ticked by default, sets both `welcome` and `newsletter`; the two are stored separately.
- The welcome is queued only for a first choice, made on the first sign-in screen, by an account at most 7 days old.
- Logs and telemetry never hold an address or a token (the one-click request address excepted).
- Tests never call Resend.
- Checkbox text: "Send me tips and news" / "A welcome email, then occasional updates. Unsubscribe any time."
- Important text: "Important emails" / "About your account, security, or changes to the service. Always on."
- Each SQL column and table added also goes in `docs/schema.sql`. Never edit a committed migration.
- Commits are conventional and end with the attribution line. Run `git commit` in the background: the hooks run every test.

## Review Focus

- A double tap on Continue, or two tabs: one welcome, last choice kept (Task 2).
- Saving the choice fails with a server error: the person can still get into the app (Task 3).
- A name such as `<b>Ann</b>` or one with a line break: shown as text, and never alters the email's headers (Task 4).
- Resend accepted the email but our update failed: the next run does not send a second one (Task 5).
- The unsubscribe link is opened twice, or after the account is deleted: a plain answer, never an error page (Task 6).

## Files

| File | Responsibility |
|---|---|
| `packages/shared/src/types/account.ts` | `EmailPreferences` and request types |
| `packages/functions/src/lib/email/preferences.ts` | Reads and writes choices, queues the welcome |
| `packages/functions/src/lib/email/kinds.ts` | The list of emails and their text |
| `packages/functions/src/lib/email/resend.ts` | One HTTP call and what its answer means |
| `packages/functions/src/lib/email/sender.ts` | Claims, checks, sends, records |
| `packages/functions/src/functions/email-sender.ts`, `email-unsubscribe.ts` | Timer and public route |
| `apps/web/src/components/email-choice.tsx` | The shared email wording and checkbox |
| `apps/web/src/app/unsubscribe/` | Public page |

---

## Amendment: Tasks 2 and 3 after mattmck/swatchwatch#1087

This wins over the tasks' text where they differ. #1087 is on dev (95508629).

**API (Task 2)**

- `AccountCreateRequest` also takes `emailPreferences?: EmailPreferences` and `emailWordingVersion?: string`. The source is always `first_sign_in`; a client-sent source on POST is ignored.
- `createAccount` calls `saveEmailChoice` in the same transaction that finds or creates the account. A repeated or simultaneous POST leaves one account, one preference row and at most one welcome. A failed choice write rolls the new account back.
- Invalid choices on POST: 400 `invalid_email_preferences`, nothing created. Flag off: choices ignored.
- Someone without an account has no profile yet, so the web cannot know whether to ask. The `no_account` 401 body gains `emailChoiceFor: string`, the address the caller's own token proves, only while EMAIL_ENABLED is on and only when the token proves one. Type it in shared next to the no-account helpers.
- POST, GET and PATCH all return `emailPreferences` (absent / null / value).
- Queue a welcome only on a first choice; never by "opted in and has no welcome row" (existing accounts are opted in).

**Web (Task 3)**

- The email part shows on "Set up your account" and "Your account was deleted" when the refusal carries `emailChoiceFor`, and on the existing-account screen (`needs-setup`) when `emailPreferences` is null and `email` is set. Without it those screens are exactly as they are now.
- `startAccount` takes `AccountCreateRequest`. Starting sends name and choices in one POST.
- "Not now" exists only on the existing-account screen; on the set-up screen the choice is part of starting.
- `NameForm` already has `save`, `savingLabel`, `failedMessage`; add only `children`.
- Gate state `no-account` gains `emailChoiceFor: string | null`.
- The phone app sends no choices: its accounts have no preference row, get no optional email, and are asked on the web's next visit. No mobile change.

---

### Task 1: Tables

**Files:**
- Create: `packages/functions/migrations/<utc>_site-email.sql` (`/create-migration site-email`)
- Modify: `docs/schema.sql`, `packages/functions/src/lib/account-deletion.ts` (`USER_OWNED_DELETES`), `packages/functions/src/functions/admin-users.ts` (`mergeUsers`, before `DELETE FROM app_user`)
- Test: `packages/functions/tests/account-deletion.unit.test.cjs`, `account-deletion.e2e.test.cjs`, `admin-users.unit.test.cjs`, new `site-email.e2e.test.cjs` (add to the `test:e2e` script)

**Interfaces — Produces:**

```sql
CREATE TABLE user_email_preference (
  user_id BIGINT PRIMARY KEY REFERENCES app_user(user_id) ON DELETE CASCADE,
  welcome_opt_in BOOLEAN NOT NULL,
  newsletter_opt_in BOOLEAN NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('first_sign_in', 'account_page', 'unsubscribe', 'owner_set')),
  wording_version TEXT,
  unsubscribe_token TEXT NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', ''),
  decided_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE email_message (
  email_message_id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'cancelled', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  first_unclear_at TIMESTAMPTZ,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  provider_id TEXT,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX email_message_one_welcome ON email_message (user_id) WHERE kind = 'welcome';
CREATE INDEX email_message_due ON email_message (next_attempt_at) WHERE status = 'pending';
```

- [ ] **Step 1: Failing tests.** In `site-email.e2e.test.cjs`, against the migrated database:
  - "one welcome per account": a second `welcome` insert for one user rejects with code `23505`.
  - "the owner's yes covers only accounts from before 2026-12-29": run the migration's backfill statement in a rolled-back transaction with one user created `2026-12-28T23:59:59Z` and one `2026-12-29T00:00:00Z`; only the first gets a row, `(true, true, 'owner_set', null)`, and `email_message` stays empty.
  - "deleting an account removes both", in the deletion e2e.
  - Merge, in `admin-users.unit.test.cjs`: the target keeps its own preference; takes the source's when it has none; a pending source email is cancelled; a sent source welcome moves when the target has none, so the target is never welcomed again.
- [ ] **Step 2: Run them.** `npm run dev:infra`, `npm run migrate`, `npm run build --workspace=swatchwatch-functions`, then `node --test packages/functions/tests/site-email.e2e.test.cjs`. Expected: FAIL, relation does not exist.
- [ ] **Step 3: Write the migration** with the SQL above, a Down section, and the backfill:

```sql
INSERT INTO user_email_preference (user_id, welcome_opt_in, newsletter_opt_in, source)
SELECT user_id, true, true, 'owner_set' FROM app_user
WHERE created_at < TIMESTAMPTZ '2026-12-29 00:00:00+00'
ON CONFLICT (user_id) DO NOTHING;
```

- [ ] **Step 4: Deletion and merge.** Add both tables to `USER_OWNED_DELETES`. In `mergeUsers`, in this order: cancel the source's pending rows; move source rows where the target has no row of that kind; move the source's preference where the target has none.
- [ ] **Step 5: Run the tests.** Expected: PASS, and `restorable-schema.e2e.test.cjs` still passes.
- [ ] **Step 6: Commit** `feat(functions): add email preference and to-send tables`.

### Task 2: Choices in the account API

**Files:**
- Modify: `packages/shared/src/types/account.ts`, `packages/shared/README.md`, `packages/functions/src/lib/feature-flags.ts`, `packages/functions/src/functions/account.ts`, `packages/functions/README.md`
- Create: `packages/functions/src/lib/email/preferences.ts`
- Test: `packages/functions/tests/account-profile.unit.test.cjs`, `feature-flags.unit.test.cjs`, `site-email.e2e.test.cjs`

**Interfaces — Produces:**

```ts
// shared
export interface EmailPreferences { welcome: boolean; newsletter: boolean }
export type EmailChoiceSource = "first_sign_in" | "account_page";
export const EMAIL_WORDING_VERSION = "2026-12-28";
// AccountProfile gains: emailPreferences?: EmailPreferences | null   (absent = email off)
export interface AccountProfileUpdateRequest {
  displayName?: string;
  emailPreferences?: EmailPreferences;
  emailChoiceSource?: EmailChoiceSource; // required with emailPreferences
  emailWordingVersion?: string;
}
// lib/email/preferences.ts
export const WELCOME_MAX_ACCOUNT_AGE_DAYS = 7;
export interface EmailChoice { preferences: EmailPreferences; source: EmailChoiceSource; wordingVersion: string | null }
export function parseEmailChoice(body: Record<string, unknown>): EmailChoice | null | "invalid"; // null = not sent
export async function saveEmailChoice(client: Pick<PoolClient, "query">, userId: number, choice: EmailChoice): Promise<{ welcomeQueued: boolean }>;
```

- [ ] **Step 1: Failing unit tests:** flag off, `GET` has no `emailPreferences` key; flag on, no row gives `null`, a row gives `{ welcome, newsletter }`; a missing table (`42P01`) reads as absent. `PATCH` with neither name nor choices is 400 `invalid_name`, as today; a non-boolean choice, an unknown source or a wording version over 32 characters is 400 `invalid_email_preferences`; name and choices together are saved in one transaction; choices with the flag off are ignored and the name is saved.
- [ ] **Step 2: Failing e2e tests** on `saveEmailChoice`: first choice `true` from `first_sign_in` queues one welcome; `welcome: false` queues none; `account_page` queues none; an account 8 days old queues none; no stored email queues none; off then on from the account page queues none; two at once (`Promise.all` on two connections) leave one preference row and one welcome.
- [ ] **Step 3: Run both.** Expected: FAIL.
- [ ] **Step 4: Implement.** Flag: `email: { env: "EMAIL_ENABLED", public: false }`. `saveEmailChoice` inserts with `ON CONFLICT (user_id) DO NOTHING RETURNING`; a returned row means "first choice", and only then may it queue, with `ON CONFLICT DO NOTHING`. Without a returned row it updates the choices, `source`, `wording_version` and `updated_at`.
- [ ] **Step 5: Run.** `npm run build:shared && npm run test --workspace=swatchwatch-functions` and the e2e file. Expected: PASS.
- [ ] **Step 6: Commit** `feat(functions): store email choices with the account`.

### Task 3: First sign-in screen and Account card

**Files:**
- Create: `apps/web/src/components/email-choice.tsx`, `apps/web/src/components/email-preferences-card.tsx`, `apps/web/src/components/ui/checkbox.tsx` (`npx shadcn@latest add checkbox`)
- Modify: `apps/web/src/lib/account-gate.ts`, `account-api.ts`, `apps/web/src/components/account-gate.tsx`, `name-form.tsx`, `apps/web/src/app/(app)/account/page.tsx`
- Test: `apps/web/src/lib/account-gate.test.ts`, `account-api.test.ts`, `apps/web/e2e/account.spec.ts`

**Interfaces:**
- Consumes: Task 2's shared types.
- Produces: `saveAccount(update: AccountProfileUpdateRequest): Promise<AccountProfile>`; gate state `{ state: "needs-setup"; name: string; email: string | null; profile: AccountProfile }`, where a null `email` means "ask only for the name" (it replaces `needs-name`); `AccountCheck.askEmailNow: boolean`; `readEmailChoiceDue` / `markEmailChoiceDue(storage, accountId, due: boolean)` on key `swatchwatch:email-choice-due`.

- [ ] **Step 1: Failing gate tests:**
  - `emailPreferences: null`, an email, `askEmailNow: true`: `needs-setup` with the stored name, else the sign-in's name, else `""`; `save` is not called.
  - The same with `askEmailNow: false`: `ready`.
  - `emailPreferences` absent, or `email: null`: exactly today's behaviour (existing tests pass with `needs-name` renamed).
  - Load fails with `readyBefore: true`: `ready`, whatever `askEmailNow` is.
- [ ] **Step 2: Failing browser tests** in `account.spec.ts`, API mocked: the box is ticked at first; Continue sends one `PATCH` with the name, both choices `true`, `first_sign_in` and the wording version; unticking sends both `false`; nothing is sent before Continue; after a 503 an account that already has a name gets a "Not now" button that opens the app; someone already using the app is not interrupted and sees the screen on the next load; the Account switch sends both choices with `account_page`; the card is absent when `emailPreferences` is.
- [ ] **Step 3: Run.** `npm run test --workspace=apps/web` and `cd apps/web && npx playwright test e2e/account.spec.ts`. Expected: FAIL.
- [ ] **Step 4: Implement.** `NameForm` gains `children` (between the field and the button) and an optional `save: (name: string) => Promise<AccountProfile>` defaulting to `saveDisplayName`. In `AccountGate`, `askEmailNow` is `!readyBefore || due`; a person who is `readyBefore` and not yet due, with `emailPreferences: null`, is marked due for the next load. When due, wait for the check instead of showing the app first. Clear the mark on save. Title: "What should we call you?" without a stored name, "Your emails" with one.
- [ ] **Step 5: Run again,** plus `npm run lint` and `npm run typecheck`. Expected: PASS. Look at the screen at 375 px, light and dark.
- [ ] **Step 6: Commit** `feat(web): ask about email at first sign-in and on the account page`.

### Task 4: The welcome email's text

**Files:**
- Create: `packages/functions/src/lib/email/kinds.ts`
- Test: `packages/functions/tests/email-kinds.unit.test.cjs`

**Interfaces — Produces:**

```ts
export type EmailGroup = "important" | "welcome" | "newsletter";
export interface EmailContext { displayName: string | null; webUrl: string; unsubscribeUrl: string | null; subjectPrefix: string }
export interface EmailContent { subject: string; html: string; text: string }
export interface EmailKind { group: EmailGroup; build(context: EmailContext): EmailContent }
export const EMAIL_KINDS: Record<"welcome", EmailKind>;
export function escapeHtml(value: string): string;
```

- [ ] **Step 1: Failing tests:** subject is `Welcome to SwatchWatch`, and `[dev] Welcome to SwatchWatch` with the prefix; the greeting is `Hi Angela,`, or `Hi,` with no name; name `<b>Ann</b>` appears in the HTML only as `&lt;b&gt;Ann&lt;/b&gt;`; the subject never contains the name; HTML and text both hold `<webUrl>/rapid-add/`, `<webUrl>/polishes/import/` and the unsubscribe address; there is no `<img`; the same input builds identical output twice (Resend compares retries).
- [ ] **Step 2: Run** `node --test packages/functions/tests/email-kinds.unit.test.cjs` after a build. Expected: FAIL.
- [ ] **Step 3: Implement** with the exact copy in the spec's "The welcome email", inline styles only.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(functions): write the welcome email`.

### Task 5: Sending

**Files:**
- Create: `packages/functions/src/lib/email/resend.ts`, `lib/email/sender.ts`, `packages/functions/src/functions/email-sender.ts`
- Modify: `packages/functions/src/index.ts` (if functions are listed there), `packages/functions/README.md`
- Test: `packages/functions/tests/email-resend.unit.test.cjs`, `email-sender.unit.test.cjs`, `site-email.e2e.test.cjs`

**Interfaces:**
- Consumes: `EMAIL_KINDS` (Task 4), the tables (Task 1).
- Produces:

```ts
export type SendResult =
  | { outcome: "sent"; providerId: string | null }
  | { outcome: "unclear" | "over_limit" | "misconfigured" | "refused"; code: string };
export async function sendWithResend(message: { from: string; to: string; subject: string; html: string; text: string; headers: Record<string, string>; idempotencyKey: string }, deps: { apiKey: string; fetch: typeof fetch }): Promise<SendResult>;
export async function runEmailSender(deps: { query: typeof query; send: (m: Parameters<typeof sendWithResend>[0]) => Promise<SendResult>; now: () => Date; config: EmailConfig; kinds?: Record<string, EmailKind> }): Promise<{ sent: number; cancelled: number; failed: number; waiting: number; problems: string[] }>;
export interface EmailConfig { from: string; webUrl: string; apiUrl: string; environment: string; subjectPrefix: string }
```

- [ ] **Step 1: Failing Resend tests** (fake `fetch`, `POST https://api.resend.com/emails`):

| Answer | Outcome |
|---|---|
| 200 with `id` | `sent` |
| 409 `invalid_idempotent_request` | `sent`, `providerId: null` (an earlier attempt was accepted) |
| 409 `concurrent_idempotent_requests`, 5xx, timeout after 10 s, network error | `unclear` |
| 429 | `over_limit` |
| 401, 403 | `misconfigured` |
| 400, 422 | `refused` |

- [ ] **Step 2: Failing sender tests:**
  - Key is `<environment>/welcome/<id>`; the address is the account's current one.
  - Suspended, no email, no preference row, or `welcome_opt_in = false`: `cancelled`, nothing sent. (A kind in group `important`, passed in through `kinds`, skips only the preference check.)
  - `unclear`: stays pending, `first_unclear_at` set once, next attempt after 5, 15, 60, then 180 minutes; 20 hours after `first_unclear_at` it is `failed` without another send.
  - `over_limit`: pending, next attempt in 60 minutes. Any row still pending 3 days after `created_at` is `failed` (`expired`) without a send.
  - `misconfigured`: row stays pending, the run stops and reports a problem.
  - Each `failed` row is a problem; problems never contain `@` or the token.
  - Headers are exactly `List-Unsubscribe: <{apiUrl}/api/email/unsubscribe?token=…>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, absent for `important`.
- [ ] **Step 3: Failing e2e tests:** two `runEmailSender` calls at once send one row once; when recording `sent` throws, the next run reuses the same idempotency key.
- [ ] **Step 4: Run.** Expected: FAIL.
- [ ] **Step 5: Implement.** Claim up to 20 rows in one statement: `UPDATE … SET attempts = attempts + 1, next_attempt_at = now() + interval '10 minutes' WHERE email_message_id IN (SELECT … WHERE status = 'pending' AND next_attempt_at <= now() ORDER BY next_attempt_at LIMIT 20 FOR UPDATE SKIP LOCKED) RETURNING …`. A run that dies frees its rows after 10 minutes. The timer: `registerTimer("email-sender", { schedule: "0 */5 * * * *", … })`; with the flag off it returns; with it on and `RESEND_API_KEY`, `EMAIL_FROM` or `PUBLIC_WEB_URL` missing it fails; it ends with `failTimerRun("email-sender", problems)`. `environment` is `EMAIL_ENVIRONMENT` (default `local`); `subjectPrefix` is `""` for `prod`, else `[<environment>] `. `apiUrl` comes from `WEBSITE_HOSTNAME` (`http` for localhost, else `https`). Track `email.sent`, `email.cancelled`, `email.failed` with `kind` and `code` only.
- [ ] **Step 6: Run.** Expected: PASS.
- [ ] **Step 7: Commit** `feat(functions): send queued email through Resend`.

### Task 6: Unsubscribe

**Files:**
- Create: `packages/functions/src/functions/email-unsubscribe.ts`, `apps/web/src/app/unsubscribe/page.tsx`, `unsubscribe-client.tsx`
- Modify: `apps/web/src/lib/auth-screen.ts` (`PUBLIC_FOLDERS` gains `"unsubscribe"`), `apps/web/src/lib/api.ts`, `docs/agents/web-routes.md`, `CLAUDE.md` routes table, both READMEs
- Test: `packages/functions/tests/email-unsubscribe.unit.test.cjs`, `apps/web/src/lib/auth-screen.test.ts`, `telemetry.test.ts`, `apps/web/e2e/share-pages.spec.ts`

**Interfaces — Produces:** `POST /api/email/unsubscribe` (`methods: ["POST", "OPTIONS"]`, `withCors`, no sign-in); web `unsubscribeFromEmail(token: string): Promise<void>`, sending `Authorization: Share <token>` with the same fetch options as `getPublicWishlist`.

- [ ] **Step 1: Failing API tests:** token in the header: 200 `{ unsubscribed: true }`, both choices false, `source = 'unsubscribe'`, and again 200 the second time; unknown token in the header: 404 `unknown_token`; token in `?token=` (one-click, form body ignored): 200 whether known or not; no token: 400; it works with `EMAIL_ENABLED` off; no answer holds an address or name.
- [ ] **Step 2: Failing web tests:** opening `/unsubscribe/?token=abc` sends no request; "Stop tips and news" sends one `POST` with the token in the header and not in the address, then shows "Tips and news are off. You will still get important emails about your account."; a 404 or a missing token shows "This link no longer works" and a link to `/account/`; a network failure offers "Try again"; `redactCapabilities` hides the token in the page address; the page is `noindex` with `referrer: "no-referrer"`.
- [ ] **Step 3: Run.** Expected: FAIL.
- [ ] **Step 4: Implement,** following `src/app/w/page.tsx`. The email's footer link is `<webUrl>/unsubscribe/?token=…`.
- [ ] **Step 5: Run.** Expected: PASS.
- [ ] **Step 6: Commit** `feat: unsubscribe from optional email without signing in`.

### Task 7: Settings, alert, privacy page, docs

**Files:**
- Modify: `infrastructure/main.tf`, `variables.tf`, `infrastructure/README.md`, `.github/workflows/deploy-infra.yml`, `packages/functions/local.settings.json.example`, `docs/agents/environment-variables.md`, `packages/functions/README.md`, `apps/web/src/app/(marketing)/privacy/page.tsx`, `docs/agents/auth-telemetry-backups.md`
- Create: `docs/agents/completed/1081-site-email.md`

- [ ] **Step 1: Terraform.** Variables `email_enabled` (bool, `false`), `resend_api_key` (string, sensitive, `""`), `email_from` (`SwatchWatch <hello@swatchwatch.app>`). Key Vault secret `resend-api-key` only when the key is set (`nonsensitive(var.resend_api_key != "")`). App settings `EMAIL_ENABLED`, `RESEND_API_KEY` (Key Vault reference or `""`), `EMAIL_FROM`, `PUBLIC_WEB_URL = local.canonical_web_origin`, `EMAIL_ENVIRONMENT = var.environment`. Workflow: `TF_VAR_resend_api_key: ${{ secrets.RESEND_API_KEY }}`, `TF_VAR_email_enabled: ${{ vars.EMAIL_ENABLED || 'false' }}`. 
- [ ] **Step 2: Alert.** Add `"email-sender"` to the timer list in `timer_failed` and to its description.
- [ ] **Step 3: Check.** `terraform fmt -check` and `terraform validate` in `infrastructure/`. Expected: both clean. Do not apply.
- [ ] **Step 4: Privacy page.** Under "Who handles your data": "**Resend** sends our emails. It receives your email address, your name and the text of each email, in the United States, and keeps them for 30 days, also if you delete your account in that time." Replace "We do not send marketing email." with "Tips and news emails are on unless you turn them off, at first sign-in, on the Account page or from any of those emails." Update the "Last updated" date. **Hold this step's commit until email is about to be turned on in production:** until then the current text is the true one.
- [ ] **Step 5: Docs and commit** `feat(infra): settings and alert for site email`. Run the `docs-sync-checker` and `access-control-reviewer` agents on the branch.

### Task 8: Turn it on (owner steps marked)

- [ ] Merge to `dev`. The switch is still off; confirm sign-in and `/account` look as before.
- [ ] **Owner:** create a Resend key for dev (Sending access, `swatchwatch.app` only) and store it as the GitHub secret `RESEND_API_KEY` in the `dev` environment. Set the variable `EMAIL_ENABLED=true` there, and approve the infra run.
- [ ] By hand on dev, with a new account on Gmail and one on iCloud: the welcome arrives within 5 minutes, not in spam; links open dev; the page's button works, and Gmail's own unsubscribe button if it shows one; unticking the box sends nothing.
- [ ] **Before the production release:** list prod accounts created before 2026-12-29 (read only). Anyone besides the owner and Angela must be left out of the backfill: a new migration deletes their `owner_set` row, so they are asked.
- [ ] **Owner:** edit the welcome text if wanted, then the same key, secret and switch for `prod`, released together with Task 7 step 4.
