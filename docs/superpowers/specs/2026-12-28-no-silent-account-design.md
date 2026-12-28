# No account without asking for one: design

**Status:** approved by the owner 2026-12-28. An undo period for deletions (30 days) follows as a separate PR.

## Problem

After `DELETE /api/account`, any tab, installed app or phone that is still signed in gets a new, empty
account on its next API call, because `getOrCreateUser` (`packages/functions/src/lib/auth.ts`) creates an
`app_user` row for any valid token it does not know.

**Goals:** a sign-in from before the deletion is refused, renewed token or not; the person can still
start again on purpose; the web says what happened.
**Non-goals:** email and consent, deleting the Entra sign-in, changing a tenant, changing who is invited.

## What was checked

- Access tokens last about an hour and are renewed without a sign-in, so `iat` cannot tell a renewed
  token from a new sign-in.
- `sid` is in access tokens by default (Microsoft claims reference). It names one session, so the
  deleting browser's `sid` says nothing about a phone.
- `auth_time` is an optional claim. Both our app registrations request only `email` and `xms_edov`
  (read from both tenants, 2026-12-28), so we do not get it. Microsoft's pages do not say whether it
  works in access tokens of external tenants. No real token was decoded for this.
- A new sign-in in a browser that still has a Microsoft session may not ask for the password, so even
  `auth_time` could stay old.

## Approaches

| | How | Record kept | Weak point |
|---|---|---|---|
| **A. Ask before creating (recommended)** | The API never creates an account by itself. An unknown sign-in is refused; one explicit call creates it. | None | Someone new whose sign-in already carries a name gets one extra screen. |
| B. Deletion record + "Start a new account" | Keep a hash of the external id and the deletion time; refuse until the person asks. | Hash + time, 90 days | New table, clean-up job and privacy text. Still personal data. After it expires, a device that stayed signed in can create an account again. |
| C. Deletion record + `auth_time` | Refuse tokens whose sign-in is older than the deletion. | Same as B | Tenant change by the owner, unconfirmed support, and a refused person may be sent round a sign-in loop. |

A keeps the recorded "no tombstone" decision and reverses only "using it again starts a new account".

## Design (A)

**API**
- `getOrCreateUser` becomes find-or-link (`findOrLinkUser`): a known external id, or a proven email that matches an
  existing account, works as today. Otherwise 401 `{ code: "no_account" }`. The legacy creation path
  follows the same rule. 401, because phone builds already installed then sign out.
- `POST /api/account` with `{ displayName }` creates the account and its name in one transaction. It is
  the only place an account is created. Repeated or simultaneous calls return the same account.
- A sign-in check that overlaps a deletion gets `no_account`, never a new row and never a 500.
- `/api/auth/validate` passes the code on. Dev bypass is unchanged. No migration.

**Web**
- `AccountGate` gets one new state, reusing the name form. The account is created on submit.
  - This device had an account before: "Your account was deleted. Everything in it is gone. You can
    start a new, empty account with the same sign-in." Buttons: Start a new account, Sign out.
  - Otherwise: "Set up your account", with the name filled in when the sign-in has one.
- A tab that is already open switches to that screen when any API call answers `no_account`.
- Repeating a delete whose answer was lost counts as deleted.

**Phone app:** the same choice after sign-in, so a new or returning person is not stuck there.

**Wording**
- Account page, delete dialog and API note: "Your sign-in itself is not deleted. If you sign in again,
  you can start a new, empty account."
- Privacy page: replace "Using SwatchWatch again with the same sign-in starts a new, empty account."
  with "Nothing is created again unless you choose to start a new account." Nothing new is kept, so
  nothing else changes there.

**Tests:** unit and e2e for a stale token after deletion, a renewed token after deletion, a deliberate
new start, simultaneous requests during a deletion, and simultaneous starts. The e2e host accepts only
`dev:<id>` tokens, so these run the compiled handlers with signed test tokens against real Postgres.

**Release:** for a few minutes during a deploy, a brand-new person on the old web page can see "We
couldn't open your account" until they reload.

**Effect on the email work:** `POST /api/account` becomes the one moment an account is created, which is
where a welcome email and the preferences step would attach.
