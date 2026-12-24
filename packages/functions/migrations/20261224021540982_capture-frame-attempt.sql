-- Up Migration

-- 20261224021540982_capture-frame-attempt.sql
-- Ledger for the per-user cap on Rapid Add capture frames (#568, CAPTURE_FRAMES_PER_HOUR,
-- src/lib/capture-rate-limit.ts).
--
-- A frame sent to POST /api/capture/{captureId}/frame can cost a paid Azure OpenAI vision call.
-- The cap reserves a slot here before that call, so it cannot be counted from capture_frame:
--   * a capture_frame row is written only after the model call, so requests sent together would
--     all pass a count of those rows;
--   * a frame whose insert fails after the model call leaves no row;
--   * capture_frame rows cascade away when the image_asset they reference is deleted (a frame may
--     reference a mani or nail photo of the caller's through imageId), which would reset the count.
--
-- One row per accepted frame attempt of a non-admin user. Rows only matter for an hour; each
-- reservation deletes the same user's older rows, so the table stays at about
-- CAPTURE_FRAMES_PER_HOUR rows per recently active user. Nothing references it and no route
-- deletes from it; it holds a user id and a time, nothing about the photo.
-- See docs/schema.sql → "Live Capture Onboarding (Rapid Add)".

BEGIN;

CREATE TABLE IF NOT EXISTS capture_frame_attempt (
  capture_frame_attempt_id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_capture_frame_attempt_user_created
  ON capture_frame_attempt(user_id, created_at DESC);

COMMIT;

-- Down Migration

BEGIN;

DROP INDEX IF EXISTS idx_capture_frame_attempt_user_created;
DROP TABLE IF EXISTS capture_frame_attempt;

COMMIT;
