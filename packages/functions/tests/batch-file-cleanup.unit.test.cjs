const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { runBatchFileCleanupBatch } = require("../dist/lib/batch-file-cleanup");
const { cleanupBatchFiles, parseBatchFileCleanupBody } = require("../dist/functions/batch-files-admin");
const { listBatchInputFiles, deleteBatchFile } = require("../dist/lib/azure-openai-batch");

const DAY = 86_400;
const NOW = 1_800_000_000;

function file(id, ageDays, overrides = {}) {
  return {
    id,
    filename: `hex-detection-${id}.jsonl`,
    purpose: "batch",
    createdAt: NOW - ageDays * DAY,
    expiresAt: null,
    bytes: 10,
    ...overrides,
  };
}

function deps(files, onDelete = () => {}, inUse = []) {
  const deleted = [];
  return {
    deleted,
    now: () => NOW * 1000,
    listFiles: async () => files,
    fileIdsInUse: async () => new Set(inUse),
    deleteFile: async (id) => {
      onDelete(id);
      deleted.push(id);
    },
  };
}

describe("lib/batch-file-cleanup", () => {
  it("a dry run lists count and age and deletes nothing", async () => {
    const d = deps([file("a", 40), file("b", 5)]);
    const report = await runBatchFileCleanupBatch(d, { afterCreatedAt: 0, limit: 50, dryRun: true });
    assert.deepEqual(d.deleted, []);
    assert.equal(report.dryRun, true);
    assert.equal(report.scanned, 2);
    assert.equal(report.deleted, 2);
    assert.deepEqual(report.byAge, { "over 30 days": 1, "3 to 7 days": 1 });
    assert.deepEqual(report.files.map((f) => [f.id, f.ageDays]), [["a", 40], ["b", 5]]);
    assert.equal(report.nextAfterCreatedAt, null);
  });

  it("keeps files that expire by themselves, files this app did not name, and files a batch may still read", async () => {
    const d = deps([
      file("old", 10),
      file("expiring", 10, { expiresAt: NOW + DAY }),
      file("theirs", 10, { filename: "training.jsonl" }),
      file("wrong-purpose", 10, { purpose: "fine-tune" }),
      file("recent", 2.9),
      file("just-old-enough", 3.1),
      file("in-use", 20),
    ], () => {}, ["in-use"]);
    const report = await runBatchFileCleanupBatch(d, { afterCreatedAt: 0, limit: 50, dryRun: false });
    assert.deepEqual(d.deleted.sort(), ["just-old-enough", "old"]);
    assert.equal(report.scanned, 7);
    assert.equal(report.deleted, 2);
    assert.equal(report.keptInUse, 1);
    assert.equal(report.keptExpiring, 1);
    assert.equal(report.keptNotOurs, 2);
    assert.equal(report.keptRecent, 1);
  });

  it("goes oldest first and never splits files created in the same second over two batches", async () => {
    const files = [file("c", 5), file("a", 9), file("b1", 7), file("b2", 7), file("b3", 7)];
    const first = deps(files);
    const one = await runBatchFileCleanupBatch(first, { afterCreatedAt: 0, limit: 2, dryRun: false });
    assert.deepEqual(first.deleted.sort(), ["a", "b1", "b2", "b3"]);
    assert.equal(one.nextAfterCreatedAt, NOW - 7 * DAY);

    const second = deps(files);
    const two = await runBatchFileCleanupBatch(second, { afterCreatedAt: one.nextAfterCreatedAt, limit: 2, dryRun: false });
    assert.deepEqual(second.deleted, ["c"]);
    assert.equal(two.nextAfterCreatedAt, null);
  });

  it("reports a file that could not be deleted and carries on", async () => {
    const d = deps([file("a", 9), file("b", 8)], (id) => {
      if (id === "a") throw new Error("HTTP 429");
    });
    const report = await runBatchFileCleanupBatch(d, { afterCreatedAt: 0, limit: 50, dryRun: false });
    assert.deepEqual(d.deleted, ["b"]);
    assert.equal(report.deleted, 1);
    assert.equal(report.failed, 1);
    assert.deepEqual(report.failures, [{ id: "a", error: "HTTP 429" }]);
    assert.deepEqual(report.files.map((f) => f.id), ["b"]);
  });
});

describe("batch-files-admin body", () => {
  it("is a dry run by default", () => {
    assert.deepEqual(parseBatchFileCleanupBody({}), { afterCreatedAt: 0, limit: 50, dryRun: true });
  });
  it("rejects anything but whole numbers in range and a boolean dryRun", () => {
    for (const body of [{ limit: 0 }, { limit: 101 }, { limit: "5" }, { afterCreatedAt: -1 }, { afterCreatedAt: 1.5 }, { dryRun: "false" }]) {
      assert.equal(typeof parseBatchFileCleanupBody(body), "string", JSON.stringify(body));
    }
  });
});

describe("lib/azure-openai-batch files", () => {
  const ENV = { AZURE_OPENAI_ENDPOINT: "https://direct.openai.azure.com/", AZURE_OPENAI_KEY: "k", AZURE_OPENAI_DEPLOYMENT_HEX: "d" };
  let saved;
  let savedFetch;
  beforeEach(() => {
    saved = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
    Object.assign(process.env, ENV);
    savedFetch = global.fetch;
  });
  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    global.fetch = savedFetch;
  });
  const reply = (status, body) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

  it("lists batch input files oldest first", async () => {
    let requested;
    global.fetch = async (url) => {
      requested = new URL(url);
      return reply(200, {
        data: [
          { id: "file-1", filename: "hex-detection-1.jsonl", purpose: "batch", created_at: 100, bytes: 7 },
          { id: "file-2", filename: "x", purpose: "batch", created_at: 200, expires_at: 300 },
          { filename: "no id" },
        ],
      });
    };
    assert.deepEqual(await listBatchInputFiles(), [
      { id: "file-1", filename: "hex-detection-1.jsonl", purpose: "batch", createdAt: 100, expiresAt: null, bytes: 7 },
      { id: "file-2", filename: "x", purpose: "batch", createdAt: 200, expiresAt: 300, bytes: null },
    ]);
    assert.equal(requested.pathname, "/openai/files");
    assert.equal(requested.searchParams.get("purpose"), "batch");
    assert.equal(requested.searchParams.get("order"), "asc");
  });

  it("deletes by id, and a file that is already gone counts as deleted", async () => {
    const calls = [];
    let status = 200;
    global.fetch = async (url, init) => {
      calls.push([init.method, new URL(url).pathname]);
      return reply(status, status === 500 ? { error: { code: "boom", message: "no" } } : {});
    };
    await deleteBatchFile("file-1");
    status = 404;
    await deleteBatchFile("file-1");
    status = 500;
    await assert.rejects(deleteBatchFile("file-1"), /boom: no/);
    assert.deepEqual(calls[0], ["DELETE", "/openai/files/file-1"]);
  });

  describe("cleanupBatchFiles", () => {
    const db = require("../dist/lib/db");
    const context = { log() {}, error() {}, warn() {} };
    const call = (body) => cleanupBatchFiles({ text: async () => (body === undefined ? "" : body) }, context);
    let savedQuery;
    let deletes;
    beforeEach(() => {
      savedQuery = db.query;
      deletes = [];
      const pending = { batchId: "b1", status: "in_progress", overwriteDetectedHex: false, inputFileId: "file-busy" };
      const applied = { batchId: "b2", status: "completed", overwriteDetectedHex: false, inputFileId: "file-done" };
      db.query = async (sql) => {
        assert.match(sql, /status = 'running'/);
        return { rows: [{ metrics: { aiBatches: [pending, applied] } }, { metrics: null }] };
      };
      global.fetch = async (url, init) => {
        if (init.method === "DELETE") {
          deletes.push(new URL(url).pathname.split("/").pop());
          return reply(200, {});
        }
        const row = (id) => ({ id, filename: "hex-detection-1.jsonl", purpose: "batch", created_at: 1000 });
        return reply(200, { data: [row("file-busy"), row("file-done")] });
      };
    });
    afterEach(() => {
      db.query = savedQuery;
    });

    it("an empty body is a dry run", async () => {
      const response = await call();
      assert.equal(response.status, 200, JSON.stringify(response.jsonBody));
      assert.deepEqual([response.jsonBody.dryRun, response.jsonBody.deleted, response.jsonBody.keptInUse], [true, 1, 1]);
      assert.deepEqual(deletes, []);
    });

    it("never deletes the file of a batch a running job still waits for", async () => {
      assert.equal((await call('{"dryRun":false}')).jsonBody.deleted, 1);
      assert.deepEqual(deletes, ["file-done"]);
    });

    it("answers 400 for bad input and 503 without Azure OpenAI", async () => {
      assert.equal((await call("{")).status, 400);
      assert.equal((await call('{"limit":0}')).status, 400);
      delete process.env.AZURE_OPENAI_ENDPOINT;
      assert.equal((await call()).status, 503);
    });
  });
});
