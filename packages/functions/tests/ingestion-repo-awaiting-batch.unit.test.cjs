const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

// ---------------------------------------------------------------------------
// Mock ../lib/db so the repo runs against canned rows shaped like node-postgres output
// ---------------------------------------------------------------------------

let rows = [];
let lastSql = "";
const dbPath = path.resolve(__dirname, "../dist/lib/db.js");
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    query: async (sql) => {
      lastSql = sql;
      return { rows };
    },
    transaction: async (cb) => cb({ query: async () => ({ rows: [] }) }),
  },
};

const { listIngestionJobsAwaitingAiBatch } = require("../dist/lib/ingestion-repo");

describe("listIngestionJobsAwaitingAiBatch", () => {
  it("returns numeric ids even though node-postgres returns BIGINT columns as strings", async () => {
    rows = [
      {
        jobId: "147",
        source: "RogueLacquerShopify",
        dataSourceId: "31",
        metrics: null,
        startedAt: "2026-10-15 00:39:58+00",
      },
    ];

    const [job] = await listIngestionJobsAwaitingAiBatch(10);

    // The poller compares this against a numeric queue payload (resumeMessage.jobId).
    assert.equal(job.jobId, 147);
    assert.equal(job.dataSourceId, 31);
    assert.deepEqual(job.metrics, {});
  });

  it("takes every awaiting_ai job, least recently polled first (#630)", async () => {
    rows = [];
    await listIngestionJobsAwaitingAiBatch(10);
    // A job whose row lost `aiBatch` must still reach the poller, and a full page of waiting jobs
    // must not keep the later ones from being polled.
    assert.doesNotMatch(lastSql, /aiBatch/);
    assert.match(lastSql, /ORDER BY j\.metrics_json -> 'pipeline' ->> 'updatedAt' ASC NULLS FIRST/);
  });
});
