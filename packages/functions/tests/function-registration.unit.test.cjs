/** Every file in src/functions has to be loaded by src/index.ts: the host answers 404 for one that is not. */
const { it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

it("src/index.ts loads every function file", () => {
  const src = path.join(__dirname, "..", "src");
  const index = fs.readFileSync(path.join(src, "index.ts"), "utf8");
  const missing = fs
    .readdirSync(path.join(src, "functions"))
    .filter((file) => file.endsWith(".ts"))
    .map((file) => file.replace(/\.ts$/, ""))
    .filter((name) => !index.includes(`'./functions/${name}'`) && !index.includes(`"./functions/${name}"`));
  assert.deepEqual(missing, []);
});
