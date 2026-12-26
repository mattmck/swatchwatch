/** Every data source has a name for people (`metadata.displayName`), in the seed and the migration alike. */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");

const SEED = readFileSync(resolve(__dirname, "../../../docs/seed_data_sources.sql"), "utf8");
const MIGRATION = readFileSync(resolve(__dirname, "../migrations/20261226211438332_source-display-names.sql"), "utf8");

const seeded = new Map(
  [...SEED.matchAll(/\(\n    '([A-Za-z0-9_]+)',\n    '(?:api|manual)',[\s\S]*?\n    '(\{.*\})'::jsonb\n  \)/g)].map(
    ([, name, metadata]) => [name, JSON.parse(metadata.replaceAll("''", "'"))]
  )
);

describe("data source display names", () => {
  it("every seeded source has one, and it is not the stored name", () => {
    assert.equal(seeded.size, SEED.split("::jsonb\n  )").length - 1, "every seed row was read");
    for (const [name, metadata] of seeded) {
      assert.ok(metadata.displayName?.trim(), `${name} needs metadata.displayName (what an admin sees)`);
      assert.doesNotMatch(metadata.displayName, /(Shopify|WooCommerce|BigCartel|Sitemap|Feed)$/, name);
    }
  });

  it("the migration stores the same names in databases that exist already", () => {
    const [up, down] = MIGRATION.split("-- Down Migration");
    const names = (sql) =>
      [...sql.matchAll(/^    \('((?:[^']|'')+)', '((?:[^']|'')+)'\)/gm)].map(([, name, display]) => [name, display.replaceAll("''", "'")]);
    assert.ok(names(up).length >= 91);
    for (const [name, display] of names(up)) assert.equal(seeded.get(name)?.displayName, display, name);
    assert.deepEqual(names(down), names(up));
  });
});
