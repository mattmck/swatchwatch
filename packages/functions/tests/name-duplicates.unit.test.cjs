/**
 * Name-key dedupe (lib/name-duplicates.ts, #552): the merge plan and request parsing. The batch's
 * SQL runs against a real Postgres in tests/name-duplicates.e2e.test.cjs.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { shadeNameKey } = require("swatchwatch-shared");

const {
  MERGE_MAX_HEX_DISTANCE,
  parseNameDuplicateBody,
  planNameDuplicateMerges,
  runNameDuplicateBatch,
} = require("../dist/lib/name-duplicates");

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
      row(13716, ILNP, "Curtain Call", {
        authority: "brand_store",
        detectedHex: "#7A1F2B",
        finishes: ["holographic"],
        productLines: ["Nail Polish"],
      }),
      row(14476, ILNP, "Curtain Call", { holders: 3, owners: 2, detectedHex: "#7C2230", finishes: ["shimmer"], productLines: [] }),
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
        // Both sides of the merge, so the dry run can be vetted without a second query.
        source: { detectedHex: "#7C2230", finishes: ["shimmer"], holders: 3, owners: 2, productLines: [] },
        target: { detectedHex: "#7A1F2B", finishes: ["holographic"], holders: 0, owners: 0, productLines: ["Nail Polish"] },
        hexDistance: 0.009,
        copiedFinishes: null,
        copiedColor: null,
        review: ["product_line_unchecked", "owned"],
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
      row(3, ILNP, "After Midnight!", { authority: "brand_store" }),
      row(4, ILNP, "after midnight"),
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

  it("lets only copies that merge decide the finish: one kept for its nail photo has no say", () => {
    const plan = planNameDuplicateMerges([
      row(1, ILNP, "Moss", { authority: "brand_store", finishes: [], photoUserIds: [7] }),
      row(2, ILNP, "Moss", { finishes: ["glitter"], photoUserIds: [7, 8] }),
      row(3, ILNP, "Moss", { finishes: ["creme"], photoUserIds: [9] }),
      // User 9's photo has moved to the survivor by now.
      row(4, ILNP, "Moss", { finishes: ["matte"], photoUserIds: [9] }),
    ]);
    assert.deepEqual(kept(plan), [
      [2, 1, "nail_photos_on_both"],
      [4, 1, "nail_photos_on_both"],
    ]);
    assert.deepEqual(plan.merges.map((merge) => [merge.sourceShadeId, merge.copiedFinishes]), [[3, ["creme"]]]);
  });

  it("gives a survivor without a vendor or detected color the copy's, never replacing one (#912)", () => {
    const copied = (survivor, copy) =>
      planNameDuplicateMerges([
        row(1, ILNP, "Moss", { authority: "brand_store", detectedHex: null, ...survivor }),
        row(2, ILNP, "Moss", { detectedHex: null, ...copy }),
      ]).merges.map((merge) => [merge.copiedColor, merge.review.includes("color_copied")])[0];
    assert.deepEqual(copied({}, { detectedHex: "#446633", vendorHex: "#445533" }), [{ from: "detected", hex: "#446633" }, true]);
    assert.deepEqual(copied({}, { vendorHex: "#445533", nameHex: "#00ff00" }), [{ from: "vendor", hex: "#445533" }, true]);
    assert.deepEqual(copied({}, { nameHex: "#00ff00" }), [{ from: "name", hex: "#00ff00" }, true]);
    // A guess from the name gives way to a picture's color, not to another guess.
    assert.deepEqual(copied({ nameHex: "#111111" }, { detectedHex: "#446633" }), [{ from: "detected", hex: "#446633" }, true]);
    assert.deepEqual(copied({ nameHex: "#111111" }, { nameHex: "#00ff00" }), [null, false]);
    assert.deepEqual(copied({ vendorHex: "#445533" }, { detectedHex: "#446633" }), [null, false]);
    assert.deepEqual(copied({ detectedHex: "#446633" }, { vendorHex: "#445533" }), [null, false]);
    assert.deepEqual(copied({}, {}), [null, false]);
  });

  it("keeps a copy whose name differs by more than case, punctuation, accents and & / and", () => {
    const plan = planNameDuplicateMerges([
      row(1, ILNP, "Day Dream", { authority: "brand_store" }),
      row(2, ILNP, "Daydream"),
      row(3, ILNP, "DAY-DREAM"),
      row(4, ILNP, "E=mc^2", { authority: "brand_store" }),
      row(5, ILNP, "E = mc\u00b2"),
      row(6, ILNP, "Yes", { authority: "brand_store" }),
      row(7, ILNP, "Yes!"),
      row(8, ILNP, "Cr\u00e8me Br\u00fbl\u00e9e", { authority: "brand_store" }),
      row(9, ILNP, "creme brulee"),
    ]);
    assert.deepEqual(pairs(plan), [
      [3, 1, "brand_store_shade"],
      [7, 6, "brand_store_shade"],
      [9, 8, "brand_store_shade"],
    ]);
    assert.deepEqual(kept(plan), [
      [2, 1, "name_differs"],
      [5, 4, "name_differs"],
    ]);
  });

  it("never groups names the key keeps apart: other scripts, symbols, numbers", () => {
    const names = [
      "\u685c 01", "\u6885 01", "\u0427\u0451\u0440\u043d\u044b\u0439 Holo", "\u0411\u0435\u043b\u044b\u0439 Holo", "Holo",
      "<3", "</3", "3", "C++", "C#", "C", "Mega (C)", "Mega (R)", "Mega", "I \u2665 You", "I You", "20/20", "2020", "1.5", "15",
    ];
    const plan = planNameDuplicateMerges(names.map((name, index) => row(index + 1, ILNP, name)));
    assert.deepEqual(plan, { groups: 0, merges: [], kept: [], skipped: [] });
  });

  it("keeps a copy whose detected hex is far from the survivor's", () => {
    assert.equal(MERGE_MAX_HEX_DISTANCE, 0.1);
    const plan = planNameDuplicateMerges([
      row(1, ILNP, "Mega", { authority: "brand_store", detectedHex: "#B01030" }),
      row(2, ILNP, "Mega", { detectedHex: "#1040B0" }),
      row(3, ILNP, "Mega", { detectedHex: "#B81436" }),
      // No hex on one side: nothing to compare, the other checks decide.
      row(4, ILNP, "Mega", { detectedHex: null }),
      row(5, ILNP, "Mega", { detectedHex: "not a hex" }),
    ]);
    assert.deepEqual(pairs(plan), [
      [3, 1, "brand_store_shade"],
      [4, 1, "brand_store_shade"],
      [5, 1, "brand_store_shade"],
    ]);
    assert.deepEqual(kept(plan), [[2, 1, "color_differs"]]);
    const [near, noHex] = plan.merges;
    assert.ok(near.hexDistance > 0 && near.hexDistance <= 0.05, String(near.hexDistance));
    assert.equal(noHex.hexDistance, null);
  });

  it("tests the color limit on the exact distance, not the rounded one", () => {
    // OKLAB distance 0.10017: shown as 0.1, but past the limit.
    const plan = planNameDuplicateMerges([
      row(1, ILNP, "Mega", { authority: "brand_store", detectedHex: "#7a7a7a" }),
      row(2, ILNP, "Mega", { detectedHex: "#989898" }),
    ]);
    assert.deepEqual(plan.merges, []);
    assert.deepEqual(kept(plan), [[2, 1, "color_differs"]]);
  });

  it("keeps a copy whose listings are all of another product line", () => {
    const plan = planNameDuplicateMerges([
      row(1, OPI, "Big Apple Red", { authority: "brand_store", productLines: ["Nail Lacquer"] }),
      row(2, OPI, "Big Apple Red", { productLines: ["Infinite Shine"] }),
      row(3, OPI, "Big Apple Red", { productLines: ["nail  lacquer", "GelColor"] }),
      row(4, OPI, "Big Apple Red", { productLines: [] }),
    ]);
    assert.deepEqual(pairs(plan), [
      [3, 1, "brand_store_shade"],
      [4, 1, "brand_store_shade"],
    ]);
    assert.deepEqual(kept(plan), [[2, 1, "product_line_differs"]]);
  });

  it("keeps copies that disagree with each other when the survivor has no line or hex to decide", () => {
    const lines = planNameDuplicateMerges([
      row(1, OPI, "Big Apple Red", { authority: "brand_store" }),
      row(2, OPI, "Big Apple Red", { productLines: ["Nail Lacquer"] }),
      row(3, OPI, "Big Apple Red", { productLines: ["Infinite Shine"], adminEdit: true }),
      row(4, OPI, "Big Apple Red"),
    ]);
    assert.deepEqual(pairs(lines), [[4, 1, "brand_store_shade"]]);
    assert.deepEqual(kept(lines), [
      [2, 1, "product_line_differs"],
      [3, 1, "admin_edit"],
    ]);
    const colors = planNameDuplicateMerges([
      row(1, ILNP, "Mega", { authority: "brand_store" }),
      row(2, ILNP, "Mega", { detectedHex: "#B01030" }),
      row(3, ILNP, "Mega", { detectedHex: "#1040B0" }),
      row(4, ILNP, "Mega", { detectedHex: null }),
    ]);
    assert.deepEqual(pairs(colors), [[4, 1, "brand_store_shade"]]);
    assert.deepEqual(kept(colors), [
      [2, 1, "color_differs"],
      [3, 1, "color_differs"],
    ]);
    // Copies that agree with each other fold into a survivor that says nothing.
    const agree = planNameDuplicateMerges([
      row(1, ILNP, "Mega", { authority: "brand_store" }),
      row(2, ILNP, "Mega", { detectedHex: "#B01030", productLines: ["Nail Polish"] }),
      row(3, ILNP, "Mega", { detectedHex: "#B41234", productLines: ["nail polish"] }),
    ]);
    assert.deepEqual(pairs(agree), [
      [2, 1, "brand_store_shade"],
      [3, 1, "brand_store_shade"],
    ]);
  });

  it("reads short vendor codes, and never a spelling of the shade's own name as a code", () => {
    const short = planNameDuplicateMerges([
      row(1, OPI, "Cherry", { authority: "brand_store", aliases: ["401"] }),
      row(2, OPI, "Cherry", { aliases: ["402"] }),
      row(3, OPI, "Cherry", { aliases: ["S86"] }),
      row(4, OPI, "Cherry", { aliases: ["#401"] }),
    ]);
    assert.deepEqual(pairs(short), [[4, 1, "brand_store_shade"]]);
    assert.deepEqual(kept(short), [
      [2, 1, "vendor_code_differs"],
      [3, 1, "vendor_code_differs"],
    ]);
    // "H2O" is the other spelling of the name, kept as an alias by an earlier merge: not a code.
    const ownName = planNameDuplicateMerges([
      row(1, OPI, "H\u2082O", { authority: "brand_store", aliases: ["H2O"] }),
      row(2, OPI, "h2o", { aliases: ["NL77"] }),
    ]);
    assert.deepEqual(pairs(ownName), [[2, 1, "brand_store_shade"]]);
    // Read as a code, "H2O" would differ from "NL77" and keep the copy.
    const realCode = planNameDuplicateMerges([
      row(1, OPI, "H\u2082O", { authority: "brand_store", aliases: ["NL78"] }),
      row(2, OPI, "h2o", { aliases: ["NL77"] }),
    ]);
    assert.deepEqual(kept(realCode), [[2, 1, "vendor_code_differs"]]);
  });

  it("flags what a person should look at before a real run", () => {
    const review = (a, b) => planNameDuplicateMerges([a, b]).merges[0].review;
    const store = (name, extra = {}) =>
      row(1, ILNP, name, { authority: "brand_store", detectedHex: "#B01030", productLines: ["Nail Polish"], ...extra });
    const copy = (name, extra = {}) => row(2, ILNP, name, { detectedHex: "#B01030", productLines: ["Nail Polish"], ...extra });
    assert.deepEqual(review(store("Curtain Call"), copy("CURTAIN  CALL")), []);
    assert.deepEqual(review(store("After Midnight!"), copy("After Midnight")), ["names_differ"]);
    assert.deepEqual(review(store("Sip Back & Relax"), copy("Sip Back And Relax")), ["names_differ"]);
    assert.deepEqual(review(store("Yes"), copy("yes")), ["short_key"]);
    assert.deepEqual(review(store("Cr\u00e8me"), copy("Creme")), ["names_differ", "non_ascii_name"]);
    assert.deepEqual(review(store("\u685c 01"), copy("\u685c  01")), ["short_key", "non_ascii_name"]);
    assert.deepEqual(review(store("Curtain Call"), copy("Curtain Call", { detectedHex: "#C83050" })), ["hex_distance"]);
    assert.deepEqual(review(store("Curtain Call"), copy("Curtain Call", { detectedHex: null })), ["color_unchecked"]);
    assert.deepEqual(review(store("Curtain Call"), copy("Curtain Call", { productLines: [] })), ["product_line_unchecked"]);
    assert.deepEqual(review(store("Curtain Call"), copy("Curtain Call", { holders: 2, owners: 1 })), ["owned"]);
    assert.deepEqual(review(store("Curtain Call"), copy("Curtain Call", { holders: 2, owners: 0 })), []);
    assert.deepEqual(review(store("Curtain Call", { authority: "retailer" }), copy("Curtain Call")), ["no_brand_store_shade"]);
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

  // `catalog_authority` defaults to 'brand_store', so a shade from before listings were recorded has
  // it without a brand-store listing: it does not make the store list the name twice.
  it("merges brand-store shades without a brand-store listing into the one that has it", () => {
    const plan = planNameDuplicateMerges([
      row(67, OPI, "Nightshade", { authority: "brand_store", hasBrandListing: false, holders: 9 }),
      row(5770, OPI, "Nightshade", { authority: "brand_store", hasBrandListing: true }),
      row(5771, OPI, "Nightshade", { hasBrandListing: false }),
    ]);
    assert.deepEqual(plan.skipped, []);
    assert.deepEqual(pairs(plan), [
      [67, 5770, "brand_store_shade"],
      [5771, 5770, "brand_store_shade"],
    ]);
    assert.deepEqual(
      plan.merges.map((merge) => merge.review.includes("no_store_listing")),
      [true, false],
      "only the copy marked brand_store is flagged"
    );
  });

  it("folds brand-store shades into one copy when none has a brand-store listing (Dior 162 Miss Satin)", () => {
    const unlisted = { authority: "brand_store", hasBrandListing: false };
    const plan = planNameDuplicateMerges([
      row(3075, OPI, "162 Miss Satin", unlisted),
      row(3079, OPI, "162 Miss Satin", { ...unlisted, holders: 1 }),
      row(3083, OPI, "162 Miss Satin", unlisted),
    ]);
    assert.deepEqual(plan.skipped, []);
    assert.deepEqual(pairs(plan), [
      [3075, 3079, "retailer_copy"],
      [3083, 3079, "retailer_copy"],
    ]);
    for (const merge of plan.merges) {
      assert.ok(merge.review.includes("no_store_listing"));
      assert.ok(merge.review.includes("no_brand_store_shade"));
    }
  });

  it("still skips a group when two shades have a brand-store listing, unlisted ones included", () => {
    const plan = planNameDuplicateMerges([
      row(1, OPI, "Big Apple Red", { authority: "brand_store", hasBrandListing: true }),
      row(2, OPI, "Big Apple Red", { authority: "brand_store", hasBrandListing: true }),
      row(3, OPI, "Big Apple Red", { authority: "brand_store", hasBrandListing: false }),
    ]);
    assert.deepEqual(plan.merges, []);
    assert.deepEqual(plan.skipped.map((group) => group.shadeIds), [[1, 2, 3]]);
  });

  it("every guard still keeps an unlisted brand-store copy", () => {
    const unlisted = { authority: "brand_store", hasBrandListing: false };
    const plan = planNameDuplicateMerges([
      row(1, OPI, "Day Dream", { authority: "brand_store", hasBrandListing: true, detectedHex: "#B01030", aliases: ["NLN25"] }),
      row(2, OPI, "Day Dream", { ...unlisted, detectedHex: "#1040B0" }),
      row(3, OPI, "Daydream", unlisted),
      row(4, OPI, "Day Dream", { ...unlisted, productCategory: "topper" }),
      row(5, OPI, "Day Dream", { ...unlisted, userShade: true }),
      row(6, OPI, "Day Dream", { ...unlisted, adminEdit: true }),
      row(7, OPI, "Day Dream", { ...unlisted, aliases: ["ISLN25"] }),
    ]);
    assert.deepEqual(plan.merges, []);
    assert.deepEqual(kept(plan), [
      [2, 1, "color_differs"],
      [3, 1, "name_differs"],
      [4, 1, "category_mismatch"],
      [5, 1, "user_or_approved_shade"],
      [6, 1, "admin_edit"],
      [7, 1, "vendor_code_differs"],
    ]);
  });

  const finishPlan = (survivor, ...copies) => {
    const plan = planNameDuplicateMerges([
      row(1, OPI, "Big Apple Red", { authority: "brand_store", ...survivor }),
      ...copies.map((finishes, index) => row(index + 2, OPI, "Big Apple Red", { finishes })),
    ]);
    return plan.merges.map((merge) => [
      merge.sourceShadeId,
      merge.copiedFinishes,
      merge.review.filter((flag) => flag.startsWith("finish")),
    ]);
  };

  it("gives a survivor without finishes the copy's (Big Apple Red)", () => {
    assert.deepEqual(finishPlan({ finishes: [] }, ["creme"]), [[2, ["creme"], ["finish_copied"]]]);
    assert.deepEqual(finishPlan({}, [], ["shimmer", "holographic"]), [
      [2, null, []],
      [3, ["shimmer", "holographic"], ["finish_copied"]],
    ]);
  });

  it("never changes the finishes a survivor has, nor a list an admin left empty", () => {
    assert.deepEqual(finishPlan({ finishes: ["holographic"] }, ["creme"]), [[2, null, []]]);
    assert.deepEqual(finishPlan({ finishes: [], finishesByAdmin: true }, ["creme"]), [[2, null, []]]);
    assert.deepEqual(finishPlan({ finishes: [] }, []), [[2, null, []]]);
  });

  it("copies a finish the copies agree on in any order, and none when they disagree", () => {
    assert.deepEqual(finishPlan({}, ["thermal", "shimmer"], ["shimmer", "thermal"]), [
      [2, ["thermal", "shimmer"], ["finish_copied"]],
      [3, ["shimmer", "thermal"], ["finish_copied"]],
    ]);
    assert.deepEqual(finishPlan({}, ["creme"], ["glitter"], []), [
      [2, null, ["finishes_disagree"]],
      [3, null, ["finishes_disagree"]],
      [4, null, []],
    ]);
  });

  it("a copy that stays has no say in the survivor's finishes", () => {
    const plan = planNameDuplicateMerges([
      row(1, OPI, "Ruby Pumps", { authority: "brand_store" }),
      row(2, OPI, "Ruby Pumps", { finishes: ["glitter"] }),
      row(3, OPI, "Ruby Pumps", { finishes: ["creme"], userShade: true }),
    ]);
    assert.deepEqual(plan.merges.map((merge) => merge.copiedFinishes), [["glitter"]]);
  });

  describe("minis the brand store lists as products of their own", () => {
    const mini = (shadeId, name, extra = {}) =>
      row(shadeId, ILNP, `${name} 11mL`, { authority: "brand_store", nameKey: shadeNameKey(name), sizeOf: name, ...extra });

    it("merges a mini into the regular bottle, whatever its own photo and tags said", () => {
      const plan = planNameDuplicateMerges([
        mini(5, "Star Fire", { detectedHex: "#FFFFFF", productCategory: "color" }),
        row(9, ILNP, "Star Fire", { authority: "brand_store", detectedHex: "#101010", productCategory: "topper" }),
      ]);
      assert.deepEqual(pairs(plan), [[5, 9, "brand_store_shade"]]);
      assert.ok(plan.merges[0].review.includes("other_size"));
      assert.ok(!plan.merges[0].review.includes("names_differ"));
      assert.deepEqual([plan.kept, plan.skipped], [[], []]);
    });

    it("keeps a mini an admin edited, or whose holder has a nail photo on both", () => {
      const regular = row(9, ILNP, "Star Fire", { authority: "brand_store", photoUserIds: [1] });
      assert.deepEqual(kept(planNameDuplicateMerges([mini(5, "Star Fire", { adminEdit: true }), regular])), [[5, 9, "admin_edit"]]);
      assert.deepEqual(kept(planNameDuplicateMerges([mini(5, "Star Fire", { photoUserIds: [1] }), regular])), [
        [5, 9, "nail_photos_on_both"],
      ]);
    });

    it("folds two minis with no regular bottle into the older one", () => {
      assert.deepEqual(pairs(planNameDuplicateMerges([mini(8, "Basket Case"), mini(5, "Basket Case")])), [[8, 5, "brand_store_shade"]]);
    });

    it("never outlives a retailer's regular bottle, and is checked against it like any copy", () => {
      const retail = (extra = {}) => row(9, ILNP, "Foxy", { detectedHex: "#7C2230", holders: 0, ...extra });
      const same = planNameDuplicateMerges([mini(5, "Foxy", { detectedHex: "#7A1F2B", holders: 9 }), retail()]);
      assert.deepEqual(pairs(same), [[5, 9, "retailer_copy"]]);
      assert.ok(same.merges[0].review.includes("other_size"));
      const kepts = (miniRow, copy = retail()) => kept(planNameDuplicateMerges([miniRow, copy]));
      assert.deepEqual(kepts(mini(5, "Foxy", { detectedHex: "#FFFFFF" })), [[5, 9, "color_differs"]]);
      assert.deepEqual(kepts(mini(5, "Foxy", { productCategory: "topper" })), [[5, 9, "category_mismatch"]]);
      // Two minis and a retailer's bottle: both fold into the bottle.
      const both = planNameDuplicateMerges([mini(5, "Foxy"), mini(6, "Foxy"), row(9, ILNP, "Foxy")]);
      assert.deepEqual(pairs(both), [[5, 9, "retailer_copy"], [6, 9, "retailer_copy"]]);
    });

    it("two regular brand-store bottles of one name are still for a person to look at", () => {
      const plan = planNameDuplicateMerges([
        mini(5, "Foxy"),
        row(9, ILNP, "Foxy", { authority: "brand_store" }),
        row(10, ILNP, "Foxy", { authority: "brand_store" }),
      ]);
      assert.deepEqual(plan.merges, []);
      assert.equal(plan.skipped.length, 1);
    });
  });

  describe("with approved pairs", () => {
    const lincoln = (extra = {}) => [
      row(5, OPI, "Lincoln Park After Dark", { authority: "brand_store", hasBrandListing: false, detectedHex: "#393638", ...extra }),
      row(8378, OPI, "Lincoln Park After Dark\u00ae", { authority: "brand_store", hasBrandListing: true, detectedHex: "#3B0A45" }),
    ];

    it("merges a pair the color check keeps apart, in either order, and says so", () => {
      assert.deepEqual(kept(planNameDuplicateMerges(lincoln())), [[5, 8378, "color_differs"]]);
      for (const pair of [[5, 8378], [8378, 5]]) {
        const plan = planNameDuplicateMerges(lincoln(), [pair]);
        assert.deepEqual(pairs(plan), [[5, 8378, "brand_store_shade"]]);
        assert.deepEqual(plan.kept, []);
        assert.ok(plan.merges[0].review.includes("color_approved"));
        assert.ok(plan.merges[0].hexDistance > MERGE_MAX_HEX_DISTANCE);
      }
    });

    it("plans nothing but the approved pairs", () => {
      const plan = planNameDuplicateMerges(
        [
          ...lincoln(),
          row(6, OPI, "Lincoln Park After Dark", { detectedHex: "#3B0A45" }),
          row(20, ILNP, "Mega", { authority: "brand_store" }),
          row(21, ILNP, "Mega"),
        ],
        [[5, 8378]]
      );
      assert.deepEqual(pairs(plan), [[5, 8378, "brand_store_shade"]]);
      assert.deepEqual([plan.groups, plan.kept, plan.skipped], [1, [], []]);
    });

    it("overrides the color check only", () => {
      const reason = (extra) => kept(planNameDuplicateMerges(lincoln(extra), [[5, 8378]])).map((entry) => entry[2]);
      assert.deepEqual(reason({ productCategory: "topper" }), ["category_mismatch"]);
      assert.deepEqual(reason({ name: "Lincolnpark After Dark" }), ["name_differs"]);
      assert.deepEqual(reason({ adminEdit: true }), ["admin_edit"]);
      assert.deepEqual(reason({ userShade: true }), ["user_or_approved_shade"]);
    });

    it("does not flag a pair the color check would have merged anyway", () => {
      const plan = planNameDuplicateMerges(lincoln({ detectedHex: "#3B0A45" }), [[5, 8378]]);
      assert.equal(plan.merges.length, 1);
      assert.equal(plan.merges[0].review.includes("color_approved"), false);
    });

    it("lets an approved copy into a survivor with no color of its own", () => {
      const rows = [
        row(1, OPI, "Kismet", { authority: "brand_store" }),
        row(2, OPI, "Kismet", { detectedHex: "#C8A567" }),
        row(3, OPI, "Kismet", { detectedHex: "#1040B0" }),
      ];
      const plan = planNameDuplicateMerges(rows, [[1, 2]]);
      assert.deepEqual(pairs(plan), [[2, 1, "brand_store_shade"]]);
      assert.ok(plan.merges[0].review.includes("color_approved"));
    });

    it("an unapproved copy has no say in the finish the survivor takes", () => {
      const plan = planNameDuplicateMerges(
        [...lincoln({ finishes: ["creme"] }), row(6, OPI, "Lincoln Park After Dark", { finishes: ["glitter"] })],
        [[5, 8378]]
      );
      assert.deepEqual(plan.merges.map((merge) => merge.copiedFinishes), [["creme"]]);
    });
  });

  it("a lone brand-store shade survives without a listing, as before", () => {
    const plan = planNameDuplicateMerges([
      row(1, ILNP, "Mega", { holders: 5, hasBrandListing: false }),
      row(2, ILNP, "Mega", { authority: "brand_store", hasBrandListing: false }),
    ]);
    assert.deepEqual(pairs(plan), [[1, 2, "brand_store_shade"]]);
    assert.equal(plan.merges[0].review.includes("no_store_listing"), false);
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

  it("merges a copy whose code is the brand store's own SKU (Liquid Leather)", () => {
    const store = (extra = {}) =>
      row(10206, OPI, "Liquid Leather", { authority: "brand_store", aliases: ["70576"], storeSkus: ["41031"], ...extra });
    const copy = (shadeId, code, extra = {}) => row(shadeId, OPI, "Liquid Leather", { aliases: [code], ...extra });
    const plan = planNameDuplicateMerges([store(), copy(14238, "41031"), copy(14239, "70576"), copy(14240, "99999")]);
    assert.deepEqual(pairs(plan), [
      [14238, 10206, "brand_store_shade"],
      [14239, 10206, "brand_store_shade"],
    ]);
    assert.deepEqual(kept(plan), [[14240, 10206, "vendor_code_differs"]]);
    assert.deepEqual(plan.merges.map((merge) => merge.review.includes("store_sku_match")), [true, false]);
    // A survivor without a code of its own: the SKU decides between copies that disagree.
    const uncoded = planNameDuplicateMerges([store({ aliases: [] }), copy(14238, "41031"), copy(14240, "99999")]);
    assert.deepEqual(pairs(uncoded), [[14238, 10206, "brand_store_shade"]]);
    assert.deepEqual(kept(uncoded), [[14240, 10206, "vendor_code_differs"]]);
  });

  it("a store SKU that differs never keeps a copy apart", () => {
    const plan = planNameDuplicateMerges([
      row(1, OPI, "Twin", { authority: "brand_store", storeSkus: ["INT-0001"] }),
      row(2, OPI, "Twin", { aliases: ["NLN25"] }),
    ]);
    assert.deepEqual(pairs(plan), [[2, 1, "brand_store_shade"]]);
    assert.equal(plan.merges[0].review.includes("store_sku_match"), false);
  });

  it("a matching store SKU overrides no other guard (Crushin' On Blue)", () => {
    const store = (extra = {}) =>
      row(10212, OPI, "Crushin' On Blue", { authority: "brand_store", aliases: ["80000"], storeSkus: ["38518"], ...extra });
    const copy = (extra = {}) => row(14016, OPI, "Crushin' On Blue", { aliases: ["38518"], ...extra });
    const reason = (a, b) => kept(planNameDuplicateMerges([a, b])).map(([, , why]) => why);
    assert.deepEqual(reason(store({ detectedHex: "#1040B0" }), copy({ detectedHex: "#B01030" })), ["color_differs"]);
    assert.deepEqual(reason(store(), copy({ productCategory: "top_coat" })), ["category_mismatch"]);
    assert.deepEqual(reason(store({ productLines: ["Lacquer"] }), copy({ productLines: ["Gel"] })), ["product_line_differs"]);
    assert.deepEqual(reason(store(), copy({ name: "Crush In On Blue" })), ["name_differs"]);
    assert.deepEqual(reason(store(), copy({ adminEdit: true })), ["admin_edit"]);
    assert.deepEqual(reason(store(), copy({ userShade: true })), ["user_or_approved_shade"]);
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
        const photosClash = typeof nailPhotosOnBoth === "function" ? nailPhotosOnBoth : () => nailPhotosOnBoth;
        if (/JOIN inventory_nail_photo tp/.test(sql) && photosClash(params)) return { rows: [{}], rowCount: 1 };
        if (/SET finishes = /.test(sql)) return { rows: [], rowCount: 1 };
        if (/UPDATE shade SET merged_into_shade_id/.test(sql)) return { rows: [], rowCount: 3 };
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
      {
        sourceShadeId: 14476,
        targetShadeId: 13716,
        adminUserId: 1,
        sourceKind: "catalog",
        inventoryQuantity: "same_status",
        note: "Name-key dedupe (#552): brand_store_shade",
      },
    ]);
    assert.equal(report.merged, 1);
    assert.equal(report.mergedIntoBrandStoreShades, 1);
    assert.equal(report.inventoryRowsMoved, 2);
    assert.equal(report.inventoryRowsCombined, 1);
    assert.equal(report.mergeChainsRepointed, 3);
    assert.deepEqual(report.merges[0].source, { detectedHex: null, finishes: [], holders: 1, owners: 0, productLines: [] });
    assert.equal(report.listingsMoved, 1);
    assert.equal(report.evalSamplesMoved, 2);
    assert.equal(report.nextAfterBrandId, null);
    assert.deepEqual(report.changedShadeIds, [13716, 14476]);
    assert.deepEqual(report.affectedUserIds, [5, 9]);
    const audit = db.statements.find((statement) => /INSERT INTO admin_audit_event/.test(statement.sql));
    assert.match(audit.sql, /'shade\.catalog_merge'/);
    assert.equal(JSON.parse(audit.params[1]).sourceShadeId, 14476);
    // Nothing is ever deleted, and no shade's catalog data is written: the one shade update
    // re-points shades merged into the copy earlier.
    assert.equal(db.statements.some((statement) => /DELETE FROM shade\b/.test(statement.sql)), false);
    const shadeUpdates = db.statements.filter((statement) => /UPDATE shade\b/.test(statement.sql));
    assert.equal(shadeUpdates.length, 1);
    assert.match(shadeUpdates[0].sql, /SET merged_into_shade_id = \$2 WHERE merged_into_shade_id = \$1/);
    assert.deepEqual(shadeUpdates[0].params, [14476, 13716]);
    assert.equal(JSON.parse(audit.params[1]).mergeChainsRepointed, 3);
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
    // The inventory rows are locked before the photos are read (an upload locks its row too).
    const at = (pattern) => db.statements.findIndex(({ sql }) => pattern.test(sql));
    const lock = at(/FROM user_inventory_item\s+WHERE shade_id IN[\s\S]*FOR UPDATE/);
    assert.ok(lock !== -1 && lock < at(/JOIN inventory_nail_photo tp/));
    assert.equal(report.merged, 0);
    assert.deepEqual(report.merges, []);
    assert.deepEqual(report.keptShades, [
      { brand: "ILNP", key: "curtaincall", shadeId: 14476, name: "Curtain Call", targetShadeId: 13716, reason: "nail_photos_on_both" },
    ]);
    assert.deepEqual(report.changedShadeIds, []);
    assert.equal(db.statements.some((statement) => /INSERT INTO admin_audit_event/.test(statement.sql)), false);
  });

  it("a copy kept by a nail photo uploaded after the plan has no say in the finish (#948)", async () => {
    const rows = [
      dbRow(1, "brand_store"),
      dbRow(2, "retailer", { finishes: ["glitter"] }),
      dbRow(3, "retailer", { finishes: ["creme"] }),
    ];
    const db = fakeDb(rows, [ILNP], { nailPhotosOnBoth: ([source]) => source === 2 });
    const report = await runNameDuplicateBatch(
      db,
      { afterBrandId: 0, limit: 10, dryRun: false, adminUserId: 1 },
      { merge: async (_client, options) => ({ ...outcome, ...options }) }
    );
    assert.deepEqual(report.keptShades.map((shade) => [shade.shadeId, shade.reason]), [[2, "nail_photos_on_both"]]);
    assert.deepEqual(report.merges.map((merge) => [merge.sourceShadeId, merge.copiedFinishes]), [[3, ["creme"]]]);
    assert.ok(!report.merges[0].review.includes("finishes_disagree"));
    const written = db.statements.filter(({ sql }) => /SET finishes = /.test(sql));
    assert.deepEqual(written.map(({ params }) => params), [[1, ["creme"]]]);
    const audits = db.statements.filter(({ sql }) => /INSERT INTO admin_audit_event/.test(sql));
    assert.deepEqual(audits.map(({ params }) => JSON.parse(params[1]).copiedFinishes), [["creme"]]);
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

  it("reads approved pairs, and refuses anything that is not a list of two different shade ids", () => {
    assert.deepEqual(parseNameDuplicateBody({ approvedPairs: [[5, 8378], [3, 14489]] }).approvedPairs, [[5, 8378], [3, 14489]]);
    assert.equal("approvedPairs" in parseNameDuplicateBody({}), false);
    for (const approvedPairs of [[], "5-8378", [5, 8378], [[5]], [[5, 5]], [[5, 0]], [["5", 8378]], [[1, 2, 3]], null]) {
      assert.equal(typeof parseNameDuplicateBody({ approvedPairs }), "string", JSON.stringify(approvedPairs));
    }
    assert.equal(typeof parseNameDuplicateBody({ approvedPairs: Array.from({ length: 101 }, (_, i) => [i + 1, i + 500]) }), "string");
  });

  it("rejects bad input", () => {
    assert.match(parseNameDuplicateBody({ afterBrandId: -1 }), /afterBrandId/);
    assert.match(parseNameDuplicateBody({ afterBrandId: "3" }), /afterBrandId/);
    assert.match(parseNameDuplicateBody({ limit: 0 }), /limit/);
    assert.match(parseNameDuplicateBody({ limit: 101 }), /limit/);
    assert.match(parseNameDuplicateBody({ dryRun: "false" }), /dryRun/);
  });
});
