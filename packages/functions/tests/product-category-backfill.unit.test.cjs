const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  planProductCategoryBackfill,
  runProductCategoryBackfill,
} = require("../dist/lib/product-category-backfill");
const { parseBackfillBody } = require("../dist/functions/admin-product-category");

let nextId = 1;
function row(name, productType, tags = [], overrides = {}) {
  return {
    shadeId: nextId++,
    brand: "Holo Taco",
    name,
    colorName: name,
    status: "active",
    finishes: [],
    detectedFinishes: null,
    productCategory: "color",
    productCategorySource: "rule",
    vendorHex: null,
    detectedHex: null,
    detectedHexConfidence: null,
    detectedHexMethod: null,
    detectedHexModel: null,
    detectedHexPromptVersion: null,
    detectedHexAt: null,
    detectedHexFamily: null,
    vendorVsDetected: null,
    holders: "0",
    products: [{ dataSource: "HoloTacoShopify", title: name, productType, tags }],
    ...overrides,
  };
}

/** `shade_category_change` exclusions as the jobs log them (the second as on dev, 2026-12-25). */
const OWN_EXCLUSION = { source: "backfill", after: { status: "excluded" } };
const BRAND_STORE_EXCLUSION = {
  source: "backfill",
  after: {
    reason: "brand_store_rejected",
    status: "excluded",
    products: [{ dataSource: "PaintedPolishBigCartel", externalId: "single-ppu-mystery-bag", externalProductId: 29700 }],
  },
};

const DRY = { dryRun: true, clearTopperDetectedHex: false };

describe("lib/product-category-backfill — planProductCategoryBackfill", () => {
  it("plans category changes from the rule and counts per category and source", () => {
    const rows = [
      row("Sticky Base", "Nail Polish", ["base-coat", "nail-polish"]),
      row("Blue Flakie Holo Taco", "Top Coat", ["top-coat", "toppers"], { finishes: ["flake"] }),
      row("Mermaid Lagoon", "Nail Polish", ["nail-polish"]),
    ];
    const { report, categoryChanges } = planProductCategoryBackfill(rows, DRY);
    assert.equal(report.scannedShades, 3);
    assert.deepEqual(
      categoryChanges.map((change) => [change.from, change.to]),
      [["color", "base_coat"], ["color", "topper"]]
    );
    assert.equal(report.byCategory.color.shades, 1);
    assert.equal(report.byCategory.base_coat.shades, 1);
    assert.equal(report.byCategory.topper.shades, 1);
    assert.deepEqual(
      report.byDataSource.map((bucket) => [bucket.dataSource, bucket.category, bucket.shades]).sort(),
      [["HoloTacoShopify", "base_coat", 1], ["HoloTacoShopify", "topper", 1]]
    );
    assert.deepEqual(report.topperByTagOnly.map((shade) => shade.name), ["Blue Flakie Holo Taco"]);
    assert.equal(report.applied.category, 0);
  });

  it("never changes an admin category, and reports the disagreement", () => {
    const rows = [row("Quick-Dry Base", "Base Coat", ["base-coat"], { productCategory: "color", productCategorySource: "admin" })];
    const { report, categoryChanges } = planProductCategoryBackfill(rows, DRY);
    assert.equal(categoryChanges.length, 0);
    assert.equal(report.adminDisagreements.length, 1);
    assert.equal(report.byCategory.color.shades, 1);
    assert.deepEqual(report.byCategorySource, [{ category: "color", source: "admin", shades: 1 }]);
  });

  it("excludes accessories nobody holds and lists held ones for review", () => {
    const rows = [
      row("Boundary Pusher", "Cuticle Pushers", ["nail-tool"]),
      row("Magnetic Wand", "Nail Tools", ["magnetic-wand"], { holders: "2" }),
      row("Velvet Effect Horseshoe Magnet", "Nail Tools", [], { status: "user_submitted" }),
    ];
    const { report, exclusions } = planProductCategoryBackfill(rows, DRY);
    assert.deepEqual(report.excluded.map((shade) => shade.name), ["Boundary Pusher"]);
    assert.equal(exclusions.length, 1);
    assert.deepEqual(report.heldAccessories.map((shade) => [shade.name, shade.holders]), [["Magnetic Wand", 2]]);
    assert.equal(report.byCategory.accessory.shades, 3);
    assert.equal(report.byCategory.accessory.active, 1, "only the held active accessory stays active");
    assert.equal(report.byCategory.accessory.held, 1);
  });

  it("restores only the shades this backfill excluded, once the rule no longer calls them accessories (#631)", () => {
    const stock = (name, overrides) =>
      row(name, "Crellies", [], {
        productCategory: "accessory",
        status: "excluded",
        lastExclusion: OWN_EXCLUSION,
        products: [{ dataSource: "PaintedPolishBigCartel", title: `${name} (FINAL 3 BOTTLES)`, productType: "Crellies", tags: [] }],
        ...overrides,
      });
    const rows = [
      stock("Mint To Be"),
      // Ingestion already repaired the category; only the status is left.
      stock("Clover Crush", { productCategory: "color" }),
      // Excluded by another job (brand_store_rejected), or set by an admin: left alone.
      stock("Sea Hag Chic", { lastExclusion: BRAND_STORE_EXCLUSION }),
      stock("Mug Life", { productCategorySource: "admin", productCategory: "color" }),
      // No record, or already restored once and then excluded without one.
      stock("Grape Minds", { productCategory: "color", lastExclusion: null }),
      stock("Off The Scale", { productCategory: "color", lastExclusion: { source: "backfill", after: { status: "active" } } }),
      // Still an accessory.
      row("Boundary Pusher", "Cuticle Pushers", [], { productCategory: "accessory", status: "excluded", lastExclusion: OWN_EXCLUSION }),
    ];
    const { report, restores, exclusions } = planProductCategoryBackfill(rows, DRY);
    assert.deepEqual(report.restored.map((shade) => shade.name), ["Mint To Be", "Clover Crush"]);
    assert.deepEqual(restores, [rows[0].shadeId, rows[1].shadeId]);
    assert.deepEqual(exclusions, []);
    assert.deepEqual(report.categoryChanges.map((change) => [change.name, change.to]), [["Mint To Be", "color"], ["Sea Hag Chic", "color"]]);
    assert.equal(report.byCategory.color.active, 2);
  });

  it("keeps a coat with no listing when its name says nothing, and lists it (#631)", () => {
    const rows = [
      row("Smoothing Base", null, [], { productCategory: "base_coat", products: [] }),
      // A wrongly hidden polish with no listing does come back.
      row("Pickle Plate", null, [], { productCategory: "accessory", products: [] }),
      // With a listing the rule decides.
      row("Mermaid Lagoon", "Nail Polish", [], { productCategory: "topper" }),
    ];
    const { report } = planProductCategoryBackfill(rows, DRY);
    assert.deepEqual(report.unlistedDisagreements.map((shade) => [shade.name, shade.from]), [["Smoothing Base", "base_coat"]]);
    assert.deepEqual(report.categoryChanges.map((change) => [change.name, change.to]), [["Pickle Plate", "color"], ["Mermaid Lagoon", "color"]]);
    assert.equal(report.byCategory.base_coat.shades, 1);
  });

  it("lists suspicious topper hexes but plans clears only with the flag", () => {
    const rows = [
      // Far from the vendor hex.
      row("Freezer Burn", "Nail Polish", ["toppers"], { vendorHex: "#E8E8F0", detectedHex: "#2040C0", vendorVsDetected: "0.31", detectedHexMethod: "vision-direct", detectedHexFamily: "blue" }),
      // No vendor hex and a saturated detected hex.
      row("Halogen Glow", "Nail Polish", ["toppers"], { detectedHex: "#C02020", detectedHexFamily: "red" }),
      // Plausible: near white without a vendor hex.
      row("Aura", "Nail Polishes", [], { finishes: ["topper"], detectedHex: "#F4F2F0", detectedHexFamily: "white" }),
      // A color polish is never a candidate.
      row("Red Alert", "Nail Polish", [], { detectedHex: "#C02020", detectedHexFamily: "red" }),
    ];
    const dry = planProductCategoryBackfill(rows, DRY);
    assert.deepEqual(dry.report.topperHexCandidates.map((shade) => shade.name), ["Freezer Burn", "Halogen Glow"]);
    assert.equal(dry.hexClears.length, 0);

    const withFlag = planProductCategoryBackfill(rows, { dryRun: true, clearTopperDetectedHex: true });
    assert.equal(withFlag.hexClears.length, 2);
    assert.equal(withFlag.hexClears[0].before.detectedHex, "#2040C0");
    assert.equal(withFlag.hexClears[0].before.detectedHexMethod, "vision-direct");
  });
});

describe("lib/product-category-backfill — runProductCategoryBackfill", () => {
  function fakeDb(rows) {
    const writes = [];
    const client = {
      query: async (sql, params = []) => {
        writes.push({ sql: sql.replace(/\s+/g, " ").trim(), params });
        return { rows: [], rowCount: 1 };
      },
    };
    return {
      writes,
      deps: {
        query: async () => ({ rows }),
        transaction: async (work) => work(client),
      },
    };
  }

  it("writes nothing on a dry run", async () => {
    const db = fakeDb([row("Sticky Base", "Nail Polish", ["base-coat"]), row("Boundary Pusher", "Cuticle Pushers")]);
    const report = await runProductCategoryBackfill(db.deps, { ...DRY, actorUserId: 7 });
    assert.equal(db.writes.length, 0);
    assert.equal(report.runId, null);
    assert.equal(report.categoryChanges.length, 2);
  });

  it("applies with guards and records every change under one run id", async () => {
    const db = fakeDb([
      row("Sticky Base", "Nail Polish", ["base-coat"]),
      row("Boundary Pusher", "Cuticle Pushers"),
      row("Freezer Burn", "Nail Polish", ["toppers"], { detectedHex: "#2040C0", detectedHexFamily: "blue" }),
    ]);
    const report = await runProductCategoryBackfill(db.deps, { dryRun: false, clearTopperDetectedHex: true, actorUserId: 7 });
    assert.match(report.runId, /^[0-9a-f-]{36}$/);
    assert.deepEqual(report.applied, { category: 3, exclude: 1, restore: 0, clearDetectedHex: 1 });
    const updates = db.writes.filter((write) => write.sql.startsWith("UPDATE shade"));
    const categoryUpdates = updates.filter((write) => write.sql.includes("SET product_category"));
    assert.equal(categoryUpdates.length, 3);
    assert.ok(categoryUpdates.every((write) => write.sql.includes("product_category_source <> 'admin'")), "admin categories are re-checked");
    assert.ok(updates.some((write) => write.sql.includes("NOT EXISTS (SELECT 1 FROM user_inventory_item")), "exclusion re-checks holders");
    const logs = db.writes.filter((write) => write.sql.startsWith("INSERT INTO shade_category_change"));
    assert.equal(logs.length, 5);
    assert.ok(logs.every((write) => write.params.includes(report.runId)));
    const hexLog = logs.find((write) => write.sql.includes("'clear_detected_hex'"));
    assert.equal(JSON.parse(hexLog.params[1]).detectedHex, "#2040C0");
  });
});

describe("lib/product-category-backfill — restore (#631)", () => {
  /** Applies one excluded, wrongly classed polish; `atLock` is its latest exclusion once locked. */
  async function applyRestore(planned, atLock) {
    const writes = [];
    const reads = [];
    const shade = row("Mint To Be", "Crellies", [], { productCategory: "accessory", status: "excluded", lastExclusion: planned });
    const report = await runProductCategoryBackfill(
      {
        query: async (sql) => {
          reads.push(sql.replace(/\s+/g, " "));
          return { rows: [shade] };
        },
        transaction: async (work) =>
          work({
            query: async (sql, params = []) => {
              const text = sql.replace(/\s+/g, " ").trim();
              writes.push({ sql: text, params });
              return { rows: text.includes('AS "lastExclusion"') ? [{ lastExclusion: atLock }] : [], rowCount: 1 };
            },
          }),
      },
      { dryRun: false, clearTopperDetectedHex: false, actorUserId: 7 }
    );
    return { writes, reads, report, shade };
  }

  it("applies the category, locks the shade, re-reads its last exclusion, then restores and logs", async () => {
    const { writes, reads, report, shade } = await applyRestore(OWN_EXCLUSION, OWN_EXCLUSION);
    assert.deepEqual(report.applied, { category: 1, exclude: 0, restore: 1, clearDetectedHex: 0 });
    assert.equal(writes.length, 6);
    assert.match(writes[0].sql, /SET product_category = \$2.*status <> 'user_submitted'/);
    assert.match(writes[2].sql, /FROM shade WHERE shade_id = \$1 FOR UPDATE$/);
    assert.match(writes[3].sql, /c\.action = 'exclude' ORDER BY c\.shade_category_change_id DESC LIMIT 1/);
    assert.match(writes[4].sql, /SET status = 'active'.*status = 'excluded'.*merged_into_shade_id IS NULL.*product_category <> 'accessory'.*product_category_source <> 'admin'/);
    assert.match(writes[5].sql, /'exclude', '\{"status":"excluded"\}'::jsonb, '\{"status":"active"\}'::jsonb, 'backfill'/);
    assert.deepEqual(writes[5].params, [shade.shadeId, 7, report.runId]);
    assert.match(reads[0], /AND s\.status <> 'user_submitted'/, "private shades are never read");
  });

  it("leaves a shade brand-store-rejected excluded alone, though the rule calls it a color", async () => {
    const { writes, report } = await applyRestore(BRAND_STORE_EXCLUSION, BRAND_STORE_EXCLUSION);
    assert.deepEqual(report.categoryChanges.map((change) => change.to), ["color"]);
    assert.deepEqual(report.restored, []);
    assert.equal(report.applied.restore, 0);
    assert.ok(!writes.some((write) => write.sql.includes("SET status")), "the status is never written");
  });

  it("does not restore when brand-store-rejected excluded the shade after the plan was made", async () => {
    const { writes, report } = await applyRestore(OWN_EXCLUSION, BRAND_STORE_EXCLUSION);
    assert.equal(report.restored.length, 1, "planned");
    assert.equal(report.applied.restore, 0, "not applied");
    assert.ok(!writes.some((write) => write.sql.includes("SET status")));
  });
});

describe("functions/admin-product-category — parseBackfillBody", () => {
  it("defaults to a dry run without hex clearing", () => {
    assert.deepEqual(parseBackfillBody({}), { dryRun: true, clearTopperDetectedHex: false });
  });
  it("rejects non-boolean flags", () => {
    assert.equal(typeof parseBackfillBody({ dryRun: "no" }), "string");
    assert.equal(typeof parseBackfillBody({ clearTopperDetectedHex: 1 }), "string");
  });
});
