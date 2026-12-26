/**
 * One photo's time budget (#670): the abort signal the frame handler passes down stops the OCR poll
 * and the model retries, and a closed sticker pick that fails keeps the open read. No network: the
 * global fetch is stubbed.
 */
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const dbPath = path.resolve(__dirname, "../dist/lib/db.js");
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: { query: async () => ({ rows: [], rowCount: 0 }), transaction: async (cb) => cb({}), getPool: () => ({}) },
};

const { sleepUnlessAborted } = require("../dist/lib/abortable-sleep");
const { extractTextFromImage } = require("../dist/lib/ocr");
const aiColorDetection = require("../dist/lib/ai-color-detection");
const { readStickerWithVision } = require("../dist/lib/sticker-read");

const ENV = {
  AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT: "https://di.example.test",
  AZURE_DOCUMENT_INTELLIGENCE_KEY: "unit-key",
  AZURE_OPENAI_ENDPOINT: "https://aoai.example.test/",
  AZURE_OPENAI_KEY: "unit-key",
  AZURE_OPENAI_DEPLOYMENT: "unit-deployment",
};
const realFetch = global.fetch;
const realRequest = aiColorDetection.requestAzureOpenAIChatCompletion;
let savedEnv;

beforeEach(() => {
  savedEnv = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
  Object.assign(process.env, ENV);
});

afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  global.fetch = realFetch;
  aiColorDetection.requestAzureOpenAIChatCompletion = realRequest;
});

const response = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (name) => headers[name.toLowerCase()] ?? null },
  json: async () => body,
  text: async () => JSON.stringify(body),
});

describe("sleepUnlessAborted", () => {
  it("resolves as soon as the signal aborts, and at once when it already has", async () => {
    const controller = new AbortController();
    setImmediate(() => controller.abort());
    const started = Date.now();
    await sleepUnlessAborted(60_000, controller.signal);
    await sleepUnlessAborted(60_000, controller.signal);
    assert.ok(Date.now() - started < 1_000);
  });
});

describe("OCR inside a time budget", () => {
  it("stops polling and returns null once the budget runs out", async () => {
    const controller = new AbortController();
    let calls = 0;
    global.fetch = async (_url, init) => {
      calls += 1;
      if (init.method === "POST") return response(202, {}, { "operation-location": "https://di.example.test/op/1" });
      throw new Error("no poll expected");
    };
    setTimeout(() => controller.abort(), 20);
    const started = Date.now();
    let failures = 0;
    const result = await extractTextFromImage("data:image/png;base64,AAAA", {
      signal: controller.signal,
      onFailure: () => (failures += 1),
    });
    assert.equal(result, null);
    assert.equal(failures, 1, "the caller is told that OCR did not complete (#758)");
    assert.equal(calls, 1, "the submit only: the wait before the first poll was cut short");
    assert.ok(Date.now() - started < 900);
  });
});

describe("a model call inside a time budget", () => {
  const request = { buildPayload: () => ({ messages: [] }), logLabel: "unit" };

  it("does not sit out a 429 Retry-After past the budget, and does not retry", async () => {
    const controller = new AbortController();
    let calls = 0;
    global.fetch = async () => {
      calls += 1;
      return response(429, {}, { "retry-after": "60" });
    };
    setTimeout(() => controller.abort(), 20);
    const started = Date.now();
    await assert.rejects(
      aiColorDetection.requestAzureOpenAIChatCompletion(request, { signal: controller.signal, onLog: () => undefined }),
      { name: "AbortError" }
    );
    assert.equal(calls, 1);
    assert.ok(Date.now() - started < 1_000);
  });

  it("sends nothing when the budget is already spent", async () => {
    let calls = 0;
    global.fetch = async () => {
      calls += 1;
      return response(200, {});
    };
    await assert.rejects(
      aiColorDetection.requestAzureOpenAIChatCompletion(request, {
        signal: AbortSignal.abort(),
        onLog: () => undefined,
      })
    );
    assert.equal(calls, 0);
  });
});

describe("sticker read with a failed closed pick", () => {
  it("keeps what the open read printed", async () => {
    let calls = 0;
    aiColorDetection.requestAzureOpenAIChatCompletion = async () => {
      calls += 1;
      if (calls === 2) throw new Error("This operation was aborted");
      return {
        provider: "azure-openai",
        content: JSON.stringify({ printedName: "Moon Dust", nameComplete: true, confidence: 0.8 }),
        usage: null,
        deployment: "unit-deployment",
      };
    };
    const read = await readStickerWithVision(
      {
        imageDataUri: "data:image/png;base64,AAAA",
        surface: "bottom",
        brandName: "Holo Taco",
        shadeNames: ["Unicorn Skin"],
        finishCatalog: { finishes: [], aliases: new Map() },
      },
      { onLog: () => undefined }
    );
    assert.equal(calls, 2);
    assert.equal(read.printedName, "Moon Dust");
    assert.equal(read.closestListed, null);
    assert.equal(read.pickVerified, false);
  });
});
