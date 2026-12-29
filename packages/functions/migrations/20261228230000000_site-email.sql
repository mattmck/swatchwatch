-- Up Migration

-- 20261228230000000_site-email.sql
-- Optional site email (#1081): what each account said yes or no to, and the emails to send.
-- Both tables are the user's own data: they go with the account (ON DELETE CASCADE).
--
-- The owner's decision: the accounts that existed before 2026-12-29 (the invited testers) count as
-- "yes" to both. They get a preference only: no email is queued for them.

BEGIN;

CREATE TABLE IF NOT EXISTS user_email_preference (
  user_id BIGINT PRIMARY KEY REFERENCES app_user(user_id) ON DELETE CASCADE,
  welcome_opt_in BOOLEAN NOT NULL,
  newsletter_opt_in BOOLEAN NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('first_sign_in', 'account_page', 'unsubscribe', 'owner_set')),
  wording_version TEXT,
  unsubscribe_token TEXT NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', ''),
  decided_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS email_message (
  email_message_id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'cancelled', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  first_unclear_at TIMESTAMPTZ,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  provider_id TEXT,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS email_message_one_welcome ON email_message (user_id) WHERE kind = 'welcome';
CREATE INDEX IF NOT EXISTS email_message_due ON email_message (next_attempt_at) WHERE status = 'pending';

INSERT INTO user_email_preference (user_id, welcome_opt_in, newsletter_opt_in, source)
SELECT user_id, true, true, 'owner_set' FROM app_user
WHERE created_at < TIMESTAMPTZ '2026-12-29 00:00:00+00'
ON CONFLICT (user_id) DO NOTHING;

COMMIT;

-- Down Migration

BEGIN;

DROP TABLE IF EXISTS email_message;
DROP TABLE IF EXISTS user_email_preference;

COMMIT;
