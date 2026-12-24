/**
 * "Send feedback" in the account menu (#592): the `mailto:` link it opens and the contact address
 * it goes to. Pure, so it is unit-tested in Node.
 *
 * The address comes from the build-time variable `NEXT_PUBLIC_CONTACT_EMAIL`. When it is unset or
 * is not one plain address there is no link, and the menu leaves the item out.
 */

export const FEEDBACK_SUBJECT = "SwatchWatch beta feedback";

const MAX_EMAIL_LENGTH = 254;

// One address, nothing else: no spaces, no second "@", and none of the characters that would let a
// value add `mailto:` headers. Domain labels start and end with a letter or digit.
const DOMAIN_LABEL = "[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?";
const PLAIN_EMAIL = new RegExp(`^[A-Za-z0-9._+-]+@${DOMAIN_LABEL}(?:\\.${DOMAIN_LABEL})+$`);

/** The address, or null when the value is blank or not a single plain email address. */
// TODO: once #579 and #580 merge, share one parser (`parseContactEmail` in `lib/legal.ts`).
export function parseFeedbackEmail(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim().replace(/^mailto:/i, "").trim();
  if (!trimmed || trimmed.length > MAX_EMAIL_LENGTH) return null;
  if (!PLAIN_EMAIL.test(trimmed)) return null;
  if (trimmed.includes("..") || trimmed.startsWith(".") || trimmed.includes(".@")) return null;
  return trimmed;
}

// A literal `process.env.NEXT_PUBLIC_*` read so Next inlines it into the static export at build time.
const BUILD_CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL;

/** The feedback address this build was made with, or null. */
export function configuredFeedbackEmail(): string | null {
  return parseFeedbackEmail(BUILD_CONTACT_EMAIL);
}

/** A page's path without its query string or hash (those can hold ids, searches or share tokens). */
export function pagePathOnly(path: string): string {
  return path.split(/[?#]/, 1)[0] || "/";
}

/**
 * The prefilled message: two blank lines to write in, then the page it was opened from. Nothing
 * about the user goes in; their mail app adds the sender. The web app exposes no version or build
 * id today; when it does, add it as a line after the page.
 *
 * `email` must come from `parseFeedbackEmail`: it goes in as is, which is safe because that accepts
 * only characters that need no encoding in a `mailto:` address.
 */
export function feedbackMailto(email: string, pagePath: string): string {
  // RFC 6068: line breaks in a body are %0D%0A, and spaces are %20 (never "+").
  const body = ["", "", `Page: ${pagePathOnly(pagePath)}`].join("\r\n");
  return `mailto:${email}?subject=${encodeURIComponent(FEEDBACK_SUBJECT)}&body=${encodeURIComponent(body)}`;
}
