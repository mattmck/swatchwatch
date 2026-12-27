import type { PoolClient, QueryResultRow } from "pg";
import {
  CAPTURE_SESSION_OUTCOMES,
  type CaptureSessionOutcome,
  type CaptureStatus,
  type PolishStatus,
} from "swatchwatch-shared";
import { normalizeGtin, type NormalizedGtin } from "./barcodes";
import type { EndedCaptureSession } from "./capture-failure";

/**
 * Capture-session state shared by the capture endpoints and the polish endpoints: how a session
 * ended (`recordCaptureOutcome`), and one-tap create from the bottle flow, where
 * `POST /api/polishes` carries the session's `captureId` so the server marks the session matched
 * with the new shade (and the caller's scanned GTIN is learned for next time).
 */

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/** No session with this id for this caller (unknown, or another user's: indistinguishable). */
export class CaptureSessionNotFoundError extends Error {
  constructor() {
    super("Capture session not found");
    this.name = "CaptureSessionNotFoundError";
  }
}

/** The caller cancelled the session; a cancelled session cannot be matched. */
export class CaptureSessionStateError extends Error {
  constructor() {
    super("Capture session is cancelled");
    this.name = "CaptureSessionStateError";
  }
}

/** The session already holds `CAPTURE_MAX_SESSION_FRAMES` photos. */
export class CaptureSessionFullError extends Error {
  constructor() {
    super("This scan can't take any more photos. Start a new scan to keep going.");
    this.name = "CaptureSessionFullError";
  }
}

/** $1 user_id. The lock every insert of a row with this `user_id` takes anyway (foreign key). */
export const LOCK_SCAN_OWNER_SQL = `SELECT 1 FROM app_user WHERE user_id = $1 FOR KEY SHARE`;

/** $1 capture_uuid, $2 user_id. Locks the caller's session row for the surrounding transaction. */
export const LOCK_CAPTURE_SESSION_SQL = `SELECT capture_session_id AS id, status, outcome,
       accepted_entity_type AS "acceptedEntityType", accepted_entity_id AS "acceptedEntityId", metadata
FROM capture_session
WHERE capture_uuid = $1::uuid
  AND user_id = $2
FOR NO KEY UPDATE`;

/** $1 session id: the newest frame's decoded GTIN (`quality_json.extracted.gtin`). */
export const SELECT_SESSION_FRAME_GTIN_SQL = `SELECT quality_json->'extracted'->>'gtin' AS gtin,
       COALESCE(quality_json->'extracted'->>'gtinFormat', quality_json->'extracted'->>'barcodeFormat') AS format
FROM capture_frame
WHERE capture_session_id = $1
  AND NULLIF(btrim(quality_json->'extracted'->>'gtin'), '') IS NOT NULL
ORDER BY created_at DESC, capture_frame_id DESC
LIMIT 1`;

/**
 * $1 session id, $2 shade id, $3 user id. The verdict the photos got stays under
 * `resolver.previous`: every save from a verdict card comes through here, matched or not.
 */
export const MARK_SESSION_CREATED_SHADE_SQL = `UPDATE capture_session
SET status = 'matched',
    top_confidence = 1,
    accepted_entity_type = 'shade',
    accepted_entity_id = $2,
    metadata = COALESCE(metadata, '{}'::jsonb)
      || jsonb_build_object('resolver', jsonb_build_object('step', 'created_from_capture', 'createdShadeId', $2::bigint)
        || CASE WHEN metadata ? 'resolver'
             THEN jsonb_build_object('previous', COALESCE(metadata->'resolver'->'previous', metadata->'resolver'))
             ELSE '{}'::jsonb END),
    updated_at = now()
WHERE capture_session_id = $1
  AND user_id = $3`;

/** $1 session id. */
export const EXPIRE_OPEN_QUESTIONS_SQL = `UPDATE capture_question
SET status = 'expired'
WHERE capture_session_id = $1
  AND status = 'open'`;

/**
 * The outcome a save gives its session, from the status the inventory row has after it. A row left
 * as `destash` or `archived` is neither an add nor a wishlist, but the user did finish the scan, so
 * it is `dismissed`: recorded with the save, never left for the timer to guess.
 */
export function captureOutcomeForStatus(status: PolishStatus | null | undefined): CaptureSessionOutcome | null {
  if (status === "owned") return "added";
  if (status === "wishlist") return "wishlisted";
  if (status === "destash" || status === "archived") return "dismissed";
  return null;
}

/**
 * $1 capture_uuid, $2 user_id, $3 shade id. An Add through `PUT /api/polishes/{id}` leaves `status`
 * alone, so this is what tells a later create which polish the scan saved (`findSavedShade`). A
 * `matched` scan keeps its polish unless an undo took it (`undoCaptureSave`).
 */
export const RECORD_ADDED_SHADE_SQL = `UPDATE capture_session
SET accepted_entity_type = 'shade',
    accepted_entity_id = $3
WHERE capture_uuid = $1::uuid
  AND user_id = $2
  AND (status <> 'matched' OR accepted_entity_id IS NULL)`;

const OUTCOME_IS_STRONGER_SQL = `COALESCE(array_position($4::text[], cs.outcome), 0) < array_position($4::text[], $3::text)`;

/**
 * $1 capture_uuid, $2 user_id, $3 outcome (NULL changes nothing), $4 outcomes weakest first. One
 * statement, so an add and a "scan next" that arrive together end `added` in either order. `before`
 * locks the row first, so of two such requests exactly one sees `previousOutcome` NULL. The lock is
 * the one the UPDATE takes anyway: a plain FOR UPDATE conflicts with the foreign-key lock of a frame
 * being saved, and finalize, which already holds the row, could deadlock with it.
 *
 * Run it only in a transaction that has called `lockCaptureSession` (#766). On its own, `before` can
 * lock a version of the row newer than the statement's snapshot, and the UPDATE then goes back to the
 * old version, whose lock a waiting save holds while it waits for this statement: a deadlock.
 */
export const RECORD_CAPTURE_OUTCOME_SQL = `WITH before AS (
  SELECT capture_session_id, outcome
  FROM capture_session
  WHERE capture_uuid = $1::uuid
    AND user_id = $2
  FOR NO KEY UPDATE
)
UPDATE capture_session cs
SET outcome = CASE WHEN ${OUTCOME_IS_STRONGER_SQL} THEN $3::text ELSE cs.outcome END,
    ended_at = CASE WHEN ${OUTCOME_IS_STRONGER_SQL} THEN now() ELSE cs.ended_at END,
    updated_at = now()
FROM before
WHERE cs.capture_session_id = before.capture_session_id
RETURNING cs.outcome, before.outcome AS "previousOutcome", cs.ended_at AS "endedAt", cs.metadata`;

interface OutcomeClient {
  query<R extends QueryResultRow>(sql: string, params: unknown[]): Promise<{ rows: R[] }>;
}

/**
 * Record how the caller's session ended. A stronger outcome already stored is kept
 * (`CAPTURE_SESSION_OUTCOMES`), and a null `outcome` only checks the session is the caller's.
 * Returns the stored outcome, or null when the caller has no such session (unknown, or another
 * user's). `ended` is set only by the write that gave the session its first outcome: pass it to
 * `reportScanEnded` once the transaction has committed.
 */
export async function recordCaptureOutcome(
  client: OutcomeClient,
  input: { userId: number; captureId: string; outcome: CaptureSessionOutcome | null }
): Promise<{ outcome: CaptureSessionOutcome | null; ended: EndedCaptureSession | null } | null> {
  const result = await client.query<{
    outcome: CaptureSessionOutcome | null;
    previousOutcome: CaptureSessionOutcome | null;
    endedAt: Date;
    metadata: Record<string, unknown> | null;
  }>(RECORD_CAPTURE_OUTCOME_SQL, [
    input.captureId,
    input.userId,
    input.outcome,
    [...CAPTURE_SESSION_OUTCOMES],
  ]);
  const row = result.rows[0];
  if (!row) return null;
  const { outcome, previousOutcome, endedAt, metadata } = row;
  return {
    outcome,
    ended: outcome && !previousOutcome ? { captureId: input.captureId, outcome, endedAt, metadata } : null,
  };
}

export interface LockedCaptureSession {
  id: number;
  status: CaptureStatus;
  outcome: CaptureSessionOutcome | null;
  acceptedEntityType: "shade" | "sku" | null;
  acceptedEntityId: number | string | null;
  metadata: Record<string, unknown> | null;
}

/**
 * Lock the caller's session for a save, so that of two requests for one scan the second waits and
 * then sees what the first one did (#648). Null when the caller has no such session.
 *
 * Lock order: `app_user` (KEY SHARE) → `capture_session` (NO KEY UPDATE) → questions, shades and
 * inventory. Call this before any other statement of the transaction. A request that waits for the
 * session then holds nothing another request on the scan needs, so it cannot deadlock with:
 * - another save of the scan (finalize, answer, create, `PUT /api/polishes/{id}`): same order;
 * - a photo being saved, which holds the session's foreign-key lock (KEY SHARE) from its insert and
 *   updates the session last: NO KEY UPDATE does not conflict with that lock, FOR UPDATE would;
 * - dismiss: same order; the hourly sweep: one statement, and it locks only session rows;
 * - account deletion and the admin account merge, which lock the user before anything of theirs.
 */
export async function lockCaptureSession(
  client: OutcomeClient,
  input: { userId: number; captureId: string }
): Promise<LockedCaptureSession | null> {
  await client.query(LOCK_SCAN_OWNER_SQL, [input.userId]);
  const { rows } = await client.query<Omit<LockedCaptureSession, "id"> & { id: number | string }>(
    LOCK_CAPTURE_SESSION_SQL,
    [input.captureId, input.userId]
  );
  return rows[0] ? { ...rows[0], id: Number(rows[0].id) } : null;
}

/**
 * A bottle of this scan is in the collection: by finalize, an answer or the create card
 * (`matched`), or by `PUT /api/polishes/{id}`, which records `added` and leaves the status alone. A
 * wishlisted, dismissed or abandoned scan can still be added.
 */
export function isScanSaved(session: Pick<LockedCaptureSession, "status" | "outcome">): boolean {
  return session.status === "matched" || session.outcome === "added";
}

/** $1 accepted entity id, $2 user id, $3 its type. The caller's saved polish; a shade an admin merged gives its target. */
export const SELECT_SAVED_SHADE_SQL = `SELECT ui.shade_id AS "shadeId"
FROM shade s
JOIN user_inventory_item ui
  ON ui.shade_id = COALESCE(s.merged_into_shade_id, s.shade_id)
 AND ui.user_id = $2
WHERE s.shade_id = CASE WHEN $3::text = 'sku' THEN (SELECT shade_id FROM sku WHERE sku_id = $1::bigint) ELSE $1::bigint END`;

/**
 * The shade that any route saved for this locked session: finalize, an answer, an earlier create or
 * an Add (`PUT`). One scan is one bottle, so a create gets this shade also when its own name differs.
 * Null when nothing was saved, for a SKU without a shade, and when the caller has deleted the polish
 * since, whichever route saved it: there is no second bottle to prevent then, and no polish to
 * answer with.
 */
export async function findSavedShade(
  client: OutcomeClient,
  session: LockedCaptureSession,
  userId: number
): Promise<number | null> {
  if (!isScanSaved(session) || !session.acceptedEntityId) return null;
  const { rows } = await client.query<{ shadeId: number | string }>(SELECT_SAVED_SHADE_SQL, [
    session.acceptedEntityId,
    userId,
    session.acceptedEntityType,
  ]);
  return rows[0] ? Number(rows[0].shadeId) : null;
}

/** $1 session id, $2 user id, $3 a number of photos less one. One row when the session holds that many. */
export const SELECT_NTH_SESSION_FRAME_SQL = `SELECT 1
FROM capture_frame cf
JOIN capture_session cs ON cs.capture_session_id = cf.capture_session_id
WHERE cf.capture_session_id = $1
  AND cs.user_id = $2
OFFSET $3
LIMIT 1`;

/**
 * Throws `CaptureSessionFullError` when the caller's session holds `max` photos. Asked before any
 * work on a photo, and again before its row is inserted, on the session locked by
 * `lockCaptureSession`: only there can no other photo of the scan be saved in between.
 */
export async function assertSessionTakesFrame(
  client: OutcomeClient,
  input: { sessionId: number; userId: number; max: number }
): Promise<void> {
  const { rows } = await client.query(SELECT_NTH_SESSION_FRAME_SQL, [input.sessionId, input.userId, input.max - 1]);
  if (rows.length > 0) throw new CaptureSessionFullError();
}

function metadataString(metadata: Record<string, unknown> | null, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = metadata?.[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

/**
 * Inside the caller's transaction, on the session it locked (`lockCaptureSession`): mark it matched
 * with the shade just created, whatever its state (processing, needs_question, unmatched, or matched
 * with a polish the caller has deleted). Returns the session's scanned GTIN (`metadata.gtin`, else the
 * newest frame's), normalized, or null.
 */
export async function markCaptureSessionCreatedShade(
  client: Pick<PoolClient, "query">,
  session: LockedCaptureSession,
  input: { userId: number; shadeId: number }
): Promise<NormalizedGtin | null> {
  let gtin = normalizeGtin(
    metadataString(session.metadata, "gtin"),
    metadataString(session.metadata, "barcodeFormat", "gtinFormat")
  );
  if (!gtin) {
    const frame = (
      await client.query<{ gtin: string | null; format: string | null }>(SELECT_SESSION_FRAME_GTIN_SQL, [session.id])
    ).rows[0];
    if (frame?.gtin) gtin = normalizeGtin(frame.gtin, frame.format ?? undefined);
  }

  await client.query(MARK_SESSION_CREATED_SHADE_SQL, [session.id, input.shadeId, input.userId]);
  await client.query(EXPIRE_OPEN_QUESTIONS_SQL, [session.id]);
  return gtin;
}
