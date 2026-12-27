-- Up Migration

-- 20261227063434526_trending-looks-feature.sql
-- The switch of "Trending now" in Looks (#999): one more row in feature_flag (#969), on like the
-- others. The name is in USER_FEATURE_NAMES (packages/shared/src/types/feature-flags.ts). A row that
-- already exists is kept as it is.

BEGIN;

INSERT INTO feature_flag (name, enabled)
VALUES ('trendingLooks', true)
ON CONFLICT (name) DO NOTHING;

COMMIT;

-- Down Migration

BEGIN;

DELETE FROM feature_flag WHERE name = 'trendingLooks';

COMMIT;
