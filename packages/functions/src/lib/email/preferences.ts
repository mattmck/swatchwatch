/**
 * What an account said about optional email (#1081): reading the choice, checking one a client sent,
 * and saving it. Saving the first choice is also the only thing that ever queues a welcome. While
 * email is off only a no is stored, over a choice that is already there (`turnOffEmailChoices`).
 */
import type { InvocationContext } from "@azure/functions";
import type { PoolClient } from "pg";
import type { EmailChoiceSource, EmailPreferences } from "swatchwatch-shared";
import { query } from "../db";
import { isFeatureEnabled } from "../feature-flags";
import { trackException } from "../telemetry";

/** Someone who signed up while email was off is asked later, but no longer welcomed. */
export const WELCOME_MAX_ACCOUNT_AGE_DAYS = 7;

export interface EmailChoice {
  preferences: EmailPreferences;
  source: EmailChoiceSource;
  /** `EMAIL_WORDING_VERSION` of the text the person saw. */
  wordingVersion: string | null;
}

const SOURCES: readonly unknown[] = ["first_sign_in", "account_page"] satisfies EmailChoiceSource[];
const WORDING_VERSION = /^[\x20-\x7e]{1,32}$/;

/** The choice in a request body; null when `emailPreferences` was not sent. */
export function parseEmailChoice(body: Record<string, unknown>): EmailChoice | null | "invalid" {
  const { emailPreferences, emailChoiceSource, emailWordingVersion } = body;
  if (emailPreferences === undefined) return null;
  const { welcome, newsletter } = (emailPreferences ?? {}) as Record<string, unknown>;
  if (typeof welcome !== "boolean" || typeof newsletter !== "boolean") return "invalid";
  if (!SOURCES.includes(emailChoiceSource)) return "invalid";
  if (
    emailWordingVersion !== undefined &&
    (typeof emailWordingVersion !== "string" || !WORDING_VERSION.test(emailWordingVersion))
  ) {
    return "invalid";
  }
  return {
    preferences: { welcome, newsletter },
    source: emailChoiceSource as EmailChoiceSource,
    wordingVersion: emailWordingVersion ?? null,
  };
}

/**
 * For the `emailPreferences` field of the profile: the choices, null when none was made, undefined
 * (field left out) while email is off. Never throws: a profile that cannot say what was chosen is
 * still a profile, also on a database that has not run migration 20261228230000000.
 */
export async function readEmailPreferences(
  context: InvocationContext,
  userId: number
): Promise<EmailPreferences | null | undefined> {
  if (!isFeatureEnabled("email")) return undefined;
  try {
    const { rows } = await query<EmailPreferences>(
      `SELECT welcome_opt_in AS welcome, newsletter_opt_in AS newsletter FROM user_email_preference WHERE user_id = $1`,
      [userId]
    );
    return rows[0] ? { welcome: rows[0].welcome, newsletter: rows[0].newsletter } : null;
  } catch (error) {
    const { code } = error as { code?: string };
    if (code !== "42P01" && code !== "42703") {
      context.warn("[account] Reading the email choices failed", error);
      trackException(error, { area: "account.email_preferences" });
    }
    return undefined;
  }
}

/** Asked first, because a missing table would abort the caller's transaction. Without it, email is off. */
async function hasPreferenceTable(client: Pick<PoolClient, "query">): Promise<boolean> {
  const { rows } = await client.query<{ ready: boolean }>(
    `SELECT to_regclass('user_email_preference') IS NOT NULL AS ready`
  );
  return rows[0].ready;
}

/** True when the choice says no to at least one kind. */
export function hasNo({ preferences }: EmailChoice): boolean {
  return !preferences.welcome || !preferences.newsletter;
}

/**
 * For a choice made on a page that was open when email was switched off: applies each no to the stored
 * choice, so nothing is sent against it once email is on again. Never turns a kind on, makes a row or
 * queues anything.
 */
export async function turnOffEmailChoices(
  client: Pick<PoolClient, "query">,
  userId: number,
  { preferences, source, wordingVersion }: EmailChoice
): Promise<void> {
  if (!(await hasPreferenceTable(client))) return;
  await client.query(
    `UPDATE user_email_preference
     SET welcome_opt_in = welcome_opt_in AND $2, newsletter_opt_in = newsletter_opt_in AND $3,
         source = $4, wording_version = $5, updated_at = now()
     WHERE user_id = $1`,
    [userId, preferences.welcome, preferences.newsletter, source, wordingVersion]
  );
}

/**
 * Stores the choice of an account that exists, in the caller's transaction. A welcome is queued only
 * with the first choice an account makes, never because it is opted in and has no welcome yet: the
 * accounts from before site email are opted in and must not be welcomed.
 */
export async function saveEmailChoice(
  client: Pick<PoolClient, "query">,
  userId: number,
  { preferences, source, wordingVersion }: EmailChoice
): Promise<{ welcomeQueued: boolean }> {
  if (!(await hasPreferenceTable(client))) return { welcomeQueued: false };

  const values = [userId, preferences.welcome, preferences.newsletter, source, wordingVersion];
  // Waits for a simultaneous first choice to commit, and then returns no row.
  const first = await client.query(
    `INSERT INTO user_email_preference (user_id, welcome_opt_in, newsletter_opt_in, source, wording_version)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id) DO NOTHING
     RETURNING user_id`,
    values
  );
  if (first.rows.length === 0) {
    await client.query(
      `UPDATE user_email_preference
       SET welcome_opt_in = $2, newsletter_opt_in = $3, source = $4, wording_version = $5, updated_at = now()
       WHERE user_id = $1`,
      values
    );
    return { welcomeQueued: false };
  }
  if (!preferences.welcome || source !== "first_sign_in") return { welcomeQueued: false };

  const queued = await client.query(
    `INSERT INTO email_message (user_id, kind)
     SELECT user_id, 'welcome' FROM app_user
     WHERE user_id = $1
       AND btrim(email) <> ''
       AND suspended_at IS NULL
       AND created_at >= now() - make_interval(days => $2)
     ON CONFLICT DO NOTHING
     RETURNING user_id`,
    [userId, WELCOME_MAX_ACCOUNT_AGE_DAYS]
  );
  return { welcomeQueued: queued.rows.length > 0 };
}
