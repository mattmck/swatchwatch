/**
 * Stores whose terms forbid automated reading, read by the owner's decision of 2026-12-28 (#1073): every
 * such row is registered disabled and pending, says so, and claims no store OK.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { resolve } = require("node:path");

const { CONNECTOR_SOURCES_PENDING_APPROVAL } = require("../dist/lib/connectors/registry");
const { SHOPIFY_SOURCES_PENDING_APPROVAL } = require("../dist/lib/connectors/shopify-generic");
const { createConnector } = require("../dist/lib/connectors/factories");
const { readSourceSettings } = require("../dist/lib/source-settings");

const REPO = resolve(__dirname, "../../..");
const MIGRATIONS = resolve(__dirname, "../migrations");
const read = (path) => readFileSync(resolve(REPO, path), "utf8");

/** Every row of a data_source INSERT: name → base URL, terms link, enabled and metadata. */
function rowsOf(sql) {
  const rows = [...sql.matchAll(/\(\n    '(\w+)',\n    'api',\n    '([^']*)',\n    (?:'(?:[^']|'')*'|NULL),\n    ('[^']*'|NULL),\n    (true|false),\n    '(\{.*\})'::jsonb/g)];
  return new Map(rows.map(([, name, base, terms, enabled, json]) => [name, { base, terms, enabled, metadata: JSON.parse(json.replaceAll("''", "'")) }]));
}
const readable = [...rowsOf(read("docs/seed_data_sources.sql"))].filter(([, row]) => /THE STORE'S TERMS DO NOT ALLOW THIS/.test(row.metadata.notes));

describe("sources read against the terms", () => {
  it("are found in the seed", () => assert.ok(readable.length >= 1));

  for (const [name, { base, terms, enabled, metadata }] of readable) {
    it(`${name} is off and pending, says so, and has a reader`, () => {
      assert.equal(enabled, "false");
      assert.equal(metadata.pendingApproval, true);
      assert.equal(metadata.imagesPermitted, true);
      for (const key of ["permission", "robotsOverride", "blocked"]) assert.equal(key in metadata, false, key);
      assert.match(metadata.notes, /by the owner's decision of 2026-12-28, without a store OK/);
      assert.doesNotMatch(metadata.notes, /Acceptable use confirmed/);
      assert.notEqual(terms, "NULL");
      assert.equal(CONNECTOR_SOURCES_PENDING_APPROVAL.has(name) || SHOPIFY_SOURCES_PENDING_APPROVAL.has(name), true);
      assert.ok(createConnector(name, base, readSourceSettings(metadata, name)));
    });

    it(`${name}'s migration inserts the same row, insert-only, and its Down touches only that row`, () => {
      const file = readdirSync(MIGRATIONS).find((entry) => readFileSync(resolve(MIGRATIONS, entry), "utf8").includes(`\n    '${name}',\n`));
      const [up, down] = readFileSync(resolve(MIGRATIONS, file), "utf8").split("-- Down Migration");
      const id = file.split("_")[0];
      const { insertedByMigration, ...inserted } = rowsOf(up).get(name).metadata;
      assert.equal(insertedByMigration, id);
      assert.deepEqual(inserted, metadata);
      assert.match(up, /ON CONFLICT \(name\) DO NOTHING/);
      assert.ok(down.includes(`'${id}'`));
    });
  }
});
