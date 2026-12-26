/**
 * "Send feedback" in the account menu (#592): the `mailto:` link it opens and the contact address
 * it goes to. Pure, so it is unit-tested in Node.
 *
 * The address comes from the build-time variable `NEXT_PUBLIC_CONTACT_EMAIL`. When it is unset or
 * is not one plain address there is no link, and the menu leaves the item out.
 */
import { FEEDBACK_SUBJECT, parseContactEmail } from "swatchwatch-shared";

export { FEEDBACK_SUBJECT };

/** The address, or null when the value is blank or not a single plain email address. */
export const parseFeedbackEmail = parseContactEmail;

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
 * The prefilled message: two blank lines to write in, then the page it was opened from and, when
 * given, the build (`BUILD_ID`). Nothing about the user goes in; their mail app adds the sender.
 *
 * `email` must come from `parseFeedbackEmail`: it goes in as is, which is safe because that accepts
 * only characters that need no encoding in a `mailto:` address.
 */
export function feedbackMailto(email: string, pagePath: string, buildId?: string): string {
  // RFC 6068: line breaks in a body are %0D%0A, and spaces are %20 (never "+").
  const lines = ["", "", `Page: ${pagePathOnly(pagePath)}`];
  if (buildId) lines.push(`Build: ${buildId}`);
  const body = lines.join("\r\n");
  return `mailto:${email}?subject=${encodeURIComponent(FEEDBACK_SUBJECT)}&body=${encodeURIComponent(body)}`;
}
