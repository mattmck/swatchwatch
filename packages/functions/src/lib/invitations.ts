/**
 * The invite list (#1177): who may start an account during the beta, and the emails that say so.
 *
 * `beta_invitation` holds one row per address. It decides only whether an account may be *started*
 * (`mayStartAccount`, called from `lib/auth.ts`): an account that exists keeps working whether or not its
 * address is on the list. Self-service sign-up in Entra is open to anyone, so this is the only gate.
 *
 * Addresses go into no log and no telemetry.
 */
import type { PoolClient } from "pg";
import type { AdminInvitation, AdminInviteResponse } from "swatchwatch-shared";
import { isFeatureEnabled } from "./feature-flags";

type Client = Pick<PoolClient, "query">;

/**
 * May this sign-in start an account? `provenEmail` is the address its token proves
 * (`isEmailVerifiedClaim`), lower case; without one nobody is let in on an invitation. An admin role
 * comes from the tenant, which only the owner changes, so an admin needs no invitation.
 */
export async function mayStartAccount(
  client: { query: (text: string, values: unknown[]) => Promise<{ rows: unknown[] }> },
  provenEmail: string | null,
  role: string
): Promise<boolean> {
  if (isFeatureEnabled("openSignUp") || role === "admin") return true;
  if (!provenEmail) return false;
  try {
    const { rows } = await client.query(`SELECT 1 FROM beta_invitation WHERE email = $1`, [provenEmail]);
    return rows.length > 0;
  } catch (error) {
    // Without its SQLSTATE: `findOrLinkUser` takes a 42P01 for a database without linked identities.
    throw new Error("Reading the invite list failed", { cause: error });
  }
}

// The latest email decides what is shown: an invite can be sent again.
const LIST_SQL = `
  SELECT i.beta_invitation_id AS "invitationId", i.email, i.created_at AS "invitedAt",
         EXISTS (SELECT 1 FROM app_user u WHERE lower(u.email) = i.email) AS joined,
         COALESCE(latest.status, 'none') AS "emailStatus",
         (SELECT max(m.finished_at) FROM email_message m
          WHERE m.beta_invitation_id = i.beta_invitation_id AND m.status = 'sent') AS "emailSentAt"
  FROM beta_invitation i
  LEFT JOIN LATERAL (
    SELECT m.status FROM email_message m
    WHERE m.beta_invitation_id = i.beta_invitation_id
    ORDER BY m.email_message_id DESC
    LIMIT 1
  ) latest ON true
  ORDER BY i.created_at DESC, i.beta_invitation_id DESC`;

interface InvitationRow extends Omit<AdminInvitation, "invitationId" | "invitedAt" | "emailSentAt"> {
  invitationId: string | number;
  invitedAt: Date;
  emailSentAt: Date | null;
}

export async function listInvitations(client: Client): Promise<AdminInvitation[]> {
  const { rows } = await client.query<InvitationRow>(LIST_SQL);
  return rows.map((row) => ({
    ...row,
    invitationId: Number(row.invitationId),
    invitedAt: row.invitedAt.toISOString(),
    emailSentAt: row.emailSentAt?.toISOString() ?? null,
  }));
}

/** One unsent email per invitation (`email_message_one_pending_invitation`), however often this is asked. */
const QUEUE_SQL = `
  INSERT INTO email_message (beta_invitation_id, kind)
  SELECT beta_invitation_id, 'invitation' FROM beta_invitation WHERE beta_invitation_id = ANY($1::bigint[])
  ON CONFLICT DO NOTHING
  RETURNING email_message_id`;

/**
 * Puts normalized, distinct addresses on the list, in the caller's transaction, and queues an email to
 * each new one while site email is on. An address already on the list is left alone.
 */
export async function addInvitations(client: Client, emails: string[], adminUserId: number): Promise<AdminInviteResponse> {
  const { rows } = await client.query<{ id: string; email: string }>(
    `INSERT INTO beta_invitation (email, invited_by_user_id)
     SELECT email, $2 FROM unnest($1::text[]) AS email
     ON CONFLICT (email) DO NOTHING
     RETURNING beta_invitation_id AS id, email`,
    [emails, adminUserId]
  );
  const added = new Set(rows.map((row) => row.email));
  const queued =
    rows.length > 0 && isFeatureEnabled("email") ? await client.query(QUEUE_SQL, [rows.map((row) => row.id)]) : null;
  return {
    added: emails.filter((email) => added.has(email)),
    alreadyInvited: emails.filter((email) => !added.has(email)),
    emailsQueued: queued?.rows.length ?? 0,
  };
}

/** Queues the email again. `waiting`: one is still on its way, so nothing was added. */
export async function resendInvitation(client: Client, invitationId: number): Promise<"queued" | "waiting" | "not_found"> {
  const found = await client.query(`SELECT 1 FROM beta_invitation WHERE beta_invitation_id = $1 FOR KEY SHARE`, [invitationId]);
  if (found.rows.length === 0) return "not_found";
  const queued = await client.query(QUEUE_SQL, [[invitationId]]);
  return queued.rows.length > 0 ? "queued" : "waiting";
}

/** Takes an address off the list, with its unsent email. An account that was started stays. */
export async function removeInvitation(client: Client, invitationId: number): Promise<boolean> {
  const { rows } = await client.query(
    `DELETE FROM beta_invitation WHERE beta_invitation_id = $1 RETURNING beta_invitation_id`,
    [invitationId]
  );
  return rows.length > 0;
}
