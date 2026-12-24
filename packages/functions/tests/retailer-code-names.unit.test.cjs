/**
 * Retailer code-name repair (lib/retailer-code-names.ts, #552): the per-shade plan and request
 * parsing. The batch's SQL runs against a real Postgres in tests/name-duplicates.e2e.test.cjs.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  CODE_NAME_SQL_PATTERN,
  parseCodeNameRepairBody,
  planCodeNameRepair,
} = require("../dist/lib/retailer-code-names");

const ZOYA_TITLE = "Zoya - Merritt 5 Oz. - #Zp1300 .5 oz. - #MERRITT";

function listing(externalProductId, listingTitle, extra = {}) {
  return {
    externalProductId,
    dataSource: "BeyondPolish",
    listingTitle,
    brand: "Zoya",
    rawVendor: "Zoya",
    brandSource: false,
    ...extra,
  };
}

function shade(listings, extra = {}) {
  return { shadeId: 900, brandId: 4, brand: "Zoya", name: "#Zp1300", userShade: false, holders: 0, listings, ...extra };
}

describe("planCodeNameRepair", () => {
  it("renames the Zoya shade Beyond Polish's title named after its code (#552)", () => {
    assert.deepEqual(planCodeNameRepair(shade([listing(11, ZOYA_TITLE)])), {
      action: "rename",
      toName: "Merritt",
      vendorCode: "Zp1300",
      listingTitle: ZOYA_TITLE,
      externalProductId: 11,
    });
  });

  it("reads a title that starts with the raw vendor or the shade's brand instead of the record's", () => {
    const plan = planCodeNameRepair(
      shade([listing(11, "Lippmann - Celeste - #20408 .5 oz.", { brand: "Deborah Lippmann", rawVendor: "Lippmann" })], {
        brand: "Deborah Lippmann",
        name: "#20408",
      })
    );
    assert.equal(plan.action, "rename");
    assert.equal(plan.toName, "Celeste");
    assert.equal(plan.vendorCode, "20408");
    const noRecordBrand = planCodeNameRepair(shade([listing(11, ZOYA_TITLE, { brand: null, rawVendor: null })]));
    assert.equal(noRecordBrand.toName, "Merritt");
  });

  it("renames when every parsed title agrees, whatever their spelling", () => {
    const plan = planCodeNameRepair(
      shade([listing(12, "Zoya - MERRITT - #ZP1300"), listing(11, ZOYA_TITLE), listing(13, null)])
    );
    assert.equal(plan.action, "rename");
    assert.equal(plan.toName, "Merritt", "the lowest listing id names it");
    assert.equal(plan.externalProductId, 11);
  });

  it("skips when the titles name different shades", () => {
    const plan = planCodeNameRepair(shade([listing(11, ZOYA_TITLE), listing(12, "Zoya - Aurora .5 oz. - #ZP1300")]));
    assert.deepEqual(plan, {
      action: "skip",
      reason: "titles_disagree",
      titles: [ZOYA_TITLE, "Zoya - Aurora .5 oz. - #ZP1300"],
    });
  });

  it("skips a title that still parses to a code, to nothing or to a set", () => {
    for (const title of ["Zoya - #Zp1300 .5 oz.", "Zoya - #Zp1300", "Zoya - Winter Trio - #Zp1300 .5 oz."]) {
      const plan = planCodeNameRepair(shade([listing(11, title)]));
      assert.equal(plan.action, "skip", title);
      assert.equal(plan.reason, "title_not_parsed", title);
    }
  });

  it("skips shades without a stored title, with a brand-store listing, or a user's", () => {
    assert.equal(planCodeNameRepair(shade([])).reason, "no_listing_title");
    assert.equal(planCodeNameRepair(shade([listing(11, null), listing(12, "  ")])).reason, "no_listing_title");
    assert.equal(
      planCodeNameRepair(shade([listing(11, ZOYA_TITLE), listing(12, null, { dataSource: "ZoyaShopify", brandSource: true })])).reason,
      "brand_store_listing"
    );
    assert.equal(planCodeNameRepair(shade([listing(11, ZOYA_TITLE)], { userShade: true })).reason, "user_or_approved_shade");
  });
});

describe("CODE_NAME_SQL_PATTERN", () => {
  it("matches a bare #code and nothing else", () => {
    const pattern = new RegExp(CODE_NAME_SQL_PATTERN);
    for (const name of ["#Zp1300", "# ZP1300", "#NLB83", "#144", " #A-1.5 "]) assert.equal(pattern.test(name), true, name);
    for (const name of ["Merritt", "Lucky #7", "#Zp1300 Merritt", "#", "No. 5", ""]) assert.equal(pattern.test(name), false, name);
  });
});

describe("parseCodeNameRepairBody", () => {
  it("defaults to a dry run from the start", () => {
    assert.deepEqual(parseCodeNameRepairBody({}), { afterShadeId: 0, limit: 200, dryRun: true });
    assert.deepEqual(parseCodeNameRepairBody({ afterShadeId: 7, limit: 1000, dryRun: false }), {
      afterShadeId: 7,
      limit: 1000,
      dryRun: false,
    });
  });

  it("rejects bad input", () => {
    assert.match(parseCodeNameRepairBody({ afterShadeId: 1.5 }), /afterShadeId/);
    assert.match(parseCodeNameRepairBody({ limit: 1001 }), /limit/);
    assert.match(parseCodeNameRepairBody({ dryRun: 0 }), /dryRun/);
  });
});
