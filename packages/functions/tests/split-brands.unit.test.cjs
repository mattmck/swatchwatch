const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { shadeNameKey } = require("swatchwatch-shared");
const { pairApprovedShades, pairSplitBrandShades, parseSplitBrandBody } = require("../dist/lib/split-brands");
const { planNameDuplicateMerges } = require("../dist/lib/name-duplicates");

const OLD = 104;
const BRAND = 7;

function row(shadeId, brandId, name, extra = {}) {
  return {
    shadeId,
    brandId,
    brand: brandId === OLD ? "CG" : "China Glaze",
    name,
    nameKey: shadeNameKey(name),
    productCategory: "color",
    authority: "brand_store",
    hasBrandListing: false,
    userShade: false,
    adminEdit: false,
    holders: 0,
    aliases: [],
    ...extra,
  };
}

function plan(oldRows, brandRows, listings) {
  const paired = pairSplitBrandShades(oldRows, brandRows, listings);
  const planned = planNameDuplicateMerges(paired.rows);
  return {
    merges: planned.merges.map((merge) => [merge.sourceShadeId, merge.targetShadeId]),
    kept: planned.kept.map((shade) => [shade.shadeId, shade.reason]),
    skipped: planned.skipped,
    listed: [...paired.listed],
    unpaired: paired.unpaired.map(({ row: shade, twinShadeIds }) => [shade.shadeId, twinShadeIds]),
  };
}

describe("split brand pairs", () => {
  it("merges a shade into the same polish under the brand, whatever its case", () => {
    assert.deepEqual(plan([row(2667, OLD, "CABANA CLUB")], [row(9000, BRAND, "Cabana Club")]).merges, [[2667, 9000]]);
  });

  it("keeps the brand's own shade even when it is newer, a retailer's, and nobody holds it", () => {
    const result = plan(
      [row(10, OLD, "Alpenglow", { holders: 4, hasBrandListing: true })],
      [row(9001, BRAND, "Alpenglow", { authority: "retailer" })]
    );
    assert.deepEqual(result.merges, [[10, 9001]]);
  });

  it("keeps two shades apart that the store lists both, and one another brand's store lists", () => {
    const result = plan(
      [row(1, OLD, "Rerelease"), row(2, OLD, "Midnight"), row(3, OLD, "Dropped", { hasBrandListing: true })],
      [row(31, BRAND, "Rerelease"), row(32, BRAND, "Midnight"), row(33, BRAND, "Dropped", { hasBrandListing: true })],
      { live: new Set([1, 31, 33]), otherBrand: new Set([2]) }
    );
    assert.deepEqual(result.listed, [1, 2]);
    assert.deepEqual(result.kept.map(([id]) => id), [1, 2]);
    assert.deepEqual(result.merges, [[3, 33]]);
  });

  it("still compares the other copies with one that stays", () => {
    const result = plan(
      [row(1, OLD, "Foo", { detectedHex: "#ff0000" }), row(2, 105, "Foo", { detectedHex: "#0000ff" })],
      [row(30, BRAND, "Foo")],
      { live: new Set(), otherBrand: new Set([1]) }
    );
    assert.deepEqual(result.merges, []);
    assert.deepEqual(result.kept.map(([id]) => id), [1, 2]);
  });

  it("keeps copies from two spellings that disagree when the survivor cannot decide", () => {
    const result = plan(
      [row(1, OLD, "Foo", { detectedHex: "#ff0000" }), row(2, 105, "Foo", { detectedHex: "#0000ff" })],
      [row(30, BRAND, "Foo")]
    );
    assert.deepEqual(result.merges, []);
    assert.deepEqual(result.kept, [[1, "color_differs"], [2, "color_differs"]]);
  });

  it("leaves a shade with no twin, or with several, and says which", () => {
    const result = plan(
      [row(1, OLD, "Only Here"), row(2, OLD, "Twice")],
      [row(20, BRAND, "Twice"), row(21, BRAND, "Twice"), row(22, BRAND, "Unrelated")]
    );
    assert.deepEqual(result.merges, []);
    assert.deepEqual(result.unpaired, [[1, []], [2, [20, 21]]]);
  });

  it("merges two old copies of one polish into the one shade", () => {
    assert.deepEqual(
      plan([row(1, OLD, "Sunset Edit"), row(2, OLD, "SUNSET EDIT")], [row(30, BRAND, "Sunset Edit")]).merges,
      [[1, 30], [2, 30]]
    );
  });

  it("keeps the same-name job's checks: color, category, admin edits, user shades", () => {
    const result = plan(
      [
        row(1, OLD, "Red", { detectedHex: "#ff0000" }),
        row(2, OLD, "Base", { productCategory: "treatment" }),
        row(3, OLD, "Edited", { adminEdit: true }),
        row(4, OLD, "Mine", { userShade: true }),
      ],
      [
        row(31, BRAND, "Red", { detectedHex: "#0000ff" }),
        row(32, BRAND, "Base"),
        row(33, BRAND, "Edited"),
        row(34, BRAND, "Mine"),
      ]
    );
    assert.deepEqual(result.merges, []);
    assert.deepEqual(result.kept, [
      [1, "color_differs"],
      [2, "category_mismatch"],
      [3, "admin_edit"],
      [4, "user_or_approved_shade"],
    ]);
  });
});

describe("approved pairs of two brands", () => {
  const LACQUER = 20;
  const LIMITED = 21;
  const copy = (id, name, extra) => row(id, LACQUER, name, { authority: "retailer", ...extra });
  const listed = (id, name, extra) => row(id, LIMITED, name, { hasBrandListing: true, ...extra });
  const run = (shades, pairs) => {
    const { rows, unmatched } = pairApprovedShades(shades, pairs);
    const planned = planNameDuplicateMerges(rows, pairs);
    return {
      merges: planned.merges.map((merge) => [merge.sourceShadeId, merge.targetShadeId]),
      kept: planned.kept.map((shade) => [shade.shadeId, shade.reason]),
      unmatched: unmatched.map(({ shadeIds, reason }) => [...shadeIds, reason]),
    };
  };

  it("merge into the shade a brand store lists, in any order, whatever the color or emoji", () => {
    const shades = [
      copy(1, "Rosie Cheeks", { detectedHex: "#E46A9C" }),
      listed(2, "rosie cheeks", { detectedHex: "#A11B4F" }),
      copy(3, "Witch Cat"),
      listed(4, "🐈‍⬛ Witch Cat? 🐈‍⬛"),
    ];
    assert.deepEqual(run(shades, [[1, 2], [4, 3]]), { merges: [[1, 2], [3, 4]], kept: [], unmatched: [] });
  });

  it("touch no other shade", () => {
    assert.deepEqual(run([copy(1, "A"), listed(2, "A"), copy(3, "B"), listed(4, "B")], [[1, 2]]).merges, [[1, 2]]);
  });

  it("are left alone when they are not a shop's copy of the other", () => {
    const shades = [
      listed(1, "Ice Queen", { brandId: LACQUER }), listed(2, "Ice Queen"),
      copy(3, "Spam"), copy(4, "Spam", { brandId: LIMITED }),
      copy(5, "Lyra"), listed(6, "Medusa"),
      copy(7, "🍆"), listed(8, "🔥"),
      listed(9, "Spam", { brandId: LACQUER }),
      copy(10, "Lyra"), listed(11, "Lyra"), listed(12, "LYRA"),
    ];
    assert.deepEqual(run(shades, [[1, 2], [3, 4], [5, 6], [7, 8], [3, 9], [3, 99], [10, 11], [10, 12]]), {
      merges: [[10, 11]],
      kept: [],
      unmatched: [
        [1, 2, "brand_store_listing"], [3, 4, "brand_store_listing"], [5, 6, "name_differs"], [7, 8, "name_differs"],
        [3, 9, "same_brand"], [3, 99, "not_active"], [10, 12, "copy_named_twice"],
      ],
    });
  });

  it("keep the other checks: category, admin edits, user shades", () => {
    const shades = [
      copy(1, "A", { productCategory: "topper" }), listed(2, "A"),
      copy(3, "B", { adminEdit: true }), listed(4, "B"),
      copy(5, "C", { userShade: true }), listed(6, "C"),
    ];
    assert.deepEqual(run(shades, [[1, 2], [3, 4], [5, 6]]), {
      merges: [],
      kept: [[1, "category_mismatch"], [3, "admin_edit"], [5, "user_or_approved_shade"]],
      unmatched: [],
    });
  });
});

describe("parseSplitBrandBody", () => {
  it("takes approved pairs, and never reads a wrong list as a run over everything", () => {
    assert.deepEqual(parseSplitBrandBody({ approvedPairs: [[1, 2]] }).approvedPairs, [[1, 2]]);
    for (const approvedPairs of [[], null, "1-2", [[1]], [[1, 1]], [["1", 2]]]) {
      assert.equal(typeof parseSplitBrandBody({ approvedPairs }), "string", JSON.stringify(approvedPairs));
    }
  });
  it("is a dry run by default", () => {
    assert.deepEqual(parseSplitBrandBody({}), { afterBrandId: 0, limit: 10, dryRun: true });
  });
  it("rejects unknown fields and values out of range", () => {
    for (const body of [{ dryrun: false }, { limit: 0 }, { limit: 51 }, { afterBrandId: -1 }, { dryRun: "no" }]) {
      assert.equal(typeof parseSplitBrandBody(body), "string", JSON.stringify(body));
    }
  });
});

describe("vendor aliases of the stores with two spellings", () => {
  it("name Olive & June's own short form in the migration and the seed", () => {
    const read = (file) => readFileSync(path.join(__dirname, file), "utf8");
    const alias = '"O&J": "Olive & June"';
    assert.ok(read("../migrations/20261228231000000_olive-and-june-oj-alias.sql").split("-- Down Migration")[0].includes(alias));
    const seed = read("../../../docs/seed_data_sources.sql");
    const from = seed.indexOf("'OliveAndJuneShopify',");
    assert.ok(seed.slice(from, seed.indexOf("::jsonb", from)).includes(alias));
  });

  it("are the same in the migration and the seed", () => {
    const read = (file) => readFileSync(path.join(__dirname, file), "utf8");
    const up = read("../migrations/20261227002300000_split-brand-vendor-aliases.sql").split("-- Down Migration")[0];
    const seed = read("../../../docs/seed_data_sources.sql");
    const added = [...up.matchAll(/\('(\w+)', '(\{[^']*\})'::jsonb\)/g)].map(([, name, aliases]) => [name, JSON.parse(aliases)]);
    assert.deepEqual(added.map(([name]) => name), ["ColorClubShopify", "GlamPolishShopify", "MavalaShopify", "EmilyDeMollyShopify"]);
    for (const [name, aliases] of added) {
      const from = seed.indexOf(`'${name}',`);
      const row = seed.slice(from, seed.indexOf("::jsonb", from));
      const metadata = JSON.parse(row.slice(row.indexOf("'{") + 1, row.lastIndexOf("'")).replaceAll("''", "'"));
      assert.deepEqual(metadata.vendorAliases, aliases, name);
    }
  });
});
