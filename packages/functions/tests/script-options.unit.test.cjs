/** A mistyped option of a job script stops it before any request (#915, scripts/known-options.cjs). */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { parseNameDuplicateBody } = require("../dist/lib/name-duplicates");

/** Runs a script against a server that counts its requests. */
async function run(t, script, args) {
  let requests = 0;
  const server = http.createServer((_request, response) => {
    requests += 1;
    response.writeHead(500).end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const child = spawn(process.execPath, [path.join(__dirname, "..", "scripts", script), ...args], {
    env: { ...process.env, API_BASE_URL: `http://127.0.0.1:${server.address().port}/api`, ADMIN_BEARER_TOKEN: "dev:1" },
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  const code = await new Promise((resolve) => child.on("close", resolve));
  return { code, stderr, requests };
}

for (const [script, args, option] of [
  ["dedupe-name-duplicates.cjs", ["--write", "--pairs=5-8378"], "--pairs=5-8378"],
  ["dedupe-name-duplicates.cjs", ["--write", "--pair", "5-8378"], "--pair"],
  ["dedupe-name-duplicates.cjs", ["--write", "5-8378"], "5-8378"],
  ["backfill-brand-store-rejected.cjs", ["--write", "--sources=OrlyShopify"], "--sources=OrlyShopify"],
  ["backfill-brand-store-rejected.cjs", ["--sources", "--write"], "--sources"],
  ["dedupe-gallery-images.cjs", ["--write", "--shade=12"], "--shade=12"],
  ["backfill-private-matches.cjs", ["--write", "--after=12"], "--after=12"],
  ["eval-color-search.cjs", ["--colors=C4113C"], "--colors=C4113C"],
  ["eval-color-search.cjs", ["--colors", "red"], "#RED"],
]) {
  test(`${script} ${args.join(" ")} stops before the first request`, async (t) => {
    const { code, stderr, requests } = await run(t, script, args);
    assert.equal(requests, 0);
    assert.equal(code, 2);
    assert.ok(stderr.includes(option), stderr);
  });
}

test("eval-color-search.cjs has no default API: it stops without one, or without a token", () => {
  const { API_BASE_URL: _base, API_TOKEN: _token, ...env } = process.env;
  for (const extra of [{}, { API_BASE_URL: "http://127.0.0.1:9/api" }, { API_TOKEN: "dev:1" }]) {
    const { status, stderr } = spawnSync(process.execPath, [path.join(__dirname, "..", "scripts", "eval-color-search.cjs")], {
      env: { ...env, ...extra },
      encoding: "utf8",
    });
    assert.equal(status, 2);
    assert.match(stderr, /Set API_BASE_URL .* and API_TOKEN/);
  }
});

test("known options still reach the API", async (t) => {
  const { requests } = await run(t, "dedupe-name-duplicates.cjs", ["--write", "--pairs", "5-8378", "--after", "0", "--limit", "5"]);
  assert.equal(requests, 1);
});

test("the same-name job refuses a request field it does not know", () => {
  assert.match(String(parseNameDuplicateBody({ dryRun: false, approvedPair: [[5, 8378]] })), /approvedPair/);
  assert.equal(typeof parseNameDuplicateBody({ afterBrandId: 0, limit: 5, dryRun: false, approvedPairs: [[5, 8378]] }), "object");
});

for (const script of ["eval-dupe-rates.cjs", "eval-dupe-pairs.cjs"]) {
  test(`${script} reads no database that was not named (#1041)`, async () => {
    const env = { ...process.env };
    // Neither may stand in for it: they name the database of some other work.
    delete env.DATABASE_URL;
    env.PGDATABASE = "swatchwatch";
    const args = script === "eval-dupe-pairs.cjs" ? ["--out", path.join(require("node:os").tmpdir(), "dupe-pairs-unused")] : [];
    const child = spawn(process.execPath, [path.join(__dirname, "..", "scripts", script), ...args], { env });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    assert.equal(await new Promise((resolve) => child.on("close", resolve)), 2);
    assert.match(stderr, /Set DATABASE_URL/);
  });
}
