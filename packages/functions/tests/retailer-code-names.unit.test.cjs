/**
 * Retailer code-name repair (lib/retailer-code-names.ts, #552): the per-shade plan, the batch's
 * shared-name rule (stub database) and request parsing. The batch's SQL runs against a real
 * Postgres in tests/name-duplicates.e2e.test.cjs.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  CODE_NAME_SQL_PATTERN,
  parseCodeNameRepairBody,
  planCodeNameRepair,
  runCodeNameRepairBatch,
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

describe("planCodeNameRepair: names that are not shade names", () => {
  const plan = (brand, name, title) =>
    planCodeNameRepair(shade([listing(11, title, { brand, rawVendor: brand })], { brand, name }));

  it("never renames to a product line or collection the sized-code rule would expose", () => {
    // The parser reads these as it did before the rule: the code is still the name.
    for (const [brand, name, title] of [
      ["DND", "#12", "DND - Nail Lacquer - #12 .5 oz"],
      ["DND", "#15", "DND - Nail Lacquer - #15 .5 oz"],
      ["Zoya", "#ZP1300", "Zoya - Fall 2024 - #ZP1300 .5 oz."],
    ]) {
      assert.deepEqual(plan(brand, name, title), { action: "skip", reason: "title_not_parsed", titles: [title] }, title);
    }
  });

  it("skips a parsed name that is only line, collection or size words, or the brand, as generic_name", () => {
    for (const [brand, name, title] of [
      ["Zoya", "#ZP100", "Zoya - Mini 0.25 oz - #ZP100"],
      ["Orly", "#2000123", "Orly Nail Lacquer - #2000123"],
      ["Zoya", "#ZP1300", "Zoya - Fall 2024 - #ZP1300"],
      ["Zoya", "#ZP1300", "Zoya - Zoya - #ZP1300"],
    ]) {
      assert.deepEqual(plan(brand, name, title), { action: "skip", reason: "generic_name", titles: [title] }, title);
    }
    // The raw vendor or the record's brand repeated, when an alias renamed it.
    const lippmann = planCodeNameRepair(
      shade([listing(11, "Lippmann - Lippmann - #20408", { brand: "Deborah Lippmann", rawVendor: "Lippmann" })], {
        brand: "Deborah Lippmann",
        name: "#20408",
      })
    );
    assert.equal(lippmann.reason, "generic_name");
  });

  it("leaves a hashtag-style name alone", () => {
    for (const title of ["Orly Nail Lacquer - #Selfie .6 oz - #2000123", "Orly - #Selfie 0.6 oz"]) {
      assert.deepEqual(plan("Orly", "#Selfie", title), { action: "skip", reason: "title_not_parsed", titles: [title] }, title);
    }
  });

  it("ignores a generic title when another title names the shade", () => {
    const named = planCodeNameRepair(shade([listing(11, "Zoya - Mini 0.25 oz - #Zp1300"), listing(12, ZOYA_TITLE)]));
    assert.equal(named.action, "rename");
    assert.equal(named.toName, "Merritt");
    assert.equal(named.externalProductId, 12);
  });

  it("still renames to a real name made partly of generic words", () => {
    assert.equal(plan("Zoya", "#ZP1300", "Zoya - Mini Skirt .5 oz. - #ZP1300 .5 oz.").toName, "Mini Skirt");
    assert.equal(plan("Zoya", "#ZP1300", "Zoya - Fall In Love - #ZP1300 .5 oz.").toName, "Fall In Love");
  });
});

describe("runCodeNameRepairBatch: a name shared by code-named shades", () => {
  function candidate(shadeId, name, listingTitle, extra = {}) {
    return {
      shadeId: String(shadeId),
      brandId: "4",
      brand: "Zoya",
      name,
      userShade: false,
      holders: "0",
      listings: [listing(shadeId + 1000, listingTitle)],
      ...extra,
    };
  }

  /**
   * The candidate query returns `rows`, the query for the brands' other code-named shades
   * `siblings`; inside the transaction the locked shades read as `current` (default: unchanged)
   * and every update changes one row.
   */
  const isRecheck = (sql) => /WHERE s\.shade_id = ANY/.test(sql);
  function stubDb(rows, siblings = [], current = rows) {
    const statements = [];
    const client = {
      async query(sql, params) {
        statements.push({ sql, params });
        if (isRecheck(sql)) return { rows: current, rowCount: current.length };
        return /^\s*UPDATE shade/.test(sql) ? { rows: [], rowCount: 1 } : { rows: [], rowCount: 0 };
      },
    };
    return {
      statements,
      query: async (sql) => {
        const result = /s\.shade_id <> ALL/.test(sql) ? siblings : rows;
        return { rows: result, rowCount: result.length };
      },
      transaction: (callback) => callback(client),
    };
  }

  const MERRITT_A = "Zoya - Merritt .5 oz. - #ZP1300 .5 oz.";
  const MERRITT_B = "Zoya - MERRITT - #ZP1301 .5 oz.";
  const rows = [
    candidate(901, "#ZP1300", MERRITT_A),
    candidate(902, "#ZP1301", MERRITT_B),
    candidate(903, "#ZP1302", "Zoya - Aurora .5 oz. - #ZP1302 .5 oz."),
    // The same name under another brand is that brand's own shade.
    candidate(904, "#NL100", "OPI - Merritt - #NL100 .5 oz", {
      brandId: "5",
      brand: "OPI",
      listings: [listing(1904, "OPI - Merritt - #NL100 .5 oz", { brand: "OPI", rawVendor: "OPI" })],
    }),
  ];

  for (const dryRun of [true, false]) {
    it(`skips every one of them and renames the rest (dryRun ${dryRun})`, async () => {
      const db = stubDb(rows);
      const report = await runCodeNameRepairBatch(db, { afterShadeId: 0, limit: 200, dryRun, adminUserId: 1 });
      assert.equal(report.scanned, 4);
      assert.deepEqual(report.skipped, [
        { shadeId: 901, brand: "Zoya", name: "#ZP1300", reason: "name_shared_by_code_shades", titles: [MERRITT_A] },
        { shadeId: 902, brand: "Zoya", name: "#ZP1301", reason: "name_shared_by_code_shades", titles: [MERRITT_B] },
      ]);
      assert.equal(report.renamed, 2);
      assert.deepEqual(
        report.renames.map((rename) => [rename.shadeId, rename.fromName, rename.toName, rename.vendorCode]),
        [[903, "#ZP1302", "Aurora", "ZP1302"], [904, "#NL100", "Merritt", "NL100"]]
      );
      assert.deepEqual(report.changedShadeIds, dryRun ? [] : [903, 904]);
      const updated = db.statements.filter(({ sql }) => /^\s*UPDATE shade/.test(sql)).map(({ params }) => params[0]);
      assert.deepEqual(updated, [903, 904], "no statement touches the shades that share a name");
    });
  }

  it("skips a shade whose new name another shade of the brand already has under another code", async () => {
    // 902 was renamed to "Merritt" in an earlier batch and kept "#ZP1301" as an alias.
    const statements = [];
    const client = {
      async query(sql, params) {
        statements.push({ sql, params });
        if (isRecheck(sql)) return { rows: [rows[0], rows[2]], rowCount: 2 };
        if (/name_key = shade_name_key/.test(sql)) {
          return params[2] === "Merritt"
            ? { rows: [{ shadeId: "902", aliases: ["#ZP1301", "ZP1301"] }], rowCount: 1 }
            : { rows: [{ shadeId: "950", aliases: ["Aurora Borealis", "ZP1302"] }], rowCount: 1 };
        }
        return /^\s*UPDATE shade/.test(sql) ? { rows: [], rowCount: 1 } : { rows: [], rowCount: 0 };
      },
    };
    const batch = [rows[0], rows[2]];
    const db = {
      query: async (sql) => (/s\.shade_id <> ALL/.test(sql) ? { rows: [], rowCount: 0 } : { rows: batch, rowCount: 2 }),
      transaction: (callback) => callback(client),
    };
    const report = await runCodeNameRepairBatch(db, { afterShadeId: 0, limit: 200, dryRun: false, adminUserId: 1 });
    assert.deepEqual(report.skipped, [
      { shadeId: 901, brand: "Zoya", name: "#ZP1300", reason: "name_shared_by_code_shades", titles: [MERRITT_A] },
    ]);
    // 903 joins the shade that already carries its own code.
    assert.deepEqual(report.renames.map((rename) => [rename.shadeId, rename.toName, rename.sameNameShadeIds]), [
      [903, "Aurora", [950]],
    ]);
    const updated = statements.filter(({ sql }) => /^\s*UPDATE shade/.test(sql)).map(({ params }) => params[0]);
    assert.deepEqual(updated, [903]);
  });

  it("counts the brand's code-named shades outside the batch, so a dry run does not depend on batch ends", async () => {
    // 902 is in a later batch; 904 is another brand's shade of the same name.
    const db = stubDb([rows[0], rows[2]], [rows[1], rows[3]]);
    const report = await runCodeNameRepairBatch(db, { afterShadeId: 0, limit: 2, dryRun: true, adminUserId: 1 });
    assert.deepEqual(report.skipped, [
      { shadeId: 901, brand: "Zoya", name: "#ZP1300", reason: "name_shared_by_code_shades", titles: [MERRITT_A] },
    ]);
    assert.deepEqual(report.renames.map((rename) => rename.shadeId), [903]);
  });

  it("reads the locked shades again before writing: a change since the scan stops the rename", async () => {
    const withBrandStore = { ...rows[2], listings: [...rows[2].listings, { ...listing(2903, "Aurora"), brandSource: true }] };
    const cases = [
      [[withBrandStore], "brand_store_listing"],
      [[], "changed_during_run"],
      [[candidate(903, "#ZP1302", "Zoya - Boreal .5 oz. - #ZP1302 .5 oz.")], "changed_during_run"],
    ];
    for (const [current, reason] of cases) {
      const db = stubDb([rows[2]], [], current);
      const report = await runCodeNameRepairBatch(db, { afterShadeId: 0, limit: 200, dryRun: false, adminUserId: 1 });
      assert.equal(report.renamed, 0, reason);
      assert.deepEqual(report.skipped.map((skip) => [skip.shadeId, skip.reason]), [[903, reason]]);
      const lock = db.statements.findIndex(({ sql }) => /FROM shade WHERE shade_id = ANY[\s\S]*FOR UPDATE/.test(sql));
      assert.ok(lock !== -1 && lock < db.statements.findIndex(({ sql }) => isRecheck(sql)), "locked before it is read");
      assert.ok(!db.statements.some(({ sql }) => /^\s*UPDATE shade/.test(sql)));
    }
  });

  it("renames nothing when every planned name is shared", async () => {
    const db = stubDb(rows.slice(0, 2));
    const report = await runCodeNameRepairBatch(db, { afterShadeId: 0, limit: 200, dryRun: false, adminUserId: 1 });
    assert.equal(report.renamed, 0);
    assert.deepEqual(report.skipped.map((skip) => skip.reason), ["name_shared_by_code_shades", "name_shared_by_code_shades"]);
    assert.equal(db.statements.length, 0);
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
