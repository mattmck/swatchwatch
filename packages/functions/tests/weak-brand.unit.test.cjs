/**
 * Weak brands (#636): a brand read under the confidence gate, or a brand the bottom or box text
 * spells, only scopes an exact name. The reads are those of the 1600 px bottle evaluation.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { BOTTLE_POOL_NAMES_SQL, BOTTLE_CANDIDATES_SQL, resolveBottle } = require("../dist/lib/bottle-resolver");
const { BRAND_SPELLINGS_SQL, findOcrSpelledBrands, lowConfidenceBrandText } = require("../dist/lib/weak-brand");
const { decisionForPlan } = require("../dist/lib/bottle-flow");

const BRANDS = [
  { brandId: "1", name: "OPI", aliases: ["opi", "o.p.i"] },
  { brandId: "3", name: "ILNP", aliases: ["i love nail polish", "ilnp"] },
  { brandId: "64", name: "KBShimmer", aliases: ["kb shimmer", "kbshimmer"] },
  { brandId: "67", name: "Mooncat", aliases: null },
  { brandId: "83", name: "Loud Lacquer", aliases: ["LOUD"] },
  { brandId: "113", name: "Bee's Knees Lacquer", aliases: ["Bee's Knees"] },
  { brandId: "90", name: "Camelia Beauty", aliases: [] },
  { brandId: "120", name: "Le Mini Macaron", aliases: [] },
];
const SHADES = [
  { id: 14139, brandId: 3, name: "Hallucinate" },
  { id: 13716, brandId: 3, name: "Curtain Call" },
  { id: 12590, brandId: 64, name: "Just The Coolest" },
  { id: 13360, brandId: 64, name: "Juice The Cutest" },
  { id: 3741, brandId: 83, name: "Loud And Proud" },
  { id: 9001, brandId: 5, name: "Curtain Call" },
];
const RESOLVES = { kbs: 64, "loud lacquer": 83, opi: 1 };
const key = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const same = (a, b) => (key(a) === key(b) ? 1 : 0.2);
const brandName = (id) => BRANDS.find((brand) => Number(brand.brandId) === id)?.name ?? "Cirque Colors";
const ocr = (lines, over = {}) => ({ surface: "bottom", lines, offBottle: false, ...over });
const read = (text, confidence) => ({ brand: text, brandSource: "read", brandRead: { text, confidence, source: "pipeline" } });

async function resolve(evidence, { shades = SHADES } = {}) {
  const sqls = [];
  const deps = {
    query: async (sql, params) => {
      sqls.push(sql);
      if (sql === BRAND_SPELLINGS_SQL) {
        assert.equal(params.length, 1, "the caller, for the brands they may see");
        return { rows: BRANDS };
      }
      const pool = shades.filter((shade) => params[0].includes(shade.brandId));
      if (sql === BOTTLE_POOL_NAMES_SQL) {
        return { rows: pool.map((shade) => ({ shadeId: String(shade.id), shadeName: shade.name, collection: null, aliases: [] })) };
      }
      assert.equal(sql, BOTTLE_CANDIDATES_SQL);
      return {
        rows: pool.map((shade) => ({
          shadeId: String(shade.id),
          brandId: String(shade.brandId),
          brand: brandName(shade.brandId),
          shadeName: shade.name,
          nameScore: params[2] === null ? null : same(shade.name, params[2]),
          colorDistance: null,
        })),
      };
    },
    resolveBrand: async (text) => {
      const brandId = RESOLVES[text.toLowerCase()];
      return brandId ? { brandId, name: brandName(brandId), score: 0.6 } : null;
    },
    globalCandidates: async ({ shadeName }) =>
      shadeName
        ? shades.map((shade) => ({
            entityType: "shade",
            entityId: shade.id,
            shadeId: shade.id,
            display: `${brandName(shade.brandId)} — ${shade.name}`,
            confidence: same(shade.name, shadeName),
            shadeName: shade.name,
          }))
        : [],
    colorDistances: async () => new Map(),
  };
  const decision = await resolveBottle(
    { surfaces: { front: 1, bottom: 1 }, skippedSurfaces: [], ...evidence },
    { userId: 7, frameCount: 2, hintBrand: null, barcodeBrand: null, modelCalls: 0, visionConfidence: null },
    deps
  );
  return { decision, sqls, weak: decision.metadataPatch.resolver.audit.nameRules.weakBrand };
}

describe("lib/weak-brand — findOcrSpelledBrands", () => {
  const names = (lines, over) => findOcrSpelledBrands([ocr(lines, over)], BRANDS, 4).map((brand) => brand.name);

  it("finds a brand printed as whole words of a line, a web address or a company name", () => {
    assert.deepEqual(names(["HALLUCINATE", "12mL · 0.4 Fl. Oz. ℮", "ILNP.COM", "ILNP COSMETICS, INC."]), ["ILNP"]);
    assert.deepEqual(names(["MANUFACTURED FOR MOONCAT", "PASSAIC, NJ 07055"]), ["Mooncat"]);
    assert.deepEqual(names(["bee's knees", "15ml"]), ["Bee's Knees Lacquer"]);
    assert.deepEqual(names(["Bee’s Knees"]), ["Bee's Knees Lacquer"]);
    assert.deepEqual(names(["Made in France · leminimacaron.com"]), ["Le Mini Macaron"]);
  });
  it("returns the distributor too: the name decides between them", () => {
    assert.deepEqual(names(["Camelia Beauty LLC 300 Delaware Ave", "Made in France · leminimacaron.com"]), ["Camelia Beauty", "Le Mini Macaron"]);
  });
  it("finds nothing in part of a word, a misread, a short name or a photo off the held bottle", () => {
    assert.deepEqual(names(["CLOUDY", "Mooncats", "LNP-", "LNB", "O.P.I", "OPI"]), []);
    assert.deepEqual(names(["ILNP.COM"], { offBottle: true }), []);
  });
  it("leaves the test fixture brands out", () => {
    assert.match(BRAND_SPELLINGS_SQL, /NOT LIKE '\\_\\_%'/);
  });
});

describe("lib/weak-brand — lowConfidenceBrandText", () => {
  it("is the newest pipeline read only when its confidence is above zero and under the gate", () => {
    const at = (confidence, source = "pipeline") => lowConfidenceBrandText({ brandRead: { text: "kbs", confidence, source } }, 0.6);
    assert.equal(at(0.5), "kbs");
    assert.equal(at(0), null, "an unscored read is already used as the brand");
    assert.equal(at(0.6), null);
    assert.equal(at(0.5, "request_quality"), null);
    assert.equal(lowConfidenceBrandText({}, 0.6), null);
  });
});

describe("lib/bottle-resolver — weak brands", () => {
  it("sample 222: the exact name in the brand of a read under the gate matches (kbs, 0.5)", async () => {
    const { decision, weak } = await resolve({ ...read("kbs", 0.5), shadeName: "Just The Coolest", glassHex: "#140B0D" });
    assert.equal(decision.status, "matched");
    assert.equal(decision.entityId, 12590);
    assert.deepEqual(weak, { brands: [{ brandId: 64, name: "KBShimmer", source: "low_confidence_read" }], shadeId: 12590, sharedWith: [] });
  });

  it("sample 212: the brand on the sticker's text beats a wrong read, because only its pool has the name", async () => {
    const { decision, weak } = await resolve({
      ...read("Loud Lacquer", 0.5),
      shadeName: "HALLUCINATE",
      glassHex: "#78654A",
      ocrReads: [ocr(["HALLUCINATE", "12mL · 0.4 Fl. Oz. ℮", "ILNP.COM", "ILNP COSMETICS, INC.", "MADE IN USA", "24M"])],
    });
    assert.equal(decision.entityId, 14139);
    assert.deepEqual(weak.brands.map((brand) => [brand.name, brand.source]), [["Loud Lacquer", "low_confidence_read"], ["ILNP", "ocr"]]);
  });

  it("the match claims no session brand and no exact name, so the photo walk does not end early", async () => {
    const { decision } = await resolve({ ...read("kbs", 0.5), shadeName: "Just The Coolest" });
    assert.equal(decision.bottle.brand, null);
    assert.equal(decision.bottle.exactName, undefined);
    assert.equal(decision.metadataPatch.resolver.exactName, null);
    assert.equal(decisionForPlan(decision), "matched");
  });

  it("a name another brand has too stays a question (Curtain Call: ILNP and Cirque Colors)", async () => {
    const { decision, weak } = await resolve({ ...read("Loud Lacquer", 0.2), shadeName: "CURTAIN CALL", ocrReads: [ocr(["CURTAIN CALL", "ILNP.COM"])] });
    assert.equal(decision.status, "needs_question");
    assert.deepEqual(weak.sharedWith, [9001]);
  });

  it("a weak brand never matches a near, partial or missing name", async () => {
    for (const evidence of [
      { shadeName: "Just The Coldest" },
      { shadeName: "Just The Coolest", shadeNameIncomplete: true },
      { shadeName: "Purple Rain" },
      {},
    ]) {
      const { decision } = await resolve({ ...read("kbs", 0.5), ...evidence });
      assert.notEqual(decision.status, "matched", JSON.stringify(evidence));
      assert.equal(decision.bottle.brand, null);
    }
  });

  it("a front that names another shade still turns the match into a question", async () => {
    const { decision } = await resolve({ ...read("kbs", 0.5), shadeName: "Just The Coolest", frontShadeName: "eventide" });
    assert.equal(decision.status, "needs_question");
  });

  it("brand text that resolves to nothing points nowhere (sample 227, Hush Hush)", async () => {
    const { decision, weak } = await resolve({ ...read("Hush Hush", 0.5), shadeName: "Just The Coolest" });
    assert.equal(decision.status, "needs_question");
    assert.equal(weak, undefined);
  });

  it("is not tried when the brand is known, typed, or no name was read", async () => {
    const lines = [ocr(["ILNP.COM"])];
    const known = await resolve({ ...read("opi", 0.9), shadeName: "HALLUCINATE", ocrReads: lines });
    const typed = await resolve({ brand: "Nobody", brandSource: "hint", shadeName: "HALLUCINATE", ocrReads: lines });
    const nameless = await resolve(read("kbs", 0.5));
    for (const { decision, sqls, weak } of [known, typed, nameless]) {
      assert.notEqual(decision.status, "matched");
      assert.equal(weak, undefined);
      assert.ok(!sqls.includes(BRAND_SPELLINGS_SQL));
    }
  });
});
