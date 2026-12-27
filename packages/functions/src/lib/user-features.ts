/**
 * User-facing features (#969): which ones a caller sees. One row each in `feature_flag`, switched
 * in `/admin?tab=features` and reported by `GET /api/config/flags`. The app setting of
 * `FEATURE_OVERRIDE_FLAGS` set to `true` forces a feature on for everyone; otherwise the row and its
 * audience decide. Everything that cannot be read is off, and never fails or holds up the request.
 */
import type { HttpRequest, InvocationContext } from "@azure/functions";
import {
  FEATURE_AUDIENCES,
  FEATURE_MAX_USERS,
  USER_FEATURE_NAMES,
  type AdminFeatureFlagUpdateRequest,
  type FeatureAudience,
  type UserFeatureName,
  type UserFeatures,
} from "swatchwatch-shared";
import { AuthError, authenticateRequestReadOnly } from "./auth";
import { query } from "./db";
import { FEATURE_OVERRIDE_FLAGS, isFeatureEnabled } from "./feature-flags";
import { trackException } from "./telemetry";

export interface FeatureRow {
  name: string;
  enabled: boolean;
  audience: FeatureAudience;
  userIds: number[];
}

/** Who is asking; null when nobody is signed in. */
export interface FeatureCaller {
  userId: number;
  role: string;
}

/**
 * How long one instance keeps the table. Together with the web's refresh interval
 * (`FEATURES_REFRESH_MS`, 15 s) a switch reaches every open page within 30 s.
 */
export const FEATURE_ROWS_TTL_MS = 10_000;
/** After a failed read, how long until the table is asked again. */
export const FEATURE_ROWS_RETRY_MS = 2_000;
/** Rapid Add waits for this endpoint's other flags, so a slow database may not hold it up. */
export const FEATURE_LOOKUP_TIMEOUT_MS = 3_000;

export function isFeatureForcedOn(name: UserFeatureName, env: NodeJS.ProcessEnv = process.env): boolean {
  return isFeatureEnabled(FEATURE_OVERRIDE_FLAGS[name], env);
}

/** `rows` null: the table could not be read, so only forced features are on. */
export function evaluateFeatures(
  rows: readonly FeatureRow[] | null,
  caller: FeatureCaller | null,
  env: NodeJS.ProcessEnv = process.env
): UserFeatures {
  const byName = new Map((rows ?? []).map((row) => [row.name, row]));
  return Object.fromEntries(
    USER_FEATURE_NAMES.map((name) => [name, isFeatureForcedOn(name, env) || isOnFor(byName.get(name), caller)])
  ) as UserFeatures;
}

function isOnFor(row: FeatureRow | undefined, caller: FeatureCaller | null): boolean {
  if (row?.enabled !== true) return false;
  switch (row.audience) {
    case "everyone":
      return true;
    case "admins":
      return caller?.role === "admin";
    case "users":
      return caller !== null && row.userIds.includes(caller.userId);
    default:
      return false;
  }
}

/** Whether the answer depends on who asks. When it does not, nobody is looked up. */
export function needsCaller(rows: readonly FeatureRow[], env: NodeJS.ProcessEnv = process.env): boolean {
  return USER_FEATURE_NAMES.some((name) => {
    const row = rows.find((candidate) => candidate.name === name);
    return row?.enabled === true && row.audience !== "everyone" && !isFeatureForcedOn(name, env);
  });
}

export const FEATURE_ROWS_SQL = `
  SELECT name, enabled, audience, user_ids::text[] AS "userIds"
  FROM feature_flag`;

async function readFeatureRows(): Promise<FeatureRow[]> {
  const result = await query<Omit<FeatureRow, "userIds"> & { userIds: string[] }>(FEATURE_ROWS_SQL);
  return result.rows.map((row) => ({ ...row, userIds: row.userIds.map(Number) }));
}

let cache: { rows: FeatureRow[] | null; expiresAt: number } | null = null;
let inFlight: Promise<FeatureRow[] | null> | null = null;

/** The admin page changed the table: this instance reads it again on the next request. */
export function forgetFeatureRows(): void {
  cache = null;
  inFlight = null;
}

/** The table, from memory while it is fresh; null when it cannot be read. Never rejects. */
export function loadFeatureRows(): Promise<FeatureRow[] | null> {
  if (cache && Date.now() < cache.expiresAt) return Promise.resolve(cache.rows);
  if (inFlight) return inFlight;
  const load: Promise<FeatureRow[] | null> = readFeatureRows()
    .catch((error: unknown) => {
      trackException(error, { component: "user-features", operation: "load" });
      return null;
    })
    .then((rows) => {
      // A read that began before the last change must not bring the old rows back.
      if (inFlight === load) {
        cache = { rows, expiresAt: Date.now() + (rows ? FEATURE_ROWS_TTL_MS : FEATURE_ROWS_RETRY_MS) };
        inFlight = null;
      }
      return rows;
    });
  inFlight = load;
  return load;
}

/** The signed-in caller, or null for nobody (no token, or one that is refused). Creates no account. */
async function resolveCaller(request: HttpRequest, context: InvocationContext): Promise<FeatureCaller | null> {
  if (!request.headers.get("authorization")) return null;
  try {
    const { userId } = await authenticateRequestReadOnly(request, context);
    const result = await query<{ role: string }>(
      `SELECT COALESCE(role, 'user') AS role FROM app_user WHERE user_id = $1`,
      [userId]
    );
    return { userId, role: result.rows[0]?.role ?? "user" };
  } catch (error) {
    if (error instanceof AuthError) return null;
    throw error;
  }
}

/** No answer in time, or none at all. */
const NO_ANSWER: unique symbol = Symbol("no answer");

async function within<T>(work: Promise<T>, ms: number): Promise<T | typeof NO_ANSWER> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<typeof NO_ANSWER>((resolve) => {
    timer = setTimeout(() => resolve(NO_ANSWER), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/**
 * The features the caller sees. `unavailable`: something could not be read in time, so what depends
 * on it is reported off without that being a real answer.
 */
export async function featuresForRequest(
  request: HttpRequest,
  context: InvocationContext
): Promise<{ features: UserFeatures; unavailable: boolean }> {
  const deadline = Date.now() + FEATURE_LOOKUP_TIMEOUT_MS;
  const rows = await within(loadFeatureRows(), FEATURE_LOOKUP_TIMEOUT_MS);
  if (rows === NO_ANSWER || rows === null) return { features: evaluateFeatures(null, null), unavailable: true };
  if (!needsCaller(rows)) return { features: evaluateFeatures(rows, null), unavailable: false };

  const caller = await within(
    resolveCaller(request, context).catch((error: unknown): typeof NO_ANSWER => {
      trackException(error, { component: "user-features", operation: "resolveCaller" });
      return NO_ANSWER;
    }),
    Math.max(0, deadline - Date.now())
  );
  if (caller === NO_ANSWER) return { features: evaluateFeatures(rows, null), unavailable: true };
  return { features: evaluateFeatures(rows, caller), unavailable: false };
}

type ParseResult = { ok: true; value: AdminFeatureFlagUpdateRequest } | { ok: false; error: string };

/** Checks the body of `PUT /api/feature-flags-admin/{name}`. */
export function parseFeatureUpdate(body: unknown): ParseResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Request body must be a JSON object" };
  }
  const { enabled, audience, userIds, ...rest } = body as Record<string, unknown>;
  const unknown = Object.keys(rest);
  if (unknown.length > 0) return { ok: false, error: `Unknown field: ${unknown.join(", ")}` };
  if (enabled === undefined && audience === undefined && userIds === undefined) {
    return { ok: false, error: "Send enabled, audience or userIds" };
  }
  const value: AdminFeatureFlagUpdateRequest = {};
  if (enabled !== undefined) {
    if (typeof enabled !== "boolean") return { ok: false, error: "enabled must be true or false" };
    value.enabled = enabled;
  }
  if (audience !== undefined) {
    if (!(FEATURE_AUDIENCES as readonly unknown[]).includes(audience)) {
      return { ok: false, error: `audience must be one of ${FEATURE_AUDIENCES.join(", ")}` };
    }
    value.audience = audience as FeatureAudience;
  }
  if (userIds !== undefined) {
    if (!Array.isArray(userIds) || !userIds.every((id) => Number.isSafeInteger(id) && id > 0)) {
      return { ok: false, error: "userIds must be a list of user ids" };
    }
    const unique = [...new Set(userIds as number[])].sort((a, b) => a - b);
    if (unique.length > FEATURE_MAX_USERS) {
      return { ok: false, error: `A feature can be limited to at most ${FEATURE_MAX_USERS} people` };
    }
    value.userIds = unique;
  }
  return { ok: true, value };
}
