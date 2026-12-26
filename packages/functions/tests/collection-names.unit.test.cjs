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
          { name: "Big Apple Energy", externalProductIds: [10], vendorCodes: ["NLS072"], aliases: ["NLS072", title("Big Apple Energy", "NLS072")] },
          { name: "Queens Rule", externalProductIds: [11], vendorCodes: ["NLS066"], aliases: ["NLS066", title("Queens Rule", "NLS066")] },
        ],
      }
    );
  });

  it("keeps two listings of one polish together", () => {
    const plan = planCollectionSplit(row([listing(10, title("Queens Rule", "NLS066")), listing(11, title("QUEENS RULE", "nls066"))]));
    assert.deepEqual(plan.shades.map((shade) => [shade.name, shade.externalProductIds]), [["Queens Rule", [10, 11]]]);
  });

  it("gives two codes or two product lines of one name a shade each (#911)", () => {
    const shine = "OPI Infinite Shine - Queens Rule 0.5 oz - #ISLS066 - OPIcons Spring 2026";
    const split = (...listings) =>
      planCollectionSplit(row(listings)).shades.map((shade) => [shade.name, shade.externalProductIds, shade.vendorCodes]);
    assert.deepEqual(split(listing(10, title("Queens Rule", "NLS066")), listing(11, shine), listing(12, title("Queens Rule", "NLS066"))), [
      ["Queens Rule", [10, 12], ["NLS066"]],
      ["Queens Rule", [11], ["ISLS066"]],
    ]);
    // A listing without a code joins the only shade it fits, by line; with two it fits, nothing is guessed.
    const uncoded = (line) => listing(9, `OPI${line} - Queens Rule 0.5 oz`);
    assert.deepEqual(split(uncoded(" Infinite Shine"), listing(10, title("Queens Rule", "NLS066")), listing(11, shine)), [
      ["Queens Rule", [9, 11], ["ISLS066"]],
      ["Queens Rule", [10], ["NLS066"]],
    ]);
    assert.deepEqual(planCollectionSplit(row([uncoded(""), listing(10, title("Queens Rule", "NLS066")), listing(11, shine)])), {
      action: "skip",
      reason: "listing_fits_several",
    });
  });

  it("does not let the order of the listings decide which product one belongs to (#911)", () => {
    const coded = (id) => listing(id, title("Queens Rule", "NLS066"));
    const codedNoLine = (id) => listing(id, "OPI - Queens Rule 0.5 oz - #NLS066 - OPIcons Spring 2026");
    const uncoded = (id, line = "") => listing(id, `OPI${line} - Queens Rule 0.5 oz`);
    const several = { action: "skip", reason: "listing_fits_several" };
    // The Infinite Shine listing is a second product, so the plain one fits both.
    assert.deepEqual(planCollectionSplit(row([coded(10), uncoded(9), uncoded(11, " Infinite Shine")])), several);
    assert.deepEqual(planCollectionSplit(row([coded(10), uncoded(11), uncoded(9, " Infinite Shine")])), several);
    // Either line could be the code whose line is not named.
    assert.deepEqual(planCollectionSplit(row([codedNoLine(10), uncoded(9, " Nail Lacquer"), uncoded(11, " Infinite Shine")])), several);
    assert.deepEqual(planCollectionSplit(row([codedNoLine(10), uncoded(11, " Nail Lacquer"), uncoded(9, " Infinite Shine")])), several);
    // One line fits it; listings with neither code nor line are one product.
    const ids = (...listings) => planCollectionSplit(row(listings)).shades.map((shade) => shade.externalProductIds);
    assert.deepEqual(ids(codedNoLine(10), uncoded(9, " Infinite Shine"), uncoded(11, " Infinite Shine")), [[9, 10, 11]]);
    assert.deepEqual(ids(uncoded(9), uncoded(11)), [[9, 11]]);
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
