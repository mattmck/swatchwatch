-- Up Migration

-- 20261231084001000_manicure-client-request-id.sql
-- Logging a mani twice by accident (#990): a double tap, or a retry after the answer was lost, sent
-- the same create request again and left two manis and two wears. The client now makes one id per
-- mani it wants to log and sends it with every attempt; the unique index lets the first attempt in
-- and the API answers any later one with that same mani.
-- NULL for manis logged before this, and by clients that send no id: those are never matched.
-- See docs/schema.sql → manicure.
--
-- Re-stamped for the join with `dev` (#1190): this file was 20261227052801523_manicure-client-request-id.sql on the
-- `dev-future` line. `dev` gained later migrations meanwhile, and a migration cannot run before one a
-- database already ran. The statements are the same.

BEGIN;

ALTER TABLE manicure ADD COLUMN IF NOT EXISTS client_request_id UUID;

CREATE UNIQUE INDEX IF NOT EXISTS uq_manicure_user_client_request
  ON manicure(user_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

COMMIT;

-- Down Migration

BEGIN;

DROP INDEX IF EXISTS uq_manicure_user_client_request;
ALTER TABLE manicure DROP COLUMN IF EXISTS client_request_id;

COMMIT;
