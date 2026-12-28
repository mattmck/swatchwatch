/**
 * `POST /api/email/unsubscribe` (#1081): turns optional email off, with no sign-in. Works whether or
 * not `EMAIL_ENABLED` is on, for email already sent.
 *
 * The web page sends the token in `Authorization: Share <token>` and is told when it is unknown. A mail
 * app's one-click button posts to the address in the email (`?token=`), with no `Origin` and a form body
 * that is never read, and gets the same answer for any token.
 */
import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { query } from "../lib/db";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";
import { readTokenHeader } from "../lib/share-link-request";
import { trackEvent } from "../lib/telemetry";

/** `user_email_preference.unsubscribe_token`: a UUID without its dashes. */
const TOKEN_PATTERN = /^[0-9a-f]{32}$/;

/** Matches the row again on a repeat, so a second press is a success like the first. */
export const UNSUBSCRIBE_SQL = `
  UPDATE user_email_preference
  SET welcome_opt_in = false, newsletter_opt_in = false, source = 'unsubscribe', updated_at = now()
  WHERE unsubscribe_token = $1`;

function answer(status: number, jsonBody: unknown): HttpResponseInit {
  return { status, headers: { "Cache-Control": "no-store" }, jsonBody };
}

export async function unsubscribeFromEmail(
  request: HttpRequest,
  context: InvocationContext
): Promise<HttpResponseInit> {
  const headerToken = readTokenHeader(request);
  const token = headerToken || (request.query.get("token") ?? "");
  if (!token) return answer(400, { error: "An unsubscribe token is required" });

  try {
    const known = TOKEN_PATTERN.test(token) && ((await query(UNSUBSCRIBE_SQL, [token])).rowCount ?? 0) > 0;
    if (known) trackEvent("email.unsubscribed", { via: headerToken ? "page" : "one_click" });
    if (!known && headerToken) return answer(404, { error: "This link no longer works", code: "unknown_token" });
    return answer(200, { unsubscribed: true });
  } catch (error) {
    const response = internalServerError(context, error, "Failed to unsubscribe", "email-unsubscribe");
    return { ...response, headers: { "Cache-Control": "no-store" } };
  }
}

app.http("email-unsubscribe", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "email/unsubscribe",
  handler: withCors(unsubscribeFromEmail),
});
