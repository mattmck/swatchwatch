import { it } from "node:test";
import assert from "node:assert/strict";
import { privateImageOutcome } from "./private-image";

it("a private image is ready, denied to anyone but its owner, or failed", () => {
  assert.deepEqual([200, 204, 401, 403, 404, 500, 302].map(privateImageOutcome), ["ready", "ready", "denied", "denied", "error", "error", "error"]);
});
