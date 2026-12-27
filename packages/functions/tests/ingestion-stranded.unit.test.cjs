/**
 * Stranded ingestion jobs (#630): the rule on the two rows found on dev (jobs 325 and 46), on
 * healthy long jobs and on jobs waiting for AI batches; the re-check in the writes; the recovery
 * cap; the timer's flag; the admin endpoint's access control. `db` below is a one-table fake that
 * honours the statements' WHERE clauses.
 */
const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const Module = require("node:module");
const path = require("node:path");

const routes = {};
const timers = {};
const enqueued = [];
const events = [];
let enqueueError = null;
let jobs = new Map();
let role = "user";
const NOW = new Date("2026-12-25T10:00:00.000Z");

const clone = (value) => JSON.parse(JSON.stringify(value));
const fingerprint = (metrics) => crypto.createHash("md5").update(JSON.stringify(metrics ?? "")).digest("hex");

async function query(sql, params) {
  if (/^SELECT j\.ingestion_job_id::text/.test(sql)) {
    const [minutes, afterId, limit] = params;
    const rows = [...jobs.values()]
      .filter((j) => j.status === "running" && j.id > afterId && NOW - new Date(j.startedAt) > minutes * 60_000)
      .sort((a, b) => a.id - b.id)
      .slice(0, limit)
      .map((j) => ({
        jobId: String(j.id), source: j.source, startedAt: new Date(j.startedAt), scannedAt: NOW,
        metrics: clone(j.metrics), fingerprint: fingerprint(j.metrics),
      }));
    return { rows, rowCount: rows.length };
  }
  if (/^\s*UPDATE ingestion_job j/.test(sql)) {
    assert.match(sql, /j\.status = 'running'\s+AND md5\(coalesce\(j\.metrics_json::text, ''\)\) = \$2/);
    const job = jobs.get(params[0]);
    if (!job || job.status !== "running" || fingerprint(job.metrics) !== params[1]) return { rows: [], rowCount: 0 };
    const failing = /SET status = 'failed'/.test(sql);
    if (failing) {
      job.status = "failed";
      job.error = params[2];
    }
    job.metrics = clone(params[failing ? 3 : 2]);
    return { rows: [{ fingerprint: fingerprint(job.metrics) }], rowCount: 1 };
  }
  if (/FROM app_user/i.test(sql)) return { rows: [{ user_id: 1, role, email: null, external_id: "x" }], rowCount: 1 };
  return { rows: [], rowCount: 0 };
}

function mockDist(relativePath, exports) {
  const id = path.resolve(__dirname, "../dist", relativePath);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
mockDist("lib/db.js", { query, transaction: async (cb) => cb({ query }), getPool: () => ({}), closePool: async () => {} });
mockDist("lib/telemetry.js", {
  trackEvent: (name, properties) => events.push({ name, properties }),
  trackMetric: () => {},
  trackException: () => {},
});

const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "@azure/functions") {
    return {
      app: {
        http: (name, options) => { routes[name] = options; },
        timer: (name, options) => { timers[name] = options; },
        storageQueue: () => {},
      },
      output: { storageQueue: (options) => options },
    };
  }
  if (request === "jose") {
    return { createRemoteJWKSet: () => () => {}, jwtVerify: async () => { throw new Error("invalid JWT"); } };
  }
  if (request === "@azure/storage-queue") {
    return {
      QueueServiceClient: {
        fromConnectionString: () => ({
          getQueueClient: () => ({
            createIfNotExists: async () => {},
            sendMessage: async (body) => {
              if (enqueueError) throw enqueueError;
              enqueued.push(JSON.parse(Buffer.from(body, "base64").toString("utf8")));
            },
          }),
        }),
      },
    };
  }
  return originalLoad.call(this, request, ...rest);
};
process.env.AzureWebJobsStorage = "UseDevelopmentStorage=true";
process.env.AUTH_DEV_BYPASS = "true";

const stranded = require("../dist/lib/ingestion-stranded");
const { runStrandedSweep, strandedJobsDeps } = require("../dist/functions/ingestion-stranded-sweep");
require("../dist/functions/ingestion-jobs-admin");
const { parseNormalizedRequest } = require("../dist/lib/ingestion-job-request");
const { readResumeMessageFromMetrics } = require("../dist/lib/ingestion-continuation");
const { resolveIngestionResumePoint } = require("../dist/functions/ingestion");
Module._load = originalLoad;
after(() => { delete process.env.AUTH_DEV_BYPASS; });

const context = { log: () => {}, warn: () => {}, error: () => {}, invocationId: "test" };
const minutesAgo = (minutes) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const plan = (job, afterMinutes = 360, now = NOW) =>
  stranded.planStrandedJob({ jobId: String(job.id), source: job.source, startedAt: job.startedAt, metrics: job.metrics }, now, afterMinutes);
const run = (options = {}) =>
  stranded.recoverStrandedJobsBatch(strandedJobsDeps(), { afterJobId: 0, limit: 50, dryRun: false, ...options });
const addJob = (job) => {
  jobs.set(job.id, { status: "running", ...job });
  return jobs.get(job.id);
};

/** Dev job 325 (2026-12-25): batch submitted and "awaiting" logged, stage still materialize_inventory. */
const job325 = () => ({
  id: 325,
  source: "OliveAndJuneShopify",
  startedAt: "2026-12-25T01:34:25.141Z",
  metrics: {
    queuedAt: "2026-12-25T01:34:24.835Z",
    pipeline: { stage: "materialize_inventory", status: "running", updatedAt: "2026-12-25T02:36:56.764Z" },
    workerStartedAt: "2026-12-25T02:36:54.792Z",
    workerPausedAt: "2026-12-25T02:03:56.599Z",
    searchTerm: "nail polish", requestedPage: 1, requestedPageSize: 100, maxRecords: 20, recentDays: null,
    materializeToInventory: true, detectHexFromImage: true, detectHexOnSuspiciousOnly: false, overwriteDetectedHex: false,
    triggeredByUserId: 3, exhaustive: true, requestedExhaustive: true,
    recordsProcessed: 350, processed: 399, hexDetected: 0,
    checkpoint: {
      nextPage: 4, recordOffset: 50, pagesCompleted: 3, recordsProcessed: 350, continuationCount: 1,
      updatedAt: "2026-12-25T02:27:49.673Z",
    },
    aiBatches: [{
      batchId: "batch_4e322f8e", status: "submitted", deployment: "hex-detector-batch", inputFileId: "file-a891",
      submittedAt: "2026-12-25T02:37:44.688Z", requestCount: 5, promptVersion: "vision-direct/2026-10-v3", overwriteDetectedHex: false,
    }],
    logs: [
      { ts: "2026-12-25T02:36:54.690Z", level: "info", msg: "Job 325 worker started" },
      { ts: "2026-12-25T02:37:44.701Z", level: "info", msg: "Job 325 awaiting Azure OpenAI batch completion" },
    ],
  },
});

/** Dev job 46 (2026-02-17): failed, but the failure could not be written to the row. */
const job46 = () => ({
  id: 46,
  source: "MooncatShopify",
  startedAt: "2026-02-17T21:53:46.369Z",
  metrics: {
    failedAt: "2026-02-17T21:59:05.950Z", failedStage: "worker_started",
    pipeline: { stage: "worker_started", status: "failed", updatedAt: "2026-02-17T21:59:05.950Z" },
    queuedAt: "2026-02-17T21:53:46.368Z", workerStartedAt: "2026-02-17T21:58:55.949Z",
    maxRecords: 200, recentDays: 600, searchTerm: "nail polish", requestedPage: 3, requestedPageSize: 100, triggeredByUserId: "2",
    logs: [
      { ts: "2026-02-17T21:58:55.949Z", level: "info", msg: "Job 46 worker started" },
      { ts: "2026-02-17T21:59:05.950Z", level: "error", msg: "Job 46 failed: Connection terminated due to connection timeout" },
      { ts: "2026-02-17T21:59:15.951Z", level: "error", msg: "Failed to update job failure status" },
    ],
  },
});

const request = (source, overrides = {}) => ({
  source, searchTerm: "nail polish", page: 1, pageSize: 100, maxRecords: 20, materializeToInventory: true,
  detectHexFromImage: true, detectHexOnSuspiciousOnly: false, overwriteDetectedHex: false, collectTrainingData: false,
  exhaustive: true, ...overrides,
});

/** A nightly job killed between saving its checkpoint and queueing the continuation. */
const lostContinuation = (id = 400, idleMinutes = 400, overrides = {}) => ({
  id,
  source: "HoloTacoShopify",
  startedAt: minutesAgo(idleMinutes + 100),
  metrics: {
    queuedAt: minutesAgo(idleMinutes + 100),
    pipeline: { stage: "continuation_queued", status: "running", updatedAt: minutesAgo(idleMinutes) },
    triggeredByUserId: null, triggeredBy: "catalog_refresh",
    jobRequest: request("HoloTacoShopify"),
    checkpoint: { nextPage: 3, recordOffset: 50, pagesCompleted: 2, recordsProcessed: 250, continuationCount: 2, updatedAt: minutesAgo(idleMinutes) },
    workerTotals: { persistence: { processed: 250 } },
    logs: [],
    ...overrides,
  },
});

beforeEach(() => {
  jobs = new Map();
  enqueued.length = 0;
  events.length = 0;
  enqueueError = null;
  role = "user";
});

describe("planStrandedJob", () => {
  it("job 325: hands the pending batch to the poller with the message that finishes the pull", () => {
    const result = plan(job325());
    assert.equal(result.action, "hand_to_poller");
    assert.equal(result.lastProgressAt.toISOString(), "2026-12-25T02:37:44.701Z");
    assert.equal(result.message.jobId, 325);
    assert.equal(result.message.userId, 3);
    assert.equal(result.message.request.exhaustive, true);
    assert.deepEqual(
      [result.message.checkpoint.nextPage, result.message.checkpoint.recordOffset, result.message.checkpoint.continuationCount],
      [4, 50, 2]
    );
    assert.ok(parseNormalizedRequest(result.message.request), "the worker accepts the rebuilt request");
  });

  it("job 46: fails it with the error it could not record", () => {
    const result = plan(job46());
    assert.equal(result.action, "fail");
    assert.match(result.reason, /failed at worker_started but the failure was not recorded: Connection terminated/);
  });

  it("leaves a healthy long-running job alone, whichever timestamp shows its progress", () => {
    const longJob = (overrides) => lostContinuation(1, 3000, overrides);
    assert.equal(plan(longJob({})).action, "requeue", "the same job without fresh progress");
    for (const fresh of [
      { pipeline: { stage: "materialize_inventory", status: "running", updatedAt: minutesAgo(5) } },
      { workerStartedAt: minutesAgo(30) },
      { logs: [{ ts: minutesAgo(200), level: "info", msg: "Image upload started" }] },
      { checkpoint: { ...longJob({}).metrics.checkpoint, updatedAt: minutesAgo(359) } },
    ]) {
      assert.equal(plan(longJob(fresh)).action, "none", JSON.stringify(Object.keys(fresh)));
    }
  });

  it("the longest measured queue wait (36 minutes) is far from the default threshold, and the minimum clears it", () => {
    assert.equal(stranded.getStrandedAfterMinutes({}), 360);
    assert.equal(stranded.getStrandedAfterMinutes({ INGESTION_STRANDED_AFTER_MINUTES: "5" }), 60);
    assert.equal(stranded.getStrandedAfterMinutes({ INGESTION_STRANDED_AFTER_MINUTES: "junk" }), 360);
    assert.equal(stranded.getStrandedAfterMinutes({ INGESTION_STRANDED_AFTER_MINUTES: "999999" }), 10_080);
    assert.equal(plan(lostContinuation(1, 36), 60).action, "none");
  });

  it("leaves a job waiting on a batch to the poller for 48 hours, then fails it", () => {
    const waiting = (idle) => lostContinuation(1, idle, {
      pipeline: { stage: "awaiting_ai", status: "running", updatedAt: minutesAgo(idle) },
      aiBatches: [{ batchId: "b1", status: "in_progress" }],
    });
    assert.equal(plan(waiting(23 * 60)).action, "none");
    assert.equal(plan(waiting(47 * 60)).action, "none");
    assert.equal(plan(waiting(48 * 60)).action, "fail");
    assert.equal(plan(waiting(49 * 60), 10_080).action, "none", "never earlier than the threshold");
  });

  it("starts from the first page when the worker died before its first checkpoint", () => {
    const result = plan(lostContinuation(1, 400, { checkpoint: undefined, jobRequest: request("HoloTacoShopify", { page: 2 }) }));
    assert.equal(result.action, "requeue");
    assert.deepEqual(
      [result.message.checkpoint.nextPage, result.message.checkpoint.recordOffset, result.message.checkpoint.continuationCount],
      [2, 0, 1]
    );
  });

  it("fails what it cannot continue: no stored request, no starter, another source's request, a finished one-page run", () => {
    const cases = [
      { jobRequest: undefined },
      { triggeredByUserId: undefined },
      { jobRequest: request("OtherShopify") },
      { jobRequest: request("HoloTacoShopify", { exhaustive: false }) },
    ];
    for (const overrides of cases) assert.equal(plan(lostContinuation(1, 400, overrides)).action, "fail");
  });

  it("stops recovering after the cap, for a re-queue and for a hand-over", () => {
    const recovered = (count) => ({ strandedRecovery: { count } });
    assert.equal(plan(lostContinuation(1, 400, recovered(2))).action, "requeue");
    assert.equal(plan(lostContinuation(1, 400, recovered(3))).action, "fail");
    const batchJob = job325();
    batchJob.metrics.strandedRecovery = { count: 3 };
    // Batch results are still applied at the cap, but the pull is not resumed: the poller fails the job.
    const handed = plan(batchJob);
    assert.deepEqual([handed.action, handed.message, handed.resumeUnavailable], ["hand_to_poller", null, "already recovered 3 times"]);
    assert.deepEqual(stranded.buildRecoveredMetrics(batchJob, handed, NOW).resumeMessage, { unavailable: "already recovered 3 times" });
  });

  it("hands over the single batch of a job paused by an older worker (aiBatch without aiBatches)", () => {
    const job = lostContinuation(1, 400, {
      jobRequest: undefined,
      pipeline: { stage: "materialize_inventory", status: "running", updatedAt: minutesAgo(400) },
      aiBatch: { batchId: "legacy-1", status: "submitted", overwriteDetectedHex: true },
    });
    const result = plan(job);
    assert.equal(result.action, "hand_to_poller");
    const metrics = stranded.buildRecoveredMetrics(job, result, NOW);
    assert.equal(metrics.aiBatch.batchId, "legacy-1");
    assert.deepEqual(metrics.aiBatches.map((b) => [b.batchId, b.status, b.overwriteDetectedHex]), [["legacy-1", "submitted", true]]);
    job.metrics.aiBatch.lastPolledAt = minutesAgo(10);
    assert.equal(plan(job).action, "none", "a recent poll of it is progress");
  });
});

describe("recoverStrandedJobsBatch", () => {
  it("dry run: lists each job, its age and the action, and writes nothing", async () => {
    addJob(job46());
    addJob(job325());
    addJob(lostContinuation(400, 60 * 7));
    addJob(lostContinuation(401, 30, {}));
    jobs.get(401).startedAt = minutesAgo(900);
    const before = clone([...jobs.values()]);

    const report = await run({ dryRun: true });

    assert.deepEqual(report.jobs.map((j) => [j.jobId, j.action]), [[46, "fail"], [325, "hand_to_poller"], [400, "requeue"]]);
    assert.equal(report.jobs[2].minutesSinceProgress, 420);
    assert.deepEqual(report.leftAlone.map((j) => j.jobId), [401]);
    assert.deepEqual([report.handedToPoller, report.requeued, report.failed], [0, 0, 0]);
    assert.equal(report.nextAfterJobId, null);
    assert.deepEqual([...jobs.values()], before);
    assert.deepEqual([enqueued, events], [[], []]);
  });

  it("job 325: writes a row the poller can finish, and enqueues nothing itself", async () => {
    const job = addJob(job325());
    const report = await run();
    assert.equal(report.handedToPoller, 1);
    assert.equal(job.status, "running");
    assert.equal(job.metrics.pipeline.stage, "awaiting_ai");
    assert.equal(job.metrics.aiBatch.batchId, "batch_4e322f8e");
    assert.equal(job.metrics.aiBatches.length, 1);
    const resume = readResumeMessageFromMetrics(job.metrics);
    assert.equal(resume.jobId, 325);
    assert.equal(resume.checkpoint.continuationCount, 2);
    assert.equal(job.metrics.strandedRecovery.count, 1);
    assert.match(job.metrics.logs.at(-1).msg, /^\[stranded-sweep\] Handed to the AI batch poller/);
    assert.deepEqual(enqueued, []);
    assert.equal((await run()).handedToPoller, 0, "a second sweep sees fresh progress");
  });

  it("pending batches without a rebuildable request: the poller applies them, then fails the job", async () => {
    const job = addJob(job325());
    delete job.metrics.requestedExhaustive;
    await run();
    assert.equal(job.metrics.pipeline.stage, "awaiting_ai");
    // Present but not a valid message: the poller's "stored resume message is malformed" path.
    assert.match(job.metrics.resumeMessage.unavailable, /full request/);
    assert.equal(readResumeMessageFromMetrics(job.metrics), null);
  });

  it("job 46: marks it failed and emits ingestion.job_failed once", async () => {
    const job = addJob(job46());
    assert.equal((await run()).failed, 1);
    assert.equal(job.status, "failed");
    assert.match(job.error, /^Stranded ingestion job: the run failed at worker_started/);
    assert.equal(job.metrics.pipeline.status, "failed");
    assert.deepEqual(events.map((e) => [e.name, e.properties.jobId]), [["ingestion.job_failed", 46]]);
  });

  it("re-queues from the checkpoint as the next generation, so the old message becomes stale", async () => {
    const job = addJob(lostContinuation());
    assert.equal((await run()).requeued, 1);
    assert.equal(enqueued.length, 1);
    const [message] = enqueued;
    assert.deepEqual([message.jobId, message.userId, message.requestedMetrics.triggeredBy], [400, null, "catalog_refresh"]);
    assert.deepEqual(message.checkpoint, job.metrics.checkpoint);
    assert.deepEqual([message.checkpoint.nextPage, message.checkpoint.recordOffset, message.checkpoint.continuationCount], [3, 50, 3]);
    assert.equal(job.metrics.pipeline.stage, "continuation_queued");
    assert.equal(resolveIngestionResumePoint(message.checkpoint, job.metrics.checkpoint).action, "start");
    assert.equal(resolveIngestionResumePoint(lostContinuation().metrics.checkpoint, job.metrics.checkpoint).action, "drop");
  });

  it("leaves a job alone that made progress, or was cancelled, between the scan and the write", async () => {
    for (const change of [
      (job) => { job.metrics.pipeline.updatedAt = NOW.toISOString(); },
      (job) => { job.status = "cancelled"; },
    ]) {
      for (const build of [lostContinuation, job46, job325]) {
        jobs = new Map();
        const job = addJob(build());
        const deps = strandedJobsDeps();
        const scanThenChange = async (sql, params) => {
          const result = await query(sql, params);
          change(job);
          return result;
        };
        const report = await stranded.recoverStrandedJobsBatch({ ...deps, query: scanThenChange }, { afterJobId: 0, limit: 50, dryRun: false });
        assert.equal(report.movedOn, 1);
        assert.notEqual(job.status, "failed");
        assert.equal(job.metrics.strandedRecovery, undefined);
      }
    }
    assert.deepEqual([enqueued, events], [[], []]);
  });

  it("two sweeps at once queue a job once", async () => {
    addJob(lostContinuation());
    const reports = await Promise.all([run(), run()]);
    assert.deepEqual(reports.map((r) => r.requeued + r.movedOn), [1, 1]);
    assert.equal(enqueued.length, 1);
  });

  it("a job that strands every time is re-queued three times, then failed", async () => {
    const job = addJob(lostContinuation());
    for (let round = 1; round <= 3; round += 1) {
      assert.equal((await run()).requeued, 1, `round ${round}`);
      assert.equal(job.metrics.strandedRecovery.count, round);
      // The worker dies again without progress: age everything the sweep just wrote.
      job.metrics = JSON.parse(JSON.stringify(job.metrics).replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, minutesAgo(500)));
    }
    assert.equal((await run()).failed, 1);
    assert.equal(job.status, "failed");
    assert.match(job.error, /after 3 recoveries/);
    assert.equal(enqueued.length, 3);
  });

  it("fails the job when the queue refuses the message", async () => {
    const job = addJob(lostContinuation());
    enqueueError = new Error("queue unavailable");
    assert.equal((await run()).failed, 1);
    assert.equal(job.status, "failed");
    assert.match(job.error, /could not be re-queued: queue unavailable/);
    assert.equal(events.filter((e) => e.name === "ingestion.job_failed").length, 1);
  });

  it("one job's error does not stop the others, and pages by id", async () => {
    addJob(lostContinuation(1));
    addJob(lostContinuation(2));
    addJob(lostContinuation(3));
    const deps = strandedJobsDeps();
    const flaky = { ...deps, recoverJob: async (id, ...rest) => { if (id === 1) throw new Error("db down"); return deps.recoverJob(id, ...rest); } };
    const first = await stranded.recoverStrandedJobsBatch(flaky, { afterJobId: 0, limit: 2, dryRun: false });
    assert.deepEqual(first.errors, [{ jobId: 1, error: "db down" }]);
    assert.deepEqual([first.requeued, first.nextAfterJobId], [1, 2]);
    assert.equal((await run({ afterJobId: 2, limit: 2 })).nextAfterJobId, null);
    assert.deepEqual(enqueued.map((m) => m.jobId), [2, 3]);
  });

  it("the timer's run covers every page", async () => {
    for (let id = 1; id <= 51; id += 1) addJob(lostContinuation(id));
    const report = await stranded.recoverStrandedJobs(strandedJobsDeps());
    assert.deepEqual([report.scanned, report.requeued, report.byAction.requeue], [51, 51, 51]);
  });
});

describe("backfill-stranded-jobs script", () => {
  it("rejects a --limit outside 1-200 before any request, and accepts --after 0", () => {
    const { spawnSync } = require("node:child_process");
    const script = path.resolve(__dirname, "../scripts/backfill-stranded-jobs.cjs");
    const env = { ...process.env, ADMIN_BEARER_TOKEN: "x", API_BASE_URL: "http://127.0.0.1:1/api" };
    const exec = (...args) => spawnSync(process.execPath, [script, ...args], { env, encoding: "utf8" });
    for (const limit of ["0", "201"]) {
      const result = exec("--limit", limit);
      assert.equal(result.status, 2);
      assert.match(result.stderr, /--limit must be between 1 and 200/);
    }
    assert.match(exec("--after", "0", "--limit", "200").stderr, /Resume with --after 0/, "reached the request");
  });
});

describe("ingestion-stranded-sweep timer", () => {
  const sweep = async (flag) => {
    if (flag === undefined) delete process.env.INGESTION_STRANDED_SWEEP_ENABLED;
    else process.env.INGESTION_STRANDED_SWEEP_ENABLED = flag;
    try {
      await runStrandedSweep({}, context);
    } finally {
      delete process.env.INGESTION_STRANDED_SWEEP_ENABLED;
    }
  };

  it("ends as failed when it cannot run, or a job could not be recovered", async () => {
    const seen = [];
    const deps = (recover) => ({ isEnabled: () => true, recover, trackEvent: (name) => seen.push(name), trackException: () => {} });
    await assert.rejects(runStrandedSweep({}, context, deps(async () => { throw new Error("db down"); })), /ingestion-stranded-sweep failed: db down/);
    const report = { jobs: [], errors: [{ jobId: 7, error: "locked" }], scanned: 1, handedToPoller: 0, requeued: 0, failed: 0, movedOn: 0, strandedAfterMinutes: 360 };
    await assert.rejects(runStrandedSweep({}, context, deps(async () => report)), /could not recover job 7/);
    assert.deepEqual(seen, ["ingestion.stranded_sweep_failed", "ingestion.stranded_sweep"]);
    await runStrandedSweep({}, context, deps(async () => ({ ...report, errors: [] })));
  });

  it("runs hourly by default and only while its flag is exactly true", async () => {
    assert.equal(timers["ingestion-stranded-sweep"].schedule, "0 45 * * * *");
    assert.equal(timers["ingestion-stranded-sweep"].runOnStartup, false);
    assert.equal(stranded.strandedSweepSchedule({ INGESTION_STRANDED_SWEEP_SCHEDULE: " 0 5 * * * * " }), "0 5 * * * *");
    const job = addJob(job46());
    await sweep(undefined);
    await sweep("1");
    assert.equal(job.status, "running");
    assert.deepEqual(events, []);
    await sweep("true");
    assert.equal(job.status, "failed");
    const summary = events.find((e) => e.name === "ingestion.stranded_sweep");
    assert.deepEqual([summary.properties.stranded, summary.properties.failed, summary.properties.strandedAfterMinutes], [1, 1, 360]);
  });
});

describe("POST /api/ingestion-admin/stranded-jobs/backfill", () => {
  const route = () => routes["ingestion-admin-stranded-jobs"];
  const call = (body, { auth = true, method = "POST" } = {}) =>
    route().handler(
      {
        method,
        url: "http://localhost/api/ingestion-admin/stranded-jobs/backfill",
        headers: new Headers(auth ? { authorization: "Bearer dev:1", origin: "http://localhost:3000" } : {}),
        params: {},
        query: new URLSearchParams(),
        text: async () => (body === undefined ? "" : JSON.stringify(body)),
      },
      context
    );

  it("is admin-only: 401 without a token, 403 for a regular user, and nothing is read", async () => {
    const job = addJob(job46());
    assert.equal((await call({ dryRun: false }, { auth: false })).status, 401);
    const refused = await call({ dryRun: false });
    assert.equal(refused.status, 403);
    assert.equal(refused.jsonBody.jobs, undefined);
    assert.equal(job.status, "running");
  });

  it("answers the CORS preflight", async () => {
    assert.deepEqual(route().methods, ["POST", "OPTIONS"]);
    assert.ok((await call(undefined, { auth: false, method: "OPTIONS" })).status < 300);
  });

  it("is a dry run unless told otherwise, and rejects bad input", async () => {
    role = "admin";
    const job = addJob(job46());
    const dry = await call();
    assert.equal(dry.status, 200, JSON.stringify(dry.jsonBody));
    assert.deepEqual([dry.jsonBody.dryRun, dry.jsonBody.jobs.length, job.status], [true, 1, "running"]);
    for (const body of [{ limit: 0 }, { limit: 201 }, { afterJobId: -1 }, { dryRun: "no" }]) {
      assert.equal((await call(body)).status, 400);
    }
    assert.equal((await call({ dryRun: false })).jsonBody.failed, 1);
    assert.equal(job.status, "failed");
  });
});
