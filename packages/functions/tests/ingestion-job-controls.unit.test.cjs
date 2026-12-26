const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

// The admin's job controls (#668): a finished job's status is never rewritten, a purge does not
// leave jobs queued, and a job whose message cannot be sent is failed, not left queued.

const mockModules = {};
function registerMock(id, exports) {
  mockModules[id] = exports;
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  for (const key of Object.keys(mockModules)) {
    if (request === key || request.endsWith(key)) return key;
  }
  return originalResolve.call(this, request, parent, ...rest);
};

const routes = {};
registerMock("@azure/functions", {
  app: {
    http: (name, opts) => {
      routes[name] = opts;
    },
    storageQueue: () => {},
    timer: () => {},
  },
  output: { storageQueue: (opts) => opts },
});

let sent = [];
let failSendFor = () => false;
registerMock("@azure/storage-queue", {
  QueueServiceClient: {
    fromConnectionString: () => ({
      getQueueClient: () => ({
        createIfNotExists: async () => {},
        sendMessage: async (body) => {
          const message = JSON.parse(Buffer.from(body, "base64").toString("utf8"));
          if (failSendFor(message)) throw new Error("queue unavailable");
          sent.push(message);
        },
      }),
    }),
  },
});

let events = [];
registerMock("telemetry", {
  trackEvent: (name, properties) => events.push({ name, properties }),
  trackMetric: () => {},
  trackException: () => {},
});

// The real repo functions run against this fake database.
let dbCalls = [];
let dbRespond = () => ({ rows: [], rowCount: 0 });
const fakeQuery = async (sql, params) => {
  dbCalls.push({ sql, params });
  return dbRespond(sql, params);
};
registerMock("lib/db", {
  query: fakeQuery,
  transaction: async (fn) => fn({ query: fakeQuery }),
  getPool: () => ({}),
  closePool: async () => {},
});
// ingestion-repo imports its database module as "./db".
registerMock("./db", require.cache["lib/db"].exports);

const repo = require("../dist/lib/ingestion-repo");

let jobs = new Map();
let nextJobId = 1;
let cancelWrites = true;
let cancelledByPurge = [];
let markedFailed = [];
const record = (jobId) => {
  const job = jobs.get(jobId);
  return job ? { jobId: String(jobId), source: job.source, status: job.status, metrics: {} } : null;
};
const sourceIds = { HoloTacoShopify: 3, MooncatShopify: 4 };
const sourceNames = Object.fromEntries(Object.entries(sourceIds).map(([name, id]) => [id, name]));
function insertJob(dataSourceId) {
  const jobId = nextJobId++;
  jobs.set(jobId, { source: sourceNames[dataSourceId], status: "queued" });
  return { jobId, startedAt: "2026-12-25T00:00:00Z" };
}

registerMock("lib/ingestion-repo", {
  ...repo,
  getIngestionJobById: async (jobId) => record(jobId),
  cancelIngestionJob: async () => cancelWrites,
  cancelIngestionJobsWaitingForMessage: async () => cancelledByPurge,
  ensureDataSourceByName: async (name) => ({
    dataSourceId: sourceIds[name],
    name,
    baseUrl: "https://shop.example",
    enabled: true,
    metadata: {},
  }),
  createIngestionJob: async (dataSourceId) => insertJob(dataSourceId),
  admitIngestionJob: async (dataSourceId) => ({ admitted: true, job: insertJob(dataSourceId) }),
  markIngestionJobFailed: async (jobId) => {
    markedFailed.push(jobId);
    jobs.get(jobId).status = "failed";
    return true;
  },
});

registerMock("lib/auth", { withAdmin: (handler) => (request, context) => handler(request, context, 99) });
registerMock("lib/http", { withCors: (handler) => handler });
let purgeResult = { success: true, queueName: "ingestion-jobs", timestamp: "t" };
registerMock("lib/queue-management", {
  getQueueStats: async () => ({}),
  purgeQueue: async () => purgeResult,
});

process.env.AzureWebJobsStorage = "UseDevelopmentStorage=true";
require("../dist/functions/ingestion");

const context = { log: () => {}, warn: () => {}, error: () => {}, invocationId: "inv", extraOutputs: { set: () => {} } };
const call = (route, { method, params = {}, body } = {}) =>
  routes[route].handler(
    { method, params, url: "http://localhost/api/x", query: new URLSearchParams(), json: async () => body },
    context
  );

beforeEach(() => {
  jobs = new Map();
  nextJobId = 1;
  sent = [];
  events = [];
  dbCalls = [];
  markedFailed = [];
  cancelledByPurge = [];
  cancelWrites = true;
  failSendFor = () => false;
  dbRespond = () => ({ rows: [], rowCount: 0 });
  purgeResult = { success: true, queueName: "ingestion-jobs", timestamp: "t" };
});

describe("finishing a job", () => {
  const unfinished = /status IN \('queued', 'running'\)/;

  it("does not overwrite a job that already ended (cancelled while it ran)", async () => {
    const succeeded = await repo.markIngestionJobSucceeded(5, {});
    const failed = await repo.markIngestionJobFailed(5, "boom", {});

    assert.equal(succeeded, false);
    assert.equal(failed, false);
    assert.match(dbCalls[0].sql, unfinished);
    assert.match(dbCalls[1].sql, unfinished);
    assert.deepEqual(events, [], "no alert for a job that was already cancelled");
  });

  it("reports the write, and emits ingestion.job_failed, when the job was still open", async () => {
    dbRespond = () => ({ rows: [], rowCount: 1 });

    assert.equal(await repo.markIngestionJobSucceeded(5, {}), true);
    assert.equal(await repo.markIngestionJobFailed(5, "boom", {}), true);
    assert.deepEqual(events.map((e) => e.name), ["ingestion.job_failed"]);
  });

  it("emits no store_closed event for a job that already ended", async () => {
    await repo.markIngestionJobStoreClosed(5, { source: "s", reason: "r", httpStatus: null, detail: null }, {});
    assert.deepEqual(events, []);
  });
});

describe("cancelIngestionJobsWaitingForMessage", () => {
  it("cancels queued jobs and jobs waiting on a continuation message, returning their ids", async () => {
    dbRespond = () => ({ rows: [{ jobId: 7 }, { jobId: 9 }], rowCount: 2 });

    const ids = await repo.cancelIngestionJobsWaitingForMessage("Queue purged");

    assert.deepEqual(ids, [7, 9]);
    assert.match(dbCalls[0].sql, /SET status = 'cancelled'/);
    assert.match(dbCalls[0].sql, /status = 'queued'/);
    assert.match(dbCalls[0].sql, /status = 'running'/);
    assert.deepEqual(dbCalls[0].params, ["Queue purged", "continuation_queued"]);
  });
});

describe("DELETE ingestion/queue/messages", () => {
  it("cancels the jobs whose messages it removed and records who purged", async () => {
    cancelledByPurge = [7, 9];

    const response = await call("ingestion-queue-messages", { method: "DELETE" });

    assert.equal(response.status, 200);
    assert.equal(response.jsonBody.cancelledJobs, 2);
    assert.deepEqual(events, [
      { name: "ingestion.queue_purged", properties: { adminUserId: 99, cancelledJobs: 2, jobIds: "7,9" } },
    ]);
  });

  it("cancels nothing when the purge failed", async () => {
    purgeResult = { success: false, queueName: "ingestion-jobs", timestamp: "t", error: "nope" };
    cancelledByPurge = [7];

    const response = await call("ingestion-queue-messages", { method: "DELETE" });

    assert.equal(response.status, 500);
    assert.deepEqual(events, []);
  });
});

describe("DELETE ingestion/jobs/{id}/cancel", () => {
  it("records who cancelled", async () => {
    jobs.set(4, { source: "HoloTacoShopify", status: "running" });

    const response = await call("ingestion-job-cancel", { method: "DELETE", params: { id: "4" }, body: { reason: "stop" } });

    assert.equal(response.status, 200);
    assert.deepEqual(events, [{ name: "ingestion.job_cancelled", properties: { jobId: 4, adminUserId: 99 } }]);
  });

  it("answers 409 when the job finished before the cancel landed", async () => {
    jobs.set(4, { source: "HoloTacoShopify", status: "running" });
    cancelWrites = false;

    const loose = await call("ingestion-job-cancel", { method: "DELETE", params: { id: "4abc" }, body: {} });
    assert.equal(loose.status, 400, "a loose id cancels nothing");
    const response = await call("ingestion-job-cancel", { method: "DELETE", params: { id: "4" }, body: {} });

    assert.equal(response.status, 409);
    assert.deepEqual(events, []);
  });
});

describe("queueing a job", () => {
  it("sends the message before answering", async () => {
    const response = await call("ingestion-jobs", { method: "POST", body: { source: "HoloTacoShopify" } });

    assert.equal(response.status, 202);
    assert.deepEqual(sent.map((m) => m.jobId), [1]);
  });

  it("fails the job when the message cannot be sent", async () => {
    failSendFor = () => true;

    const response = await call("ingestion-jobs", { method: "POST", body: { source: "HoloTacoShopify" } });

    assert.equal(response.status, 500);
    assert.deepEqual(markedFailed, [1]);
  });

  it("bulk: fails only the job whose message was not sent, and names its source", async () => {
    failSendFor = (message) => message.request.source === "MooncatShopify";

    const response = await call("ingestion-bulk", {
      method: "POST",
      body: { sources: ["HoloTacoShopify", "MooncatShopify"] },
    });

    assert.equal(response.status, 202);
    assert.equal(response.jsonBody.enqueued, 1);
    assert.deepEqual(response.jsonBody.failed, ["MooncatShopify"]);
    assert.deepEqual(markedFailed, [2]);
    assert.deepEqual(response.jsonBody.jobs.map((job) => job.status), ["queued", "failed"]);
  });

  it("bulk: answers 500 when no message could be sent", async () => {
    failSendFor = () => true;

    const response = await call("ingestion-bulk", {
      method: "POST",
      body: { sources: ["HoloTacoShopify", "MooncatShopify"] },
    });

    assert.equal(response.status, 500);
    assert.deepEqual(markedFailed, [1, 2]);
  });
});
