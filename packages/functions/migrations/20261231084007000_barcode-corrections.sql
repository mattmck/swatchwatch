-- Up Migration

-- 20261231084007000_barcode-corrections.sql
-- Admins correct shared barcodes and share codes that several users agree on (#1023).
--
-- * barcode: a correction keeps the row, so the UNIQUE gtin stops ingestion and the backfill from
--   writing the old mapping back (ON CONFLICT (gtin) DO NOTHING).
--     decided_at / decided_by_user_id   the last admin decision (moved, retired, promoted). No foreign
--                                       key: the record outlives the account, as in admin_audit_event
--     retired_at                        the code is out of service: it answers no scan, and still
--                                       blocks a feed from bringing it back
--   source gains 'learned': promoted from codes users learned (user_shade_barcode), by an admin.
-- * barcode_candidate_dismissal: a code an admin does not want to share. Offered again when the
--   shade or the number of users changes.
-- * idx_user_shade_barcode_gtin: counting who learned a code (the primary key starts with user_id).
-- * admin_audit_event gains the 'barcode.*' actions: target_user_id NULL, the code in `changes`.
--
-- The Down section deletes the retired rows: without retired_at they would answer scans again.
-- Keep in sync with docs/schema.sql (barcode, barcode_candidate_dismissal, user_shade_barcode,
-- admin_audit_event).
--
-- Re-stamped for the join with `dev` (#1190): this file was 20261227140504028_barcode-corrections.sql on the
-- `dev-future` line. `dev` gained later migrations meanwhile, and a migration cannot run before one a
-- database already ran. The statements are the same, but for the audit list: it keeps
-- `dev`'s 'setting.override' and 'setting.reset' (20261228220000000), in Up and in Down, and so is the
-- full list of 22. The migration that joined the two lists (20261228231500000_audit-actions-union) is gone.

BEGIN;

ALTER TABLE barcode
  ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS decided_by_user_id BIGINT,
  ADD COLUMN IF NOT EXISTS retired_at TIMESTAMPTZ;

ALTER TABLE barcode DROP CONSTRAINT IF EXISTS barcode_source_check;
ALTER TABLE barcode ADD CONSTRAINT barcode_source_check
  CHECK (source IN ('ingestion', 'backfill', 'admin', 'learned', 'unknown'));

CREATE TABLE IF NOT EXISTS barcode_candidate_dismissal (
  gtin TEXT PRIMARY KEY,
  shade_id BIGINT NOT NULL REFERENCES shade(shade_id) ON DELETE CASCADE,
  user_count INTEGER NOT NULL,
  dismissed_by_user_id BIGINT NOT NULL,
  dismissed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_shade_barcode_gtin ON user_shade_barcode(gtin);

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

DELETE FROM admin_audit_event WHERE action LIKE 'barcode.%';

ALTER TABLE admin_audit_event DROP CONSTRAINT IF EXISTS admin_audit_event_action_check;
ALTER TABLE admin_audit_event ADD CONSTRAINT admin_audit_event_action_check
  CHECK (action IN (
    'user.update', 'user.suspend', 'user.unsuspend', 'user.merge',
    'shade.vendor_hex_promote', 'shade.vendor_hex_demote',
    'shade.catalog_merge', 'shade.catalog_delete', 'shade.catalog_correct',
    'data_source.permission', 'data_source.enable', 'data_source.disable', 'data_source.images',
    'brand.create', 'brand.profile_update',
    'setting.override', 'setting.reset',
    'feature_flag.update'
  ));

DROP INDEX IF EXISTS idx_user_shade_barcode_gtin;
DROP TABLE IF EXISTS barcode_candidate_dismissal;

DELETE FROM barcode WHERE retired_at IS NOT NULL;
UPDATE barcode SET source = 'admin' WHERE source = 'learned';

ALTER TABLE barcode DROP CONSTRAINT IF EXISTS barcode_source_check;
ALTER TABLE barcode ADD CONSTRAINT barcode_source_check
  CHECK (source IN ('ingestion', 'backfill', 'admin', 'unknown'));

ALTER TABLE barcode
  DROP COLUMN IF EXISTS retired_at,
  DROP COLUMN IF EXISTS decided_by_user_id,
  DROP COLUMN IF EXISTS decided_at;

COMMIT;
