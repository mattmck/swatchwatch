-- Up Migration

-- 20261231084014000_features-off.sql
-- Every feature of feature_flag is off after this (#1190, docs/dev-future-join-plan.md step 3).
--
-- The seeds before it create most rows on (looks, trendingLooks, photoMatch, gapMap, maniLog, stats,
-- manualAdd) and three off (inventoryMode, multiColor, storagePlaces). A committed seed cannot be changed,
-- and a database that runs the chain must not show a feature the day the app that knows it is deployed:
-- production is the invited beta. So the chain ends with every row off, in every environment, and an
-- admin switches a feature on at /admin?tab=features when it is wanted. The audience of a row is kept.
--
-- It must stay the last migration that touches feature_flag.enabled. A feature added later gets its own
-- row, off (as 20261231084013000_storage-places-feature).
-- Tests that need a feature switch it on themselves: `npm run e2e:features --workspace=swatchwatch-functions`.

BEGIN;

UPDATE feature_flag
SET enabled = false, updated_at = now()
WHERE enabled;

COMMIT;

-- Down Migration

-- Nothing to put back: which rows were on is not kept. The seeds' state is
-- `npm run e2e:features --workspace=swatchwatch-functions`; otherwise the Features tab.
