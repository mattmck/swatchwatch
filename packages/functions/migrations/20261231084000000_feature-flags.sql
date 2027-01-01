-- Up Migration

-- 20261231084000000_feature-flags.sql
-- One row per user-facing feature (#969), switched in /admin?tab=features and read by
-- GET /api/config/flags, so a feature goes on or off without a build. The names are
-- USER_FEATURE_NAMES in packages/shared/src/types/feature-flags.ts; a name with no row is off.
--
-- * audience: 'everyone', 'admins', or 'users' (the ids in user_ids). It counts only while enabled.
-- * user_ids has no foreign key (Postgres cannot check array elements); account deletion takes the
--   id out (lib/account-deletion.ts).
-- * admin_audit_event gains 'feature_flag.update': target_user_id NULL, the name in `changes`.
--
-- The seed turns every feature on. A row that already exists is kept as it is.
-- Keep in sync with docs/schema.sql (feature_flag, admin_audit_event).
--
-- Re-stamped for the join with `dev` (#1190): this file was 20261226232106956_feature-flags.sql on the
-- `dev-future` line. `dev` gained later migrations meanwhile, and a migration cannot run before one a
-- database already ran. The statements are the same, but for the audit list: it keeps
-- `dev`'s 'setting.override' and 'setting.reset' (20261228220000000), in Up and in Down, and its Up
-- allows the 'barcode.*' actions of 20261231084007000 already: a database that ran the old names is
-- taken through this file again and may hold such rows.

BEGIN;

CREATE TABLE IF NOT EXISTS feature_flag (
  name TEXT PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT false,
  audience TEXT NOT NULL DEFAULT 'everyone',
  user_ids BIGINT[] NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by BIGINT REFERENCES app_user(user_id) ON DELETE SET NULL,
  CONSTRAINT feature_flag_audience_check CHECK (audience IN ('everyone', 'admins', 'users'))
);

INSERT INTO feature_flag (name, enabled)
VALUES
  ('looks', true),
  ('photoMatch', true),
  ('gapMap', true),
  ('maniLog', true),
  ('stats', true),
  ('manualAdd', true)
ON CONFLICT (name) DO NOTHING;

ALTER TABLE admin_audit_event DROP CONSTRAINT IF EXISTS admin_audit_event_action_check;
ALTER TABLE admin_audit_event ADD CONSTRAINT admin_audit_event_action_check
  CHECK (action IN (
    'user.update', 'user.suspend', 'user.unsuspend', 'user.merge',
    'shade.vendor_hex_promote', 'shade.vendor_hex_demote',
    'shade.catalog_merge', 'shade.catalog_delete', 'shade.catalog_correct',
    'data_source.permission', 'data_source.enable', 'data_source.disable', 'data_source.images',
    'brand.create', 'brand.profile_update',
    'setting.override', 'setting.reset',
    'feature_flag.update',
    'barcode.move', 'barcode.retire', 'barcode.promote', 'barcode.dismiss'
  ));

COMMIT;

-- Down Migration

BEGIN;

DELETE FROM admin_audit_event
WHERE action = 'feature_flag.update';

ALTER TABLE admin_audit_event DROP CONSTRAINT IF EXISTS admin_audit_event_action_check;
ALTER TABLE admin_audit_event ADD CONSTRAINT admin_audit_event_action_check
  CHECK (action IN (
    'user.update', 'user.suspend', 'user.unsuspend', 'user.merge',
    'shade.vendor_hex_promote', 'shade.vendor_hex_demote',
    'shade.catalog_merge', 'shade.catalog_delete', 'shade.catalog_correct',
    'data_source.permission', 'data_source.enable', 'data_source.disable', 'data_source.images',
    'brand.create', 'brand.profile_update',
    'setting.override', 'setting.reset'
  ));

DROP TABLE IF EXISTS feature_flag;

COMMIT;
