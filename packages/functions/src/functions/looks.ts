/**
 * Saved looks (`docs/looks-experience-plan.md` §6 Phase 2): `GET/POST/PATCH/DELETE /api/looks` for the
 * caller's `user_look` rows.
 *
 * A saved look is an opaque display snapshot (template, vibe, steps with labels/hexes and optional
 * shade id/brand/name) validated by `validateSavedLookInput` from swatchwatch-shared and returned to
 * its owner as-is. It is never joined to `shade`, so saving a look that names someone else's
 * private shade id reveals nothing. Every statement is scoped to the authenticated user.
 *
 * At `MAX_SAVED_LOOKS` a new look is saved only in place of one the caller names (`?replace=<key>`,
 * and `&endShare=1` when that look has a live share link). Without that the answer is a 409 that
 * lists what could be replaced, and nothing changes. An admin merge can leave an account with more
 * looks; those are listed and kept, one in and one out.
 *
 * `PATCH` names a look (#1015). The name is the owner's own text: only these owner routes return it, never
 * `POST /api/shared-look`. Saving the same look again keeps it.
 */
import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import type { PoolClient } from "pg";
import type { SavedLook, SavedLookListResponse, SavedLooksFullResponse } from "swatchwatch-shared";
import {
  MAX_LOOK_NAME_LENGTH,
  MAX_SAVED_LOOKS,
  SAVED_LOOK_SHARED_CODE,
  SAVED_LOOKS_FULL_CODE,
  normalizeLookName,
  validateSavedLookInput,
} from "swatchwatch-shared";
import { query, transaction } from "../lib/db";
import { withAuth } from "../lib/auth";
import { withCors } from "../lib/http";
import { internalServerError } from "../lib/errors";
import { trackEvent } from "../lib/telemetry";

/** Largest accepted request body; a valid look is well under 4 KB. */
const MAX_BODY_BYTES = 8_000;
const MAX_KEY_LENGTH = 160;

interface UserLookRow {
  id: string;
  templateId: string;
  name: string;
  vibe: SavedLook["vibe"];
  steps: SavedLook["steps"];
  savedAt: Date | string;
  wornCount: number | null;
  lastWornOn: string | null;
}

/** The caller's (`$1`) looks, with the manis of theirs that were logged from each. */
const SELECT_LOOKS = `
  SELECT ul.look_key     AS id,
         ul.template_id  AS "templateId",
         ul.name,
         ul.vibe,
         ul.steps,
         ul.saved_at     AS "savedAt",
         worn.count      AS "wornCount",
         worn.last_on    AS "lastWornOn"
  FROM user_look ul
  LEFT JOIN (
    SELECT m.look_key, COUNT(*)::int AS count, to_char(MAX(m.worn_on), 'YYYY-MM-DD') AS last_on
    FROM manicure m
    WHERE m.user_id = $1 AND m.look_key IS NOT NULL
    GROUP BY m.look_key
  ) worn ON worn.look_key = ul.look_key
  WHERE ul.user_id = $1`;

/** One look of the caller's, or null. */
async function findLook(client: Pick<PoolClient, "query">, userId: number, key: string): Promise<UserLookRow | null> {
  const result = await client.query<UserLookRow>(`${SELECT_LOOKS} AND ul.look_key = $2`, [userId, key]);
  return result.rows[0] ?? null;
}

function toSavedLook(row: UserLookRow): SavedLook {
  const savedAt = row.savedAt instanceof Date ? row.savedAt : new Date(row.savedAt);
  return {
    id: row.id,
    templateId: row.templateId,
    name: row.name,
    vibe: row.vibe,
    steps: row.steps,
    savedAt: savedAt.toISOString(),
    worn: row.wornCount && row.lastWornOn ? { count: row.wornCount, lastOn: row.lastWornOn } : null,
  };
}

async function listLooks(userId: number): Promise<HttpResponseInit> {
  const result = await query<UserLookRow>(
    `${SELECT_LOOKS}
     ORDER BY ul.saved_at DESC, ul.user_look_id DESC`,
    [userId]
  );
  const body: SavedLookListResponse = { looks: result.rows.map(toSavedLook) };
  return { status: 200, jsonBody: body };
}

interface ReplaceOptionRow {
  id: string;
  name: string;
  savedAt: Date | string;
  shared: boolean;
}

/** Answer for a save that has no room: what the caller could replace, oldest first. */
function fullResponse(code: SavedLooksFullResponse["code"], options: ReplaceOptionRow[]): HttpResponseInit {
  const body: SavedLooksFullResponse = {
    error:
      code === SAVED_LOOK_SHARED_CODE
        ? "That look has a share link, which would stop working. Turn the link off first, or choose another look."
        : `You have ${options.length} saved looks, and an account keeps ${MAX_SAVED_LOOKS}. Remove one to save this look.`,
    code,
    looks: options.map((row) => ({ ...row, savedAt: new Date(row.savedAt).toISOString() })),
  };
  return { status: 409, jsonBody: body };
}

async function readBody(request: HttpRequest): Promise<{ body: unknown } | { refused: HttpResponseInit }> {
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) {
    return { refused: { status: 413, jsonBody: { error: "Look is too large" } } };
  }
  try {
    return { body: JSON.parse(text) };
  } catch {
    return { refused: { status: 400, jsonBody: { error: "Body must be valid JSON" } } };
  }
}

async function saveLook(request: HttpRequest, userId: number): Promise<HttpResponseInit> {
  const read = await readBody(request);
  if ("refused" in read) return read.refused;
  const validation = validateSavedLookInput(read.body);
  if (!validation.ok) return { status: 400, jsonBody: { error: validation.error } };
  const look = validation.look;

  const replaceKey = request.query.get("replace")?.trim() || null;
  const endShare = request.query.get("endShare") === "1";

  const outcome = await transaction(async (client): Promise<{ saved: UserLookRow } | { refused: HttpResponseInit }> => {
    // One save at a time per account, so two at once cannot both count the same looks.
    await client.query(`SELECT 1 FROM app_user WHERE user_id = $1 FOR NO KEY UPDATE`, [userId]);
    const existing = await client.query<ReplaceOptionRow>(
      `SELECT ul.look_key AS id,
              ul.name,
              ul.saved_at AS "savedAt",
              EXISTS (
                SELECT 1 FROM look_share ls
                WHERE ls.user_look_id = ul.user_look_id
                  AND ls.user_id = $1
                  AND ls.revoked_at IS NULL
              ) AS shared
       FROM user_look ul
       WHERE ul.user_id = $1
       ORDER BY ul.saved_at ASC, ul.user_look_id ASC`,
      [userId]
    );
    const options = existing.rows;
    // Saving a look again takes no room, and a stale "replace" is ignored once there is some.
    if (options.length >= MAX_SAVED_LOOKS && !options.some((o) => o.id === look.id)) {
      const replaced = replaceKey ? options.find((o) => o.id === replaceKey) : undefined;
      if (!replaced) return { refused: fullResponse(SAVED_LOOKS_FULL_CODE, options) };
      if (replaced.shared && !endShare) return { refused: fullResponse(SAVED_LOOK_SHARED_CODE, options) };
      await client.query(`DELETE FROM user_look WHERE user_id = $1 AND look_key = $2`, [userId, replaced.id]);
    }
    await client.query(
      `INSERT INTO user_look (user_id, look_key, template_id, name, vibe, steps)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)
       ON CONFLICT (user_id, look_key) DO UPDATE
         SET template_id = EXCLUDED.template_id,
             vibe        = EXCLUDED.vibe,
             steps       = EXCLUDED.steps,
             saved_at    = now()`,
      [userId, look.id, look.templateId, look.name, JSON.stringify(look.vibe), JSON.stringify(look.steps)]
    );
    return { saved: (await findLook(client, userId, look.id))! };
  });
  if ("refused" in outcome) return outcome.refused;

  trackEvent("looks.saved", { userId, template: look.templateId, steps: look.steps.length });
  return { status: 201, jsonBody: toSavedLook(outcome.saved) };
}

/** Name a look. An empty name is refused; the client sends the template's to take a name off. */
async function renameLook(request: HttpRequest, userId: number): Promise<HttpResponseInit> {
  const read = await readBody(request);
  if ("refused" in read) return read.refused;
  const { id, name: rawName } = (read.body ?? {}) as { id?: unknown; name?: unknown };
  if (typeof id !== "string" || !id || id.length > MAX_KEY_LENGTH) return { status: 400, jsonBody: { error: "id is required" } };
  const name = normalizeLookName(rawName);
  if (!name) return { status: 400, jsonBody: { error: `name must be 1–${MAX_LOOK_NAME_LENGTH} characters` } };
  const renamed = await transaction(async (client) => {
    const result = await client.query(`UPDATE user_look SET name = $3 WHERE user_id = $1 AND look_key = $2`, [userId, id, name]);
    return result.rowCount ? findLook(client, userId, id) : null;
  });
  if (!renamed) return { status: 404, jsonBody: { error: "Look not found" } };
  return { status: 200, jsonBody: toSavedLook(renamed) };
}

async function deleteLook(request: HttpRequest, userId: number): Promise<HttpResponseInit> {
  const key = request.query.get("key")?.trim() ?? "";
  if (!key || key.length > MAX_KEY_LENGTH) {
    return { status: 400, jsonBody: { error: "key is required" } };
  }
  const result = await query(`DELETE FROM user_look WHERE user_id = $1 AND look_key = $2`, [userId, key]);
  if (!result.rowCount) return { status: 404, jsonBody: { error: "Look not found" } };
  return { status: 204 };
}

export async function handleLooks(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  const method = request.method?.toUpperCase();
  try {
    if (method === "POST") return await saveLook(request, userId);
    if (method === "PATCH") return await renameLook(request, userId);
    if (method === "DELETE") return await deleteLook(request, userId);
    return await listLooks(userId);
  } catch (error) {
    return internalServerError(context, error, "Failed to handle saved looks", `looks.${(method ?? "get").toLowerCase()}`);
  }
}

app.http("looks", {
  methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "looks",
  handler: withCors(withAuth(handleLooks)),
});
