import type { HttpResponseInit } from "@azure/functions";
import type { query as dbQuery, transaction as dbTransaction } from "./db";
import { LOCK_SCAN_OWNER_SQL } from "./capture-session";
import { TokenBucketLimiter } from "./rate-limit";

/**
 * Per-user cap on Rapid Add capture frames (#568).
 *
 * A frame sent to `POST /api/capture/{captureId}/frame` can cost a paid Azure OpenAI vision call,
 * so one account may send at most `CAPTURE_FRAMES_PER_HOUR` frames in any rolling hour. The next
 * one is answered with 429 and a `Retry-After` header.
 *
 * - **Per user id, never per IP.** Collectors share home and mobile networks, and a signed-in
 *   account is what spends money. It is a cap per account, not a ceiling on total spend.
 * - **Every frame counts**, also a decoded barcode frame that makes no paid call: one rule that
 *   is easy to explain.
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
 * - **It fails open.** The cap protects spend; it must never be the reason Rapid Add stops
 *   working. When the reservation cannot be made (the table is missing, the pool is saturated,
 *   the lock times out), `reserveCaptureFrameFailOpen` reports the error and decides with an
 *   in-process token bucket per user instead, so a database fault is not a free pass either.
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
 * How long a reservation waits for the caller's lock. Local to the reserving transaction. A
 * holder that hangs must not block that user's later frames: they time out and fail open.
 */
export const CAPTURE_FRAME_LOCK_TIMEOUT_SQL = `SET LOCAL lock_timeout = '2s'`;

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
  /**
   * What decided: the Postgres ledger, or this instance's token bucket because the ledger could
   * not be reached. Absent for an exempt caller.
   */
  source?: "ledger" | "fallback";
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
 * an answer that cannot be read, is thrown; the frame handler calls `reserveCaptureFrameFailOpen`,
 * which turns that into a decision.
 *
 * The clock is read after the lock is held, so a request that waited behind another of the same
 * user is judged, and its `Retry-After` worked out, at the moment it runs.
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

  const windowMs = windowSeconds * 1000;
  const { row, now } = await deps.transaction(async (client) => {
    await client.query(CAPTURE_FRAME_LOCK_TIMEOUT_SQL);
    await client.query(CAPTURE_FRAME_LOCK_SQL, [CAPTURE_FRAME_LOCK_NAMESPACE, caller.userId]);
    // The user before the ledger, as account deletion and the account merge lock them: the insert
    // needs this lock anyway (foreign key), but after removing old rows, which they then wait for.
    await client.query(LOCK_SCAN_OWNER_SQL, [caller.userId]);
    const lockedAt = (deps.now ?? Date.now)();
    const result = await client.query<{ reserved: number | string; oldestCountedMs: number | string | null }>(
      RESERVE_CAPTURE_FRAME_SQL,
      [caller.userId, new Date(lockedAt - windowMs).toISOString(), new Date(lockedAt).toISOString(), limit]
    );
    return { row: result.rows[0], now: lockedAt };
  });

  const reserved = Number(row?.reserved);
  if (reserved === 1) return { ...open, source: "ledger" };
  const oldestCountedMs = row?.oldestCountedMs === null || row?.oldestCountedMs === undefined ? NaN : Number(row.oldestCountedMs);
  if (reserved !== 0 || !Number.isFinite(oldestCountedMs)) {
    throw new Error("capture frame reservation returned an unreadable answer");
  }
  return {
    allowed: false,
    limit,
    windowSeconds,
    retryAfterSeconds: Math.min(windowSeconds, Math.max(1, Math.ceil((oldestCountedMs + windowMs - now) / 1000))),
    source: "ledger",
  };
}

/**
 * This instance's stand-in for the ledger: one token bucket per user id, `limit` tokens that
 * refill over the hour. Per instance and lost on a cold start (`lib/rate-limit.ts`), so it is
 * looser than the ledger, which is why it only decides when the ledger cannot.
 */
let fallbackLimiter: { limit: number; limiter: TokenBucketLimiter } | null = null;

function fallbackLimiterFor(limit: number): TokenBucketLimiter {
  if (!fallbackLimiter || fallbackLimiter.limit !== limit) {
    fallbackLimiter = {
      limit,
      limiter: new TokenBucketLimiter({ capacity: limit, refillPerSecond: limit / CAPTURE_FRAME_LIMIT_WINDOW_SECONDS }),
    };
  }
  return fallbackLimiter.limiter;
}

/** Forget this instance's fallback buckets (tests). */
export function resetCaptureFrameFallbackLimiter(): void {
  fallbackLimiter = null;
}

/**
 * `reserveCaptureFrame` that never throws. When the reservation fails, `onError` gets the error
 * and this instance's token bucket decides for the caller; if that cannot decide either, the
 * frame is allowed.
 *
 * Every frame the ledger accepts also takes a token from the bucket, so when the ledger fails
 * part of the time (a saturated pool) the bucket already knows what this instance let through
 * and does not hand the caller a fresh allowance.
 */
export async function reserveCaptureFrameFailOpen(
  caller: { userId: number; role?: string | null },
  deps: CaptureFrameLimitDeps & { onError: (error: unknown) => void }
): Promise<CaptureFrameLimitDecision> {
  let decision: CaptureFrameLimitDecision;
  try {
    decision = await reserveCaptureFrame(caller, deps);
  } catch (error) {
    try {
      deps.onError(error);
    } catch {
      // Reporting must not turn a fault in the cap into a failed frame.
    }
    const limit = captureFramesPerHour(deps.env ?? process.env);
    const windowSeconds = CAPTURE_FRAME_LIMIT_WINDOW_SECONDS;
    const allowed = { allowed: true, limit, windowSeconds, retryAfterSeconds: 0, source: "fallback" as const };
    try {
      const taken = fallbackLimiterFor(limit).take(String(caller.userId));
      if (taken.allowed) return allowed;
      return { ...allowed, allowed: false, retryAfterSeconds: Math.min(windowSeconds, Math.max(1, taken.retryAfterSeconds)) };
    } catch {
      return allowed;
    }
  }
  if (decision.allowed && decision.source === "ledger") {
    try {
      fallbackLimiterFor(decision.limit).take(String(caller.userId));
    } catch {
      // Best effort: the bucket only matters when the ledger is down.
    }
  }
  return decision;
}

/**
 * Ledger rows older than this are removed by the `capture-frame-sweep` timer. A user's own rows
 * are dropped as they leave the window each time that user sends a frame; this clears what is
 * left by users who have not scanned since.
 */
export const PRUNE_CAPTURE_FRAME_ATTEMPTS_SQL = `DELETE FROM capture_frame_attempt WHERE created_at < now() - interval '1 day'`;

/** Remove ledger rows older than a day (far outside the window, so no count changes). Returns how many. */
export async function pruneCaptureFrameAttempts(deps: { query: typeof dbQuery }): Promise<number> {
  const result = await deps.query(PRUNE_CAPTURE_FRAME_ATTEMPTS_SQL);
  return result.rowCount ?? 0;
}

/** "a minute", "12 minutes": the wait, rounded up, in words a person reads at a glance. */
function waitInWords(retryAfterSeconds: number): string {
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return minutes <= 1 ? "a minute" : `${minutes} minutes`;
}

/** The sentence a limited user reads: web Rapid Add and the Expo app both show it as it is, without "Tap Retry". */
export function captureFrameLimitMessage(limit: number, retryAfterSeconds: number): string {
  return `You're on a roll: that's ${limit} photos in an hour, the most Rapid Add can read. Everything you added is saved. Try again in about ${waitInWords(retryAfterSeconds)}.`;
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
