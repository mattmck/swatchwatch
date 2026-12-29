-- Up Migration

-- 20261229050000000_ask-existing-accounts-about-email.sql
-- 20261228230000000_site-email.sql recorded a "yes" to optional email for every account from before
-- 2026-12-29. That yes was meant for two people, but the statement could not tell them apart. This
-- removes each yes that nobody chose, so those accounts are asked at their next visit once email is on.
-- A choice somebody made since then has another `source` and stays. No email was queued for these rows.

BEGIN;

DELETE FROM user_email_preference WHERE source = 'owner_set';

COMMIT;

-- Down Migration

-- Nothing to restore: putting the rows back would record consent that nobody gave.
SELECT 1;
