import { InvocationContext, Timer } from "@azure/functions";
import { failTimerRun, registerTimer } from "../lib/background-functions";
import { query } from "../lib/db";
import { sendWithResend } from "../lib/email/resend";
import { runEmailSender, type EmailConfig } from "../lib/email/sender";
import { isFeatureEnabled } from "../lib/feature-flags";

const REQUIRED_SETTINGS = ["RESEND_API_KEY", "EMAIL_FROM", "PUBLIC_WEB_URL", "WEBSITE_HOSTNAME"] as const;

/**
 * Timer (#1081): send the email waiting in `email_message` (rules in `lib/email/sender.ts`). Does
 * nothing unless `EMAIL_ENABLED` is exactly `true`. A missing setting, a refused key and an email
 * that is given up on each end the run as failed.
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
  failTimerRun(
    "email-sender",
    REQUIRED_SETTINGS.filter((name) => !setting(name)).map((name) => `${name} is not set`)
  );

  const hostname = setting("WEBSITE_HOSTNAME");
  const environment = setting("EMAIL_ENVIRONMENT") || "local";
  const config: EmailConfig = {
    from: setting("EMAIL_FROM"),
    webUrl: setting("PUBLIC_WEB_URL"),
    apiUrl: `${/^localhost(:|$)/.test(hostname) ? "http" : "https"}://${hostname}`,
    environment,
    subjectPrefix: environment === "prod" ? "" : `[${environment}] `,
  };
  const apiKey = setting("RESEND_API_KEY");

  const { problems, ...counts } = await deps.run({
    query,
    send: (message) => sendWithResend(message, { apiKey, fetch }),
    now: () => new Date(),
    config,
  });
  context.log("[email-sender] run finished", counts);
  failTimerRun("email-sender", problems);
}

registerTimer("email-sender", {
  schedule: "0 */5 * * * *",
  runOnStartup: false,
  handler: (timer, context) => emailSenderTimer(timer, context),
});
