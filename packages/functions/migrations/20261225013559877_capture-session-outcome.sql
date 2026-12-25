-- Up Migration

-- 20261225013559877_capture-session-outcome.sql
-- How a Rapid Add capture session ended (#606, src/lib/capture-session.ts).
--
-- capture_session.status says what the resolver made of the photos. The guided flow adds a polish
-- without finalize, so a session stayed 'processing' for good and nothing recorded whether the scan
-- led anywhere. outcome records that, and ended_at when:
--   added | wishlisted  written by the route that saves the polish
--   dismissed           the user scanned the next bottle or left the verdict
--   abandoned           no activity for 24 hours (hourly capture-frame-sweep timer)
-- NULL = still open. Existing rows are left open here: the timer, or
-- POST /api/capture-admin/sessions/backfill, closes them with the same rule.
-- See docs/schema.sql → "Live Capture Onboarding (Rapid Add)".

BEGIN;

ALTER TABLE capture_session
  ADD COLUMN IF NOT EXISTS outcome TEXT,
  ADD COLUMN IF NOT EXISTS ended_at TIMESTAMPTZ;

ALTER TABLE capture_session DROP CONSTRAINT IF EXISTS chk_capture_session_outcome;
ALTER TABLE capture_session ADD CONSTRAINT chk_capture_session_outcome CHECK (
  (outcome IS NULL AND ended_at IS NULL)
  OR (outcome IS NOT NULL AND outcome IN ('abandoned', 'dismissed', 'wishlisted', 'added') AND ended_at IS NOT NULL)
) NOT VALID;

COMMIT;

-- After COMMIT, so neither scan of the table runs under the ACCESS EXCLUSIVE lock of ADD COLUMN.
ALTER TABLE capture_session VALIDATE CONSTRAINT chk_capture_session_outcome;

-- The timer's scan: open sessions only, in id order. Not CONCURRENTLY: node-pg-migrate sends the
-- file as one multi-statement query, where that is refused; the table is small.
CREATE INDEX IF NOT EXISTS idx_capture_session_open
  ON capture_session(capture_session_id) WHERE outcome IS NULL;

-- Down Migration

BEGIN;

DROP INDEX IF EXISTS idx_capture_session_open;
ALTER TABLE capture_session DROP CONSTRAINT IF EXISTS chk_capture_session_outcome;
ALTER TABLE capture_session
  DROP COLUMN IF EXISTS ended_at,
  DROP COLUMN IF EXISTS outcome;

COMMIT;
