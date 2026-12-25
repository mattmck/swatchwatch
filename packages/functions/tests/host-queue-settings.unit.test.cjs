const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const host = require("../host.json");

describe("host.json queue retries", () => {
  it("waits before redelivering a failed message, so a short outage does not use up every try", () => {
    // The default is zero: the message reappears at once and reaches the poison queue in seconds.
    assert.equal(host.extensions.queues.visibilityTimeout, "00:00:30");
  });
});
