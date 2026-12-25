-- Up Migration

-- 20261225222100000_app-user-display-name.sql
-- The name the app shows for an account (#701). Taken from the sign-in when it carries a real one,
-- otherwise typed by the user (PATCH /api/account). NULL until then.
-- See docs/schema.sql → app_user.

ALTER TABLE app_user ADD COLUMN IF NOT EXISTS display_name TEXT;

ALTER TABLE app_user DROP CONSTRAINT IF EXISTS app_user_display_name_length;
ALTER TABLE app_user ADD CONSTRAINT app_user_display_name_length
  CHECK (display_name IS NULL OR char_length(display_name) BETWEEN 1 AND 60);

-- Down Migration

ALTER TABLE app_user DROP CONSTRAINT IF EXISTS app_user_display_name_length;
ALTER TABLE app_user DROP COLUMN IF EXISTS display_name;
