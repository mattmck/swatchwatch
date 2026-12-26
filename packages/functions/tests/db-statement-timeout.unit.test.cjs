/** The pool's settings: statement time limit (#726) and the check of the server's certificate. */
const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");

const { closePool, getPool, isRetryableConnectionError } = require("../dist/lib/db");

describe("statement timeout", () => {
  after(closePool);

  it("is past the 230 s HTTP limit and within the 10-minute function limit", () => {
    const { functionTimeout } = require("../host.json");
    assert.equal(functionTimeout, "00:10:00");
    const timeout = getPool().options.statement_timeout; // no connection is opened
    assert.ok(timeout > 230_000 && timeout < 600_000, String(timeout));
  });

  it("a cancelled statement is not run again", () => {
    const cancelled = Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" });
    assert.equal(isRetryableConnectionError(cancelled), false);
  });
});

describe("TLS to Postgres", () => {
  const host = process.env.PGHOST;
  after(async () => {
    await closePool();
    if (host === undefined) delete process.env.PGHOST;
    else process.env.PGHOST = host;
  });

  it("checks an Azure server's certificate and is off for a local database", async () => {
    for (const [name, ssl] of [
      ["example.postgres.database.azure.com", { rejectUnauthorized: true }],
      ["localhost", undefined],
    ]) {
      await closePool();
      process.env.PGHOST = name;
      assert.deepEqual(getPool().options.ssl, ssl, name);
    }
  });
});
