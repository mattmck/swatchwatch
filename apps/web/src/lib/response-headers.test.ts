import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

test("the site limits framing and device permissions, and still allows its own renewal iframe and camera", () => {
  const file = path.join(__dirname, "../../public/staticwebapp.config.json");
  const { globalHeaders: headers } = JSON.parse(readFileSync(file, "utf8")) as { globalHeaders: Record<string, string> };
  // Token renewal loads /blank.html in a hidden iframe: 'none' or DENY would sign people out.
  assert.match(headers["content-security-policy"], /frame-ancestors 'self'/);
  assert.equal(headers["x-frame-options"], "SAMEORIGIN");
  assert.match(headers["permissions-policy"], /camera=\(self\)/);
});
