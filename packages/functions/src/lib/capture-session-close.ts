import type { CaptureSessionOutcome } from "swatchwatch-shared";
import { reportScanEnded, type EndedCaptureSession } from "./capture-failure";

/**
 * Closes capture sessions nobody finished (#606). A session with no outcome and no activity for
 * `STALE_CAPTURE_SESSION_HOURS` is `abandoned`. Activity is `capture_session.updated_at`: start,
 * every photo, skip, answer and finalize move it. A day is also when the photos themselves expire
 * (`CAPTURE_FRAME_RETENTION_SECONDS`), so nothing is left to come back to.
 *
 * Sessions from before outcomes were recorded are closed by the same rule (every save records its
 * own now, so an open `matched` session is always an old one). A `matched` one was saved: finalize
 * and a picked candidate add to the collection, and the create card (`resolver.step`
 * `created_from_capture`) adds or wishlists, told apart by the row's current status. A row that is `destash` or `archived`
 * now gives `dismissed`: it may have been added and put away since, but nothing says so, and an add
 * is not claimed without a row that shows it. Any other old session is `abandoned`, also when its polish was added: the guided flow's Add did not say
 * which scan it came from, and that is not guessed.
 *
 * Runs hourly from the `capture-frame-sweep` timer and on demand from
 * `POST /api/capture-admin/sessions/backfill`. Keyset-paginated over `capture_session_id`;
 * idempotent. `ended_at` is the last activity, not the time of the run. Each session it closes is
 * reported once (`reportScanEnded`, #537).
 */

export const STALE_CAPTURE_SESSION_HOURS = 24;

const DEFAULT_BATCH_SIZE = 500;
const MAX_BATCH_SIZE = 2000;
/** Most batches one timer run closes; the rest wait for the next hour. */
const MAX_SWEEP_BATCHES = 10;

/** `cs` is the `capture_session` alias, `$1` the cutoff in hours. */
const STALE_SESSION_SQL = `cs.outcome IS NULL
  AND cs.updated_at < now() - make_interval(hours => $1::int)`;

/** $1 cutoff hours, $2 last capture_session_id seen, $3 limit. */
export const SELECT_STALE_CAPTURE_SESSIONS_SQL = `SELECT cs.capture_session_id::text AS id,
       cs.status,
       CASE
         WHEN cs.status <> 'matched' THEN 'abandoned'
         WHEN saved.status IN ('destash', 'archived') THEN 'dismissed'
         WHEN saved.status = 'wishlist' AND cs.metadata->'resolver'->>'step' = 'created_from_capture' THEN 'wishlisted'
         ELSE 'added'
       END AS outcome
FROM capture_session cs
LEFT JOIN LATERAL (
  -- By the accepted shade, which only the server writes. metadata.inventoryItemId is used for a SKU
  -- alone (finalize then always overwrites it) and compared as text: a client can start a session
  -- with any value under that key.
  SELECT ui.status
  FROM user_inventory_item ui
  WHERE ui.user_id = cs.user_id
    AND ((cs.accepted_entity_type = 'shade' AND ui.shade_id = cs.accepted_entity_id)
         OR (cs.accepted_entity_type = 'sku' AND ui.inventory_item_id::text = cs.metadata->>'inventoryItemId'))
  LIMIT 1
) saved ON cs.status = 'matched'
WHERE ${STALE_SESSION_SQL}
  AND cs.capture_session_id > $2::bigint
ORDER BY cs.capture_session_id
LIMIT $3`;

/** $1 cutoff hours, $2 ids, $3 outcomes. Re-checks the rule: a session used since the scan stays open. */
export const CLOSE_STALE_CAPTURE_SESSIONS_SQL = `UPDATE capture_session cs
SET outcome = planned.outcome,
    ended_at = cs.updated_at
FROM unnest($2::bigint[], $3::text[]) AS planned(id, outcome)
WHERE cs.capture_session_id = planned.id
  AND ${STALE_SESSION_SQL}
RETURNING cs.capture_uuid::text AS "captureId", cs.outcome, cs.ended_at AS "endedAt", cs.metadata`;

export interface CloseCaptureSessionsOptions {
  afterCaptureSessionId: number;
  limit: number;
  dryRun: boolean;
}

export interface CloseCaptureSessionsReport {
  dryRun: boolean;
  /** Stale open sessions in this batch. */
  scanned: number;
  /** Sessions closed (0 in a dry run). */
  closed: number;
  /** Scanned sessions per outcome they get. */
  byOutcome: Partial<Record<CaptureSessionOutcome, number>>;
  /** Scanned sessions per stored `status`. */
  byStatus: Record<string, number>;
  /** Pass as `afterCaptureSessionId` for the next batch; null when the scan is finished. */
  nextAfterCaptureSessionId: number | null;
}

interface CloseDeps {
  query<R extends Record<string, any>>(sql: string, params?: any[]): Promise<{ rows: R[]; rowCount: number | null }>;
}

export function parseCloseCaptureSessionsBody(raw: unknown): CloseCaptureSessionsOptions | string {
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const afterCaptureSessionId = body.afterCaptureSessionId ?? 0;
  const limit = body.limit ?? DEFAULT_BATCH_SIZE;
  const dryRun = body.dryRun ?? true;
  if (typeof afterCaptureSessionId !== "number" || !Number.isSafeInteger(afterCaptureSessionId) || afterCaptureSessionId < 0) {
    return "afterCaptureSessionId must be a non-negative integer";
  }
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH_SIZE) {
    return `limit must be an integer between 1 and ${MAX_BATCH_SIZE}`;
  }
  if (typeof dryRun !== "boolean") return "dryRun must be a boolean";
  return { afterCaptureSessionId, limit, dryRun };
}

/** One batch of stale sessions of every user: an admin / timer job, never a user route. */
export async function closeStaleCaptureSessionsBatch(
  deps: CloseDeps,
  options: CloseCaptureSessionsOptions
): Promise<CloseCaptureSessionsReport> {
  const { rows } = await deps.query<{ id: string; status: string; outcome: CaptureSessionOutcome }>(
    SELECT_STALE_CAPTURE_SESSIONS_SQL,
    [STALE_CAPTURE_SESSION_HOURS, options.afterCaptureSessionId, options.limit]
  );
  const report: CloseCaptureSessionsReport = {
    dryRun: options.dryRun,
    scanned: rows.length,
    closed: 0,
    byOutcome: {},
    byStatus: {},
    nextAfterCaptureSessionId: rows.length === options.limit ? Number(rows[rows.length - 1].id) : null,
  };
  for (const row of rows) {
    report.byOutcome[row.outcome] = (report.byOutcome[row.outcome] ?? 0) + 1;
    report.byStatus[row.status] = (report.byStatus[row.status] ?? 0) + 1;
  }
  if (!options.dryRun && rows.length > 0) {
    const updated = await deps.query<EndedCaptureSession>(CLOSE_STALE_CAPTURE_SESSIONS_SQL, [
      STALE_CAPTURE_SESSION_HOURS,
      rows.map((row) => row.id),
      rows.map((row) => row.outcome),
    ]);
    report.closed = updated.rowCount ?? 0;
    for (const ended of updated.rows) reportScanEnded(ended);
  }
  return report;
}

/** The timer's run: batches until no stale session is left or the per-run cap. Returns how many were closed. */
export async function closeStaleCaptureSessions(deps: CloseDeps): Promise<number> {
  let closed = 0;
  let after: number | null = 0;
  for (let batch = 0; after !== null && batch < MAX_SWEEP_BATCHES; batch += 1) {
    const report: CloseCaptureSessionsReport = await closeStaleCaptureSessionsBatch(deps, {
      afterCaptureSessionId: after,
      limit: DEFAULT_BATCH_SIZE,
      dryRun: false,
    });
    closed += report.closed;
    after = report.nextAfterCaptureSessionId;
  }
  return closed;
}
