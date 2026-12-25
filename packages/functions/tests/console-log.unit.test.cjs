const { afterEach, beforeEach, describe, it, mock } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { format, inspect } = require("node:util");
const { logItem, printConsoleObjectsOnOneLine } = require("../dist/lib/console-log");

const HOST_VARS = ["WEBSITE_INSTANCE_ID", "WEBSITE_HOSTNAME"];

describe("logItem (#644)", () => {
  let saved;
  let log;
  beforeEach(() => {
    saved = Object.fromEntries(HOST_VARS.map((name) => [name, process.env[name]]));
    for (const name of HOST_VARS) delete process.env[name];
    log = mock.method(console, "log", () => {});
  });
  afterEach(() => {
    log.mock.restore();
    for (const name of HOST_VARS) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  it("prints on a developer's machine, including under Core Tools", () => {
    process.env.WEBSITE_HOSTNAME = "localhost:7071";
    logItem("[X] Found existing image 1");
    logItem("[X] selection", { candidates: 3 });
    logItem("[X] no data", "");
    assert.deepEqual(
      log.mock.calls.map((call) => call.arguments),
      [["[X] Found existing image 1"], ["[X] selection", { candidates: 3 }], ["[X] no data"]]
    );
  });

  it("prints nothing when hosted in Azure", () => {
    process.env.WEBSITE_INSTANCE_ID = "abc123";
    logItem("[X] Found existing image 1");
    logItem("[X] selection", { candidates: 3 });
    assert.equal(log.mock.callCount(), 0);
  });
});

describe("printConsoleObjectsOnOneLine (#644)", () => {
  const defaults = { breakLength: inspect.defaultOptions.breakLength, compact: inspect.defaultOptions.compact };
  afterEach(() => Object.assign(inspect.defaultOptions, defaults));

  it("keeps a wide object, with nested arrays and objects, on one line", () => {
    const data = {
      externalId: "1234567890",
      chosenImageUrl: `https://cdn.example.com/${"a".repeat(80)}.jpg`,
      counts: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      images: [{ url: "b".repeat(80) }, { url: "c".repeat(80) }],
    };
    assert.ok(format("message", data).split("\n").length > 5, "Node's default spreads it over many lines");
    printConsoleObjectsOnOneLine();
    const line = format("message", data);
    assert.equal(line.split("\n").length, 1);
    assert.ok(line.includes("externalId: '1234567890'"));
  });
});

describe("host.json log levels (#644)", () => {
  const { logging } = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "host.json"), "utf8"));

  it("keeps the host's own storage requests out of telemetry", () => {
    assert.equal(logging.logLevel["Azure.Core"], "Warning");
    assert.equal(logging.logLevel["Microsoft.AspNetCore.Mvc.StatusCodeResult"], "Warning");
  });

  it("still records function logs, requests and exceptions unsampled", () => {
    for (const category of ["default", "Function", "Host.Results", "Host.Aggregator"]) {
      assert.equal(logging.logLevel[category], "Information", category);
    }
    // console.warn and console.error reach the host as Information lines of this category, so
    // raising its level would silently drop them.
    assert.equal(logging.logLevel["Host.Function.Console"], undefined);
    const excluded = logging.applicationInsights.samplingSettings.excludedTypes.split(";");
    for (const type of ["Request", "Exception", "Trace"]) assert.ok(excluded.includes(type), type);
  });
});
