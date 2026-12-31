/**
 * Sends the email waiting in `email_message` (#1081). Each run claims due rows, checks the account
 * again just before each send, and records what came of it. Problems, logs and telemetry carry the
 * kind, row id and a code, never an address or an unsubscribe token.
 */
import type { query } from "../db";
import { trackEvent } from "../telemetry";
import { EMAIL_KINDS, type EmailGroup, type EmailKind, withoutTrailingSlash } from "./kinds";
import type { OutgoingEmail, SendResult } from "./resend";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** Resend forgets an idempotency key after 24 hours; past that a retry could send twice. */
const UNCLEAR_LIMIT_MS = 20 * HOUR_MS;
/** A late welcome is worse than none. */
const EXPIRY_MS = 72 * HOUR_MS;
/** For a used-up daily or monthly quota, and a limit we do not know. */
const QUOTA_WAIT_MS = HOUR_MS;
/** For too many requests at once. */
const RATE_LIMIT_WAIT_MS = 5 * MINUTE_MS;

export interface EmailConfig {
  from: string;
  webUrl: string;
  apiUrl: string;
  /** Part of the idempotency key, so two environments never share one. */
  environment: string;
  subjectPrefix: string;
}

export interface EmailSenderReport {
  sent: number;
  cancelled: number;
  failed: number;
  waiting: number;
  problems: string[];
}

interface ClaimedRow {
  id: string;
  kind: string;
  firstUnclearAt: Date | null;
  createdAt: Date;
}

interface AccountRow {
  email: string | null;
  displayName: string | null;
  suspended: boolean;
  welcomeOptIn: boolean | null;
  newsletterOptIn: boolean | null;
  unsubscribeToken: string | null;
}

// A run that dies frees its rows after the 10 minutes.
const CLAIM_SQL = `
  UPDATE email_message
  SET attempts = attempts + 1, next_attempt_at = now() + interval '10 minutes'
  WHERE email_message_id IN (
    SELECT email_message_id FROM email_message
    WHERE status = 'pending' AND next_attempt_at <= now()
    ORDER BY next_attempt_at
    LIMIT 20
    FOR UPDATE SKIP LOCKED
  )
  RETURNING email_message_id AS id, kind, first_unclear_at AS "firstUnclearAt", created_at AS "createdAt"`;

const ACCOUNT_SQL = `
  SELECT COALESCE(u.email, i.email) AS email, u.display_name AS "displayName", u.suspended_at IS NOT NULL AS suspended,
         p.welcome_opt_in AS "welcomeOptIn", p.newsletter_opt_in AS "newsletterOptIn",
         p.unsubscribe_token AS "unsubscribeToken"
  FROM email_message m
  LEFT JOIN app_user u ON u.user_id = m.user_id
  LEFT JOIN beta_invitation i ON i.beta_invitation_id = m.beta_invitation_id
  LEFT JOIN user_email_preference p ON p.user_id = m.user_id
  WHERE m.email_message_id = $1 AND m.status = 'pending'`;

// Before the call, so that a send whose outcome is never recorded still stops being retried in time.
// The choice is checked once more here (`$3`, the kind's group; null when there is none to check), so someone who
// unsubscribes after the account was read is not written to; the next run cancels the row.
const START_SQL = `
  UPDATE email_message SET first_unclear_at = COALESCE(first_unclear_at, $2)
  WHERE email_message_id = $1 AND status = 'pending'
    AND ($3::text IS NULL OR EXISTS (
      SELECT 1 FROM user_email_preference p
      WHERE p.user_id = email_message.user_id
        AND CASE $3::text WHEN 'welcome' THEN p.welcome_opt_in ELSE p.newsletter_opt_in END
    ))`;

const RECORD_SQL = `
  UPDATE email_message
  SET status = $2, first_unclear_at = $3, next_attempt_at = COALESCE($4, next_attempt_at),
      provider_id = $5, error_code = $6, finished_at = $7
  WHERE email_message_id = $1 AND status = 'pending'`;

/** Nobody can turn these off, so they carry no unsubscribe link either. */
function hasNoChoice(group: EmailGroup): boolean {
  return group === "important" || group === "invitation";
}

function wants(group: EmailGroup, account: AccountRow): boolean {
  if (hasNoChoice(group)) return true;
  if (!account.unsubscribeToken) return false;
  return (group === "welcome" ? account.welcomeOptIn : account.newsletterOptIn) === true;
}

/** Growing gaps: 5, 15, 60, then 180 minutes, by the time since the first unclear attempt. */
function unclearWaitMs(sinceFirstMs: number): number {
  const minutes = sinceFirstMs / MINUTE_MS;
  if (minutes < 5) return 5 * MINUTE_MS;
  if (minutes < 20) return 15 * MINUTE_MS;
  if (minutes < 80) return 60 * MINUTE_MS;
  return 180 * MINUTE_MS;
}

/** An error's code or type. Its message could hold a value from the row. */
function errorLabel(error: unknown): string {
  const { code, name } = (error ?? {}) as { code?: unknown; name?: unknown };
  return [code, name].find((label): label is string => typeof label === "string" && /^\w+$/.test(label)) ?? "error";
}

export async function runEmailSender(deps: {
  query: typeof query;
  send: (message: OutgoingEmail) => Promise<SendResult>;
  now: () => Date;
  config: EmailConfig;
  kinds?: Record<string, EmailKind>;
}): Promise<EmailSenderReport> {
  const { config, now } = deps;
  const kinds: Record<string, EmailKind> = deps.kinds ?? EMAIL_KINDS;
  const { rows } = await deps.query<ClaimedRow>(CLAIM_SQL);
  const report: EmailSenderReport = { sent: 0, cancelled: 0, failed: 0, waiting: rows.length, problems: [] };
  /** Resend refused our key or sender, or a limit was reached, so the other rows would fare the same. */
  let stopped = false;

  async function finish(row: ClaimedRow, status: "sent" | "cancelled" | "failed", code?: string, providerId?: string | null) {
    const { rowCount } = await deps.query(RECORD_SQL, [
      row.id,
      status,
      row.firstUnclearAt,
      null,
      providerId ?? null,
      code ?? null,
      now(),
    ]);
    report.waiting -= 1;
    // The row was merged away or deleted meanwhile; a sent email still counts.
    if (!rowCount && status !== "sent") return;
    report[status] += 1;
    trackEvent(`email.${status}`, { kind: row.kind, code });
    if (status === "failed") report.problems.push(`${row.kind} email ${row.id} failed (${code})`);
  }

  async function keepWaiting(row: ClaimedRow, code: string, firstUnclearAt: Date | null, nextAttemptAt: Date | null) {
    await deps.query(RECORD_SQL, [row.id, "pending", firstUnclearAt, nextAttemptAt, null, code, null]);
  }

  async function handle(row: ClaimedRow): Promise<void> {
    const startedAt = now();
    const kind = kinds[row.kind];
    let giveUp: string | null = null;
    if (!kind) giveUp = "unknown_kind";
    else if (startedAt.getTime() - row.createdAt.getTime() >= EXPIRY_MS) giveUp = "expired";
    else if (row.firstUnclearAt && startedAt.getTime() - row.firstUnclearAt.getTime() >= UNCLEAR_LIMIT_MS) giveUp = "unclear";
    if (giveUp) {
      await finish(row, "failed", giveUp);
      return;
    }

    const account = (await deps.query<AccountRow>(ACCOUNT_SQL, [row.id])).rows[0];
    if (!account) {
      report.waiting -= 1;
      return;
    }
    const to = account.email?.trim();
    const cancel = account.suspended ? "suspended" : !to ? "no_email" : !wants(kind.group, account) ? "opted_out" : null;
    if (!to || cancel) {
      await finish(row, "cancelled", cancel ?? "no_email");
      return;
    }

    const token = hasNoChoice(kind.group) ? null : encodeURIComponent(account.unsubscribeToken ?? "");
    const webUrl = withoutTrailingSlash(config.webUrl);
    const content = kind.build({
      displayName: account.displayName,
      webUrl,
      unsubscribeUrl: token && `${webUrl}/unsubscribe/?token=${token}`,
      subjectPrefix: config.subjectPrefix,
    });
    const headers: Record<string, string> = token
      ? {
          "List-Unsubscribe": `<${config.apiUrl}/api/email/unsubscribe?token=${token}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        }
      : {};

    const started = await deps.query(START_SQL, [row.id, startedAt, hasNoChoice(kind.group) ? null : kind.group]);
    if (!started.rowCount) {
      report.waiting -= 1;
      return;
    }
    const result = await deps.send({
      from: config.from,
      to,
      ...content,
      headers,
      // With the row's own time: after a restore, ids that Resend has already seen are given out again.
      idempotencyKey: `${config.environment}/${row.kind}/${row.id}/${row.createdAt.getTime()}`,
    });

    switch (result.outcome) {
      case "sent":
        await finish(row, "sent", undefined, result.providerId);
        return;
      case "refused":
        await finish(row, "failed", result.code);
        return;
      case "unclear": {
        const first = row.firstUnclearAt ?? startedAt;
        const wait = unclearWaitMs(startedAt.getTime() - first.getTime());
        await keepWaiting(row, result.code, first, new Date(now().getTime() + wait));
        return;
      }
      case "over_limit": {
        stopped = true;
        const wait = result.code === "rate_limit_exceeded" ? RATE_LIMIT_WAIT_MS : QUOTA_WAIT_MS;
        await keepWaiting(row, result.code, row.firstUnclearAt, new Date(now().getTime() + wait));
        return;
      }
      case "misconfigured":
        // Before the write, so that a failing write neither hides it nor lets the run go on.
        stopped = true;
        report.problems.push(`Resend refused our key or sender (${result.code})`);
        await keepWaiting(row, result.code, row.firstUnclearAt, null);
        return;
    }
  }

  for (const row of rows) {
    if (stopped) break;
    try {
      await handle(row);
    } catch (error) {
      // The row stays claimed and is tried again in 10 minutes, with the same key.
      report.problems.push(`${row.kind} email ${row.id}: ${errorLabel(error)}`);
    }
  }
  return report;
}
