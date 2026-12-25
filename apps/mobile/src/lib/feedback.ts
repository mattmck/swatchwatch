import { FEEDBACK_SUBJECT } from "swatchwatch-shared";

/**
 * The prefilled "Send feedback" email (web: `feedbackMailto` in `apps/web/src/lib/feedback.ts`):
 * two blank lines to write in, then the screen it was opened from and the app version. Nothing
 * about the user goes in; their mail app adds the sender.
 *
 * `email` must come from `parseContactEmail`: it goes in as is, which is safe because that accepts
 * only characters that need no encoding in a `mailto:` address.
 */
export function feedbackMailto(email: string, context: { page: string; version: string; os: string }): string {
  // RFC 6068: line breaks in a body are %0D%0A, and spaces are %20 (never "+").
  const body = ["", "", `Page: ${context.page}`, `App version: ${context.version} (${context.os})`].join("\r\n");
  return `mailto:${email}?subject=${encodeURIComponent(FEEDBACK_SUBJECT)}&body=${encodeURIComponent(body)}`;
}
