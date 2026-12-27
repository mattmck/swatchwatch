import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ACTIVE_JOB_POLL_MS,
  IDLE_JOB_POLL_MS,
  ingestionRunConfirmation,
  JOB_RUNS_PAGE_SIZE,
  jobPollDelayMs,
  jobProblemSummary,
  jobRunsPageCount,
  newActiveJobIds,
} from "./admin-jobs";

describe("jobProblemSummary", () => {
  it("is null for a clean run", () => {
    assert.equal(jobProblemSummary(undefined), null);
    assert.equal(jobProblemSummary({ imageUploadFailures: 0, hexDetectionFailures: 0 }), null);
  });

  it("names every kind of failure the run counted", () => {
    assert.equal(
      jobProblemSummary({
        imageUploadFailures: 1,
        hexDetectionFailures: 3,
        aiBatchApplyTotals: { failedRequests: 40 },
      }),
      "1 image upload failed, 3 hex detections failed, 40 pictures in AI batches failed"
    );
  });
});

describe("ingestionRunConfirmation", () => {
  it("asks before a bulk run, saying how many sources and whether it calls AI", () => {
    const message = ingestionRunConfirmation({ sources: 12, bulk: true, detectHex: true, overwriteHex: false });
    assert.match(message ?? "", /full catalog of 12 sources/);
    assert.match(message ?? "", /AI hex detection \(billed per image\)/);
  });

  it("warns when the run replaces hexes already detected", () => {
    const message = ingestionRunConfirmation({ sources: 1, bulk: false, detectHex: true, overwriteHex: true });
    assert.match(message ?? "", /replaces detected colors/);
  });

  it("does not ask before a single bounded run", () => {
    assert.equal(ingestionRunConfirmation({ sources: 1, bulk: false, detectHex: true, overwriteHex: false }), null);
  });

  it("does not warn about overwriting when detection is off", () => {
    assert.equal(ingestionRunConfirmation({ sources: 1, bulk: false, detectHex: false, overwriteHex: true }), null);
  });
});

describe("jobPollDelayMs", () => {
  it("polls quickly only while a job is queued or running", () => {
    assert.equal(jobPollDelayMs([{ status: "succeeded" }, { status: "queued" }]), ACTIVE_JOB_POLL_MS);
    assert.equal(jobPollDelayMs([{ status: "running" }]), ACTIVE_JOB_POLL_MS);
    assert.equal(jobPollDelayMs([{ status: "failed" }]), IDLE_JOB_POLL_MS);
    assert.equal(jobPollDelayMs([]), IDLE_JOB_POLL_MS);
  });
});

describe("newActiveJobIds", () => {
  it("returns active jobs not opened before, so a closed row stays closed", () => {
    const seen = new Set(["1"]);
    assert.deepEqual(
      newActiveJobIds(
        [
          { jobId: "1", status: "running" },
          { jobId: "2", status: "queued" },
          { jobId: "3", status: "failed" },
        ],
        seen
      ),
      ["2"]
    );
  });
});

describe("jobRunsPageCount", () => {
  it("is at least one page", () => {
    assert.equal(jobRunsPageCount(0), 1);
    assert.equal(jobRunsPageCount(JOB_RUNS_PAGE_SIZE), 1);
    assert.equal(jobRunsPageCount(JOB_RUNS_PAGE_SIZE + 1), 2);
  });
});
