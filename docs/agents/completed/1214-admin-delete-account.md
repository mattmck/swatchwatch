# Admin "Delete account" in User Management

- ✅ An admin can delete another person's account and data from the panel (#1214, 2027-01-01): `DELETE /api/users-admin/{id}` and "Delete account" in the user detail dialog.

## Why

Admin → User Management lists SwatchWatch's own `app_user` rows and never asks Entra External ID. When the owner deletes someone in Entra, the account stays listed with all of its data, and the only deletion path was the self-serve `DELETE /api/account`, which that person can no longer call. On 2027-01-01 a leftover dev account was removed with a one-off script.

## What changed

- **API:** `DELETE /api/users-admin/{id}` (`withAdmin`). It runs the self-serve deletion for that id: `deleteAccountRows` in one transaction, then the same photo cleanup. The steps both routes run after the commit moved from `functions/account.ts` to `lib/account-deletion-finish.ts`, so there is one copy of them and one delete list.
- **Rules:** typed confirmation in the body (`{ "confirm": "DELETE" }`); an admin cannot delete themselves (409 `cannot_modify_self`); the acting admin's row is locked with the target's; a `user.delete` audit event is written in the deletion's transaction; `admin_account` (403) and `owns_admin_data` (409) refuse as before.
- **Stored admin role (decision):** an account whose stored role is `admin` is deleted only when it is suspended and the request carries `staleAdminRole: true`. The stored role is refreshed only at sign-in and the API makes no Graph call, so it cannot see that an Entra user is gone; suspension is the fact the database does have. An active admin account is never deleted. The rule lives in `deleteAccountRows`, so it holds for every caller. Reasoning: `docs/agents/auth-telemetry-backups.md`, "Admin account deletion".
- **Audit row:** the deleted id, the stored role, the account's stored email (`null` when it had none; added 2027-01-02 on the owner's decision, so the row says whose account went) and row counts. No name, handle or sign-in id.
- **Migration** `20270102015908823_admin-delete-account-audit`: the audit CHECK allows `user.delete`. Its Down never deletes audit rows: with no `user.delete` row it puts the old list back; with such rows it keeps them and the wider CHECK, which the older code is not affected by.
- **Web:** `DeleteUserDialog` shows name, email, id, collection size and last seen, says it cannot be undone, and needs DELETE typed; a suspended admin account also needs a tick that its Entra user is gone or lost the role. Not offered for your own account or an active admin's. After the delete the list reloads and says who was deleted.
- **Docs:** the invited-only runbook no longer says rows are removed only by the person or "an admin working in the database".

## Not part of this

- No Microsoft Graph call and no sync with Entra: the Entra user is deleted (or not) by the owner in the admin center.
- The 30-day undo period for account deletion (owner decision: later, with its own design). This delete is immediate and final.

## Verified

- Functions unit tests, web unit tests, lint and typecheck.
- `tests/account-deletion.e2e.test.cjs` (13 of 13, the new admin case included) against a local host and Azurite, on a scratch database built from every migration; the new migration Up → Down → Up there.
- In a browser against that host: deleting a regular account from the panel, the blocked button on an active admin account, and suspending an admin account and deleting it with the tick. The audit rows were read back.

## Not verified

- A deploy, and a real Entra token: the local host used dev-bypass sign-ins, so "cannot delete yourself" was seen from the API and the unit tests, not as a disabled button (the restricted local host did not serve `/api/auth/validate`, which tells the page who is signed in).
