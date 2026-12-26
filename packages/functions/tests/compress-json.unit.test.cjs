/** Gzip of large JSON answers (lib/compress-json.ts), used by GET /api/polishes. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { gunzipSync } = require("node:zlib");
const { acceptsGzip, withGzipJson } = require("../dist/lib/compress-json");

const request = (acceptEncoding) => ({ headers: new Headers(acceptEncoding ? { "accept-encoding": acceptEncoding } : {}) });
const large = { polishes: Array.from({ length: 100 }, (_, id) => ({ id, brand: "Åsa & Co" })) };
const run = (response, acceptEncoding) => withGzipJson(async () => response)(request(acceptEncoding), {});

test("acceptsGzip reads the header's list and its refusals", () => {
  for (const yes of ["gzip", "br, GZIP", "deflate, gzip;q=0.5"]) assert.equal(acceptsGzip(yes), true, yes);
  for (const no of [null, "", "br", "gzip;q=0", "gzip; q=0.0", "x-gzip"]) assert.equal(acceptsGzip(no), false, String(no));
});

test("a large answer is compressed and keeps its status and headers", async () => {
  const res = await run({ status: 200, headers: { "X-Kept": "1" }, jsonBody: large }, "gzip, br");
  assert.equal(res.status, 200);
  assert.equal(res.jsonBody, undefined);
  assert.equal(res.headers.get("content-encoding"), "gzip");
  assert.equal(res.headers.get("content-type"), "application/json");
  assert.equal(res.headers.get("vary"), "Accept-Encoding");
  assert.equal(res.headers.get("x-kept"), "1");
  assert.deepEqual(JSON.parse(gunzipSync(res.body).toString()), large);
});

test("a small answer, a client without gzip and an answer that is no JSON are left alone", async () => {
  assert.deepEqual((await run({ status: 404, jsonBody: { error: "x" } }, "gzip")).jsonBody, { error: "x" });
  assert.deepEqual((await run({ jsonBody: large })).jsonBody, large);
  const csv = { status: 200, body: "a,b" };
  assert.equal(await run(csv, "gzip"), csv);
});
