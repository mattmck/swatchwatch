-- Up Migration
-- Admin "Delete account" (#1214, DELETE /api/users-admin/{id}): admin_audit_event gains the
-- 'user.delete' action. target_user_id is the deleted account's id (the column has no foreign
-- key, so the row outlives the account); `changes` holds the stored role and row counts, never a
-- name, an email address or a sign-in id. See docs/schema.sql, admin_audit_event.

BEGIN;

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
    'barcode.move', 'barcode.retire', 'barcode.promote', 'barcode.dismiss',
    'user.delete'
  ));

COMMIT;

-- Down Migration

BEGIN;

DELETE FROM admin_audit_event WHERE action = 'user.delete';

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
