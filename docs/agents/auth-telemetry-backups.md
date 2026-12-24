# Auth, telemetry and backups

Covers authentication (Entra External ID, web token renewal, admin user management, sign-in methods, invited-only sign-up and its owner runbook), telemetry and alerts, and backups.

## Auth

**Auth:** Azure AD B2C / Entra External ID (tenants and the web app registration provisioned outside Terraform via portal; only the web app's service principal can be Terraform-managed, opt-in per environment with `manage_ciam_service_principal`, through the `azuread.ciam` provider and a GitHub-OIDC deployer app in the CIAM tenant — see `infrastructure/README.md`). Functions read `AZURE_AD_B2C_TENANT` and `AZURE_AD_B2C_CLIENT_ID` from environment. Token validation is JWT-based via the `/api/auth/validate` endpoint.

**Web token renewal:** every API call gets its token from MSAL `acquireTokenSilent` (renewed within 5 min of expiry; `getFreshAccessToken()` in `apps/web/src/lib/auth-token.ts`), and any silent failure redirects to sign-in (30 s loop guard, `lib/token-renewal.ts`), except a network failure (browser offline, MSAL/fetch network error; `isOfflineRenewalFailure` in `lib/offline.ts`), which keeps the user on the page so saved copies open read-only (`isAuthOffline()` lets `RequireAuth` through) and renews on the `online` event or the next API call. Hidden-iframe renewal uses `/blank.html` (MSAL v5 redirect bridge, script copied from `@azure/msal-browser` before dev/build), which must be an SPA redirect URI on the Entra app registration for every web origin. `app_user.role` is re-synced from the token's Entra `roles` claim on every sign-in, so admin is granted in Entra (app role `admin`), never edited in the app.

**Admin user management (#45):** `/api/users-admin*` (`admin-users.ts`, `lib/admin-users.ts`; migration 20261018180032156_admin-user-management) lists/searches users, edits the handle and suspends/reactivates accounts; a suspended account (`app_user.suspended_at`) gets 403 `account_suspended` from `withAuth`/`withAdmin` (read via `to_jsonb(app_user.*)` so auth survives an un-migrated DB), an admin cannot suspend themselves, and every change and account merge writes an `admin_audit_event` row (who, what as before/after, when, target) in the same transaction.

**Sign-in methods / password reset (#45, `docs/admin-password-reset.md`):** each environment has one External ID tenant (email + password, Google, Facebook); one email address is one Entra user with exactly one sign-in method (Entra sends a second sign-up with the same address to the existing method), and SwatchWatch stores no passwords. Reset is never done by the app: email + password users use "Forgot password?" on the Microsoft sign-in page, Google/Facebook users reset with that provider, and admins get copyable instructions plus an Entra admin center link per identity in `UserDetailDialog` (`apps/web/src/lib/entra-admin-links.ts`; Entra logs admin resets in its own audit log). Suspend is the lockout tool.

## Invited-only sign-up (#578)

**Decision (2026-12-23):** the beta is invited only, and the gate is the Entra External ID tenant, not an API allowlist. Only the owner changes a tenant; agents may read it. This section is the owner's runbook.

**Why the tenant is the only gate:** `withAuth` (`packages/functions/src/lib/auth.ts`) checks the token's signature, issuer, audience and expiry, then `getOrCreateUser` creates the `app_user` row the first time it sees that Entra user. It has no list of invited people, by decision. So anyone the tenant issues a token to gets a SwatchWatch account. If sign-up is left on in any user flow of the tenant, the beta is open. The per-person tools after that are **Suspend** in admin User Management (403 `account_suspended`) and deleting the Entra user.

**Failed sign-ins in the web app:** a sign-in redirect that comes back with an error is classified by `classifyAuthError` (`apps/web/src/lib/auth-errors.ts`): a cancel shows nothing, a refused account shows the invited-beta notice ("SwatchWatch is in an invited beta", a contact line that uses the build-time `NEXT_PUBLIC_CONTACT_EMAIL` when it is set and reads properly without it, "Back to sign-in"), anything else shows "We couldn't sign you in" with "Try again". Only the AADSTS numbers listed in `NOT_INVITED_AADSTS` count as a refused account; an `access_denied` with any other number (conditional access, a security challenge) gets the generic notice, so an invited person is never told they were not invited. `AuthProvider` renders the notice (`components/auth-error-notice.tsx`) in place of the page, unless an account that was already signed in still gets a token (then the app carries on), does not bounce the person straight back to sign-in until the notice is dismissed or a token is obtained, and sends one App Insights event `auth.sign_in_failed` (`kind`, `error_code`, `sub_error`, `aadsts`, `error_name`; never the error description, which can hold the email address). No error code is shown on screen. The mobile app is not changed.

### What is set up today (read-only check, 2026-12-24)

| | dev | prod |
|---|---|---|
| Tenant | `devswatchwatch` (`2bff1c8d-…`) | `prodswatchwatch` (`d5229a36-…`) |
| Web app registration | "SwatchWatch Dev" (`dev.swatchwatch.app`, `localhost:3000`, mobile `swatchwatch://auth`) | "SwatchWatch" (`swatchwatch.app`, `www.swatchwatch.app`) |
| User flow linked to it | `signupsignin` | `signupsignin` |
| Sign-up in that flow | on (`isSignUpAllowed: true`) | on (`isSignUpAllowed: true`) |
| Sign-in methods in that flow | Email with password, Google, Facebook | Email with password, Google, Facebook |
| Other user flows, all with sign-up on | `devswatchwatch` (no app linked), one "… Quickstart User Flow" on a "QuickStart Application" | two "… Quickstart User Flow" entries on "QuickStart Application" registrations, one of them with Google and Facebook |
| Enterprise app "Assignment required" | No (Terraform, `azuread_service_principal.ciam_web`) | No (Terraform) |
| Custom authentication extensions | none | none |

The leftover Quickstart flows matter: an account created through any flow is an account in the tenant, and every account in the tenant can sign in to SwatchWatch. Turn sign-up off on every flow, not only `signupsignin`.

### Options

| Option | How it works | For about ten invited people |
|---|---|---|
| **A. Turn sign-up off in the user flow and create each invited person in the admin center (recommended)** | Microsoft Graph sets `onInteractiveAuthFlowStart.isSignUpAllowed` to `false` on the flow (there is no switch for it in the admin center). The owner creates each person under Users → New user → Create new external user, with their email address as the sign-in name | Two minutes per person, nothing to build or host, undone with one request. Invited people sign in with email and password, not with Google or Facebook |
| B. Leave sign-up on and block in a custom authentication extension | An `OnAttributeCollectionStart` (or `Submit`) extension calls a REST API the owner hosts, which answers `showBlockPage` for anyone not on a list | Works for Google and Facebook sign-ups too, and the block page text is ours. But it is an allowlist behind an API we would build, host, secure and keep running (a function, an app registration, a list), and the feature is still marked preview. Too much for ten people |
| C. Set "Assignment required" to Yes on the enterprise app and assign invited people | Anyone can still create an account, but Entra issues tokens only to assigned users (others get AADSTS50105) | Lets an invited person sign up with Google first and be approved afterwards. But strangers still fill the directory with accounts, they see a raw Microsoft error, and Terraform sets this flag to No today (it broke every sign-up in dev in October 2026, see `docs/admin-password-reset.md`) |
| D. Sign-up window | Option A, but sign-up is turned back on for a few minutes while one invited person signs up with Google or Facebook | Only when someone must use a social account. Anyone can sign up during the window |

**Recommended: option A.** It is the setting Microsoft documents for letting only existing users sign in, it needs no code, and ten accounts by hand is a small job.

### What people see with option A

- **An invited person, first time:** opens SwatchWatch, chooses Sign In, types the email address the owner created the account with, then the password the owner gave them. Microsoft describes it as a first-time password, so expect Entra to ask them to choose a new one straight away (not stated outright for new accounts, see Not confirmed). No one-time passcode is involved: both flows use Email with password, and switching a flow to Email one-time passcode affects only people who sign up after the switch.
- **If their invited address is a Gmail address:** they still sign in with email and password. The account the owner creates is a local account, and Entra keeps one sign-in method per account: it does not link a Google sign-in to an existing account with the same address (tested in dev on 2026-10-18 with sign-up on: "already have an account"). With sign-up off, "Sign in with Google" is refused for them like for a stranger. Use option D if someone has to use Google.
- **People who already have an account** (including the existing Google accounts) keep signing in the way they did. Microsoft's article describes the setting as restricting access to existing users.
- **A stranger with an email address:** stays on Microsoft's sign-in page with a message there. A Microsoft Q&A thread from December 2024 gives the normal message as "We couldn't find an account with this email address" and reports that, with sign-up off, a misleading message about personal accounts appeared instead; a reply in that thread called it a bug with a fix planned. Whether it is fixed is not confirmed. The browser is not sent back to SwatchWatch, so the invited-beta notice is not shown in this case.
- **A stranger with Google or Facebook:** signs in at the provider, then Entra is expected to refuse, probably with AADSTS50020 (the account from that identity provider does not exist in the tenant). The only report found is one Microsoft Q&A thread about a custom OpenID Connect provider, answered by a community member; it does not cover Google or Facebook and does not say where the person lands. If Entra sends the browser back to SwatchWatch with that error, they see the invited-beta notice. If Entra shows its own error page instead, they see that. Which of the two happens is not documented; step 6 below finds out.

### Runbook: dev first

Needs an account that is at least **External ID User Flow Administrator** (the user flow) and **User Administrator** (creating people) in the tenant. Commands use the Azure CLI and `jq`.

1. Deploy this change to dev first (merge to `dev`), so `dev.swatchwatch.app` has the notice. Open the site and sign in once with an existing dev account, to know it works before anything changes.
2. Get a Graph token for the dev tenant and list its user flows:

   ```bash
   TENANT=2bff1c8d-f022-45ed-91bf-7485529ba989   # dev. For prod: TENANT=$(gh variable get CIAM_TENANT_ID --env prod)
   TOKEN=$(az account get-access-token --tenant "$TENANT" --resource-type ms-graph --query accessToken -o tsv)
   curl -s -H "Authorization: Bearer $TOKEN" "https://graph.microsoft.com/v1.0/identity/authenticationEventsFlows" \
     | jq -r '.value[] | [.id, .displayName, (.onInteractiveAuthFlowStart.isSignUpAllowed|tostring)] | @tsv'
   ```

   Each line is a flow id, its name and whether sign-up is on. If the token command fails, run `az login --tenant "$TENANT" --allow-no-subscriptions` and try again. To see the same list in the portal: [Entra admin center](https://entra.microsoft.com) → switch to the tenant (Settings icon → Directories + subscriptions) → **Entra ID** → **External Identities** → **User flows**. The portal shows the flows but not their ids, and has no sign-up switch.
3. Turn sign-up off, once for every flow id in the list (start with `signupsignin`):

   ```bash
   FLOW_ID=<id from the list>
   curl -s -o /dev/null -w '%{http_code}\n' -X PATCH \
     -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
     "https://graph.microsoft.com/v1.0/identity/authenticationEventsFlows/$FLOW_ID" \
     -d '{"@odata.type":"#microsoft.graph.externalUsersSelfServiceSignUpEventsFlow","onInteractiveAuthFlowStart":{"@odata.type":"#microsoft.graph.onInteractiveAuthFlowStartExternalUsersSelfServiceSignUp","isSignUpAllowed":false}}'
   ```

   `204` means done. `403` means the Azure CLI's token may not write user flows (only the read was tried from here): send the same request from [Graph Explorer](https://developer.microsoft.com/graph/graph-explorer) signed in as a tenant admin, after consenting to `EventListener.ReadWrite.All`. Microsoft's how-to uses the `/beta` address for this request and the v1.0 reference lists the same property; if `v1.0` answers `400`, repeat with `beta` in the address. Patching is the safe choice: it is undone by sending `true`. **Deleting is optional and partly permanent.** You may delete the unused Quickstart flows and their "QuickStart Application" registrations in the portal instead, but: a deleted user flow cannot be restored (no restore is documented; it would have to be built again by hand), and deleting it also unlinks its applications. A deleted app registration can be restored for 30 days (**Entra ID** → **App registrations** → **Deleted applications**) and is gone for good after that. Never delete `signupsignin` or the "SwatchWatch Dev" / "SwatchWatch" registrations.
4. Run the list from step 2 again. Every line must end in `false`.
5. Create one test person: admin center → **Entra ID** → **Users** → **New user** → **Create new external user**. Under **Identities** choose sign-in method **Email** and enter an address you can read (not one that already has an account). Enter a display name, copy the autogenerated password, **Review + create**. Do not use "Invite external user (Preview)": Microsoft states it is for admin guests only and does not work with customer user flows.
6. Check, each in a fresh private window on `https://dev.swatchwatch.app`:
   - **Invited person:** Sign In with the test address and the copied password. Note whether Entra asks for a new password. You should land on the dashboard.
   - **Existing account:** sign in with an account that existed before step 3, including one that uses Google.
   - **Stranger, email:** Sign In with an address that has no account. Note the message, and whether "No account? Create one" is still shown and what it does.
   - **Stranger, Google:** Sign In → "Sign in with Google" with a Google account that has never signed in to SwatchWatch dev. Note whether you end up on SwatchWatch's invited-beta notice, on its generic "We couldn't sign you in" notice, or on a Microsoft error page.
   - **Cancel:** start a Google sign-in and cancel at Google. SwatchWatch should show no error.
   - **Forgot password:** on the password page for the test address, choose "Forgot password?" and see whether a code arrives by email (it needs the Email OTP method on and the reset link shown, see `docs/admin-password-reset.md`). If it works, invited people can set their own password this way and no password has to be sent to them.
7. Read what the app recorded. In the dev Application Insights → Logs:

   ```kusto
   customEvents
   | where name == "auth.sign_in_failed"
   | project timestamp, kind = tostring(customDimensions.kind), error_code = tostring(customDimensions.error_code), aadsts = tostring(customDimensions.aadsts), sub_error = tostring(customDimensions.sub_error)
   | order by timestamp desc
   ```

   The browser console shows the same error on the line `[Auth] sign-in redirect failed`. If a refused Google sign-in showed the generic notice, its `aadsts` number is not in `NOT_INVITED_AADSTS` in `apps/web/src/lib/auth-errors.ts`. Before adding it, look the number up in Microsoft's error-code reference and confirm it specifically means an account that is not allowed in (not in the tenant, not found, not assigned). Never add a general failure such as 53003 (conditional access): an invited person can hit those too and would be told they were not invited. Add a confirmed number only together with a test, before prod. If a refused Google or Facebook sign-in showed nothing at all (you land on the Sign In screen with no notice), look for an event with `kind` = `cancelled`: Entra sent the refusal as `access_denied` without an AADSTS number, the same shape as a cancel, and the two cannot be told apart by number. Note the event's `error_code` and `sub_error`, and if `sub_error` is not `none` and differs from what a real cancel records, classify that `sub_error` as `not_invited` in `classifyAuthError` (with a test) before prod. If the two events are identical, the app cannot tell them apart: leave the code alone and rely on the sign-in page text from step 8. If the cancel showed a notice, send the event's values with the bug report. If there is no event at all, do not conclude yet that Entra kept the person on its own page: telemetry can be switched off (no connection string in that build), sampled (`NEXT_PUBLIC_APPINSIGHTS_SAMPLING` below 100), blocked by the browser or still on its way (allow a few minutes). First check that the browser came back to SwatchWatch at all and whether the console has the `[Auth] sign-in redirect failed` line, and check that telemetry is being delivered from that browser (any recent `customEvents` or `pageViews` row from your session). Only when the browser never left Microsoft's page, or came back with no console line while telemetry is arriving, did Entra keep the person on its own page.
8. Optional, and worth it if strangers never reach SwatchWatch's notice: admin center → **Company Branding** → **Default sign-in** → **Edit** → **Sign-in form** → **Sign-in page text**, for example "SwatchWatch is in an invited beta. Sign in with the email address your invitation was sent to." It appears at the bottom of Microsoft's sign-in page.
9. Delete the test person (Users → select → **Delete**). **Destructive:** a deleted Entra user can be restored for 30 days (**Users** → **Deleted users**) and is permanently removed after that. Deleting the Entra user does not touch SwatchWatch: if you signed in with the test person, their `app_user` row and data stay. Suspend that account in admin User Management; removing the rows takes the account-deletion flow (PR #576, used by the person while they can still sign in) or an admin working in the database.

### Prod

Repeat steps 2 to 4 and 8 with the prod tenant id, after dev behaves as expected and this change is released to prod. Before step 3, look through **Users** in the prod tenant, because turning sign-up off does not remove anyone. **Deleting an account there is destructive, so check each one first:** the person can no longer sign in, the Entra user can be restored for 30 days (**Users** → **Deleted users**) and is permanently removed after that, and their SwatchWatch rows and data (collection, photos, mani log) stay in the database either way. Those are removed only by the account-deletion flow (PR #576), which the person has to use before their sign-in is deleted, or by an admin working in the database. If in doubt, **Suspend** the account in admin User Management instead: that is undone with one click. Right after step 4 confirms every flow shows `false`, look through **Users** a second time (sort by created date) to catch accounts created between your first look and the switch. The same rules apply: verify each one before deleting, suspend when unsure, and the deletion warnings above hold. Then create the invited people (next section) and run the invited-person and stranger checks from step 6 on `https://swatchwatch.app` with one real invitation.

### Invite one more person

1. Admin center, prod tenant → **Entra ID** → **Users** → **New user** → **Create new external user** → sign-in method **Email**, their address, their name → copy the password → **Review + create**.
2. Tell them, in your own message: go to `https://swatchwatch.app`, choose Sign In, type that exact email address and the password on the sign-in page, not the Google or Facebook button (this matters most for a Gmail address: "Sign in with Google" is refused), and choose a new password when asked. Send the password separately from the address. If "Forgot password?" worked in step 6, they can use it instead and you never send a password.
3. They appear in admin User Management after their first sign-in. To make them an admin, assign the `admin` app role in Entra as before.

To let one person in with Google or Facebook instead (option D): set `isSignUpAllowed` to `true` on `signupsignin` only (step 3 with `true`), have them sign up while you wait, set it back to `false`, and run step 4. Check the Users list afterwards for anyone else who came in.

To remove someone: **Suspend** them in admin User Management (immediate for the API, and reversible), and delete the Entra user so they cannot sign in again (**destructive:** restorable for 30 days under **Users** → **Deleted users**, then permanent). Neither step removes their SwatchWatch rows and data; that takes the account-deletion flow (PR #576), which they must use while they can still sign in, or an admin working in the database.

### Undo

Run step 3 with `"isSignUpAllowed":true` for `signupsignin` (the other flows can stay off), then step 2 to confirm. Sign-up, "Create one", Google and Facebook work again at once. Accounts created by hand keep working. Nothing in the app or the database has to change, and the notice simply stops appearing.

### Not confirmed

- **The error codes for a refused sign-up come from documentation, not from a real refusal.** Sign-up is on in both tenants and agents may not change that, so no refused sign-up could be produced. Checked for real against the dev tenant: the error redirect's shape (`error`, `error_description` starting `AADSTS<number>:`, `error_uri` ending `code=<number>`) with a `prompt=none` request, and that MSAL turns it into the generic notice. Simulated only: the invited-beta notice (an AADSTS50020 response typed into the address bar with MSAL's own state) and the cancel.
- Whether a refused Google or Facebook sign-in gets AADSTS50020 at all, whether Entra sends it back to the app, and with which OAuth `error` value. Microsoft's reference describes AADSTS50020 but not where the person lands. The Q&A thread that reports the number with sign-up off is about a custom OpenID Connect provider, its answer is not marked as coming from Microsoft, and it is not product documentation.
- What a cancel looks like in an External ID tenant. The hosted page's own "Back" stays on Microsoft's page. Microsoft documents `access_denied` with the description "the user canceled the authentication"; the app treats `access_denied` without an AADSTS number, AADSTS65004 and MSAL's `user_cancelled` as a cancel.
- Whether a person created in the admin center must change the password at first sign-in (stated for an admin reset, only implied for a new account).
- Whether "No account? Create one" disappears when sign-up is off, and today's wording for an unknown email address.
- Whether self-service password reset is on in either tenant (the CLI may not read that policy).
- Whether the Azure CLI's Graph token may write a user flow. Reading works.
- Microsoft says AADSTS numbers can change and apps should not depend on them. If one changes, people see the generic notice instead of the invited-beta one; nothing else breaks.

Sources (Microsoft Learn, read 2026-12-24): [Disable sign-up in a sign-up and sign-in user flow](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-disable-sign-up-user-flow), [Update authenticationEventsFlow](https://learn.microsoft.com/en-us/graph/api/authenticationeventsflow-update?view=graph-rest-1.0), [Add and manage customer accounts](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-manage-customer-accounts), [Add and manage admin accounts](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-manage-admin-accounts), [Restore or permanently remove a recently deleted user](https://learn.microsoft.com/en-us/entra/fundamentals/users-restore), [Restore or remove a recently deleted application](https://learn.microsoft.com/en-us/entra/identity-platform/howto-restore-app), [Delete authenticationEventsFlow](https://learn.microsoft.com/en-us/graph/api/authenticationeventsflow-delete?view=graph-rest-1.0), [Identity providers for external tenants](https://learn.microsoft.com/en-us/entra/external-id/customers/concept-authentication-methods-customers), [Custom authentication extension for attribute collection](https://learn.microsoft.com/en-us/entra/identity-platform/custom-extension-attribute-collection), [Enable self-service password reset](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-enable-password-reset-customers), [Customize branding](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-customize-branding-customers), [Authentication and authorization error codes](https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes), [OAuth 2.0 authorization code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow), [AADSTS50105](https://learn.microsoft.com/en-us/troubleshoot/entra/entra-id/app-integration/error-code-aadsts50105-user-not-assigned-role). Microsoft Q&A threads, not product documentation and not relied on beyond what "Not confirmed" says: [federated sign-in (custom OpenID Connect provider) refused with AADSTS50020 when sign-up is off](https://learn.microsoft.com/answers/a/12216399), [message for an unknown email address when sign-up is off](https://learn.microsoft.com/en-us/answers/questions/2133389/confusing-error-message-when-unkown-user-tries-to).

## Telemetry

**Telemetry:** Functions and web both report to the same workspace-based Application Insights (see `docs/observability-plan.md`). The web SDK is lazy-loaded after hydration, sends W3C `traceparent` only to the API host, tags telemetry with the internal user id (never email), and redacts `/api/images/{id}` capability ids and shared wishlist/look tokens; route-group `error.tsx` files and `app/global-error.tsx` report render errors. M2 success metrics (D19): browser events `dupe.warning_shown` / `dupe.warning_outcome` / `mani.logged` / `import.completed` / `onboarding.step_clicked` from `apps/web/src/lib/metrics-events.ts`, plus the weekly read-only query `docs/queries/m2-metrics.sql`. Prod alerts (Terraform, `alerts_enabled`) email `alert_email` on API 5xx, exception spikes (server + browser), `ingestion.job_failed` events (emitted by `markIngestionJobFailed`; a closed store emits `ingestion.store_closed` instead and never alerts, #529), the daily cap being hit, and failing availability tests (web home page, `GET /api/reference/finishes`).

## Backups

**Backups:** all in Terraform (`infrastructure/main.tf`, see `infrastructure/README.md` → Backups & Restore), nothing geo-redundant. Postgres has 35 days of point-in-time restore. The app storage account has blob versioning, change feed and blob + container soft delete, with a management policy that expires old versions. That account also holds the live Terraform state in its `tfstate` container, so never remove that container. In prod (`backup_vault_enabled`) an Azure Backup vault takes weekly Postgres backups, and `CanNotDelete` locks cover Postgres, the storage account and the vault (`delete_locks_enabled`). The daily vaulted `nail-photos` backup is off by default (`nail_photo_vault_backup_enabled`; its change-feed polling cost about $70/month), so that container relies on soft delete, versioning and the account lock. Key Vault has purge protection. The vault role assignments and the locks need User Access Administrator, so the first apply that adds them runs locally, not in CI.
