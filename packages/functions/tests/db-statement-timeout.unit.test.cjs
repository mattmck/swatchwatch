/** #726: a statement cannot hold a pool connection for ever, and long jobs are left alone. */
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
