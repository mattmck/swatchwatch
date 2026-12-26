/**
 * Collection-named shade repair (lib/collection-names.ts, #552): the per-shade plan and request
 * parsing. The SQL runs against a real Postgres in tests/collection-names.e2e.test.cjs.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { parseCollectionNameBody, planCollectionSplit } = require("../dist/lib/collection-names");

const listing = (externalProductId, listingTitle, extra = {}) => ({
  externalProductId, dataSource: "Retailer", listingTitle, brand: "OPI", rawVendor: "OPI", brandSource: false, ...extra,
});
const title = (name, code, end = " - OPIcons Spring 2026") => `OPI Nail Lacquer - ${name} 0.5 oz - #${code}${end}`;
const row = (listings, extra = {}) => ({
  shadeId: 1, brandId: 8, brand: "OPI", name: "OPIcons Spring 2026", productCategory: "color", listings, ...extra,
});

describe("planCollectionSplit", () => {
  it("gives every polish filed under the collection its own shade", () => {
    assert.deepEqual(
      planCollectionSplit(row([listing(11, title("Queens Rule", "NLS066")), listing(10, title("Big Apple Energy", "NLS072"))])),
      {
        action: "split",
        shades: [
          { name: "Big Apple Energy", externalProductIds: [10], aliases: ["NLS072", title("Big Apple Energy", "NLS072")] },
          { name: "Queens Rule", externalProductIds: [11], aliases: ["NLS066", title("Queens Rule", "NLS066")] },
        ],
      }
    );
  });

  it("keeps two listings of one polish together", () => {
    const plan = planCollectionSplit(row([listing(10, title("Queens Rule", "NLS066")), listing(11, title("QUEENS RULE", "ISLS066"))]));
    assert.deepEqual(plan.shades.map((shade) => [shade.name, shade.externalProductIds]), [["Queens Rule", [10, 11]]]);
  });

  it("leaves the shade alone when any listing does not clearly name another polish", () => {
    const good = listing(10, title("Queens Rule", "NLS066"));
    const reason = (...listings) => planCollectionSplit(row([good, ...listings])).reason;
    assert.equal(reason(listing(11, "OPI Nail Lacquer - OPIcons Spring 2026 0.5 oz")), "name_still_read");
    assert.equal(reason(listing(11, null)), "title_not_parsed");
    assert.equal(reason(listing(11, "OPI Nail Lacquer - Fall 2024 - #NLS1")), "title_not_parsed");
    assert.equal(reason(listing(11, title("Queens Rule", "NLS066"), { brandSource: true })), "brand_store_listing");
    assert.equal(planCollectionSplit(row([])).reason, "title_not_parsed");
  });
});

describe("parseCollectionNameBody", () => {
  it("defaults to a dry run from the start and rejects bad input", () => {
    assert.deepEqual(parseCollectionNameBody({}), { afterShadeId: 0, limit: 50, dryRun: true });
    for (const body of [{ afterShadeId: -1 }, { limit: 0 }, { limit: 201 }, { dryRun: "no" }]) {
      assert.equal(typeof parseCollectionNameBody(body), "string");
    }
  });
});
