/** The words of the admin Invites tab (#1177). Pure. */
import type { AdminInvitation, AdminInviteResponse } from "swatchwatch-shared";

const people = (count: number) => `${count} ${count === 1 ? "person" : "people"}`;

export function describeInviteResult({ added, alreadyInvited, emailsQueued }: AdminInviteResponse): string {
  const parts: string[] = [];
  if (added.length > 0) {
    parts.push(
      emailsQueued > 0
        ? `Invited ${people(added.length)}. The emails go out within 5 minutes.`
        : `Added ${people(added.length)} to the list. Site email is off, so nobody was emailed.`,
    );
  }
  if (alreadyInvited.length > 0) {
    parts.push(`Already on the list, so not emailed again: ${alreadyInvited.join(", ")}.`);
  }
  return parts.join(" ");
}

export function describeInviteEmail(
  { emailStatus, emailSentAt }: Pick<AdminInvitation, "emailStatus" | "emailSentAt">,
  formatDate: (value: string) => string,
): string {
  if (emailStatus === "pending") return "On its way";
  if (emailStatus === "failed") return "Failed to send";
  if (emailSentAt) return `Sent ${formatDate(emailSentAt)}`;
  return "Not sent";
}
