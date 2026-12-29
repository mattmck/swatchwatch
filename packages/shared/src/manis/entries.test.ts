import { it } from "node:test";
import assert from "node:assert/strict";
import { oncePerRole } from "./entries";

it("oncePerRole keeps the first of a polish in a role, in order", () => {
  const entries = [
    { shadeId: "1", role: "color", n: 1 },
    { shadeId: "2", role: "accent", n: 2 },
    { shadeId: "2", role: "accent", n: 3 },
    { shadeId: "2", role: "topper", n: 4 },
  ] as const;
  assert.deepEqual(oncePerRole(entries).map((e) => e.n), [1, 2, 4]);
});
