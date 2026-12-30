/**
 * The signed-in user's own account: `POST /api/account` (start it), `GET` / `PATCH` (profile, #701)
 * and `DELETE` (self-serve deletion, #539). The user id only ever comes from the token.
 *
 * `POST` is the only way an account is created. Every other route answers a sign-in without one
 * with 401 `no_account`, so nothing that was still signed in when an account was deleted can bring
 * back an empty one. Repeating it returns the account that is already there. An address that is not on
 * the invite list gets 403 `not_invited` (#1177, `lib/invitations.ts`).
 *
 * The profile is the stored display name and email, and the choices about optional email while site
 * email is on (#1081). `POST` and `PATCH` can store those choices. While it is off `POST` ignores them
 * and `PATCH` only turns stored ones off.
 * The address itself is what the sign-in proved (`findOrLinkUser`), so a client cannot set it.
 *
 * Deletion deletes everything that belongs to the signed-in user and nothing else: the database rows in one
 * transaction, then the private photos (see `lib/account-deletion.ts` for the tables, the order
 * and what happens on a partial failure).
 *
 * - The body must be `{ "confirm": "DELETE" }` (`ACCOUNT_DELETE_CONFIRMATION`); anything else is a
 *   400 and deletes nothing, so a stray or replayed request cannot remove an account.
 * - Admin accounts are refused (403 `admin_account`): the role is assigned in Entra and comes back
 *   on the next sign-in, and an admin's row owns shared operational data. An account that still
 *   owns admin bottle-eval samples, or frames in another admin's sample, is refused too (409
 *   `owns_admin_data`), whatever its role.
 * - The sign-in identity in Microsoft Entra External ID is NOT deleted (the API has no permission
 *   to), and nothing records that the account was deleted. A token that is still valid (another
 *   tab, the installed app, the phone app), renewed or not, and a new sign-in get 401 `no_account`
 *   until the person starts a new account with `POST`. Nothing that was deleted, or is still
 *   waiting for the orphan-media sweep, can come back: it is keyed to the old id.
 * - A database failure answers 500 `delete_failed` when the account row is still there afterwards:
 *   the transaction rolled back and nothing was deleted. When the row is gone (the failure came
 *   while the commit was being acknowledged) or cannot be read, the 500 carries no code. Any other failure a client sees (no answer, a gateway error) says nothing either way.
 * - A suspended account gets 403 `account_suspended` from `withAuth` before this handler runs.
 */
import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import {
  ACCOUNT_DELETE_CONFIRMATION,
  ACCOUNT_DELETE_IDENTITY_NOTE,
  DISPLAY_NAME_MAX_LENGTH,
  normalizeDisplayName,
  type AccountProfile,
  type DeleteAccountErrorCode,
  type DeleteAccountResponse,
  type EmailPreferences,
} from "swatchwatch-shared";
import {
  deleteAccountRows,
  deleteUserMedia,
  LOCK_ACCOUNT_SQL,
  type UserMediaDeleteResult,
} from "../lib/account-deletion";
import { authFailureResponse, createAccount, withAuth } from "../lib/auth";
import { deleteBlobFromStorageUrl, userMediaContainer, withoutStorageResponseBody } from "../lib/blob-storage";
import { cacheDeleteByPrefix } from "../lib/cache";
import { query, transaction } from "../lib/db";
import {
  hasNo,
  parseEmailChoice,
  readEmailPreferences,
  saveEmailChoice,
  turnOffEmailChoices,
  type EmailChoice,
} from "../lib/email/preferences";
import { internalServerError } from "../lib/errors";
import { isFeatureEnabled } from "../lib/feature-flags";
import { withCors } from "../lib/http";
import { invalidatePolishCachesForUser } from "../lib/polish-cache";
import { trackEvent, trackException } from "../lib/telemetry";
import { readJsonObject } from "../lib/request-body";

/** A name, choices about email or a confirmation word; anything longer is refused before it is parsed. */
const MAX_ACCOUNT_BODY_BYTES = 8 * 1024;

function refusal(status: number, code: DeleteAccountErrorCode, error: string): HttpResponseInit {
  return { status, jsonBody: { error, code } };
}

function isConfirmed(body: unknown): boolean {
  return (
    typeof body === "object" &&
    body !== null &&
    (body as { confirm?: unknown }).confirm === ACCOUNT_DELETE_CONFIRMATION
  );
}

const NO_MEDIA: UserMediaDeleteResult = {
  assetsDeleted: 0,
  assetsFailed: 0,
  blobsRemaining: 0,
};

const ACCOUNT_CHECK_TIMEOUT_MS = 5_000;

/**
 * After a failed transaction call: is the account row still there? Reads it with the same
 * `FOR UPDATE` as the deletion, so the read waits for a commit that is still being applied
 * instead of seeing the row just before it goes. `null` when it cannot tell in time.
 */
async function accountRowStillThere(userId: number): Promise<boolean | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const check = query(LOCK_ACCOUNT_SQL, [userId]).then(
      (result): boolean | null => result.rows.length > 0,
      (): boolean | null => null
    );
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ACCOUNT_CHECK_TIMEOUT_MS);
    });
    return await Promise.race([check, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Best effort: the deleted user's cached responses must not outlive the account. */
async function dropUserCaches(context: InvocationContext, userId: number): Promise<void> {
  try {
    await Promise.all([
      invalidatePolishCachesForUser(userId),
      cacheDeleteByPrefix(`polishes:detail:u:${userId}:`),
    ]);
  } catch (error) {
    context.warn("[account.delete] Cache invalidation failed", error);
  }
}

async function deleteAccount(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  context.log("DELETE /api/account");

  const body = await readJsonObject(request, MAX_ACCOUNT_BODY_BYTES).catch(() => null);
  if (!isConfirmed(body)) {
    return refusal(
      400,
      "confirmation_required",
      `Send { "confirm": "${ACCOUNT_DELETE_CONFIRMATION}" } to delete the account`
    );
  }

  let outcome: Awaited<ReturnType<typeof deleteAccountRows>>;
  try {
    outcome = await transaction((client) => deleteAccountRows(client, userId));
  } catch (error) {
    const failure = internalServerError(context, error, "Failed to delete account", "account.delete");
    // A failure can also arrive after the commit was applied (the connection dropped before the
    // acknowledgement). Only an account row that is still there proves that nothing was deleted.
    const accountStillThere = await accountRowStillThere(userId);
    if (accountStillThere === true) {
      const code: DeleteAccountErrorCode = "delete_failed";
      return { ...failure, jsonBody: { ...(failure.jsonBody as Record<string, unknown>), code } };
    }
    if (accountStillThere === false) {
      // Deleted after all. The photos' rows are still there, so the orphan-media sweep removes them.
      trackEvent("account.deleted_unconfirmed");
      await dropUserCaches(context, userId);
    }
    return failure;
  }

  if (outcome.status === "refused") {
    trackEvent("account.delete_refused", { reason: outcome.reason });
    return outcome.reason === "admin_account"
      ? refusal(403, "admin_account", "Admin accounts cannot be deleted here. Remove the admin role in Entra first.")
      : refusal(409, "owns_admin_data", "This account still owns bottle-eval samples or frames. An admin must delete them first.");
  }

  const responseBody: DeleteAccountResponse = {
    deleted: true,
    message: ACCOUNT_DELETE_IDENTITY_NOTE,
    mediaPending: 0,
  };
  if (outcome.status === "not_found") {
    return { status: 200, jsonBody: responseBody };
  }

  // The account is gone from here on: nothing below may turn the answer into an error.
  await dropUserCaches(context, userId);

  let media = NO_MEDIA;
  try {
    const mediaContainer = userMediaContainer();
    media = await deleteUserMedia(
      {
        query,
        deleteBlob: (storageUrl) => deleteBlobFromStorageUrl(storageUrl, { allowedContainers: [mediaContainer] }),
        warn: (message, error) => {
          // Storage errors can echo the blob path, which starts with the user id.
          const safe = withoutStorageResponseBody(error);
          context.warn(`${message}: ${safe.message}`);
          trackException(safe, { area: "account-deletion", stage: "media" });
        },
      },
      userId,
      outcome.media
    );
  } catch (error) {
    const safe = withoutStorageResponseBody(error);
    context.warn(`[account.delete] Media cleanup failed: ${safe.message}`);
    trackException(safe, { area: "account-deletion", stage: "media" });
    const urls = outcome.media.flatMap((asset) => [asset.storageUrl, asset.thumbUrl].filter(Boolean));
    media = { ...NO_MEDIA, assetsFailed: outcome.media.length, blobsRemaining: new Set(urls).size };
  }

  // Counts only: no user id, email or names.
  trackEvent("account.deleted", {
    ...outcome.counts,
    mediaDeleted: media.assetsDeleted,
    mediaFailed: media.assetsFailed,
    mediaLeftInPlace: outcome.mediaLeftInPlace,
    blobsRemaining: media.blobsRemaining,
  });

  responseBody.mediaPending = media.blobsRemaining;
  return { status: 200, jsonBody: responseBody };
}

// `to_jsonb` so a database that has not run migration 20261225222100000 yet reads as "no name".
const PROFILE_COLUMNS = "user_id, email, to_jsonb(app_user.*) ->> 'display_name' AS display_name";

interface ProfileRow {
  user_id: string | number;
  email: string | null;
  display_name: string | null;
}

function profileResponse(
  row: ProfileRow | undefined,
  emailPreferences: EmailPreferences | null | undefined
): HttpResponseInit {
  // Deleted between the sign-in check and this query.
  if (!row) return { status: 404, jsonBody: { error: "Account not found" } };
  const profile: AccountProfile = {
    userId: Number(row.user_id),
    email: row.email,
    displayName: normalizeDisplayName(row.display_name),
    ...(emailPreferences === undefined ? {} : { emailPreferences }),
  };
  return { status: 200, jsonBody: profile, headers: { "Cache-Control": "no-store" } };
}

async function getProfile(context: InvocationContext, userId: number): Promise<HttpResponseInit> {
  try {
    const [result, emailPreferences] = await Promise.all([
      query<ProfileRow>(`SELECT ${PROFILE_COLUMNS} FROM app_user WHERE user_id = $1`, [userId]),
      readEmailPreferences(context, userId),
    ]);
    return profileResponse(result.rows[0], emailPreferences);
  } catch (error) {
    return internalServerError(context, error, "Failed to load your account", "account.profile");
  }
}

function invalidName(): HttpResponseInit {
  return {
    status: 400,
    jsonBody: { error: `Enter a name of up to ${DISPLAY_NAME_MAX_LENGTH} characters.`, code: "invalid_name" },
  };
}

function invalidEmailPreferences(): HttpResponseInit {
  return {
    status: 400,
    jsonBody: { error: "Those email choices can't be saved. Reload the page and try again.", code: "invalid_email_preferences" },
  };
}

/**
 * What a `PATCH` does about email; null for nothing. While email is off only a no counts, as the
 * page it came from was opened before, and anything unusable is ignored.
 */
function emailChangeIn(
  body: Record<string, unknown> | null
): { choice: EmailChoice; save: typeof saveEmailChoice | typeof turnOffEmailChoices } | null | "invalid" {
  const choice = body && parseEmailChoice(body);
  if (isFeatureEnabled("email")) return choice && choice !== "invalid" ? { choice, save: saveEmailChoice } : choice;
  return choice && choice !== "invalid" && hasNo(choice) ? { choice, save: turnOffEmailChoices } : null;
}

/** Not behind `withAuth`, which refuses a sign-in without an account. */
async function startAccount(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const body = await readJsonObject(request, MAX_ACCOUNT_BODY_BYTES).catch(() => null);
  const displayName = normalizeDisplayName(body?.displayName);
  if (!displayName) return invalidName();
  const emailChoice =
    body && isFeatureEnabled("email") ? parseEmailChoice({ ...body, emailChoiceSource: "first_sign_in" }) : null;
  if (emailChoice === "invalid") return invalidEmailPreferences();
  let userId: number;
  try {
    ({ userId } = await createAccount(request, context, { displayName, emailChoice }));
  } catch (error) {
    return authFailureResponse(error, context, "createAccount");
  }
  return getProfile(context, userId);
}

async function updateProfile(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  const body = await readJsonObject(request, MAX_ACCOUNT_BODY_BYTES).catch(() => null);
  const displayName = normalizeDisplayName(body?.displayName);
  // The name may be left out only when choices were sent, stored or not.
  if (!displayName && (body?.displayName !== undefined || body?.emailPreferences === undefined)) return invalidName();
  const emailChange = emailChangeIn(body);
  if (emailChange === "invalid") return invalidEmailPreferences();

  // Either way the row is locked against a deletion until the choice is stored.
  const sql = displayName
    ? `UPDATE app_user SET display_name = $2 WHERE user_id = $1 RETURNING ${PROFILE_COLUMNS}`
    : `SELECT ${PROFILE_COLUMNS} FROM app_user WHERE user_id = $1 FOR KEY SHARE`;
  const params = displayName ? [userId, displayName] : [userId];
  try {
    const { rows } = emailChange
      ? await transaction(async (client) => {
          const found = await client.query<ProfileRow>(sql, params);
          if (found.rows.length > 0) await emailChange.save(client, userId, emailChange.choice);
          return found;
        })
      : await query<ProfileRow>(sql, params);
    return profileResponse(rows[0], await readEmailPreferences(context, userId));
  } catch (error) {
    return internalServerError(context, error, "Failed to save your changes", "account.profile");
  }
}

async function account(request: HttpRequest, context: InvocationContext, userId: number): Promise<HttpResponseInit> {
  if (request.method === "GET") return getProfile(context, userId);
  if (request.method === "PATCH") return updateProfile(request, context, userId);
  // Deleting is never the fallback for a method this handler does not know.
  if (request.method === "DELETE") return deleteAccount(request, context, userId);
  return { status: 405, jsonBody: { error: "Method not allowed" } };
}

const signedInAccount = withAuth(account);

app.http("account", {
  methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "account",
  handler: withCors((request, context) =>
    request.method === "POST" ? startAccount(request, context) : signedInAccount(request, context)
  ),
});
