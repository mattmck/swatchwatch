const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { runSample, parseArgs, main } = require("../dist/eval/bottle/cli");
const { createCaptureApi, assertApiReachable, assertAdminToken, EvalConfigError } = require("../dist/eval/bottle/api-client");
const { toEvalSamples, resolveTextLabels } = require("../dist/eval/bottle/samples");
const { formatSummary } = require("../dist/eval/bottle/report");
const { summarize } = require("../dist/eval/bottle/scoring");

function fakeApi(checkResponse, { failOn, nextFrame, frameResponses = [], status } = {}) {
  const calls = [];
  const queue = [...frameResponses];
  return {
    calls,
    baseUrl: "http://fake/api",
    async start(meta, labelDeployment) {
      calls.push(["start", meta, labelDeployment]);
      if (failOn === "start") throw new Error("POST start → 500");
      return { captureId: "capture-1", nextFrame };
    },
    async frame(id, body) {
      calls.push(["frame", id, body]);
      if (failOn === "frame") throw new Error("POST frame → 500");
      return { nextFrame: queue.length ? queue.shift() : undefined };
    },
    async check(id) {
      calls.push(["check", id]);
      return checkResponse;
    },
    async status(id) {
      calls.push(["status", id]);
      if (status instanceof Error) throw status;
      return status ?? { captureId: id, status: "processing", metadata: { resolver: { modelCalls: 2 } } };
    },
  };
}

function spec(surface) {
  return { surface, frameType: "label", prompt: `Photograph the ${surface}`, reason: "needed", optional: false };
}

function sample(overrides = {}) {
  return {
    sampleId: 5,
    shadeId: 42,
    brand: "Holo Taco",
    shadeName: "Rainbow Bridge",
    frames: [
      { frameId: 2, surface: "front", frameType: "label", storageUrl: "blob://front" },
      { frameId: 3, surface: "glass", frameType: "color", storageUrl: "blob://glass" },
    ],
    finishFamily: "solid",
    ...overrides,
  };
}

const MATCH = {
  entityType: "shade",
  entityId: "42",
  shadeId: "42",
  display: "Holo Taco Rainbow Bridge",
  confidence: 0.95,
  ownership: { relationship: "notOwned" },
};

describe("runSample", () => {
  it("skips a sample without frames and makes no API call", async () => {
    const api = fakeApi({});
    const result = await runSample(api, sample({ frames: [] }), async () => assert.fail("no blob read"));
    assert.equal(result.outcome, "skipped_no_frames");
    assert.equal(result.frames, 0);
    assert.deepEqual(api.calls, []);
  });

  it("starts with eval metadata, sends frames in order as data URLs, then only checks", async () => {
    const api = fakeApi({ status: "processing", outcome: "matched", confidence: 0.95, match: MATCH, candidates: [MATCH] });
    const result = await runSample(api, sample(), async (url) => `data:image/jpeg;base64,${Buffer.from(url).toString("base64")}`);
    assert.deepEqual(api.calls.map((call) => call[0]), ["start", "frame", "frame", "check", "status"]);
    assert.deepEqual(api.calls[0][1], { source: "bottle-eval", sampleId: 5 });
    assert.deepEqual(api.calls[1][2], {
      imageBlobUrl: `data:image/jpeg;base64,${Buffer.from("blob://front").toString("base64")}`,
      frameType: "label",
      quality: { surface: "front" },
    });
    assert.equal(api.calls[2][2].frameType, "color");
    assert.deepEqual(api.calls[2][2].quality, { surface: "glass" });
    assert.equal(result.outcome, "matched_correct");
    assert.equal(result.status, "matched");
    assert.equal(result.topEntityId, 42);
    assert.deepEqual(result.candidateIds, [42]);
    assert.equal(result.frames, 2);
    assert.equal(result.inCatalog, true);
    assert.equal(result.adaptive, false);
    assert.equal(result.promptsFollowed, 0);
    assert.equal(result.finishFamily, "solid");
    assert.equal(result.modelCalls, 2);
    assert.equal(result.createCard, false);
  });

  it("records an API or blob failure as error and keeps going", async () => {
    const apiFailure = await runSample(fakeApi({}, { failOn: "frame" }), sample(), async () => "data:image/jpeg;base64,AA==");
    assert.equal(apiFailure.outcome, "error");
    assert.match(apiFailure.error, /500/);

    const blobFailure = await runSample(fakeApi({}), sample(), async () => {
      throw new Error("Blob read failed: 404");
    });
    assert.equal(blobFailure.outcome, "error");
    assert.equal(blobFailure.frames, 0);
    assert.match(blobFailure.error, /Blob read failed/);
  });
});

const MATCHED = { status: "processing", outcome: "matched", confidence: 0.95, match: MATCH, candidates: [MATCH] };
const THREE_FRAMES = [
  { frameId: 1, surface: "front", frameType: "label", storageUrl: "blob://front" },
  { frameId: 2, surface: "bottom", frameType: "label", storageUrl: "blob://bottom" },
  { frameId: 3, surface: "glass", frameType: "color", storageUrl: "blob://glass" },
];
const readFrame = async (url) => `data:image/jpeg;base64,${Buffer.from(url).toString("base64")}`;
const sentSurfaces = (api) => api.calls.filter((call) => call[0] === "frame").map((call) => call[2].quality.surface);

describe("runSample adaptive replay", () => {
  it("follows the server's requested surfaces until nextFrame is null", async () => {
    const api = fakeApi(MATCHED, { nextFrame: spec("bottom"), frameResponses: [spec("glass"), null] });
    const result = await runSample(api, sample({ frames: THREE_FRAMES }), readFrame);
    assert.deepEqual(sentSurfaces(api), ["bottom", "glass"]);
    assert.equal(result.frames, 2);
    assert.equal(result.promptsFollowed, 2);
    assert.equal(result.adaptive, true);
    assert.deepEqual(api.calls.map((call) => call[0]), ["start", "frame", "frame", "check", "status"]);
    assert.equal(result.outcome, "matched_correct");
    assert.equal(result.modelCalls, 2);
  });

  it("stops when the sample runs out of frames", async () => {
    const api = fakeApi(MATCHED, { nextFrame: spec("bottom"), frameResponses: [spec("bottom"), spec("front"), spec("glass")] });
    const result = await runSample(api, sample({ frames: THREE_FRAMES }), readFrame);
    assert.deepEqual(sentSurfaces(api), ["bottom", "front", "glass"]);
    assert.equal(result.frames, 3);
  });

  it("sends the next unsent frame when the sample lacks the requested surface", async () => {
    const api = fakeApi(MATCHED, { nextFrame: spec("cap"), frameResponses: [null] });
    const result = await runSample(api, sample({ frames: THREE_FRAMES }), readFrame);
    assert.deepEqual(sentSurfaces(api), ["front"]);
    assert.equal(result.promptsFollowed, 1);
    assert.equal(result.adaptive, true);
  });

  it("sends all frames in position order when start returns no nextFrame, and still reads status", async () => {
    for (const nextFrame of [undefined, null]) {
      const api = fakeApi(MATCHED, { nextFrame, frameResponses: [spec("glass"), null] });
      const result = await runSample(api, sample({ frames: THREE_FRAMES }), readFrame);
      assert.deepEqual(sentSurfaces(api), ["front", "bottom", "glass"]);
      assert.equal(result.adaptive, false);
      assert.equal(result.promptsFollowed, 0);
      assert.equal(result.frames, 3);
      assert.equal(api.calls.filter((call) => call[0] === "status").length, 1);
    }
  });

  it("leaves modelCalls null, not an error, when the status read fails", async () => {
    const api = fakeApi(MATCHED, { status: new Error("GET status → 500") });
    const result = await runSample(api, sample(), readFrame);
    assert.equal(result.modelCalls, null);
    assert.equal(result.outcome, "matched_correct");
    assert.equal(result.error, undefined);
  });

  it("passes the label deployment to start and records which deployments read the labels (#625)", async () => {
    const status = { captureId: "capture-1", status: "processing", metadata: { resolver: { modelCalls: 2, labelDeployments: ["gpt-eval"] } } };
    const api = fakeApi(MATCHED, { status });
    const result = await runSample(api, sample(), readFrame, "gpt-eval");
    assert.equal(api.calls[0][2], "gpt-eval");
    assert.deepEqual(result.labelDeployments, ["gpt-eval"]);

    const plain = fakeApi(MATCHED);
    assert.deepEqual((await runSample(plain, sample(), readFrame)).labelDeployments, []);
    assert.equal(plain.calls[0][2], null);
  });

  it("throws a refused label deployment instead of recording a failed sample", async () => {
    const api = { ...fakeApi(MATCHED), start: async () => { throw new EvalConfigError("refused"); } };
    await assert.rejects(runSample(api, sample(), readFrame, "gpt-eval"), EvalConfigError);
  });

  it("flags a create card when the check carries a suggested shade for an external sample", async () => {
    const unmatched = { status: "processing", outcome: "unmatched", confidence: 0, candidates: [], suggestedShade: { brand: "Indie", shadeName: "Mystery" } };
    const result = await runSample(fakeApi(unmatched), sample({ shadeId: null, brand: "Indie", shadeName: "Mystery" }), readFrame);
    assert.equal(result.createCard, true);
    assert.equal(result.outcome, "rejected_correct");
    const without = await runSample(fakeApi({ ...unmatched, suggestedShade: undefined }), sample({ shadeId: null }), readFrame);
    assert.equal(without.createCard, false);
  });
});

describe("createCaptureApi / assertApiReachable", () => {
  it("throws EvalConfigError for an empty base URL or token", () => {
    assert.throws(() => createCaptureApi("", "dev:2"), EvalConfigError);
    assert.throws(() => createCaptureApi("http://localhost:7071/api", ""), EvalConfigError);
    assert.throws(() => createCaptureApi("http://localhost:7071/api", "  "), EvalConfigError);
  });

  it("names the URL when the API is unreachable", async () => {
    const server = http.createServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    await new Promise((resolve) => server.close(resolve));
    const api = createCaptureApi(`http://127.0.0.1:${port}/api/`, "dev:2");
    await assert.rejects(assertApiReachable(api), (error) => {
      assert.ok(error instanceof EvalConfigError);
      assert.ok(error.message.includes(`http://127.0.0.1:${port}/api/reference/finishes`));
      return true;
    });
  });

  it("accepts a 200 from reference/finishes and rejects other statuses", async () => {
    let status = 200;
    const seen = [];
    const server = http.createServer((req, res) => {
      seen.push(req.url);
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end("[]");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const api = createCaptureApi(`http://127.0.0.1:${server.address().port}/api`, "dev:2");
      await assertApiReachable(api);
      status = 503;
      await assert.rejects(assertApiReachable(api), /HTTP 503/);
      assert.deepEqual(seen, ["/api/reference/finishes", "/api/reference/finishes"]);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe("createCaptureApi start with a label deployment (#625)", () => {
  async function startAgainst(status, answer, labelDeployment) {
    let body = null;
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(answer));
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const api = createCaptureApi(`http://127.0.0.1:${server.address().port}/api`, "dev:2");
      const outcome = await api.start({ source: "bottle-eval" }, labelDeployment).then((value) => ({ value }), (error) => ({ error }));
      return { body, ...outcome };
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }

  it("sends it beside the metadata and accepts the echo; sends nothing without one", async () => {
    const chosen = await startAgainst(201, { captureId: "c", labelDeployment: "gpt-eval" }, "gpt-eval");
    assert.deepEqual(chosen.body, { metadata: { source: "bottle-eval" }, labelDeployment: "gpt-eval" });
    assert.equal(chosen.value.captureId, "c");
    const plain = await startAgainst(201, { captureId: "c" }, null);
    assert.deepEqual(plain.body, { metadata: { source: "bottle-eval" } });
    assert.equal(plain.value.captureId, "c");
  });

  it("is a config error when the host refuses it or does not confirm it", async () => {
    for (const status of [400, 403]) {
      const { error } = await startAgainst(status, { error: "no" }, "gpt-eval");
      assert.ok(error instanceof EvalConfigError);
      assert.match(error.message, /refused --label-deployment gpt-eval/);
    }
    const old = await startAgainst(201, { captureId: "c" }, "gpt-eval");
    assert.ok(old.error instanceof EvalConfigError);
    assert.match(old.error.message, /did not confirm/);
    // Any other failure stays a failure of that one sample.
    assert.ok(!((await startAgainst(500, { error: "no" }, "gpt-eval")).error instanceof EvalConfigError));
  });
});

describe("assertAdminToken / main admin token check", () => {
  async function withServer(handler, fn) {
    const seen = [];
    const server = http.createServer((req, res) => {
      seen.push({ method: req.method, url: req.url, authorization: req.headers.authorization });
      handler(req, res);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      return await fn(`http://127.0.0.1:${server.address().port}/api`, seen);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }

  function answer(adminStatus) {
    return (req, res) => {
      const status = req.url === "/api/reference/finishes" ? 200 : req.url.startsWith("/api/bottle-eval-admin/samples") ? adminStatus : 500;
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(status === 200 ? '{"samples":[],"nextCursor":null}' : '{"error":"nope"}');
    };
  }

  it("sends the bearer and passes on 200, rejects 401 and 403 naming ADMIN_BEARER_TOKEN", async () => {
    let adminStatus = 200;
    await withServer((req, res) => answer(adminStatus)(req, res), async (base, seen) => {
      const api = createCaptureApi(base, "dev:2");
      await assertAdminToken(api);
      assert.deepEqual(seen[0], { method: "GET", url: "/api/bottle-eval-admin/samples?limit=1", authorization: "Bearer dev:2" });
      for (adminStatus of [401, 403]) {
        await assert.rejects(assertAdminToken(api), (error) => {
          assert.ok(error instanceof EvalConfigError);
          assert.match(error.message, new RegExp(`HTTP ${adminStatus}`));
          assert.match(error.message, /ADMIN_BEARER_TOKEN must be an admin token/);
          return true;
        });
      }
    });
  });

  it("main stops with a config error on a 403 before loading samples, starting a capture or writing JSON", async () => {
    const savedEnv = { ...process.env };
    const resultsDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "bottle-eval-")), "results");
    const errors = [];
    const originalError = console.error;
    console.error = (...parts) => errors.push(parts.join(" "));
    try {
      await withServer(answer(403), async (base, seen) => {
        process.env.API_BASE_URL = base;
        process.env.ADMIN_BEARER_TOKEN = "dev:1";
        process.env.AZURE_STORAGE_CONNECTION = "UseDevelopmentStorage=true";
        process.env.SOURCE_IMAGE_CONTAINER = "source-images";
        process.env.USER_MEDIA_CONTAINER = "nail-photos";
        const code = await main(["--results-dir", resultsDir]);
        assert.equal(code, 1);
        assert.deepEqual(
          seen.map((r) => `${r.method} ${r.url}`),
          ["GET /api/reference/finishes", "GET /api/bottle-eval-admin/samples?limit=1"],
          "no capture/start (or any other call) after the failed token check"
        );
      });
      assert.ok(errors.some((line) => /HTTP 403/.test(line) && /ADMIN_BEARER_TOKEN must be an admin token/.test(line)));
      assert.equal(fs.existsSync(resultsDir), false, "no report JSON written");
    } finally {
      console.error = originalError;
      for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
      Object.assign(process.env, savedEnv);
    }
  });
});

describe("toEvalSamples", () => {
  it("groups frames by sample in the given order and maps ids to numbers", () => {
    const samples = toEvalSamples(
      [
        { sampleId: "9", shadeId: null, brand: "Indie", shadeName: "Mystery", notes: null, createdByUserId: "2", createdAt: new Date() },
        { sampleId: "8", shadeId: "42", brand: "Holo Taco", shadeName: "Rainbow Bridge", notes: null, createdByUserId: "2", createdAt: new Date() },
      ],
      [
        { frameId: "11", sampleId: "8", surface: "front", frameType: "label", storageUrl: "u1", ownerId: "2" },
        { frameId: "10", sampleId: "8", surface: "glass", frameType: "color", storageUrl: "u2", ownerId: "2" },
      ]
    );
    assert.deepEqual(samples.map((s) => [s.sampleId, s.shadeId, s.frames.length]), [[9, null, 0], [8, 42, 2]]);
    assert.deepEqual(samples[1].frames.map((f) => f.frameId), [11, 10]);
  });

  it("resolves the finish family: catalog family, else the built-in map by finish, else unknown (external: unknown)", () => {
    const row = (sampleId, extra) => ({ sampleId, shadeId: "42", brand: "B", shadeName: "S", notes: null, createdByUserId: "2", createdAt: new Date(), finishFamily: null, primaryFinish: null, ...extra });
    const samples = toEvalSamples(
      [
        row("1", { finishFamily: "glow", primaryFinish: "creme" }),
        row("2", { primaryFinish: "Holographic" }),
        row("3", { primaryFinish: "mystery-finish" }),
        row("4", {}),
        row("5", { shadeId: null, finishFamily: "solid", primaryFinish: "creme" }),
      ],
      []
    );
    assert.deepEqual(samples.map((s) => s.finishFamily), ["glow", "holo", "unknown", "unknown", "unknown"]);
  });
});

describe("resolveTextLabels", () => {
  const textRow = (sampleId, brand, shadeName) => ({ sampleId, shadeId: null, brand, shadeName, finishFamily: null, primaryFinish: null, notes: null, createdByUserId: "2", createdAt: new Date() });
  const shade = (shadeId, brand, shadeName, brandKeys, extra = {}) => ({ shadeId, brandId: "7", brand, shadeName, brandKeys, status: "active", category: "color", primaryFinish: "creme", finishFamily: "solid", ...extra });
  const rogue = ["rogue lacquer"];

  it("scores a text label as the one catalog shade with the same brand and name (case, apostrophes and punctuation ignored)", () => {
    const { rows, relabelled, ambiguous } = resolveTextLabels(
      [textRow("1", "Rogue Lacquer", "I'm a Haunt Mess"), textRow("2", "rogue  lacquer", "Fangtastic")],
      [shade("7820", "Rogue Lacquer", "I’m a haunt mess", rogue), shade("7774", "Rogue Lacquer", "Fangtastic", rogue)]
    );
    assert.equal(relabelled, 2);
    assert.equal(ambiguous, 0);
    assert.deepEqual(rows.map((r) => [r.shadeId, r.brand, r.shadeName]), [["7820", "Rogue Lacquer", "I’m a haunt mess"], ["7774", "Rogue Lacquer", "Fangtastic"]]);
    assert.equal(rows[0].labelStatus, "active");
    assert.equal(rows[0].labelCategory, "color");
    assert.equal(rows[0].labelBrandId, "7");
    const [sample] = toEvalSamples([rows[0]], []);
    assert.equal(sample.shadeId, 7820);
    assert.equal(sample.labelPoolEligible, true);
    assert.equal(sample.finishFamily, "solid");
  });

  it("matches the brand by alias", () => {
    const { rows } = resolveTextLabels([textRow("1", "Bee's Knees", "Degeneration")], [shade("5837", "Bee's Knees Lacquer", "Degeneration", ["bee's knees", "bee's knees lacquer"])]);
    assert.equal(rows[0].shadeId, "5837");
  });

  it("keeps the text label when no shade, another brand's shade or several shades match", () => {
    const { rows, relabelled, ambiguous } = resolveTextLabels(
      [textRow("1", "Rogue Lacquer", "Let's Get Dangerous"), textRow("2", "Swamp Gloss", "Fangtastic"), textRow("3", "Rogue Lacquer", "Twin")],
      [shade("1", "Rogue Lacquer", "Fangtastic", rogue), shade("2", "Rogue Lacquer", "Twin", rogue), shade("3", "Rogue Lacquer", "TWIN!", rogue)]
    );
    assert.deepEqual(rows.map((r) => r.shadeId), [null, null, null]);
    assert.equal(relabelled, 0);
    assert.equal(ambiguous, 1);
  });

  it("never changes a catalog label", () => {
    const row = { ...textRow("1", "Rogue Lacquer", "Fangtastic"), shadeId: "99" };
    const { rows, relabelled } = resolveTextLabels([row], [shade("7774", "Rogue Lacquer", "Fangtastic", rogue)]);
    assert.equal(rows[0], row);
    assert.equal(relabelled, 0);
  });
});

describe("parseArgs and formatSummary", () => {
  it("parses the flags and rejects unknown ones", () => {
    const args = parseArgs(["--limit", "3", "--only", "holo", "--verbose"]);
    assert.equal(args.limit, 3);
    assert.equal(args.only, "holo");
    assert.equal(args.verbose, true);
    assert.equal(args.labelDeployment, null);
    assert.equal(parseArgs(["--label-deployment", "gpt-eval"]).labelDeployment, "gpt-eval");
    assert.throws(() => parseArgs(["--label-deployment"]), /requires a value/);
    assert.throws(() => parseArgs(["--label-deployment", " "]), /requires a value/);
    assert.throws(() => parseArgs(["--limit", "0"]), /positive integer/);
    assert.throws(() => parseArgs(["--strategy", "x"]), /Unknown argument/);
  });

  it("prints rates, per-brand rows and the per-sample table when verbose", () => {
    const results = [
      { sampleId: 1, brand: "Holo Taco", shadeName: "A", inCatalog: true, outcome: "matched_correct", status: "matched", topEntityId: 42, candidateIds: [42], frames: 2, ms: 120, finishFamily: "holo", modelCalls: 3, labelDeployments: ["gpt-eval"], promptsFollowed: 2, adaptive: true, createCard: false },
    ];
    const text = formatSummary(summarize(results), results, true);
    assert.match(text, /Match rate:\s+100\.0%/);
    assert.match(text, /Holo Taco/);
    assert.match(text, /matched_correct/);
    assert.match(text, /Model calls per bottle: mean 3\.00 \/ median 3/);
    assert.match(text, /Labels read by:\s+gpt-eval \(1 bottle\(s\)\)/);
    assert.match(text, /Median frames needed:\s+2/);
    assert.match(text, /Create card \(not in catalog\): 0\.0%/);
    assert.match(text, /finish family/);
    assert.match(text, /holo/);
    for (const column of ["family", "calls", "prompts", "card"]) assert.match(text, new RegExp(`\\b${column}\\b`));
    assert.ok(!formatSummary(summarize(results), results, false).includes("candidates"));
  });
});
