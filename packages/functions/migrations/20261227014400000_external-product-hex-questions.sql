-- Up Migration

-- external-product-hex-questions
-- What the vision model was asked about a product's picture, so ingestion does not pay for it twice.
-- * hex_unread_key: the picture and prompt version the model answered without a color. Not asked again
--   until either changes.
-- * hex_asked_key / hex_asked_at: the picture in a batch that has not come back. A worker that is
--   restarted after it submitted a batch reads its records again and would submit them again.
-- Empty for every existing row: each unreadable picture is paid for once more, then never again.
-- Code from before this migration ignores the columns. See src/lib/hex-questions.ts.

BEGIN;

ALTER TABLE external_product
  ADD COLUMN IF NOT EXISTS hex_unread_key TEXT,
  ADD COLUMN IF NOT EXISTS hex_asked_key TEXT,
  ADD COLUMN IF NOT EXISTS hex_asked_at TIMESTAMPTZ;

COMMIT;

-- Down Migration

BEGIN;

ALTER TABLE external_product
  DROP COLUMN IF EXISTS hex_unread_key,
  DROP COLUMN IF EXISTS hex_asked_key,
  DROP COLUMN IF EXISTS hex_asked_at;

COMMIT;
