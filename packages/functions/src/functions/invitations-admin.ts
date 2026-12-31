import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import {
  MAX_INVITES_PER_REQUEST,
  normalizeInviteEmail,
  type AdminInvitationListResponse,
} from "swatchwatch-shared";
import { withAdmin } from "../lib/auth";
import { query, transaction } from "../lib/db";
import { internalServerError } from "../lib/errors";
import { isFeatureEnabled } from "../lib/feature-flags";
import { withCors } from "../lib/http";
import { addInvitations, listInvitations, removeInvitation, resendInvitation } from "../lib/invitations";
import { readJsonObject, RequestBodyError } from "../lib/request-body";
import { trackEvent } from "../lib/telemetry";

/**
 * The invite list of the beta (`/admin?tab=invites`, #1177, rules in `lib/invitations.ts`). Admin-only;
 * the list is app-wide.
 *
 * - `GET /api/invitations-admin`: everyone invited, whether they joined, and where their email is.
 * - `POST /api/invitations-admin`: body `{ emails }`. All or nothing: one unusable address refuses the request.
 * - `POST /api/invitations-admin/{id}/send`: send the email again.
 * - `DELETE /api/invitations-admin/{id}`: take an address off the list. An account it started stays.
 */
function refusal(status: number, code: string, error: string): HttpResponseInit {
  return { status, jsonBody: { error, code } };
}

function readId(request: HttpRequest): number | null {
  const raw = request.params.id ?? "";
  const id = /^\d{1,15}$/.test(raw) ? Number(raw) : 0;
  return id > 0 ? id : null;
}

async function list(context: InvocationContext): Promise<HttpResponseInit> {
  try {
    const body: AdminInvitationListResponse = {
      invitations: await listInvitations({ query } as Parameters<typeof listInvitations>[0]),
      emailOn: isFeatureEnabled("email"),
      openSignUp: isFeatureEnabled("openSignUp"),
    };
    return { status: 200, jsonBody: body };
  } catch (error) {
    return internalServerError(context, error, "Failed to load the invite list", "invitations-admin.list");
  }
}

async function invite(request: HttpRequest, context: InvocationContext, adminUserId: number): Promise<HttpResponseInit> {
  let raw: unknown;
  try {
    raw = (await readJsonObject(request)).emails;
  } catch (error) {
    if (!(error instanceof RequestBodyError)) throw error;
    return { status: error.status, jsonBody: { error: error.message } };
  }
  if (!Array.isArray(raw) || raw.length === 0) return refusal(400, "no_emails", "Enter at least one email address.");
  if (raw.length > MAX_INVITES_PER_REQUEST) {
    return refusal(400, "too_many", `Invite up to ${MAX_INVITES_PER_REQUEST} people at a time.`);
  }
  const emails = raw.map(normalizeInviteEmail);
  if (emails.some((email) => email === null)) {
    return refusal(400, "invalid_email", "One of these is not an email address. Nobody was invited.");
  }

  try {
    const result = await transaction((client) => addInvitations(client, [...new Set(emails as string[])], adminUserId));
    trackEvent("admin.invited", { added: result.added.length, emailsQueued: result.emailsQueued, actorUserId: adminUserId });
    return { status: 200, jsonBody: result };
  } catch (error) {
    return internalServerError(context, error, "Failed to invite", "invitations-admin.invite");
  }
}

async function sendAgain(request: HttpRequest, context: InvocationContext, adminUserId: number): Promise<HttpResponseInit> {
  const id = readId(request);
  if (!id) return refusal(404, "not_found", "That invitation no longer exists.");
  if (!isFeatureEnabled("email")) return refusal(409, "email_off", "Site email is off, so nothing can be sent.");
  try {
    const result = await transaction((client) => resendInvitation(client, id));
    if (result === "not_found") return refusal(404, "not_found", "That invitation no longer exists.");
    if (result === "queued") trackEvent("admin.invite_resent", { actorUserId: adminUserId });
    return { status: 200, jsonBody: { result } };
  } catch (error) {
    return internalServerError(context, error, "Failed to send the invite", "invitations-admin.send");
  }
}

async function remove(request: HttpRequest, context: InvocationContext, adminUserId: number): Promise<HttpResponseInit> {
  const id = readId(request);
  try {
    if (!id || !(await transaction((client) => removeInvitation(client, id)))) {
      return refusal(404, "not_found", "That invitation no longer exists.");
    }
    trackEvent("admin.invite_removed", { actorUserId: adminUserId });
    return { status: 200, jsonBody: { removed: true } };
  } catch (error) {
    return internalServerError(context, error, "Failed to remove the invite", "invitations-admin.remove");
  }
}

app.http("invitations-admin", {
  methods: ["GET", "POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "invitations-admin",
  handler: withCors(
    withAdmin(async (request, context, adminUserId) =>
      request.method === "POST" ? invite(request, context, adminUserId) : list(context)
    )
  ),
});

app.http("invitations-admin-item", {
  methods: ["DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "invitations-admin/{id}",
  handler: withCors(withAdmin(remove)),
});

app.http("invitations-admin-send", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "invitations-admin/{id}/send",
  handler: withCors(withAdmin(sendAgain)),
});
