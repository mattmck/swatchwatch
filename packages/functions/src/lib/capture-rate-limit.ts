import type { HttpResponseInit } from "@azure/functions";
import type { query as dbQuery } from "./db";

/**
 * Per-user cap on Rapid Add capture frames (#568).
 *
 * A frame sent to `POST /api/capture/{captureId}/frame` can cost a paid Azure OpenAI vision call,
 * so one account may send at most `CAPTURE_FRAMES_PER_HOUR` frames in any rolling hour. The next
 * one is answered with 429 and a `Retry-After` header.
 *
 * - **Per user id, never per IP.** Collectors share home and mobile networks, and a signed-in
 *   account is what spends money.
 * - **Counted in Postgres, not in memory.** The Function App runs on a Consumption plan with
 *   several instances, so an in-process counter (`lib/rate-limit.ts`) would allow the limit once
 *   per instance. The count is the caller's own `capture_frame` rows of the last hour, found
 *   through `idx_capture_session_user_status` (leading `user_id`) and
 *   `idx_capture_frame_session_type` (leading `capture_session_id`). Frame rows are never deleted
 *   when a session ends (only their blobs are released), so finishing a scan does not reset it.
 * - **Admins are exempt**, so the bottle eval (`src/eval/bottle/`, an admin token, about 500
 *   frames an hour) keeps running.
 * - **A cost cap, not an exact quota.** A frame is counted once its row is committed, after the
 *   vision call, so requests in flight at the same moment can pass the limit by their own number.
 *
 * Only frames are capped. `capture/start`, `check`, `finalize`, `status` and `answer` make no paid
 * call (database work only), so a cap there would not protect the spend this exists for.
 */

export const DEFAULT_CAPTURE_FRAMES_PER_HOUR = 300;
export const MAX_CAPTURE_FRAMES_PER_HOUR = 100_000;
export const CAPTURE_FRAME_LIMIT_WINDOW_SECONDS = 3600;
/** `code` of the 429 body, for clients that want to tell it from other failures. */
export const CAPTURE_RATE_LIMITED_CODE = "capture_rate_limited";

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
 * $1 user_id, $2 window start, $3 limit - 1 → the caller's `limit`-th newest frame inside the
 * window, or no row when they have sent fewer than `limit`. That frame is the one whose leaving
 * the window frees the next slot, so its age gives `Retry-After`.
 */
export const CAPTURE_FRAME_LIMIT_SQL = `SELECT (EXTRACT(EPOCH FROM cf.created_at) * 1000)::float8 AS "createdAtMs"
FROM capture_session cs
JOIN capture_frame cf ON cf.capture_session_id = cs.capture_session_id
WHERE cs.user_id = $1
  AND cf.created_at > $2::timestamptz
ORDER BY cf.created_at DESC
OFFSET $3
LIMIT 1`;

export interface CaptureFrameLimitDecision {
  allowed: boolean;
  /** Frames per hour in force (0 = the cap is off). */
  limit: number;
  windowSeconds: number;
  /** Whole seconds until the next frame is accepted (0 when allowed). */
  retryAfterSeconds: number;
  /** Why no count was made: an admin caller, or the cap turned off. */
  exempt?: "admin" | "off";
}

export interface CaptureFrameLimitDeps {
  query: typeof dbQuery;
  /** Clock override (epoch ms) for tests. */
  now?: () => number;
  env?: NodeJS.ProcessEnv;
}

/**
 * May this user send one more frame now? One indexed query; none for an admin or when the cap is
 * off. A query failure is thrown (the frame handler answers 500; the frame could not have been
 * saved without the database anyway).
 */
export async function checkCaptureFrameLimit(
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
  const result = await deps.query<{ createdAtMs: number | string }>(CAPTURE_FRAME_LIMIT_SQL, [
    caller.userId,
    new Date(now - windowMs).toISOString(),
    limit - 1,
  ]);

  if (result.rows.length === 0) return open;
  const createdAtMs = Number(result.rows[0].createdAtMs);
  // Never read an answer we cannot understand as "allowed".
  if (!Number.isFinite(createdAtMs)) throw new Error("capture frame limit query returned no timestamp");
  const freesAtMs = createdAtMs + windowMs;
  if (freesAtMs <= now) return open;
  return {
    allowed: false,
    limit,
    windowSeconds,
    retryAfterSeconds: Math.min(windowSeconds, Math.max(1, Math.ceil((freesAtMs - now) / 1000))),
  };
}

/** "a minute", "12 minutes": the wait, rounded up, in words a person reads at a glance. */
function waitInWords(retryAfterSeconds: number): string {
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return minutes <= 1 ? "a minute" : `${minutes} minutes`;
}

/** The sentence a limited user is shown as it is (web Rapid Add, the Expo app). */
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
