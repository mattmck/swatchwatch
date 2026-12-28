-- Up Migration

-- 20261228220000000_runtime-setting-overrides.sql
-- Runtime setting overrides (admin Settings tab, lib/runtime-settings.ts).
--
-- An admin can now override a listed Function App setting (a feature flag or a numeric limit)
-- without a deploy. The overrides are rows of the existing `app_settings` table, one per setting,
-- keyed `runtime:<ENV_NAME>` with the value as a JSON string, so no new table is needed.
--
-- admin_audit_event gains the two actions those changes record (target_user_id NULL; the setting
-- name and the value before and after in `changes`). See docs/schema.sql → admin_audit_event.

BEGIN;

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

COMMIT;

-- Down Migration

BEGIN;

-- The overrides go with the feature: without the code that reads them they do nothing.
DELETE FROM app_settings WHERE setting_key LIKE 'runtime:%';
DELETE FROM admin_audit_event WHERE action IN ('setting.override', 'setting.reset');

ALTER TABLE admin_audit_event DROP CONSTRAINT IF EXISTS admin_audit_event_action_check;
ALTER TABLE admin_audit_event ADD CONSTRAINT admin_audit_event_action_check
  CHECK (action IN (
    'user.update', 'user.suspend', 'user.unsuspend', 'user.merge',
    'shade.vendor_hex_promote', 'shade.vendor_hex_demote',
    'shade.catalog_merge', 'shade.catalog_delete', 'shade.catalog_correct',
    'data_source.permission', 'data_source.enable', 'data_source.disable', 'data_source.images',
    'brand.create', 'brand.profile_update'
  ));

COMMIT;
