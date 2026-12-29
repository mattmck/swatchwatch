import { InvocationContext, Timer } from "@azure/functions";
import { failTimerRun, registerTimer } from "../lib/background-functions";
import { query } from "../lib/db";
import { sendWithResend } from "../lib/email/resend";
import { runEmailSender, type EmailConfig } from "../lib/email/sender";
import { isFeatureEnabled } from "../lib/feature-flags";

const REQUIRED_SETTINGS = ["RESEND_API_KEY", "EMAIL_FROM", "PUBLIC_WEB_URL", "WEBSITE_HOSTNAME"] as const;

/** `address@domain` or `Name <address@domain>`, on one line. */
const ADDRESS = String.raw`[^\s<>@,]+@[^\s<>@,]+`;
const SENDER = new RegExp(String.raw`^(?:${ADDRESS}|[^<>\r\n]+ <${ADDRESS}>)$`);

/**
 * Timer (#1081): send the email waiting in `email_message` (rules in `lib/email/sender.ts`). Does
 * nothing unless `EMAIL_ENABLED` is exactly `true`. A missing setting, a malformed `EMAIL_FROM`, a
 * refused key and an email that is given up on each end the run as failed.
 */
export async function emailSenderTimer(
  _timer: Timer,
  context: InvocationContext,
  deps: { run: typeof runEmailSender; env: NodeJS.ProcessEnv } = { run: runEmailSender, env: process.env }
): Promise<void> {
  if (!isFeatureEnabled("email", deps.env)) {
    context.log("[email-sender] EMAIL_ENABLED is off; nothing sent");
    return;
  }
  const setting = (name: string) => deps.env[name]?.trim() ?? "";
  const problems = REQUIRED_SETTINGS.filter((name) => !setting(name)).map((name) => `${name} is not set`);
  // Never the value: the message is logged.
  const from = setting("EMAIL_FROM");
  if (from && !SENDER.test(from)) problems.push("EMAIL_FROM is not a sender address");
  failTimerRun("email-sender", problems);

  const hostname = setting("WEBSITE_HOSTNAME");
  const environment = setting("EMAIL_ENVIRONMENT") || "local";
  const config: EmailConfig = {
    from,
    webUrl: setting("PUBLIC_WEB_URL"),
    apiUrl: `${/^localhost(:|$)/.test(hostname) ? "http" : "https"}://${hostname}`,
    environment,
    subjectPrefix: environment === "prod" ? "" : `[${environment}] `,
  };
  const apiKey = setting("RESEND_API_KEY");

  const { problems: runProblems, ...counts } = await deps.run({
    query,
    send: (message) => sendWithResend(message, { apiKey, fetch }),
    now: () => new Date(),
    config,
  });
  context.log("[email-sender] run finished", counts);
  failTimerRun("email-sender", runProblems);
}

registerTimer("email-sender", {
  schedule: "0 */5 * * * *",
  runOnStartup: false,
  handler: (timer, context) => emailSenderTimer(timer, context),
});
