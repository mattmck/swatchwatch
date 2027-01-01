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

/**
 * The prefilled "Send feedback" email: two blank lines to write in, then `about`, such as the page it was opened
 * from. Nothing about the user goes in; their mail app adds the sender.
 *
 * `email` must come from `parseContactEmail`: it goes in as is, which is safe because that accepts only characters
 * that need no encoding in a `mailto:` address.
 */
export function feedbackMail(email: string, about: readonly string[]): string {
  // RFC 6068: line breaks in a body are %0D%0A, and spaces are %20 (never "+").
  const body = ["", "", ...about].join("\r\n");
  return `mailto:${email}?subject=${encodeURIComponent(FEEDBACK_SUBJECT)}&body=${encodeURIComponent(body)}`;
}
