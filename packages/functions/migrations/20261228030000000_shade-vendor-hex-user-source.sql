-- Up Migration

-- 20261228030000000_shade-vendor-hex-user-source.sql
-- shade.vendor_hex_source gains 'user': the color was picked by the user who made the polish, not published
-- by the brand (#1039). It stays with the shade when an admin approves it for the catalog, so nobody is told
-- that it is the brand's, and a brand's or shop's own color replaces it (planIngestedVendorHex): unlike
-- 'manual_label' it is no better than what a vendor says.
--
-- Backfill: a private polish has its color from its maker only, whatever the first backfill of this column
-- called it. Of a user's polish that is in the catalog, only a color no vendor run has written since
-- (vendor_hex_source IS NULL) is marked.
-- See docs/schema.sql (shade) and docs/agents/hexes-and-images.md.

BEGIN;

ALTER TABLE shade DROP CONSTRAINT IF EXISTS shade_vendor_hex_source_check;
ALTER TABLE shade ADD CONSTRAINT shade_vendor_hex_source_check
  CHECK (vendor_hex_source IS NULL OR vendor_hex_source IN ('vendor', 'manual_label', 'user'));

UPDATE shade
SET vendor_hex_source = 'user'
WHERE vendor_hex IS NOT NULL
  AND (
    (status = 'user_submitted' AND vendor_hex_source IS DISTINCT FROM 'manual_label')
    OR (created_by_user_id IS NOT NULL AND vendor_hex_source IS NULL)
  );

COMMIT;

-- Down Migration

BEGIN;

UPDATE shade SET vendor_hex_source = NULL WHERE vendor_hex_source = 'user';

ALTER TABLE shade DROP CONSTRAINT IF EXISTS shade_vendor_hex_source_check;
ALTER TABLE shade ADD CONSTRAINT shade_vendor_hex_source_check
  CHECK (vendor_hex_source IS NULL OR vendor_hex_source IN ('vendor', 'manual_label'));

COMMIT;
