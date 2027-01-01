import { feedbackMail } from "swatchwatch-shared";

/** The prefilled "Send feedback" email (`feedbackMail`), with the screen it was opened from and the app version. */
export function feedbackMailto(email: string, context: { page: string; version: string; os: string }): string {
  return feedbackMail(email, [`Page: ${context.page}`, `App version: ${context.version} (${context.os})`]);
}
