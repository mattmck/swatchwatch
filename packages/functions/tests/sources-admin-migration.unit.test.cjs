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
// Re-stamped after `dev`'s for the join (#1190), it carries the actions of both lines, so no
// migration is needed to put their lists together (#1100).
const AUDIT_BARCODES = "20261231084007000_barcode-corrections.sql";
// The last migration that sets the audit CHECK: the admin "Delete account" action (#1214).
const AUDIT_LAST = "20270102015908823_admin-delete-account-audit.sql";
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
    assert.equal(expected.length, 23);
    const anchor = /admin_audit_event_action_check\s+CHECK/;
    const last = fs.readdirSync(MIGRATIONS).sort().filter((file) => anchor.test(upOf(file))).at(-1);
    assert.deepEqual(quotedList(upOf(last), anchor).sort(), expected);
    assert.deepEqual(quotedList(SCHEMA, anchor).sort(), expected);
  });

  it("each migration that sets the list keeps the actions of those before it, in Up and in Down", () => {
    const anchor = /admin_audit_event_action_check\s+CHECK/;
    const first = quotedList(UP, anchor);
    assert.equal(first.length, 15);
    const downOf = (file) => fs.readFileSync(path.join(MIGRATIONS, file), "utf8").split("-- Down Migration")[1];
    // In the order they run. Each Down is the list before it; each Up is that list and its own actions.
    const barcode = ["barcode.move", "barcode.retire", "barcode.promote", "barcode.dismiss"];
    const steps = [
      ["20261228220000000_runtime-setting-overrides.sql", ["setting.override", "setting.reset"], []],
      // Its Up allows the barcode actions too: a database that ran the old names runs it again with such rows.
      ["20261231084000000_feature-flags.sql", ["feature_flag.update"], barcode],
      [AUDIT_BARCODES, barcode, []],
      [AUDIT_LAST, ["user.delete"], []],
    ];
    let before = first;
    for (const [file, own, ahead] of steps) {
      assert.deepEqual(quotedList(upOf(file), anchor), [...before, ...own, ...ahead], file);
      assert.deepEqual(quotedList(downOf(file), anchor), before, `${file}, Down`);
      before = [...before, ...own];
    }
    const setters = fs.readdirSync(MIGRATIONS).sort().filter((file) => anchor.test(upOf(file)));
    assert.deepEqual(setters.slice(-4), steps.map(([file]) => file), "nothing sets the list between or after them");
  });

  it("the Down of the admin delete-account migration never deletes audit rows (#1214)", () => {
    const down = fs.readFileSync(path.join(MIGRATIONS, AUDIT_LAST), "utf8").split("-- Down Migration")[1];
    const statements = down.replace(/--.*$/gm, "");
    assert.doesNotMatch(statements, /DELETE\s+FROM/i, "a user.delete row is the only record of an admin's deletion");
    // It narrows the CHECK only when no such row exists.
    assert.match(statements, /IF EXISTS \(SELECT 1 FROM admin_audit_event WHERE action = 'user\.delete'\) THEN\s+RAISE NOTICE/);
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
