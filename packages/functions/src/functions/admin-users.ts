import type { PoolClient } from "pg";
import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import type {
  AdminUserDeleteErrorCode,
  AdminUserDeleteResponse,
  AdminUserDetailResponse,
  AdminUserListResponse,
  AdminUserMergeRequest,
  AdminUserMergeResponse,
} from "swatchwatch-shared";
import { deleteAccountRows } from "../lib/account-deletion";
import {
  accountRowStillThere,
  deleteDeletedAccountMedia,
  dropDeletedAccountCaches,
} from "../lib/account-deletion-finish";
import { withAdmin } from "../lib/auth";
import { cacheDeleteByPrefix } from "../lib/cache";
import { query, transaction } from "../lib/db";
import { withCors } from "../lib/http";
import { internalServerError } from "../lib/errors";
import { recomputeWearStats } from "../lib/manicure";
import { mergedPlaceSql, mergePlaces } from "../lib/storage-places";
import { invalidatePolishCachesForUser } from "../lib/polish-cache";
import { RequestBodyError, readJsonObject } from "../lib/request-body";
import { INVENTORY_STATUS_MERGE_PRIORITY } from "../lib/shade-review";
import { trackEvent } from "../lib/telemetry";
import { forgetFeatureRows } from "../lib/user-features";
import {
  ADMIN_USER_FROM,
  ADMIN_USER_SELECT,
  buildListFilter,
  buildListOrder,
  DELETE_UNSENT_TARGET_EMAIL_SQL,
  loadAdminUserDetail,
  MOVE_EMAIL_PREFERENCE_SQL,
  MOVE_SENT_EMAIL_SQL,
  parseListQuery,
  parseUserDelete,
  parseUserId,
  parseUserUpdate,
  planUserUpdate,
  recordAdminAuditEvent,
  toAdminUserListItem,
  userDeleteAuditChanges,
  type AdminUserRow,
  type CurrentUserState,
} from "../lib/admin-users";

/**
 * Admin user management (issues #45, account merge). All routes are admin-only (`withAdmin`).
 *
 * GET    /api/users-admin        — search / filter / sort / paginate users
 * GET    /api/users-admin/{id}   — one user + linked identities + recent audit events
 * PATCH  /api/users-admin/{id}   — edit handle, suspend / reactivate (audited)
 * DELETE /api/users-admin/{id}   — delete the account and its data (audited, #1214)
 * POST   /api/users-admin/merge  — merge a duplicate account into another (audited)
 */

function parsePositiveInteger(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    return null;
  }
  return value;
}

class UserUpdateConflict extends Error {
  constructor(
    readonly status: number,
    readonly payload: { error: string; code?: string }
  ) {
    super(payload.error);
  }
}

/**
 * Lock the acting admin's row with the rows being changed, in id order so two admins acting on
 * each other cannot deadlock, and refuse if the actor was suspended or removed since signing in.
 * Without this, two admins suspending each other at once would leave no admin (#705).
 */
async function lockWithActor(client: Pick<PoolClient, "query">, actorUserId: number, userIds: number[]): Promise<void> {
  const locked = await client.query<{ lockedUserId: number | string; isSuspended: boolean }>(
    `SELECT user_id AS "lockedUserId", suspended_at IS NOT NULL AS "isSuspended"
     FROM app_user
     WHERE user_id = ANY($1::bigint[])
     ORDER BY user_id ASC
     FOR UPDATE`,
    [[...new Set([actorUserId, ...userIds])]]
  );
  const actor = locked.rows.find((row) => Number(row.lockedUserId) === actorUserId);
  if (!actor || actor.isSuspended) {
    throw new UserUpdateConflict(403, { error: "Your account can no longer make this change", code: "account_suspended" });
  }
}

/** The statuses from strongest to weakest, as a SQL array. */
const STATUS_ORDER_SQL = `ARRAY[${INVENTORY_STATUS_MERGE_PRIORITY.map((status) => `'${status}'`).join(", ")}]`;

async function mergeUsers(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  context.log("POST /api/users-admin/merge");

  let body: Partial<AdminUserMergeRequest>;
  try {
    body = (await readJsonObject(request)) as Partial<AdminUserMergeRequest>;
  } catch (error) {
    if (!(error instanceof RequestBodyError)) throw error;
    return { status: error.status, jsonBody: { error: error.message } };
  }

  const sourceUserId = parsePositiveInteger(body.sourceUserId);
  const targetUserId = parsePositiveInteger(body.targetUserId);
  if (!sourceUserId || !targetUserId) {
    return {
      status: 400,
      jsonBody: { error: "sourceUserId and targetUserId are required positive integers" },
    };
  }

  if (sourceUserId === targetUserId) {
    return {
      status: 400,
      jsonBody: { error: "sourceUserId and targetUserId must be different" },
    };
  }

  // The source account is deleted: an admin must not merge away (and lock out) their own account.
  if (sourceUserId === adminUserId) {
    return {
      status: 409,
      jsonBody: { error: "You cannot merge away your own account", code: "cannot_modify_self" },
    };
  }

  try {
    const result = await transaction<AdminUserMergeResponse>(async (client) => {
      await lockWithActor(client, adminUserId, [sourceUserId, targetUserId]);
      const users = await client.query<{
        userId: number;
        role: string | null;
        email: string | null;
        displayName: string | null;
        externalId: string | null;
        suspendedAt: string | null;
        suspendedReason: string | null;
        suspendedByUserId: number | string | null;
      }>(
        `SELECT
           user_id AS "userId",
           COALESCE(role, 'user') AS role,
           email,
           display_name AS "displayName",
           external_id AS "externalId",
           suspended_at AS "suspendedAt",
           suspended_reason AS "suspendedReason",
           suspended_by_user_id AS "suspendedByUserId"
         FROM app_user
         WHERE user_id = ANY($1::bigint[])
         ORDER BY user_id ASC
         FOR UPDATE`,
        [[sourceUserId, targetUserId]]
      );

      if (users.rows.length !== 2) {
        return {
          merged: false,
          sourceUserId,
          targetUserId,
          mergedByUserId: adminUserId,
          mergedInventoryRows: 0,
          mergedIdentityRows: 0,
          mergedSubmissionRows: 0,
          mergedCaptureRows: 0,
          mergedCaptureAnswerRows: 0,
          mergedClickEventRows: 0,
          message: "One or both users do not exist",
        };
      }

      // user_id is BIGINT, which node-postgres returns as a string: compare numerically.
      const sourceUser = users.rows.find((row) => Number(row.userId) === sourceUserId)!;
      const targetUser = users.rows.find((row) => Number(row.userId) === targetUserId)!;
      const mergedTargetRole = targetUser.role === "admin" || sourceUser.role === "admin"
        ? "admin"
        : (targetUser.role || "user");

      // A suspension on the source carries over to the target (below): never onto the admin acting.
      if (sourceUser.suspendedAt !== null && targetUserId === adminUserId) {
        throw new UserUpdateConflict(409, {
          error: "That account is suspended, and merging it into your own would suspend you. Reactivate it first.",
          code: "cannot_modify_self",
        });
      }

      // Every polish the duplicate held or wore, read before its rows move: their wear stats are
      // recomputed below.
      const sourceShades = await client.query<{ shadeId: string }>(
        `SELECT shade_id::text AS "shadeId" FROM user_inventory_item WHERE user_id = $1 AND shade_id IS NOT NULL
         UNION
         SELECT mp.shade_id::text
         FROM manicure m
         JOIN manicure_polish mp ON mp.manicure_id = m.manicure_id
         WHERE m.user_id = $1`,
        [sourceUserId]
      );

      // Before the rows move: from here on every row of the duplicate points at a place of the kept account.
      await mergePlaces(client, sourceUserId, targetUserId);

      const mergeDuplicateInventory = await client.query(
        `UPDATE user_inventory_item target
         SET -- Bottles add up only when both rows say the same about them; otherwise the row whose
             -- status is kept decides, so an archived bottle never becomes an owned one (#857).
             quantity = CASE
               WHEN source.status = target.status THEN target.quantity + source.quantity
               WHEN array_position(${STATUS_ORDER_SQL}, source.status)
                  < array_position(${STATUS_ORDER_SQL}, target.status) THEN source.quantity
               ELSE target.quantity
             END,
             -- Strongest status on either account wins: owned > destash (still has the
             -- bottle) > wishlist > archived.
             status = CASE
               WHEN 'owned' IN (source.status, target.status) THEN 'owned'
               WHEN 'destash' IN (source.status, target.status) THEN 'destash'
               WHEN 'wishlist' IN (source.status, target.status) THEN 'wishlist'
               ELSE target.status
             END,
             tried_at = LEAST(target.tried_at, source.tried_at),
             -- What the person wrote on either row survives: the kept account's value wins, notes
             -- and tags are combined, and a price keeps its own currency.
             notes = CASE
               WHEN COALESCE(source.notes, '') IN ('', COALESCE(target.notes, '')) THEN target.notes
               WHEN COALESCE(target.notes, '') = '' THEN source.notes
               ELSE target.notes || E'\\n' || source.notes
             END,
             tags = ARRAY(SELECT DISTINCT tag FROM unnest(target.tags || source.tags) AS tag ORDER BY tag),
             rating = COALESCE(target.rating, source.rating),
             condition = COALESCE(target.condition, source.condition),
             size_display = COALESCE(target.size_display, source.size_display),
             purchase_date = COALESCE(target.purchase_date, source.purchase_date),
             expiration_date = COALESCE(target.expiration_date, source.expiration_date),
             purchase_currency = CASE
               WHEN target.purchase_price IS NULL AND source.purchase_price IS NOT NULL THEN source.purchase_currency
               ELSE target.purchase_currency
             END,
             purchase_price = COALESCE(target.purchase_price, source.purchase_price),
             storage_place_id = ${mergedPlaceSql("target", "source")},
             -- The row is no longer as one save left it, so an undo of that save leaves it alone (#533).
             updated_at = now()
         FROM user_inventory_item source
         WHERE source.user_id = $1
           AND target.user_id = $2
           AND source.shade_id IS NOT NULL
           AND target.shade_id = source.shade_id
         RETURNING 1 AS "rowCount"`,
        [sourceUserId, targetUserId]
      );

      // Migrate inventory_event rows from source duplicate items to target items
      // before deleting the source rows, so cascade-delete does not erase history.
      await client.query(
        `UPDATE inventory_event ie
         SET inventory_item_id = target.inventory_item_id
         FROM user_inventory_item source
         JOIN user_inventory_item target
           ON target.user_id = $2
          AND target.shade_id IS NOT NULL
          AND target.shade_id = source.shade_id
         WHERE source.user_id = $1
           AND source.shade_id IS NOT NULL
           AND ie.inventory_item_id = source.inventory_item_id`,
        [sourceUserId, targetUserId]
      );

      // The nail photo of a shade both accounts hold would be deleted with the source's row. It
      // moves unless the target has its own photo of that shade.
      await client.query(
        `UPDATE inventory_nail_photo np
         SET inventory_item_id = target.inventory_item_id
         FROM user_inventory_item source
         JOIN user_inventory_item target
           ON target.user_id = $2
          AND target.shade_id = source.shade_id
         WHERE source.user_id = $1
           AND np.inventory_item_id = source.inventory_item_id
           AND NOT EXISTS (
             SELECT 1 FROM inventory_nail_photo kept WHERE kept.inventory_item_id = target.inventory_item_id
           )`,
        [sourceUserId, targetUserId]
      );

      await client.query(
        `DELETE FROM user_inventory_item source
         USING user_inventory_item target
         WHERE source.user_id = $1
           AND target.user_id = $2
           AND source.shade_id IS NOT NULL
           AND target.shade_id = source.shade_id`,
        [sourceUserId, targetUserId]
      );

      const movedInventory = await client.query(
        `UPDATE user_inventory_item
         SET user_id = $1
         WHERE user_id = $2`,
        [targetUserId, sourceUserId]
      );

      const movedSubmissions = await client.query(
        `UPDATE user_submission
         SET user_id = $1
         WHERE user_id = $2`,
        [targetUserId, sourceUserId]
      );

      const movedCaptureSessions = await client.query(
        `UPDATE capture_session
         SET user_id = $1
         WHERE user_id = $2`,
        [targetUserId, sourceUserId]
      );

      const movedCaptureAnswers = await client.query(
        `UPDATE capture_answer
         SET user_id = $1
         WHERE user_id = $2`,
        [targetUserId, sourceUserId]
      );

      const movedClickEvents = await client.query(
        `UPDATE click_event
         SET user_id = $1
         WHERE user_id = $2`,
        [targetUserId, sourceUserId]
      );

      // Mani log (#269); its used-events move with the other inventory_event rows below. The request
      // ids go: they are unique per user (#990), and one that both accounts had used would undo the merge.
      const movedManicures = await client.query(
        `UPDATE manicure
         SET user_id = $1,
             client_request_id = NULL
         WHERE user_id = $2`,
        [targetUserId, sourceUserId]
      );

      // Wear history is keyed by user + shade (D8, #317), including events detached from a
      // deleted inventory row: move the owner with the rest.
      await client.query(
        `UPDATE inventory_event
         SET user_id = $1
         WHERE user_id = $2`,
        [targetUserId, sourceUserId]
      );
      // Events the source detached (polish deleted) re-attach to the target's row for the same
      // shade, if the target holds it; the rest stay detached.
      await client.query(
        `UPDATE inventory_event ie
         SET inventory_item_id = ui.inventory_item_id
         FROM user_inventory_item ui
         WHERE ie.user_id = $1
           AND ie.inventory_item_id IS NULL
           AND ie.shade_id IS NOT NULL
           AND ui.user_id = $1
           AND ui.shade_id = ie.shade_id`,
        [targetUserId]
      );
      // Wear stats come from the mani log, never from adding up the two rows: either account can have
      // worn a polish it no longer holds, which its own row then does not count (#765).
      await recomputeWearStats(
        client,
        targetUserId,
        sourceShades.rows.map((row) => Number(row.shadeId))
      );

      // Share links do not move: a link's token is derived from its owner's id, so the target could
      // neither show nor copy it. They stop working with the source account.
      await client.query(`DELETE FROM look_share WHERE user_id = $1`, [sourceUserId]);
      const movedLooks = await client.query(
        `UPDATE user_look source
         SET user_id = $1
         WHERE source.user_id = $2
           AND NOT EXISTS (SELECT 1 FROM user_look kept WHERE kept.user_id = $1 AND kept.look_key = source.look_key)`,
        [targetUserId, sourceUserId]
      );
      await client.query(
        `UPDATE user_shade_barcode source
         SET user_id = $1
         WHERE source.user_id = $2
           AND NOT EXISTS (SELECT 1 FROM user_shade_barcode kept WHERE kept.user_id = $1 AND kept.gtin = source.gtin)`,
        [targetUserId, sourceUserId]
      );
      await client.query(`UPDATE polish_import_session SET user_id = $1 WHERE user_id = $2`, [
        targetUserId,
        sourceUserId,
      ]);
      // Private shades are visible to their creator; without one they would drop out of search.
      await client.query(`UPDATE shade SET created_by_user_id = $1 WHERE created_by_user_id = $2`, [
        targetUserId,
        sourceUserId,
      ]);

      const movedIdentities = await client.query(
        `INSERT INTO user_external_identities (user_id, external_id, email, last_seen_at)
         SELECT $1, external_id, email, last_seen_at
         FROM user_external_identities
         WHERE user_id = $2
         ON CONFLICT (external_id) DO UPDATE
         SET
           user_id = EXCLUDED.user_id,
           email = COALESCE(EXCLUDED.email, user_external_identities.email),
           last_seen_at = GREATEST(user_external_identities.last_seen_at, EXCLUDED.last_seen_at)`,
        [targetUserId, sourceUserId]
      );

      // external_id is unique, so the source gives it up before the target can take it.
      await client.query(`UPDATE app_user SET external_id = NULL WHERE user_id = $1`, [sourceUserId]);
      await client.query(
        `UPDATE app_user
         SET
           role = $2,
           email = COALESCE(email, $3),
           external_id = COALESCE(external_id, $4),
           display_name = COALESCE(display_name, $5)
         WHERE user_id = $1`,
        [targetUserId, mergedTargetRole, sourceUser.email, sourceUser.externalId, sourceUser.displayName]
      );

      // The source's identities now sign in to the target, so a suspension on the source must
      // carry over (#45): otherwise merging a suspended duplicate would silently lift it.
      const carrySuspension = sourceUser.suspendedAt !== null && targetUser.suspendedAt === null;
      if (carrySuspension) {
        await client.query(
          `UPDATE app_user
           SET suspended_at = $2, suspended_reason = $3, suspended_by_user_id = $4
           WHERE user_id = $1`,
          [targetUserId, sourceUser.suspendedAt, sourceUser.suspendedReason, sourceUser.suspendedByUserId]
        );
      }

      await client.query(
        `UPDATE app_settings
         SET updated_by = NULL
         WHERE updated_by = $1`,
        [sourceUserId]
      );

      // Bottle eval samples are shared ground truth: deleting the source app_user would cascade
      // them away, so they move to the target. Their image_asset rows keep the old owner_id.
      const movedBottleEvalSamples = await client.query(
        `UPDATE bottle_eval_sample
         SET created_by_user_id = $1
         WHERE created_by_user_id = $2`,
        [targetUserId, sourceUserId]
      );

      // The people a feature is limited to (#969) are an array, which no foreign key covers.
      const movedFeatureLists = await client.query(
        `UPDATE feature_flag
         SET user_ids = ARRAY(
           SELECT DISTINCT CASE WHEN listed.id = $2::bigint THEN $1::bigint ELSE listed.id END
           FROM unnest(user_ids) AS listed(id)
           ORDER BY 1
         )
         WHERE $2::bigint = ANY(user_ids)`,
        [targetUserId, sourceUserId]
      );

      // Optional email (#1081). What the source was sent moves over, replacing an unsent one of the
      // target's, so the merged account is not sent it again. The rest goes with the source.
      await client.query(DELETE_UNSENT_TARGET_EMAIL_SQL, [targetUserId, sourceUserId]);
      await client.query(MOVE_SENT_EMAIL_SQL, [targetUserId, sourceUserId]);
      await client.query(MOVE_EMAIL_PREFERENCE_SQL, [targetUserId, sourceUserId]);

      await client.query(
        `DELETE FROM app_user
         WHERE user_id = $1`,
        [sourceUserId]
      );

      await recordAdminAuditEvent(client, {
        actorUserId: adminUserId,
        targetUserId,
        action: "user.merge",
        changes: {
          sourceUserId,
          sourceEmail: sourceUser.email,
          sourceExternalId: sourceUser.externalId,
          movedInventoryRows: movedInventory.rowCount || 0,
          mergedInventoryDuplicateRows: mergeDuplicateInventory.rowCount || 0,
          movedIdentityRows: movedIdentities.rowCount || 0,
          movedManicureRows: movedManicures.rowCount || 0,
          movedLookRows: movedLooks.rowCount || 0,
          bottleEvalSamplesMoved: movedBottleEvalSamples.rowCount || 0,
          featureListsMoved: movedFeatureLists.rowCount || 0,
          targetRole: { from: targetUser.role, to: mergedTargetRole },
          ...(carrySuspension
            ? {
                suspended: { from: false, to: true },
                suspendedReason: { from: null, to: sourceUser.suspendedReason },
              }
            : {}),
        },
      });

      return {
        merged: true,
        sourceUserId,
        targetUserId,
        mergedByUserId: adminUserId,
        mergedInventoryRows: movedInventory.rowCount || 0,
        mergedIdentityRows: movedIdentities.rowCount || 0,
        mergedSubmissionRows: movedSubmissions.rowCount || 0,
        mergedCaptureRows: movedCaptureSessions.rowCount || 0,
        mergedCaptureAnswerRows: movedCaptureAnswers.rowCount || 0,
        mergedClickEventRows: movedClickEvents.rowCount || 0,
        message: `Merged user ${sourceUserId} into ${targetUserId}`,
        mergedInventoryDuplicateRows: mergeDuplicateInventory.rowCount || 0,
        mergedManicureRows: movedManicures.rowCount || 0,
        mergedLookRows: movedLooks.rowCount || 0,
        targetRole: mergedTargetRole,
      };
    });

    if (!result.merged) {
      return { status: 404, jsonBody: result };
    }

    forgetFeatureRows();
    // The merge is committed: a cache that cannot be cleared must not turn it into an error.
    try {
      await Promise.all([
        invalidatePolishCachesForUser(targetUserId),
        cacheDeleteByPrefix(`polishes:detail:u:${targetUserId}:`),
      ]);
    } catch (error) {
      context.warn("[admin-users.merge] Cache invalidation failed", error);
    }

    return {
      status: 200,
      jsonBody: result,
    };
  } catch (error: any) {
    if (error instanceof UserUpdateConflict) {
      return { status: error.status, jsonBody: error.payload };
    }
    if (error?.code === "42P01") {
      return {
        status: 503,
        jsonBody: { error: "Identity-link migrations are not applied yet" },
      };
    }
    context.error("Error merging users:", error);
    return {
      status: 500,
      jsonBody: { error: "Failed to merge users" },
    };
  }
}

async function listUsers(
  request: HttpRequest,
  context: InvocationContext
): Promise<HttpResponseInit> {
  context.log("GET /api/users-admin");

  const parsed = parseListQuery(new URL(request.url).searchParams);
  if (!parsed.ok) {
    return { status: 400, jsonBody: { error: parsed.error } };
  }
  const listQuery = parsed.value;
  const { whereSql, params } = buildListFilter(listQuery);

  try {
    const [countResult, usersResult] = await Promise.all([
      query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM app_user u
         ${whereSql}`,
        params
      ),
      query<AdminUserRow>(
        `SELECT *
         FROM (
           SELECT ${ADMIN_USER_SELECT}
           ${ADMIN_USER_FROM}
           ${whereSql}
         ) users
         ${buildListOrder(listQuery)}
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, listQuery.limit, listQuery.offset]
      ),
    ]);

    return {
      status: 200,
      jsonBody: {
        users: usersResult.rows.map(toAdminUserListItem),
        total: Number.parseInt(countResult.rows[0]?.total ?? "0", 10) || 0,
        limit: listQuery.limit,
        offset: listQuery.offset,
      } satisfies AdminUserListResponse,
    };
  } catch (error: any) {
    if (error?.code === "42P01" || error?.code === "42703") {
      return { status: 503, jsonBody: { error: "User-management migrations are not applied yet" } };
    }
    return internalServerError(context, error, "Failed to list users", "admin-users.list");
  }
}

async function getUser(
  request: HttpRequest,
  context: InvocationContext
): Promise<HttpResponseInit> {
  const userId = parseUserId(request.params.id);
  if (!userId) {
    return { status: 400, jsonBody: { error: "User id must be a positive integer" } };
  }
  context.log(`GET /api/users-admin/${userId}`);

  try {
    const detail = await loadAdminUserDetail(query, userId);
    if (!detail) {
      return { status: 404, jsonBody: { error: "User not found" } };
    }
    return { status: 200, jsonBody: detail satisfies AdminUserDetailResponse };
  } catch (error: any) {
    if (error?.code === "42P01" || error?.code === "42703") {
      return { status: 503, jsonBody: { error: "User-management migrations are not applied yet" } };
    }
    return internalServerError(context, error, "Failed to load user", "admin-users.get");
  }
}

/**
 * `PATCH /api/users-admin/{id}`: edit the handle and suspension state. The row is locked, the
 * change applied and its audit event written in one transaction; a no-op writes nothing.
 */
async function updateUser(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  const userId = parseUserId(request.params.id);
  if (!userId) {
    return { status: 400, jsonBody: { error: "User id must be a positive integer" } };
  }
  context.log(`PATCH /api/users-admin/${userId}`);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return { status: 400, jsonBody: { error: "Request body must be valid JSON" } };
  }

  const parsed = parseUserUpdate(body, adminUserId, userId);
  if (!parsed.ok) {
    return {
      status: parsed.status ?? 400,
      jsonBody: { error: parsed.error, ...(parsed.code ? { code: parsed.code } : {}) },
    };
  }
  const update = parsed.value;

  try {
    const outcome = await transaction(async (client) => {
      await lockWithActor(client, adminUserId, [userId]);
      const current = await client.query<CurrentUserState>(
        `SELECT handle,
                suspended_at::text AS "suspendedAt",
                suspended_reason AS "suspendedReason"
         FROM app_user
         WHERE user_id = $1
         FOR UPDATE`,
        [userId]
      );
      if (current.rows.length === 0) return "not_found" as const;

      const planned = planUserUpdate(current.rows[0], update, adminUserId);
      if (!planned.ok) throw new UserUpdateConflict(400, { error: planned.error });
      const plan = planned.value;
      if (!plan) return "unchanged" as const;

      try {
        // setSql holds fixed fragments from planUserUpdate; every value is a bound parameter.
        await client.query(
          `UPDATE app_user
           SET ${plan.setSql.join(", ")}
           WHERE user_id = $1`,
          [userId, ...plan.params]
        );
      } catch (error: any) {
        if (error?.code === "23505") {
          throw new UserUpdateConflict(409, { error: "That handle is already taken", code: "handle_taken" });
        }
        throw error;
      }

      await recordAdminAuditEvent(client, {
        actorUserId: adminUserId,
        targetUserId: userId,
        action: plan.action,
        changes: plan.changes,
        note: update.note,
      });
      return plan.action;
    });

    if (outcome === "not_found") {
      return { status: 404, jsonBody: { error: "User not found" } };
    }
    if (outcome !== "unchanged") {
      trackEvent("admin.user_updated", { action: outcome, targetUserId: userId, actorUserId: adminUserId });
    }

    const detail = await loadAdminUserDetail(query, userId);
    if (!detail) {
      return { status: 404, jsonBody: { error: "User not found" } };
    }
    return { status: 200, jsonBody: detail satisfies AdminUserDetailResponse };
  } catch (error: any) {
    if (error instanceof UserUpdateConflict) {
      return { status: error.status, jsonBody: error.payload };
    }
    if (error?.code === "42P01" || error?.code === "42703") {
      return { status: 503, jsonBody: { error: "User-management migrations are not applied yet" } };
    }
    return internalServerError(context, error, "Failed to update user", "admin-users.update");
  }
}

/** A confirmation word, a flag and a note; anything longer is refused before it is parsed. */
const MAX_DELETE_BODY_BYTES = 8 * 1024;

function deleteRefusal(status: number, code: AdminUserDeleteErrorCode, error: string): HttpResponseInit {
  return { status, jsonBody: { error, code } };
}

/**
 * `DELETE /api/users-admin/{id}` (#1214): an admin deletes another person's account and data, for
 * someone who cannot do it themselves (`DELETE /api/account`) because their sign-in is gone.
 *
 * It is the self-serve deletion run for another id: the same `deleteAccountRows` in one
 * transaction, then the same photo cleanup (`lib/account-deletion.ts` has the tables, the order
 * and what a partial failure leaves). What this route adds:
 *
 * - The body must be `{ "confirm": "DELETE" }` (400 `confirmation_required`).
 * - An admin cannot delete their own account (409 `cannot_modify_self`).
 * - The acting admin's row is locked with the target's, and the `user.delete` audit event is
 *   written in the same transaction as the deletion.
 * - A stored `admin` role still refuses (403 `admin_account`), with one way through: the account
 *   is suspended and the body carries `staleAdminRole: true`. The stored role is rewritten only
 *   when the person signs in, so the row of a deleted Entra user says `admin` for ever, and this
 *   API cannot ask Entra. Suspending first is a separate, audited and reversible step, and it
 *   means the account that goes is one that could not use the app anyway; an active admin account
 *   is never deleted here.
 * - `owns_admin_data` (409) is unchanged: delete the bottle-eval samples first, or merge the
 *   account into another.
 * - An id with no account is 404, also when an earlier try already deleted it.
 *
 * The Entra user is not touched: this API has no permission to, and makes no Graph call.
 */
async function deleteUser(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  const userId = parseUserId(request.params.id);
  if (!userId) {
    return { status: 400, jsonBody: { error: "User id must be a positive integer" } };
  }
  context.log(`DELETE /api/users-admin/${userId}`);

  const body = await readJsonObject(request, MAX_DELETE_BODY_BYTES).catch(() => null);
  const parsed = parseUserDelete(body, adminUserId, userId);
  if (!parsed.ok) {
    return {
      status: parsed.status ?? 400,
      jsonBody: { error: parsed.error, ...(parsed.code ? { code: parsed.code } : {}) },
    };
  }
  const { staleAdminRole, note } = parsed.value;

  let outcome: Awaited<ReturnType<typeof deleteAccountRows>>;
  try {
    outcome = await transaction(async (client) => {
      await lockWithActor(client, adminUserId, [userId]);
      const rows = await deleteAccountRows(client, userId, { staleAdminRole });
      if (rows.status === "deleted") {
        await recordAdminAuditEvent(client, {
          actorUserId: adminUserId,
          targetUserId: userId,
          action: "user.delete",
          changes: userDeleteAuditChanges(rows),
          note,
        });
      }
      return rows;
    });
  } catch (error) {
    if (error instanceof UserUpdateConflict) {
      return { status: error.status, jsonBody: error.payload };
    }
    const failure = internalServerError(context, error, "Failed to delete the account", "admin-users.delete");
    // A failure can also arrive after the commit was applied. Only an account row that is still
    // there proves that nothing was deleted.
    const accountStillThere = await accountRowStillThere(userId);
    if (accountStillThere === true) {
      const code: AdminUserDeleteErrorCode = "delete_failed";
      return { ...failure, jsonBody: { ...(failure.jsonBody as Record<string, unknown>), code } };
    }
    if (accountStillThere === false) {
      // Deleted after all. The photos' rows are still there, so the orphan-media sweep removes them.
      trackEvent("admin.user_deleted_unconfirmed");
      forgetFeatureRows();
      await dropDeletedAccountCaches(context, userId);
    }
    return failure;
  }

  if (outcome.status === "not_found") {
    return { status: 404, jsonBody: { error: "User not found" } };
  }
  if (outcome.status === "refused") {
    trackEvent("admin.user_delete_refused", { reason: outcome.reason });
    return outcome.reason === "admin_account"
      ? deleteRefusal(
          403,
          "admin_account",
          "This account has the admin role, so it is not deleted. If its Entra user is gone or is no longer an admin, suspend the account first, then delete it and confirm that."
        )
      : deleteRefusal(
          409,
          "owns_admin_data",
          "This account still owns bottle-eval samples or frames. Delete them first, or merge the account into another."
        );
  }

  // The account is gone from here on: nothing below may turn the answer into an error.
  forgetFeatureRows();
  await dropDeletedAccountCaches(context, userId);
  const media = await deleteDeletedAccountMedia(context, userId, outcome.media);

  // Counts only: the audit event says who deleted which id, and whose account it was.
  trackEvent("admin.user_deleted", {
    ...outcome.counts,
    adminRole: outcome.role === "admin",
    mediaDeleted: media.assetsDeleted,
    mediaFailed: media.assetsFailed,
    mediaLeftInPlace: outcome.mediaLeftInPlace,
    blobsRemaining: media.blobsRemaining,
  });

  return {
    status: 200,
    jsonBody: { deleted: true, userId, mediaPending: media.blobsRemaining } satisfies AdminUserDeleteResponse,
  };
}

app.http("admin-users-list", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "users-admin",
  handler: withCors(withAdmin(async (request, context) => listUsers(request, context))),
});

// One function per route: the Functions host refuses two functions on the same route template.
app.http("admin-users-item", {
  methods: ["GET", "PATCH", "DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "users-admin/{id}",
  handler: withCors(
    withAdmin(async (request, context, adminUserId) => {
      if (request.method === "GET") return getUser(request, context);
      if (request.method === "PATCH") return updateUser(request, context, adminUserId);
      // Deleting is never the fallback for a method this handler does not know.
      if (request.method === "DELETE") return deleteUser(request, context, adminUserId);
      return { status: 405, jsonBody: { error: "Method not allowed" } };
    })
  ),
});

app.http("admin-users-merge", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "users-admin/merge",
  handler: withCors(withAdmin(mergeUsers)),
});
