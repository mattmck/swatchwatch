import type { HttpResponseInit } from "@azure/functions";
import type { transaction as dbTransaction } from "./db";

/**
 * Per-user cap on Rapid Add capture frames (#568).
 *
 * A frame sent to `POST /api/capture/{captureId}/frame` can cost a paid Azure OpenAI vision call,
 * so one account may send at most `CAPTURE_FRAMES_PER_HOUR` frames in any rolling hour. The next
 * one is answered with 429 and a `Retry-After` header.
 *
 * - **Per user id, never per IP.** Collectors share home and mobile networks, and a signed-in
 *   account is what spends money.
 * - **Reserved before the paid call, in Postgres.** Each accepted attempt takes a row in
 *   `capture_frame_attempt` under a per-user advisory lock, so the cap is exact however many
 *   requests arrive together and across Function App instances (an in-process counter,
 *   `lib/rate-limit.ts`, would allow the limit once per instance).
 * - **Not counted from `capture_frame`.** Those rows are written after the model call (requests
 *   sent together would all pass, and a frame whose insert fails would never count), and they
 *   cascade away when the `image_asset` they reference is deleted, which would reset the count.
 *   Nothing a user can do removes a ledger row.
 * - **An attempt counts whether or not the frame is saved** (a rejected image, a failed model
 *   call). A refused attempt takes no row, so retrying while limited does not extend the wait.
 * - **Admins are exempt** and take no row, so the bottle eval (`src/eval/bottle/`, an admin
 *   token, about 500 frames an hour) keeps running.
 *
 * Only frames are capped. `capture/start`, `check`, `finalize`, `status` and `answer` make no paid
 * call (database work only), so a cap there would not protect the spend this exists for.
 */

export const DEFAULT_CAPTURE_FRAMES_PER_HOUR = 300;
export const MAX_CAPTURE_FRAMES_PER_HOUR = 100_000;
export const CAPTURE_FRAME_LIMIT_WINDOW_SECONDS = 3600;
/** `code` of the 429 body, for clients that want to tell it from other failures. */
export const CAPTURE_RATE_LIMITED_CODE = "capture_rate_limited";
/** First key of the two-int `pg_advisory_xact_lock` that serializes one user's reservations. */
export const CAPTURE_FRAME_LOCK_NAMESPACE = 568_001;

/**
 * `CAPTURE_FRAMES_PER_HOUR`: a whole number from 0 to 100000. `0` turns the cap off. Unset, empty
 * or anything that is not a whole number in that range gives the default (300), so a typo can
 * never remove the cap.
 */
export function captureFramesPerHour(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.CAPTURE_FRAMES_PER_HOUR?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_CAPTURE_FRAMES_PER_HOUR;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value > MAX_CAPTURE_FRAMES_PER_HOUR) return DEFAULT_CAPTURE_FRAMES_PER_HOUR;
  return value;
}

/**
 * $1 namespace, $2 user_id. Held to the end of the transaction, so two reservations of one user
 * never read the ledger at the same time. It must be its own statement, before the reservation:
 * under READ COMMITTED a statement's snapshot is taken when it starts, so a lock taken inside the
 * reserving statement would not show it the rows committed while it waited.
 */
export const CAPTURE_FRAME_LOCK_SQL = `SELECT pg_advisory_xact_lock($1::int, ($2::bigint % 2147483647)::int)`;

/**
 * $1 user_id, $2 window start, $3 now, $4 limit. In one statement: drop the caller's rows that
 * have left the window, look at their newest `limit` rows inside it, and take a row when there
 * are fewer than `limit`. `oldestCountedMs` is the oldest of those rows: when the caller is at the
 * limit it is the row whose leaving the window frees the next slot, which gives `Retry-After`.
 */
export const RESERVE_CAPTURE_FRAME_SQL = `WITH pruned AS (
  DELETE FROM capture_frame_attempt
  WHERE user_id = $1
    AND created_at <= $2::timestamptz
),
recent AS (
  SELECT created_at
  FROM capture_frame_attempt
  WHERE user_id = $1
    AND created_at > $2::timestamptz
  ORDER BY created_at DESC
  LIMIT $4
),
reserved AS (
  INSERT INTO capture_frame_attempt (user_id, created_at)
  SELECT $1, $3::timestamptz
  WHERE (SELECT count(*) FROM recent) < $4
  RETURNING capture_frame_attempt_id
)
SELECT (SELECT count(*) FROM reserved)::int AS "reserved",
       (SELECT (EXTRACT(EPOCH FROM min(created_at)) * 1000)::float8 FROM recent) AS "oldestCountedMs"`;

export interface CaptureFrameLimitDecision {
  allowed: boolean;
  /** Frames per hour in force (0 = the cap is off). */
  limit: number;
  windowSeconds: number;
  /** Whole seconds until the next frame is accepted (0 when allowed). */
  retryAfterSeconds: number;
  /** Why nothing was reserved: an admin caller, or the cap turned off. */
  exempt?: "admin" | "off";
}

export interface CaptureFrameLimitDeps {
  transaction: typeof dbTransaction;
  /** Clock override (epoch ms) for tests. */
  now?: () => number;
  env?: NodeJS.ProcessEnv;
}

/**
 * Take one of the caller's frame slots for this hour, or say how long to wait. Call it before any
 * image work or model call. No database work for an admin or when the cap is off. A failure, or
 * an answer that cannot be read, is thrown and never taken as "allowed" (the frame handler
 * answers 500; the frame could not have been saved without the database anyway).
 */
export async function reserveCaptureFrame(
  caller: { userId: number; role?: string | null },
  deps: CaptureFrameLimitDeps
): Promise<CaptureFrameLimitDecision> {
  const limit = captureFramesPerHour(deps.env ?? process.env);
  const windowSeconds = CAPTURE_FRAME_LIMIT_WINDOW_SECONDS;
  const open = { allowed: true, limit, windowSeconds, retryAfterSeconds: 0 };
  if (caller.role === "admin") return { ...open, exempt: "admin" };
  if (limit === 0) return { ...open, exempt: "off" };

  const now = (deps.now ?? Date.now)();
  const windowMs = windowSeconds * 1000;
  const row = await deps.transaction(async (client) => {
    await client.query(CAPTURE_FRAME_LOCK_SQL, [CAPTURE_FRAME_LOCK_NAMESPACE, caller.userId]);
    const result = await client.query<{ reserved: number | string; oldestCountedMs: number | string | null }>(
      RESERVE_CAPTURE_FRAME_SQL,
      [caller.userId, new Date(now - windowMs).toISOString(), new Date(now).toISOString(), limit]
    );
    return result.rows[0];
  });

  const reserved = Number(row?.reserved);
  if (reserved === 1) return open;
  const oldestCountedMs = row?.oldestCountedMs === null || row?.oldestCountedMs === undefined ? NaN : Number(row.oldestCountedMs);
  if (reserved !== 0 || !Number.isFinite(oldestCountedMs)) {
    throw new Error("capture frame reservation returned an unreadable answer");
  }
  return {
    allowed: false,
    limit,
    windowSeconds,
    retryAfterSeconds: Math.min(windowSeconds, Math.max(1, Math.ceil((oldestCountedMs + windowMs - now) / 1000))),
  };
}

/** "a minute", "12 minutes": the wait, rounded up, in words a person reads at a glance. */
function waitInWords(retryAfterSeconds: number): string {
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return minutes <= 1 ? "a minute" : `${minutes} minutes`;
}

/** The sentence a limited user reads: web Rapid Add shows it as it is, the Expo app inside its upload-failed line. */
export function captureFrameLimitMessage(limit: number, retryAfterSeconds: number): string {
  return `That's ${limit} photos in the last hour, the most Rapid Add can read. Try again in about ${waitInWords(retryAfterSeconds)}.`;
}

/** 429 with `Retry-After` (also exposed to browsers) and the wait in the body for clients that cannot read headers. */
export function captureFrameLimitResponse(decision: CaptureFrameLimitDecision): HttpResponseInit {
  return {
    status: 429,
    headers: {
      "Retry-After": String(decision.retryAfterSeconds),
      "Access-Control-Expose-Headers": "Retry-After",
    },
    jsonBody: {
      error: captureFrameLimitMessage(decision.limit, decision.retryAfterSeconds),
      code: CAPTURE_RATE_LIMITED_CODE,
      limit: decision.limit,
      retryAfterSeconds: decision.retryAfterSeconds,
    },
  };
}
