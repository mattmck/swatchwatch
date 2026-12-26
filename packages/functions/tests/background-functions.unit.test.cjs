/** Timers and queue consumers can be left out of an app as a whole (#885). */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

/** What a fresh process registers with the Functions host, given `BACKGROUND_FUNCTIONS_DISABLED`. */
function registered(value) {
  const script = `
    const { app } = require("@azure/functions");
    const seen = { http: [], timer: [], storageQueue: [] };
    for (const kind of Object.keys(seen)) app[kind] = (name) => seen[kind].push(name);
    require("./dist/index.js");
    process.stdout.write("\\n@@" + JSON.stringify(seen));
    process.exit(0);`;
  const env = { ...process.env, APPLICATIONINSIGHTS_CONNECTION_STRING: "" };
  delete env.BACKGROUND_FUNCTIONS_DISABLED;
  if (value !== undefined) env.BACKGROUND_FUNCTIONS_DISABLED = value;
  const out = execFileSync(process.execPath, ["-e", script], { cwd: ROOT, env, encoding: "utf8" });
  return JSON.parse(out.slice(out.lastIndexOf("@@") + 2));
}

describe("BACKGROUND_FUNCTIONS_DISABLED", () => {
  const normal = registered(undefined);

  it("registers every timer and queue consumer by default", () => {
    assert.ok(normal.timer.includes("ingestion-ai-batch-poller"));
    assert.deepEqual([...normal.storageQueue].sort(), ["ingestion-job-poison", "ingestion-job-worker"]);
    assert.deepEqual(registered("false"), normal);
  });

  it("leaves them all out when true, and keeps every HTTP route", () => {
    const disabled = registered("true");
    assert.deepEqual([disabled.timer, disabled.storageQueue], [[], []]);
    assert.deepEqual(disabled.http, normal.http);
  });

  it("matches the count Terraform uses for the Flex connection check", () => {
    const variables = fs.readFileSync(path.join(ROOT, "../../infrastructure/main.tf"), "utf8");
    const count = Number(variables.match(/background_function_count\s*=\s*(\d+)/)?.[1]);
    assert.equal(count, normal.timer.length + normal.storageQueue.length);
  });

  it("is used by every timer and queue registration", () => {
    const dir = path.join(ROOT, "src/functions");
    for (const file of fs.readdirSync(dir)) {
      assert.doesNotMatch(fs.readFileSync(path.join(dir, file), "utf8"), /\bapp\.(timer|storageQueue)\(/, file);
    }
  });
});
