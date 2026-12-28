-- Up Migration

-- 20261228220200000_reopen-clionadh-source.sql
-- Clionadh Cosmetics (ClionadhShopify) was switched off because its shop was behind a password page.
-- The shop is open again (docs/source-survey-2026-12.md, #1066), so the row says so and waits for the
-- owner like any pending store. Nothing is enabled and no store OK is claimed. A row somebody has
-- turned on since is left alone. Keep in sync with docs/seed_data_sources.sql.

BEGIN;

UPDATE data_source
SET terms_url = 'https://clionadhcosmetics.com/policies/terms-of-service',
    metadata = metadata
      || '{"currency": "CAD", "pendingApproval": true, "verification": {"checkedAt": "2026-12-28", "productsJson": true, "robotsTxt": "products-json-not-disallowed", "products": 399, "accepted": 133, "termsScrapingClause": false}}'::jsonb
      || jsonb_build_object(
           'reopenedByMigration', '20261228220200000',
           'notes', coalesce(metadata->>'notes', '') || ' Update 2026-12-28: the shop is open again, so the password-locked wording above no longer applies. /products.json returns 200 with 399 products (CAD); 133 are single polishes, the rest eyeshadow, sets and tools. robots.txt does not disallow products.json. The terms cover orders, returns and shipping: no automated-access clause. Still disabled and pending: no store OK is recorded. The owner records it, or that none is needed, in the admin Sources tab.'
         )
WHERE name = 'ClionadhShopify'
  AND NOT enabled;

COMMIT;


-- Down Migration
-- Takes back what Up added, only on the row it changed and only while it is still off. The notes
-- keep the update (history is not rewritten).

BEGIN;

UPDATE data_source
SET terms_url = NULL,
    metadata = metadata - 'reopenedByMigration' - 'currency' - 'pendingApproval' - 'verification'
WHERE name = 'ClionadhShopify'
  AND NOT enabled
  AND metadata->>'reopenedByMigration' = '20261228220200000';

COMMIT;
