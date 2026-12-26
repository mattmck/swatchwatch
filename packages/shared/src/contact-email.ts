/**
 * The contact address both apps read from a build-time variable (`NEXT_PUBLIC_CONTACT_EMAIL`,
 * `EXPO_PUBLIC_CONTACT_EMAIL`), and the subject of the "Send feedback" email it receives.
 */

/** Subject of the prefilled "Send feedback" email. */
export const FEEDBACK_SUBJECT = "SwatchWatch beta feedback";

const MAX_EMAIL_LENGTH = 254;

// One address, nothing else: no spaces, no second "@", and none of the characters that would let a
// value add `mailto:` headers (`?`, `&`, `,`, `;`, `%`) or break out of the link (`<`, `>`, quotes).
// Every domain label starts and ends with a letter or digit (hyphens only inside), as SMTP requires.
const DOMAIN_LABEL = "[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?";
const PLAIN_EMAIL = new RegExp(`^[A-Za-z0-9._+-]+@${DOMAIN_LABEL}(?:\\.${DOMAIN_LABEL})+$`);

/**
 * The address, or null when the value is unset, blank or not a single plain email address. A
 * `mailto:` prefix is accepted and dropped.
 */
export function parseContactEmail(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim().replace(/^mailto:/i, "").trim();
  if (!trimmed || trimmed.length > MAX_EMAIL_LENGTH) return null;
  if (!PLAIN_EMAIL.test(trimmed)) return null;
  if (trimmed.includes("..") || trimmed.startsWith(".") || trimmed.includes(".@")) return null;
  return trimmed;
}
