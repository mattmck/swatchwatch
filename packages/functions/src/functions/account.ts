/**
 * Self-serve account deletion (#539): `DELETE /api/account`.
 *
 * Deletes everything that belongs to the signed-in user and nothing else: the database rows in one
 * transaction, then the private photos (see `lib/account-deletion.ts` for the tables, the order
 * and what happens on a partial failure). The user id only ever comes from the token.
 *
 * - The body must be `{ "confirm": "DELETE" }` (`ACCOUNT_DELETE_CONFIRMATION`); anything else is a
 *   400 and deletes nothing, so a stray or replayed request cannot remove an account.
 * - Admin accounts are refused (403 `admin_account`): the role is assigned in Entra and comes back
 *   on the next sign-in, and an admin's row owns shared operational data. An account that still
 *   owns admin bottle-eval samples is refused too (409 `owns_admin_data`), whatever its role.
 * - The sign-in identity in Microsoft Entra External ID is NOT deleted (the API has no permission
 *   to). Signing in again creates a new, empty `app_user` row with a new id, so nothing that was
 *   deleted (or is still waiting for the orphan-media sweep) can come back.
 * - A suspended account gets 403 `account_suspended` from `withAuth` before this handler runs.
 */
import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import {
  ACCOUNT_DELETE_CONFIRMATION,
  ACCOUNT_DELETE_IDENTITY_NOTE,
  type DeleteAccountErrorCode,
  type DeleteAccountResponse,
} from "swatchwatch-shared";
import { deleteAccountRows, deleteUserMedia, type UserMediaDeleteResult } from "../lib/account-deletion";
import { withAuth } from "../lib/auth";
import { deleteBlobFromStorageUrl, listUserMediaBlobs, userMediaContainer } from "../lib/blob-storage";
import { cacheDeleteByPrefix } from "../lib/cache";
import { query, transaction } from "../lib/db";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";
import { invalidatePolishCachesForUser } from "../lib/polish-cache";
import { trackEvent, trackException } from "../lib/telemetry";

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
  strayBlobsDeleted: 0,
  blobsRemaining: 0,
  listFailed: false,
};

async function deleteAccount(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  context.log("DELETE /api/account");

  const body = await request.json().catch(() => null);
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
    // Rolled back: nothing was deleted.
    return internalServerError(context, error, "Failed to delete account", "account.delete");
  }

  if (outcome.status === "refused") {
    trackEvent("account.delete_refused", { reason: outcome.reason });
    return outcome.reason === "admin_account"
      ? refusal(403, "admin_account", "Admin accounts cannot be deleted here. Remove the admin role in Entra first.")
      : refusal(409, "owns_admin_data", "This account still owns bottle-eval samples. Delete or reassign them first.");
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
  try {
    await Promise.all([
      invalidatePolishCachesForUser(userId),
      cacheDeleteByPrefix(`polishes:detail:u:${userId}:`),
    ]);
  } catch (error) {
    context.warn("[account.delete] Cache invalidation failed", error);
  }

  let media = NO_MEDIA;
  try {
    const storageConfigured = Boolean(process.env.AZURE_STORAGE_CONNECTION?.trim());
    const mediaContainer = userMediaContainer();
    media = await deleteUserMedia(
      {
        query,
        deleteBlob: (storageUrl) => deleteBlobFromStorageUrl(storageUrl, { allowedContainers: [mediaContainer] }),
        // Without a storage account there are no blobs to look for.
        listBlobs: async (prefix) => (storageConfigured ? listUserMediaBlobs(prefix) : null),
        warn: (message, error) => {
          context.warn(`${message}: ${error instanceof Error ? error.message : String(error)}`);
          trackException(error, { area: "account-deletion", stage: "media" });
        },
      },
      userId,
      outcome.media
    );
  } catch (error) {
    context.warn("[account.delete] Media cleanup failed", error);
    trackException(error, { area: "account-deletion", stage: "media" });
    media = { ...NO_MEDIA, assetsFailed: outcome.media.length, blobsRemaining: outcome.media.length, listFailed: true };
  }

  // Counts only: no user id, email or names.
  trackEvent("account.deleted", {
    ...outcome.counts,
    mediaDeleted: media.assetsDeleted,
    mediaFailed: media.assetsFailed,
    mediaLeftInPlace: outcome.mediaLeftInPlace,
    strayBlobsDeleted: media.strayBlobsDeleted,
    blobsRemaining: media.blobsRemaining,
    blobListFailed: media.listFailed,
  });

  responseBody.mediaPending = media.blobsRemaining;
  return { status: 200, jsonBody: responseBody };
}

app.http("account-delete", {
  methods: ["DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "account",
  handler: withCors(withAuth(deleteAccount)),
});
