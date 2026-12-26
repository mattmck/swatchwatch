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

  it("plans the same split whatever order the listings were stored in", () => {
    const permutations = (items) =>
      items.length < 2 ? [items] : items.flatMap((item, i) => permutations(items.toSpliced(i, 1)).map((rest) => [item, ...rest]));
    /** The one outcome of every id order: a skip reason, or the titles that share a shade. */
    const outcome = (...titles) => {
      const outcomes = permutations(titles).map((ordered) => {
        const plan = planCollectionSplit(row(ordered.map((listingTitle, i) => listing(i + 1, listingTitle))));
        if (plan.action === "skip") return plan.reason;
        return plan.shades.map((shade) => shade.externalProductIds.map((id) => ordered[id - 1]).sort()).sort();
      });
      for (const other of outcomes) assert.deepEqual(other, outcomes[0]);
      return outcomes[0];
    };
    const coded = title("Queens Rule", "NLS066");
    const codedNoLine = "OPI - Queens Rule 0.5 oz - #NLS066 - OPIcons Spring 2026";
    const plain = "OPI - Queens Rule 0.5 oz";
    const lacquer = "OPI Nail Lacquer - Queens Rule 0.5 oz";
    const shine = "OPI Infinite Shine - Queens Rule 0.5 oz";

    // Only the Infinite Shine listing, itself without a code, shows that there are two products.
    assert.equal(outcome(coded, plain, shine), "listing_fits_several");
    assert.equal(outcome(plain, lacquer, shine), "listing_fits_several");
    // Either line could be the product with the code.
    assert.equal(outcome(codedNoLine, lacquer, shine), "listing_fits_several");
    // Nothing to guess: these still split.
    assert.deepEqual(outcome(coded, lacquer, shine), [[shine], [lacquer, coded].sort()].sort());
    assert.deepEqual(outcome(codedNoLine, shine, plain), [[codedNoLine, shine, plain].sort()]);
    assert.deepEqual(outcome(plain, `${plain} `), [[plain, `${plain} `]]);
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
