import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseBuildId } from "./build-id";

describe("parseBuildId", () => {
  it("keeps the deploy's commit and date", () => {
    assert.equal(parseBuildId("abc1234 (2026-12-25)"), "abc1234 (2026-12-25)");
  });

  it("is one trimmed line", () => {
    assert.equal(parseBuildId("  abc1234\r\n(2026-12-25)\n"), "abc1234 (2026-12-25)");
  });

  it("falls back to dev when the build sets nothing", () => {
    for (const value of [undefined, null, "", "  "]) assert.equal(parseBuildId(value), "dev");
  });
});
