/**
 * Pure helpers for the public legal pages (`/privacy`, `/terms`): the "Last updated" date, the
 * invited-beta note and the contact sentence.
 *
 * The contact address is not hard-coded: it comes from the build-time variable
 * `NEXT_PUBLIC_CONTACT_EMAIL`. When the variable is unset (or is not a plain email address) the
 * sentence falls back to wording with no address, so the pages never show a broken `mailto:` link.
 */

/** ISO date (`YYYY-MM-DD`) of the last change to the text of either legal page. */
export const LEGAL_LAST_UPDATED = "2026-12-24";

/** One-line beta note shown at the top of both pages. */
export const LEGAL_BETA_NOTE =
  "SwatchWatch is in an invited beta. It is free, it is still changing, and this page will change with it.";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/**
 * "2026-12-24" → "December 24, 2026". Parsed by hand (no `Date`), so the result never shifts by a
 * day with the build machine's or the reader's time zone. Returns null for anything that is not a
 * real calendar date.
 */
export function formatLegalDate(isoDate: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (day > daysInMonth) return null;
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}

const MAX_EMAIL_LENGTH = 254;

// One address, nothing else: no spaces, no second "@", and none of the characters that would let a
// value add `mailto:` headers (`?`, `&`, `,`, `;`, `%`) or break out of the link (`<`, `>`, quotes).
// Every domain label starts and ends with a letter or digit (hyphens only inside), as SMTP requires.
const DOMAIN_LABEL = "[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?";
const PLAIN_EMAIL = new RegExp(`^[A-Za-z0-9._+-]+@${DOMAIN_LABEL}(?:\\.${DOMAIN_LABEL})+$`);

/**
 * The contact address from `NEXT_PUBLIC_CONTACT_EMAIL`, or null when it is unset, blank or not a
 * single plain email address. A `mailto:` prefix is accepted and dropped.
 */
export function parseContactEmail(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim().replace(/^mailto:/i, "").trim();
  if (!trimmed || trimmed.length > MAX_EMAIL_LENGTH) return null;
  if (!PLAIN_EMAIL.test(trimmed)) return null;
  if (trimmed.includes("..") || trimmed.startsWith(".") || trimmed.includes(".@")) return null;
  return trimmed;
}

/**
 * A contact sentence in three parts, so the page can render the address as a link:
 * `before + email + after` with an address, `before + after` (`email` null) without one.
 */
export type ContactSentence = {
  before: string;
  email: string | null;
  after: string;
};

/** What to do when no contact address is configured: every beta user was invited by someone. */
const NO_ADDRESS_FALLBACK = "reply to your beta invitation or ask the person who invited you";

/**
 * Builds "To <purpose>, email <address>." or, with no address, "To <purpose>, reply to your beta
 * invitation or ask the person who invited you." `purpose` is a verb phrase without a trailing
 * full stop, for example "ask a question about this policy".
 */
export function contactSentence(purpose: string, email: string | null): ContactSentence {
  const lead = `To ${purpose.trim().replace(/[.\s]+$/, "")}, `;
  if (email) return { before: `${lead}email `, email, after: "." };
  return { before: `${lead}${NO_ADDRESS_FALLBACK}`, email: null, after: "." };
}

/** The sentence as plain text (tests, and anywhere a link is not possible). */
export function contactSentenceText(sentence: ContactSentence): string {
  return `${sentence.before}${sentence.email ?? ""}${sentence.after}`;
}

// A literal `process.env.NEXT_PUBLIC_*` read so Next inlines it into the static export at build time.
const BUILD_CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL;

/** The contact address this build was made with, or null. */
export function configuredContactEmail(): string | null {
  return parseContactEmail(BUILD_CONTACT_EMAIL);
}
