/**
 * Name-key dedupe (lib/name-duplicates.ts, #552): the merge plan and request parsing. The batch's
 * SQL runs against a real Postgres in tests/name-duplicates.e2e.test.cjs.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { shadeNameKey } = require("swatchwatch-shared");

const { parseNameDuplicateBody, planNameDuplicateMerges, runNameDuplicateBatch } = require("../dist/lib/name-duplicates");

const ILNP = 7;
const OPI = 8;

function row(shadeId, brandId, name, extra = {}) {
  return {
    shadeId,
    brandId,
    brand: brandId === ILNP ? "ILNP" : "OPI",
    name,
    nameKey: shadeNameKey(name),
    productCategory: "color",
    authority: "retailer",
    userShade: false,
    adminEdit: false,
    holders: 0,
    aliases: [],
    ...extra,
  };
}

const pairs = (plan) => plan.merges.map((merge) => [merge.sourceShadeId, merge.targetShadeId, merge.reason]);
const kept = (plan) => plan.kept.map((entry) => [entry.shadeId, entry.targetShadeId, entry.reason]);

describe("planNameDuplicateMerges", () => {
  it("merges the retailer copy of ILNP Curtain Call into the brand-store shade (#552)", () => {
    const plan = planNameDuplicateMerges([
      row(13716, ILNP, "Curtain Call", { authority: "brand_store" }),
      row(14476, ILNP, "Curtain Call", { holders: 3 }),
    ]);
    assert.equal(plan.groups, 1);
    assert.deepEqual(plan.merges, [
      {
        brand: "ILNP",
        key: "curtaincall",
        sourceShadeId: 14476,
        sourceName: "Curtain Call",
        targetShadeId: 13716,
        targetName: "Curtain Call",
        reason: "brand_store_shade",
      },
    ]);
    assert.deepEqual(plan.kept, []);
    assert.deepEqual(plan.skipped, []);
  });

  it("prefers the brand-store shade even when the retailer copy is older and more held", () => {
    const plan = planNameDuplicateMerges([
      row(10, ILNP, "Curtain Call", { holders: 40 }),
      row(20, ILNP, "curtain  call", { authority: "brand_store" }),
      row(30, ILNP, "Curtain-Call"),
    ]);
    assert.deepEqual(pairs(plan), [
      [10, 20, "brand_store_shade"],
      [30, 20, "brand_store_shade"],
    ]);
  });

  it("groups by the name key: punctuation, apostrophes and & / and never split a polish", () => {
    const plan = planNameDuplicateMerges([
      row(1, ILNP, "Sip Back & Relax", { authority: "brand_store" }),
      row(2, ILNP, "Sip Back And Relax"),
      row(3, ILNP, "E=mc^2", { authority: "brand_store" }),
      row(4, ILNP, "E = mc\u00b2"),
      row(5, ILNP, "You're A Doll", { authority: "brand_store" }),
      row(6, ILNP, "You\u2019re a doll"),
      // Another brand's shade of the same name is another group, and a single shade is no group.
      row(7, OPI, "Sip Back & Relax", { authority: "brand_store" }),
      row(8, ILNP, "Sip Back"),
    ]);
    assert.equal(plan.groups, 3);
    assert.deepEqual(pairs(plan), [
      [2, 1, "brand_store_shade"],
      [4, 3, "brand_store_shade"],
      [6, 5, "brand_store_shade"],
    ]);
  });

  it("folds retailer copies into the most held one when the brand store has none", () => {
    const plan = planNameDuplicateMerges([
      row(1, ILNP, "Mega"),
      row(2, ILNP, "MEGA", { holders: 2 }),
      row(3, ILNP, "mega", { holders: 2 }),
    ]);
    assert.deepEqual(pairs(plan), [
      [1, 2, "retailer_copy"],
      [3, 2, "retailer_copy"],
    ]);
  });

  it("skips a group with several brand-store shades", () => {
    const plan = planNameDuplicateMerges([
      row(1, OPI, "Big Apple Red", { authority: "brand_store" }),
      row(2, OPI, "Big Apple Red", { authority: "brand_store" }),
      row(3, OPI, "Big Apple Red"),
    ]);
    assert.deepEqual(plan.merges, []);
    assert.deepEqual(plan.skipped, [
      { brand: "OPI", key: "bigapplered", shadeIds: [1, 2, 3], reason: "several_brand_store_shades" },
    ]);
  });

  it("never merges away a user, approved or admin-edited shade", () => {
    const plan = planNameDuplicateMerges([
      row(1, ILNP, "Mega", { authority: "brand_store" }),
      row(2, ILNP, "Mega", { userShade: true }),
      row(3, ILNP, "Mega", { adminEdit: true }),
      row(4, ILNP, "Mega"),
    ]);
    assert.deepEqual(pairs(plan), [[4, 1, "brand_store_shade"]]);
    assert.deepEqual(kept(plan), [
      [2, 1, "user_or_approved_shade"],
      [3, 1, "admin_edit"],
    ]);
  });

  it("makes a protected retailer copy the survivor when the brand store has no shade", () => {
    const plan = planNameDuplicateMerges([
      row(1, ILNP, "Mega", { holders: 9 }),
      row(2, ILNP, "Mega", { adminEdit: true }),
      row(3, ILNP, "Mega", { userShade: true }),
    ]);
    assert.deepEqual(pairs(plan), [[1, 2, "retailer_copy"]]);
    assert.deepEqual(kept(plan), [[3, 2, "user_or_approved_shade"]]);
  });

  it("keeps shades with differing vendor codes apart", () => {
    const plan = planNameDuplicateMerges([
      row(1, OPI, "Big Apple Red", { authority: "brand_store", aliases: ["NLN25", "Big Apple"] }),
      row(2, OPI, "Big Apple Red", { aliases: ["ISLN25"] }),
      row(3, OPI, "Big Apple Red", { aliases: ["nln25", "OPI Big Apple Red - #NLN25"] }),
      row(4, OPI, "Big Apple Red"),
    ]);
    assert.deepEqual(pairs(plan), [
      [3, 1, "brand_store_shade"],
      [4, 1, "brand_store_shade"],
    ]);
    assert.deepEqual(kept(plan), [[2, 1, "vendor_code_differs"]]);
  });

  it("merges neither copy when their codes differ and the survivor has no code to decide", () => {
    const plan = planNameDuplicateMerges([
      row(1, OPI, "Twin", { authority: "brand_store" }),
      row(2, OPI, "Twin", { aliases: ["NLN25"] }),
      row(3, OPI, "Twin", { aliases: ["ISLN25"] }),
      row(4, OPI, "Twin"),
    ]);
    assert.deepEqual(pairs(plan), [[4, 1, "brand_store_shade"]]);
    assert.deepEqual(kept(plan), [
      [2, 1, "vendor_code_differs"],
      [3, 1, "vendor_code_differs"],
    ]);
  });

  it("a protected copy with another code still keeps a coded copy out of a code-free survivor", () => {
    const plan = planNameDuplicateMerges([
      row(1, OPI, "Twin", { authority: "brand_store" }),
      row(2, OPI, "Twin", { aliases: ["NLN25"] }),
      row(3, OPI, "Twin", { aliases: ["ISLN25"], adminEdit: true }),
    ]);
    assert.deepEqual(pairs(plan), []);
    assert.deepEqual(kept(plan), [
      [2, 1, "vendor_code_differs"],
      [3, 1, "admin_edit"],
    ]);
    // A copy of another category is another product anyway: its code decides nothing.
    const otherCategory = planNameDuplicateMerges([
      row(1, OPI, "Twin", { authority: "brand_store" }),
      row(2, OPI, "Twin", { aliases: ["NLN25"] }),
      row(3, OPI, "Twin", { aliases: ["ISLN25"], productCategory: "top_coat" }),
    ]);
    assert.deepEqual(pairs(otherCategory), [[2, 1, "brand_store_shade"]]);
  });

  it("keeps a copy of another product category", () => {
    const plan = planNameDuplicateMerges([
      row(1, ILNP, "Glossy", { authority: "brand_store", productCategory: "top_coat" }),
      row(2, ILNP, "Glossy"),
    ]);
    assert.deepEqual(plan.merges, []);
    assert.deepEqual(kept(plan), [[2, 1, "category_mismatch"]]);
  });

  it("ignores rows without a name key", () => {
    const plan = planNameDuplicateMerges([row(1, ILNP, "", { nameKey: "" }), row(2, ILNP, " ", { nameKey: "" })]);
    assert.deepEqual(plan, { groups: 0, merges: [], kept: [], skipped: [] });
  });
});

describe("runNameDuplicateBatch", () => {
  /** A fake db: canned brand and shade rows, every other statement recorded. */
  function fakeDb(shadeRows, brandIds, { nailPhotosOnBoth = false } = {}) {
    const statements = [];
    const client = {
      async query(sql, params) {
        statements.push({ sql, params });
        if (/FROM shade s\s+JOIN brand b/.test(sql)) return { rows: shadeRows, rowCount: shadeRows.length };
        if (/HAVING count\(\*\) > 1/.test(sql)) {
          return { rows: brandIds.map((brandId) => ({ brandId })), rowCount: brandIds.length };
        }
        if (nailPhotosOnBoth && /JOIN inventory_nail_photo tp/.test(sql)) return { rows: [{}], rowCount: 1 };
        return { rows: [], rowCount: /UPDATE bottle_eval_sample/.test(sql) ? 2 : 0 };
      },
    };
    let rolledBack = 0;
    return {
      statements,
      rolledBack: () => rolledBack,
      query: client.query,
      async transaction(callback) {
        try {
          return await callback(client);
        } catch (error) {
          rolledBack += 1;
          throw error;
        }
      },
    };
  }

  const dbRow = (shadeId, authority, extra = {}) => ({
    shadeId: String(shadeId),
    brandId: String(ILNP),
    brand: "ILNP",
    name: "Curtain Call",
    nameKey: "curtaincall",
    productCategory: "color",
    authority,
    userShade: false,
    adminEdit: false,
    holders: "1",
    aliases: [],
    ...extra,
  });
  const outcome = {
    movedInventoryRows: 2,
    combinedInventoryRows: 1,
    affectedUserIds: [5, 9],
    copiedAliasRows: 0,
    movedSkuRows: 1,
    movedSwatchRows: 1,
    movedSourceProductRows: 1,
    reviewedAt: "2026-12-23T00:00:00.000Z",
  };

  it("merges through mergeShadeInto, moves eval samples and audits each merge", async () => {
    const db = fakeDb([dbRow(13716, "brand_store"), dbRow(14476, "retailer")], [ILNP]);
    const merged = [];
    const report = await runNameDuplicateBatch(
      db,
      { afterBrandId: 0, limit: 10, dryRun: false, adminUserId: 1 },
      { merge: async (_client, options) => (merged.push(options), { ...outcome, ...options }) }
    );
    assert.deepEqual(merged, [
      { sourceShadeId: 14476, targetShadeId: 13716, adminUserId: 1, sourceKind: "catalog", note: "Name-key dedupe (#552): brand_store_shade" },
    ]);
    assert.equal(report.merged, 1);
    assert.equal(report.mergedIntoBrandStoreShades, 1);
    assert.equal(report.inventoryRowsMoved, 3);
    assert.equal(report.listingsMoved, 1);
    assert.equal(report.evalSamplesMoved, 2);
    assert.equal(report.nextAfterBrandId, null);
    assert.deepEqual(report.changedShadeIds, [13716, 14476]);
    assert.deepEqual(report.affectedUserIds, [5, 9]);
    const audit = db.statements.find((statement) => /INSERT INTO admin_audit_event/.test(statement.sql));
    assert.match(audit.sql, /'shade\.catalog_merge'/);
    assert.equal(JSON.parse(audit.params[1]).sourceShadeId, 14476);
    // Nothing is ever deleted, and no shade's catalog data is written.
    assert.equal(db.statements.some((statement) => /DELETE FROM shade\b|UPDATE shade\b/.test(statement.sql)), false);
  });

  it("keeps a copy when a user has a nail photo on both shades (one photo per inventory row)", async () => {
    const db = fakeDb([dbRow(13716, "brand_store"), dbRow(14476, "retailer")], [ILNP], { nailPhotosOnBoth: true });
    const merged = [];
    const report = await runNameDuplicateBatch(
      db,
      { afterBrandId: 0, limit: 10, dryRun: false, adminUserId: 1 },
      { merge: async (_client, options) => (merged.push(options), { ...outcome, ...options }) }
    );
    assert.deepEqual(merged, [], "the merge never starts");
    assert.equal(report.merged, 0);
    assert.deepEqual(report.merges, []);
    assert.deepEqual(report.keptShades, [
      { brand: "ILNP", key: "curtaincall", shadeId: 14476, name: "Curtain Call", targetShadeId: 13716, reason: "nail_photos_on_both" },
    ]);
    assert.deepEqual(report.changedShadeIds, []);
    assert.equal(db.statements.some((statement) => /INSERT INTO admin_audit_event/.test(statement.sql)), false);
  });

  it("a dry run plans the same merges, rolls back and reports no changed ids", async () => {
    const db = fakeDb([dbRow(13716, "brand_store"), dbRow(14476, "retailer")], [ILNP]);
    const report = await runNameDuplicateBatch(
      db,
      { afterBrandId: 0, limit: 1, dryRun: true, adminUserId: 1 },
      { merge: async (_client, options) => ({ ...outcome, ...options }) }
    );
    assert.equal(db.rolledBack(), 1);
    assert.equal(report.dryRun, true);
    assert.equal(report.merged, 1);
    assert.deepEqual(report.changedShadeIds, []);
    assert.deepEqual(report.affectedUserIds, []);
    assert.equal(report.nextAfterBrandId, ILNP, "a full batch hands back the cursor");
  });

  it("returns an empty report when no brand has a duplicate group", async () => {
    const db = fakeDb([], []);
    const report = await runNameDuplicateBatch(db, { afterBrandId: 0, limit: 10, dryRun: false, adminUserId: 1 });
    assert.equal(report.scannedBrands, 0);
    assert.equal(report.nextAfterBrandId, null);
    assert.equal(db.statements.length, 1);
  });
});

describe("parseNameDuplicateBody", () => {
  it("defaults to a dry run from the start", () => {
    assert.deepEqual(parseNameDuplicateBody({}), { afterBrandId: 0, limit: 10, dryRun: true });
    assert.deepEqual(parseNameDuplicateBody(null), { afterBrandId: 0, limit: 10, dryRun: true });
    assert.deepEqual(parseNameDuplicateBody({ afterBrandId: 12, limit: 100, dryRun: false }), {
      afterBrandId: 12,
      limit: 100,
      dryRun: false,
    });
  });

  it("rejects bad input", () => {
    assert.match(parseNameDuplicateBody({ afterBrandId: -1 }), /afterBrandId/);
    assert.match(parseNameDuplicateBody({ afterBrandId: "3" }), /afterBrandId/);
    assert.match(parseNameDuplicateBody({ limit: 0 }), /limit/);
    assert.match(parseNameDuplicateBody({ limit: 101 }), /limit/);
    assert.match(parseNameDuplicateBody({ dryRun: "false" }), /dryRun/);
  });
});
