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
-- Never deletes audit history: a 'user.delete' row is the only record that an admin deleted an
-- account. With no such row, the CHECK goes back to the list from before this migration. With
-- such rows, they stay and so does the wider CHECK: the code from before this migration never
-- writes the action, and is not affected by it being allowed.

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM admin_audit_event WHERE action = 'user.delete') THEN
    RAISE NOTICE 'admin_audit_event holds user.delete rows: they are kept, and the action stays allowed';
  ELSE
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
  END IF;
END $$;

COMMIT;
