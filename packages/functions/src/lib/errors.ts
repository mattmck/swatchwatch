import type { HttpResponseInit, InvocationContext } from "@azure/functions";
import { trackException } from "./telemetry";

/** Postgres `character_not_in_repertoire` (text) and `untranslatable_character` (jsonb). */
const UNSTORABLE_TEXT_CODES: ReadonlySet<string> = new Set(["22021", "22P05"]);

/**
 * Build a generic 500 response for an unexpected error.
 *
 * The full error is logged server-side (`context.error`) and reported to telemetry; the client
 * only receives the generic `message` plus a `requestId` (the function invocation id) that
 * support can use to find the logged error. Internal error text (Postgres messages, stack
 * traces, upstream service responses) is never included in the response body.
 *
 * Text with a NUL character is the one database error that is always the caller's: Postgres cannot store
 * it in text or jsonb. It answers 400 here, so each route does not have to look for it.
 */
export function internalServerError(
  context: InvocationContext,
  error: unknown,
  message: string,
  handler: string,
  properties?: Record<string, unknown>
): HttpResponseInit {
  if (UNSTORABLE_TEXT_CODES.has(String((error as { code?: unknown } | null)?.code))) {
    return { status: 400, jsonBody: { error: "The request contains a character that cannot be stored" } };
  }
  context.error(`[${handler}] ${message}:`, error);
  trackException(error, { handler, invocationId: context.invocationId, ...properties });
  return {
    status: 500,
    jsonBody: { error: message, requestId: context.invocationId },
  };
}
