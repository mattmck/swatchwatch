/**
 * The candidate rule of the ingestion shade lookup (lib/same-name-candidates.ts, #552).
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  pickSameNameCandidate,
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
