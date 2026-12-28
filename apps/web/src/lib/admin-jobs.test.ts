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
  nextJobRunSort,
  sortJobRuns,
} from "./admin-jobs";

describe("sortJobRuns", () => {
  const run = (id: number, o: Partial<{ jobType: string; startedAt: string; completedAt: string; recordsProcessed: number; name: string; status: string }> = {}) => ({
    ingestionJobId: id, jobType: "bulk", startedAt: "2026-12-01T00:00:00Z", name: `S${id}`, status: "succeeded", ...o,
  });
  const shown = { source: (j: { name: string }) => j.name, status: (j: { status: string }) => j.status };
  const ids = (jobs: Array<{ ingestionJobId: number }>) => jobs.map((j) => j.ingestionJobId);

  it("keeps the API order without a sort", () => {
    assert.deepEqual(ids(sortJobRuns([run(3), run(1), run(2)], null, shown)), [3, 1, 2]);
  });

  it("sorts by the shown source name and status, newer run first on ties", () => {
    const jobs = [run(1, { name: "orly" }), run(2, { name: "Essie" }), run(3, { name: "Orly", status: "Store closed" })];
    assert.deepEqual(ids(sortJobRuns(jobs, { key: "source", dir: "asc" }, shown)), [2, 3, 1]);
    assert.deepEqual(ids(sortJobRuns(jobs, { key: "status", dir: "asc" }, shown)), [3, 2, 1]);
  });

  it("puts unfinished and uncounted runs last in both directions", () => {
    const jobs = [run(1), run(2, { completedAt: "2026-12-02T00:00:00Z", recordsProcessed: 5 }), run(3, { completedAt: "2026-12-03T00:00:00Z", recordsProcessed: 9 })];
    assert.deepEqual(ids(sortJobRuns(jobs, { key: "completed", dir: "desc" }, shown)), [3, 2, 1]);
    assert.deepEqual(ids(sortJobRuns(jobs, { key: "completed", dir: "asc" }, shown)), [2, 3, 1]);
    assert.deepEqual(ids(sortJobRuns(jobs, { key: "records", dir: "desc" }, shown)), [3, 2, 1]);
  });

  it("starts dates and counts descending, text ascending, and reverses on a second click", () => {
    assert.deepEqual(nextJobRunSort(null, "started"), { key: "started", dir: "desc" });
    assert.deepEqual(nextJobRunSort(null, "source"), { key: "source", dir: "asc" });
    assert.deepEqual(nextJobRunSort({ key: "source", dir: "asc" }, "source"), { key: "source", dir: "desc" });
  });
});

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
