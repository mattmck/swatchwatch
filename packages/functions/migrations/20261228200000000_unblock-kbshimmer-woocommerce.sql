-- Up Migration

-- 20261228200000000_unblock-kbshimmer-woocommerce.sql
-- Lifts the known-blocked state of KbshimmerWooCommerce (registered by 20261108180000000 with
-- metadata.blocked = "cloudflare") on the owner's instruction of 2026-12-28, so the admin console
-- can run it.
-- - This changes no access: the Store API still answered 403 (Cloudflare challenge) to an
--   automated request on 2026-12-28, and the connector does not work around a challenge. A run
--   fails with that 403 until KBShimmer lets the reader through.
-- - Enabled state and the permission record are left as they are: this migration claims no OK.
-- Only a row still blocked for cloudflare is touched, so an admin's own change is left alone. The
-- older notes text is kept (history) with an update appended. Keep in sync with
-- docs/seed_data_sources.sql.

BEGIN;

UPDATE data_source
SET metadata = (metadata - 'blocked')
      || jsonb_build_object(
           'unblockedByMigration', '20261228200000000',
           'verification', coalesce(metadata->'verification', '{}'::jsonb)
             || '{"checkedAt": "2026-12-28", "storeApi": false, "cloudflareChallenge": true}'::jsonb,
           'notes',
           coalesce(metadata->>'notes', '')
           || ' Update 2026-12-28: the known-blocked state was lifted on the owner''s instruction so the source can be run from the admin console; the KNOWN BLOCKED wording above no longer applies. The Store API still answered a Cloudflare challenge (403) that day, and the connector does not work around it, so a run fails until KBShimmer allows the reader. No store OK is recorded by this change.'
         )
WHERE name = 'KbshimmerWooCommerce'
  AND metadata->>'blocked' = 'cloudflare';

COMMIT;

-- Down Migration
-- Restores the blocked state, only for the row this migration's Up changed
-- (metadata.unblockedByMigration). The notes and verification keep the 2026-12-28 update (history
-- is not rewritten); the permission record and ingested data are untouched.

BEGIN;

UPDATE data_source
SET metadata = (metadata - 'unblockedByMigration')
      || '{"blocked": "cloudflare"}'::jsonb
WHERE name = 'KbshimmerWooCommerce'
  AND metadata->>'unblockedByMigration' = '20261228200000000';

COMMIT;
