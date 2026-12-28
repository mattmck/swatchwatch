/**
 * Admin Sources tab: migration 20261111120000000_admin-sources-brands, docs/schema.sql and the
 * shared ADMIN_AUDIT_ACTIONS list must agree (no database needed).
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ADMIN_AUDIT_ACTIONS, BRAND_PLATFORMS } = require("swatchwatch-shared");

const MIGRATION = fs.readFileSync(
  path.join(__dirname, "../migrations/20261111120000000_admin-sources-brands.sql"),
  "utf8",
);
const UP = MIGRATION.split("-- Down Migration")[0];
const MIGRATIONS = path.join(__dirname, "../migrations");
const upOf = (file) => fs.readFileSync(path.join(MIGRATIONS, file), "utf8").split("-- Down Migration")[0];
// `dev` and `dev-future` each rewrote the audit CHECK; this one puts their lists together (#1100).
const AUDIT_UNION = "20261228231500000_audit-actions-union.sql";
const SCHEMA = fs.readFileSync(path.join(__dirname, "../../../docs/schema.sql"), "utf8");

/** Quoted strings inside `CHECK (<column> IN (...))` of the named constraint or column. */
function quotedList(sql, anchorRegex) {
  const match = anchorRegex.exec(sql);
  assert.ok(match, `anchor ${anchorRegex} not found`);
  const rest = sql.slice(match.index);
  const open = rest.indexOf("IN (");
  assert.ok(open >= 0, "IN ( not found");
  const close = rest.indexOf("))", open);
  const body = rest.slice(open, close).replace(/--.*$/gm, "");
  return [...body.matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

describe("sources admin migration", () => {
  it("audit CHECK: the last migration that sets it, schema.sql and ADMIN_AUDIT_ACTIONS list the same actions", () => {
    const expected = [...ADMIN_AUDIT_ACTIONS].sort();
    assert.equal(expected.length, 22);
    const anchor = /admin_audit_event_action_check\s+CHECK/;
    const last = fs.readdirSync(MIGRATIONS).sort().filter((file) => anchor.test(upOf(file))).at(-1);
    assert.deepEqual(quotedList(upOf(last), anchor).sort(), expected);
    assert.deepEqual(quotedList(SCHEMA, anchor).sort(), expected);
  });

  it("each line's list was the 15 actions of this migration and its own, and none is lost in the union", () => {
    const anchor = /admin_audit_event_action_check\s+CHECK/;
    const first = quotedList(UP, anchor);
    assert.equal(first.length, 15);
    const added = {
      "20261227140504028_barcode-corrections.sql": ["feature_flag.update", "barcode.move", "barcode.retire", "barcode.promote", "barcode.dismiss"],
      "20261228220000000_runtime-setting-overrides.sql": ["setting.override", "setting.reset"],
    };
    for (const [file, own] of Object.entries(added)) assert.deepEqual(quotedList(upOf(file), anchor), [...first, ...own]);
    assert.deepEqual(quotedList(upOf(AUDIT_UNION), anchor), [...first, ...Object.values(added).flat()]);
    // Its Down is the list as it was just before.
    const down = fs.readFileSync(path.join(MIGRATIONS, AUDIT_UNION), "utf8").split("-- Down Migration")[1];
    assert.deepEqual(quotedList(down, anchor), [...first, "setting.override", "setting.reset"]);
  });

  it("platform CHECK matches the seven platforms", () => {
    const expected = [...BRAND_PLATFORMS].sort();
    assert.equal(expected.length, 7);
    const anchor = /CHECK \(platform IN/;
    assert.deepEqual(quotedList(UP, anchor).sort(), expected);
    assert.deepEqual(quotedList(SCHEMA, anchor).sort(), expected);
  });

  it("records the four known grants, each marked recordedByMigration and guarded", () => {
    for (const name of ["MooncatShopify", "CupcakePolishShopify", "EmilyDeMollyShopify", "CirqueColorsShopify"]) {
      assert.ok(UP.includes(`'${name}'`), `missing ${name}`);
    }
    assert.equal(UP.match(/NOT \(metadata \? 'permission'\)/g).length, 2);
    assert.equal(UP.match(/'recordedByMigration', '20261111120000000'/g).length, 2);
    assert.ok(UP.includes("'decidedAt', '2026-10-19'"));
    assert.ok(UP.includes("Acceptable use confirmed and signed off on 2026-10-19 (see notes)"));
    const down = MIGRATION.split("-- Down Migration")[1];
    assert.ok(down.includes("recordedByMigration"));
  });

  it("seeds the three known blockers and the Mooncat / Cupcake grants", () => {
    for (const needle of [
      "'ILNP'",
      "'KBShimmer'",
      "'I Scream Nails'",
      "'MooncatShopify'",
      "'CupcakePolishShopify'",
      '"recordedByMigration"',
    ]) {
      // recordedByMigration is a jsonb key written as a SQL string literal
      const found = MIGRATION.includes(needle) || (needle.startsWith('"') && MIGRATION.includes("'recordedByMigration'"));
      assert.ok(found, `missing ${needle}`);
    }
  });
});
