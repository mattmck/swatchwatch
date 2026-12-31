/** The invite list of the beta (#1177): admin routes under `/api/invitations-admin`. */

/** `code` of the 403 `POST /api/account` answers when the sign-in's address is not on the invite list. */
export const NOT_INVITED_CODE = "not_invited";

/** Most addresses one `POST /api/invitations-admin` takes. */
export const MAX_INVITES_PER_REQUEST = 200;

/**
 * Where the latest invite email is: `none` when nothing was ever queued (site email was off).
 * The names are those of `email_message.status`.
 */
export type InviteEmailStatus = "none" | "pending" | "sent" | "cancelled" | "failed";

export interface AdminInvitation {
  invitationId: number;
  email: string;
  invitedAt: string;
  /** An account with this address exists now. */
  joined: boolean;
  emailStatus: InviteEmailStatus;
  /** When the latest invite email was sent; null until one was. */
  emailSentAt: string | null;
}

/** `GET /api/invitations-admin`: newest first. */
export interface AdminInvitationListResponse {
  invitations: AdminInvitation[];
  /** Site email is on, so an invite is emailed. Off: the address is only put on the list. */
  emailOn: boolean;
  /** `OPEN_SIGN_UP_ENABLED`: anyone who can sign in may start an account, invited or not. */
  openSignUp: boolean;
}

/** Body of `POST /api/invitations-admin`. */
export interface AdminInviteRequest {
  emails: string[];
}

export interface AdminInviteResponse {
  /** Put on the list by this request. */
  added: string[];
  /** On the list before. Nothing is sent again. */
  alreadyInvited: string[];
  /** How many invite emails were queued: `added`, or 0 while site email is off. */
  emailsQueued: number;
}

const MAX_EMAIL_LENGTH = 254;
const EMAIL = /^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\].]+(?:\.[^\s@<>(),;:"\\[\].]+)+$/;

/** An address as the invite list stores and compares it (trimmed, lower case), or null. */
export function normalizeInviteEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= MAX_EMAIL_LENGTH && EMAIL.test(email) ? email : null;
}

/**
 * The addresses in pasted text: one per line, or separated by commas, semicolons or spaces, with or
 * without a name (`Ann <ann@example.com>`). `invalid` holds what is not an address, so that nobody is
 * left out unnoticed.
 */
export function parseInviteList(text: string): { emails: string[]; invalid: string[] } {
  const emails = new Set<string>();
  const invalid = new Set<string>();
  // `"Lee, Dee" <dee@example.com>` is one person.
  const unquoted = text.replace(/"[^"\n]*"/g, (name) => name.replace(/[,;]/g, " "));
  for (const entry of unquoted.split(/[\n\r,;]+/)) {
    const piece = entry.trim();
    if (!piece) continue;
    const words = piece.split(/[\s<>()"]+/).map((word) => (word.endsWith(".") ? word.slice(0, -1) : word));
    const candidates = words.filter((word) => word.includes("@"));
    if (candidates.length === 0) invalid.add(piece);
    for (const candidate of candidates) {
      const email = normalizeInviteEmail(candidate);
      if (email) emails.add(email);
      else invalid.add(candidate);
    }
  }
  return { emails: [...emails], invalid: [...invalid] };
}
