-- Up Migration

-- 20261229180000000_beta-invitations.sql
-- The invite list (#1177): only an address on it may start an account during the beta, and each gets an
-- email. Accounts that exist need no invitation, but their addresses go on the list so that someone who
-- deletes their account can start a new one, as the app tells them.

BEGIN;

CREATE TABLE IF NOT EXISTS beta_invitation (
  beta_invitation_id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE CHECK (email = lower(btrim(email)) AND email <> ''),
  invited_by_user_id BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO beta_invitation (email, created_at)
SELECT lower(btrim(email)), min(created_at) FROM app_user
WHERE btrim(email) <> ''
GROUP BY 1
ON CONFLICT (email) DO NOTHING;

-- An invite goes to an address without an account, so a message now belongs to one or the other.
ALTER TABLE email_message ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE email_message
  ADD COLUMN IF NOT EXISTS beta_invitation_id BIGINT REFERENCES beta_invitation(beta_invitation_id) ON DELETE CASCADE;
ALTER TABLE email_message DROP CONSTRAINT IF EXISTS email_message_one_recipient;
ALTER TABLE email_message ADD CONSTRAINT email_message_one_recipient
  CHECK (num_nonnulls(user_id, beta_invitation_id) = 1);

-- Pressing "Send again" twice queues one email.
CREATE UNIQUE INDEX IF NOT EXISTS email_message_one_pending_invitation
  ON email_message (beta_invitation_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS email_message_invitation ON email_message (beta_invitation_id);

COMMIT;

-- Down Migration

BEGIN;

DELETE FROM email_message WHERE beta_invitation_id IS NOT NULL;
ALTER TABLE email_message DROP CONSTRAINT IF EXISTS email_message_one_recipient;
DROP INDEX IF EXISTS email_message_one_pending_invitation;
DROP INDEX IF EXISTS email_message_invitation;
ALTER TABLE email_message DROP COLUMN IF EXISTS beta_invitation_id;
ALTER TABLE email_message ALTER COLUMN user_id SET NOT NULL;
DROP TABLE IF EXISTS beta_invitation;

COMMIT;
