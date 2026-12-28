-- Up Migration

-- 20261228224500000_audit-actions-union.sql
-- One list of admin_audit_event actions for the `dev` and `dev-future` lines (#1100).
--
-- Both lines rewrote admin_audit_event_action_check from the same 15 actions and neither knew of the
-- other's: `dev-future` added 'feature_flag.update' (20261226232106956) and 'barcode.*'
-- (20261227140504028), `dev` added 'setting.*' (20261228220000000). The last of them to run wins, so
-- after the merge the switches of the Features tab and the barcode corrections could not be recorded.
-- This sets the list to all of them, whichever ran last. It has to stay after those three.
--
-- Keep in sync with docs/schema.sql (admin_audit_event) and ADMIN_AUDIT_ACTIONS
-- (packages/shared/src/types/user.ts); tests/sources-admin-migration.unit.test.cjs compares them.

BEGIN;

ALTER TABLE admin_audit_event DROP CONSTRAINT IF EXISTS admin_audit_event_action_check;
ALTER TABLE admin_audit_event ADD CONSTRAINT admin_audit_event_action_check
  CHECK (action IN (
    'user.update', 'user.suspend', 'user.unsuspend', 'user.merge',
    'shade.vendor_hex_promote', 'shade.vendor_hex_demote',
    'shade.catalog_merge', 'shade.catalog_delete', 'shade.catalog_correct',
    'data_source.permission', 'data_source.enable', 'data_source.disable', 'data_source.images',
    'brand.create', 'brand.profile_update',
    'feature_flag.update',
    'barcode.move', 'barcode.retire', 'barcode.promote', 'barcode.dismiss',
    'setting.override', 'setting.reset'
  ));

COMMIT;

-- Down Migration

-- Back to the list 20261228220000000_runtime-setting-overrides left, which has no place for the
-- `dev-future` actions, so their rows go (as in that line's own Down sections).

BEGIN;

DELETE FROM admin_audit_event WHERE action = 'feature_flag.update' OR action LIKE 'barcode.%';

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
