-- Up Migration

-- external-product-hex-asked-job
-- The job whose batch a picture is in (external_product.hex_asked_key). When that job has ended, whether it
-- failed, was cancelled or left requests unanswered, nobody will apply the batch and the picture may be asked
-- about again. No foreign key: deleting an old job must not scan the products, and a missing job reads as
-- ended. See src/lib/hex-questions.ts.

BEGIN;

ALTER TABLE external_product ADD COLUMN IF NOT EXISTS hex_asked_job_id BIGINT;

COMMIT;

-- Down Migration

BEGIN;

ALTER TABLE external_product DROP COLUMN IF EXISTS hex_asked_job_id;

COMMIT;
