/**
 * The candidate rule of the ingestion shade lookup (lib/same-name-candidates.ts, #552).
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  pickSameNameCandidate,
  recordVendorCodeKey,
  vendorCodeKey,
  vendorCodeKeys,
  vendorCodesDiffer,
} = require("../dist/lib/same-name-candidates");

const candidate = (shadeId, finishesFit, aliases = []) => ({ shadeId, finishesFit, aliases });

describe("vendor code keys", () => {
  it("reads only code-shaped values", () => {
    assert.equal(vendorCodeKey("NLB83"), "nlb83");
    assert.equal(vendorCodeKey(" #Zp1300 "), "zp1300");
    assert.equal(vendorCodeKey("MERRITT"), null, "no digit");
    assert.equal(vendorCodeKey("Lucky 7"), null, "has a space");
    assert.equal(vendorCodeKey(null), null);
    assert.deepEqual([...vendorCodeKeys(["ZP1300", "Zoya - Merritt - #ZP1300", "zp1300", "Merritt"])], ["zp1300"]);
  });

  it("reads short codes: any alias without spaces that has a digit", () => {
    for (const [alias, key] of [["401", "401"], ["402", "402"], ["S86", "s86"], ["12", "12"], ["#12", "12"]]) {
      assert.equal(vendorCodeKey(alias), key, alias);
    }
    assert.deepEqual([...vendorCodeKeys(["401", "Cherry Red", "S86"])], ["401", "s86"]);
    assert.equal(vendorCodesDiffer(vendorCodeKeys(["401"]), vendorCodeKeys(["402"])), true);
  });

  it("a letters-only alias is a code only when it is the other side's code", () => {
    assert.deepEqual([...vendorCodeKeys(["ROUGE", "NLN25", "Cherry"], null, new Set(["rouge"]))], ["rouge", "nln25"]);
    assert.deepEqual([...vendorCodeKeys(["ROUGE", "NLN25"])], ["nln25"]);
    // "Brand - Cherry - #ROUGE" lands on the shade with both aliases instead of making a second one.
    assert.deepEqual(pickSameNameCandidate([candidate(1, false, ["ROUGE", "NLN25"])], "rouge"), {
      pick: { outcome: "adopt", shadeId: 1, by: "vendor_code" },
      keptApartShadeIds: [],
    });
    assert.equal(pickSameNameCandidate([candidate(1, true, ["Cerise", "NLN25"])], "rouge").pick.outcome, "none");
  });

  it("the record's own code always counts, whatever its shape", () => {
    assert.equal(recordVendorCodeKey("12"), "12");
    assert.equal(recordVendorCodeKey(" Zp1300 "), "zp1300");
    assert.equal(recordVendorCodeKey("ROUGE"), "rouge");
    assert.equal(recordVendorCodeKey(""), null);
    assert.equal(recordVendorCodeKey(null), null);
  });

  it("never reads another spelling of the shade's own name as a code", () => {
    // "E=mc^2" was merged into "E = mc²" and kept as an alias; "H2O" beside "H₂O" likewise.
    assert.deepEqual([...vendorCodeKeys(["E=mc^2", "NL77"], "emc2")], ["nl77"]);
    assert.deepEqual([...vendorCodeKeys(["H2O"], "h2o")], []);
    assert.deepEqual([...vendorCodeKeys(["H2O"])], ["h2o"], "without the name key it reads as a code");
    assert.deepEqual([...vendorCodeKeys(["H2O"], "water")], ["h2o"]);
  });

  it("differs only when both sides have codes and share none", () => {
    assert.equal(vendorCodesDiffer(new Set(["a100"]), new Set(["b200"])), true);
    assert.equal(vendorCodesDiffer(new Set(["a100"]), new Set(["b200", "a100"])), false);
    assert.equal(vendorCodesDiffer(new Set(), new Set(["b200"])), false);
    assert.equal(vendorCodesDiffer(new Set(["a100"]), new Set()), false);
  });
});

describe("pickSameNameCandidate", () => {
  it("adopts a single candidate whatever the guessed finishes say (ILNP Curtain Call)", () => {
    assert.deepEqual(pickSameNameCandidate([candidate(13716, false)], null), {
      pick: { outcome: "adopt", shadeId: 13716, by: "single" },
      keptApartShadeIds: [],
    });
  });

  it("keeps a candidate with another vendor code apart", () => {
    assert.deepEqual(pickSameNameCandidate([candidate(1, true, ["NLN25"])], "isln25"), {
      pick: { outcome: "none" },
      keptApartShadeIds: [1],
    });
    // A candidate without codes, or a record without one, is never kept apart.
    assert.equal(pickSameNameCandidate([candidate(1, true, ["Big Apple"])], "isln25").pick.outcome, "adopt");
    assert.equal(pickSameNameCandidate([candidate(1, true, ["NLN25"])], null).pick.outcome, "adopt");
  });

  it("keeps short codes apart, and adopts past an alias that only respells the name", () => {
    assert.deepEqual(pickSameNameCandidate([candidate(1, true, ["401"])], "402"), {
      pick: { outcome: "none" },
      keptApartShadeIds: [1],
    });
    assert.equal(pickSameNameCandidate([candidate(1, true, ["401"])], "401").pick.outcome, "adopt");
    assert.deepEqual(pickSameNameCandidate([candidate(1, false, ["E=mc^2"])], "nl77", "emc2"), {
      pick: { outcome: "adopt", shadeId: 1, by: "single" },
      keptApartShadeIds: [],
    });
    // Without the name key the alias reads as a code and the record is kept off the shade.
    assert.equal(pickSameNameCandidate([candidate(1, false, ["E=mc^2"])], "nl77").pick.outcome, "none");
  });

  it("tells several candidates apart by the record's vendor code first", () => {
    assert.deepEqual(
      pickSameNameCandidate([candidate(1, true, ["NLN25"]), candidate(2, false, ["ISLN25"]), candidate(3, true)], "isln25"),
      { pick: { outcome: "adopt", shadeId: 2, by: "vendor_code" }, keptApartShadeIds: [1] }
    );
  });

  it("then by finishes: one fit adopts, none creates, several are ambiguous", () => {
    assert.deepEqual(pickSameNameCandidate([candidate(1, false), candidate(2, true)], null).pick, {
      outcome: "adopt",
      shadeId: 2,
      by: "finishes",
    });
    assert.deepEqual(pickSameNameCandidate([candidate(1, false), candidate(2, false)], null).pick, { outcome: "none" });
    assert.deepEqual(pickSameNameCandidate([candidate(1, true), candidate(2, true)], null).pick, { outcome: "ambiguous" });
  });

  it("narrows to the shades that carry the code when several do", () => {
    assert.deepEqual(
      pickSameNameCandidate([candidate(1, false, ["ZP1300"]), candidate(2, true, ["zp1300"]), candidate(3, true)], "zp1300").pick,
      { outcome: "adopt", shadeId: 2, by: "finishes" }
    );
  });

  it("no candidates: create", () => {
    assert.deepEqual(pickSameNameCandidate([], "zp1300"), { pick: { outcome: "none" }, keptApartShadeIds: [] });
  });
});
