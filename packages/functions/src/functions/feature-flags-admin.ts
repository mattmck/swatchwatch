import type { PoolClient } from "pg";
import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import {
  USER_FEATURE_NAMES,
  isUserFeatureName,
  type AdminFeatureFlag,
  type AdminFeatureFlagListResponse,
  type FeatureAudience,
  type UserFeatureName,
} from "swatchwatch-shared";
import { recordAdminAuditEvent } from "../lib/admin-users";
import { withAdmin } from "../lib/auth";
import { query, transaction } from "../lib/db";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";
import { trackEvent } from "../lib/telemetry";
import { forgetFeatureRows, isFeatureForcedOn, parseFeatureUpdate } from "../lib/user-features";

/**
 * Admin Features tab (#969, all routes `withAdmin`).
 *
 * GET /api/feature-flags-admin          every feature with its switch, audience and last change
 * PUT /api/feature-flags-admin/{name}   change the switch, the audience or its people (audited)
 */

const LABEL_SQL = (alias: string) =>
  `COALESCE(${alias}.email, ${alias}.handle, '#' || ${alias}.user_id::text)`;

async function loadFeatures(): Promise<AdminFeatureFlag[]> {
  const result = await query<Omit<AdminFeatureFlag, "name" | "forcedOn"> & { name: string }>(
    `SELECT f.name,
            f.enabled,
            f.audience,
            CASE WHEN f.updated_by IS NULL THEN NULL
                 ELSE to_char(f.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') END AS "updatedAt",
            ${LABEL_SQL("editor")} AS "updatedBy",
            COALESCE(
              (SELECT json_agg(json_build_object(
                        'userId', listed.id,
                        'label', COALESCE(${LABEL_SQL("u")}, '#' || listed.id::text)
                      ) ORDER BY listed.id)
               FROM unnest(f.user_ids) AS listed(id)
               LEFT JOIN app_user u ON u.user_id = listed.id),
              '[]'::json
            ) AS users
     FROM feature_flag f
     LEFT JOIN app_user editor ON editor.user_id = f.updated_by`
  );
  const byName = new Map(result.rows.map((row) => [row.name, row]));
  return USER_FEATURE_NAMES.map((name) => ({
    enabled: false,
    audience: "everyone",
    users: [],
    updatedAt: null,
    updatedBy: null,
    ...byName.get(name),
    name,
    forcedOn: isFeatureForcedOn(name),
  }));
}

async function listFeatures(_request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  context.log("GET /api/feature-flags-admin");
  try {
    const body: AdminFeatureFlagListResponse = { features: await loadFeatures() };
    return { status: 200, jsonBody: body };
  } catch (error) {
    return internalServerError(context, error, "Failed to load the features", "feature-flags-admin.list");
  }
}

interface StoredFeature {
  enabled: boolean;
  audience: FeatureAudience;
  userIds: number[];
}

/** `{ field: { from, to } }` for what differs, as in the other audit rows. */
function changedFields(before: StoredFeature, after: StoredFeature): Record<string, { from: unknown; to: unknown }> {
  return Object.fromEntries(
    (Object.keys(after) as (keyof StoredFeature)[])
      .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
      .map((key) => [key, { from: before[key], to: after[key] }])
  );
}

async function updateFeature(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  const name = request.params.name;
  if (!isUserFeatureName(name)) return { status: 404, jsonBody: { error: "There is no such feature" } };
  context.log(`PUT /api/feature-flags-admin/${name}`);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return { status: 400, jsonBody: { error: "Request body must be valid JSON" } };
  }
  const parsed = parseFeatureUpdate(body);
  if (!parsed.ok) return { status: 400, jsonBody: { error: parsed.error } };

  try {
    const outcome = await saveFeature(name, parsed.value, adminUserId);
    if (outcome.missingUserIds.length > 0) {
      return { status: 400, jsonBody: { error: `No account with id ${outcome.missingUserIds.join(", ")}` } };
    }
    forgetFeatureRows();
    if (outcome.changed) trackEvent("admin.feature_flag", { feature: name, actorUserId: adminUserId });
    const feature = (await loadFeatures()).find((candidate) => candidate.name === name);
    return { status: 200, jsonBody: feature };
  } catch (error) {
    return internalServerError(context, error, "Failed to save the feature", "feature-flags-admin.update");
  }
}

/**
 * Which of `userIds` have no account. The others, and the admin, are locked until the save commits,
 * so an account deletion or merge runs before or after it, never in between. Call this before the
 * feature's row is locked: they lock the accounts first too, so nothing can deadlock.
 */
async function lockAccounts(
  client: Pick<PoolClient, "query">,
  userIds: number[],
  adminUserId: number
): Promise<{ missing: number[] }> {
  const accounts = await client.query<{ id: string }>(
    `SELECT user_id::text AS id FROM app_user WHERE user_id = ANY($1::bigint[]) ORDER BY user_id FOR KEY SHARE`,
    [[...userIds, adminUserId]]
  );
  const existing = new Set(accounts.rows.map((row) => Number(row.id)));
  return { missing: userIds.filter((id) => !existing.has(id)) };
}

async function saveFeature(
  name: UserFeatureName,
  update: Partial<StoredFeature>,
  adminUserId: number
): Promise<{ changed: boolean; missingUserIds: number[] }> {
  return transaction(async (client) => {
    const { missing } = await lockAccounts(client, update.userIds ?? [], adminUserId);
    // A feature whose row is missing counts as off; create the row so there is one to lock.
    await client.query(`INSERT INTO feature_flag (name) VALUES ($1) ON CONFLICT (name) DO NOTHING`, [name]);
    const current = await client.query<Omit<StoredFeature, "userIds"> & { userIds: string[] }>(
      `SELECT enabled, audience, user_ids::text[] AS "userIds"
       FROM feature_flag
       WHERE name = $1
       FOR UPDATE`,
      [name]
    );
    const row = current.rows[0];
    const before: StoredFeature = {
      enabled: row.enabled,
      audience: row.audience,
      userIds: row.userIds.map(Number).sort((a, b) => a - b),
    };
    // Someone on the saved list whose account is gone drops out; the page sends the whole list, so
    // refusing it would leave the list impossible to change.
    const unknown = missing.filter((id) => !before.userIds.includes(id));
    if (unknown.length > 0) return { changed: false, missingUserIds: unknown };
    const after: StoredFeature = { ...before, ...update };
    if (update.userIds) after.userIds = update.userIds.filter((id) => !missing.includes(id));
    const changes = changedFields(before, after);
    if (Object.keys(changes).length === 0) return { changed: false, missingUserIds: [] };

    await client.query(
      `UPDATE feature_flag
       SET enabled = $2, audience = $3, user_ids = $4::bigint[], updated_at = now(), updated_by = $5
       WHERE name = $1`,
      [name, after.enabled, after.audience, after.userIds, adminUserId]
    );
    await recordAdminAuditEvent(client, {
      actorUserId: adminUserId,
      targetUserId: null,
      action: "feature_flag.update",
      changes: { feature: name, ...changes },
    });
    return { changed: true, missingUserIds: [] };
  });
}

app.http("feature-flags-admin-list", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "feature-flags-admin",
  handler: withCors(withAdmin(listFeatures)),
});

app.http("feature-flags-admin-update", {
  methods: ["PUT", "OPTIONS"],
  authLevel: "anonymous",
  route: "feature-flags-admin/{name}",
  handler: withCors(withAdmin(updateFeature)),
});
