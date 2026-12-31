/** Every file in src/functions has to be loaded by src/index.ts: the host answers 404 for one that is not. */
const { it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

it("src/index.ts loads every function file", () => {
  const src = path.join(__dirname, "..", "src");
  const index = fs.readFileSync(path.join(src, "index.ts"), "utf8");
  // At the start of a line, so that a commented-out one does not count.
  const loaded = new Set([...index.matchAll(/^(?:import|export \* from) ['"]\.\/functions\/([\w-]+)['"]/gm)].map((m) => m[1]));
  const missing = fs
    .readdirSync(path.join(src, "functions"))
    .filter((file) => file.endsWith(".ts"))
    .map((file) => file.replace(/\.ts$/, ""))
    .filter((name) => !loaded.has(name));
  assert.deepEqual(missing, []);
});
