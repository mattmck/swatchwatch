/**
 * Which stage a scan is reported to have stopped at (#537, `lib/capture-failure.ts`). The verdicts
 * are the ones `resolveBottle` stores, run through the real resolver with fake lookups wherever the
 * stage depends on its bands, so a changed band or step name fails here. Once-per-scan is covered
 * in capture-outcome.unit.test.cjs.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { describeScan, keepPhotoVerdict } = require("../dist/lib/capture-failure");
const { resolveBottle, BOTTLE_RESOLVER_THRESHOLDS: T } = require("../dist/lib/bottle-resolver");

const READ = { text: "Holo Taco", confidence: 0.9, source: "pipeline" };
const PHOTOS = { front: 1, bottom: 1, glass: 1 };

/** Session metadata after the resolver ran on `evidence` with these pool rows. */
async function resolved(evidence, { rows = [], hint = null, knownBrand = true, global = [], lastNextFrame = null } = {}) {
  const poolRows = rows.map((row) => ({ brandId: "7", shadeName: row.name, display: `Holo Taco — ${row.name}`, aliases: [], ...row }));
  const decision = await resolveBottle(
    { surfaces: PHOTOS, ...evidence },
    { userId: 1, frameCount: 3, hintBrand: hint, barcodeBrand: null, modelCalls: 1 },
    {
      query: async () => ({ rows: poolRows }),
      resolveBrand: async () => (knownBrand ? { brandId: 7, name: "Holo Taco" } : null),
      globalCandidates: async () => global,
      colorDistances: async () => new Map(),
    }
  );
  return { resolver: decision.metadataPatch.resolver, bottle: { lastNextFrame } };
}

function row(shadeId, name, nameScore, colorDistance = null) {
  return { shadeId: String(shadeId), name, nameScore, colorDistance };
}

const pending = (surface, reason) => ({ surface, reason, prompt: "p", optional: false });
const pick = (scan) => [scan.verdict, scan.stage, scan.brand];
const NAMED = { brand: "Holo Taco", brandRead: READ, shadeName: "Zq" };

describe("describeScan", () => {
  it("a clean match has no stage", async () => {
    const scan = describeScan(await resolved(NAMED, { rows: [row(1, "Zq", 1)] }));
    assert.deepEqual(scan, { verdict: "matched", stage: null, brand: "Holo Taco", brandSource: "read", frames: 3 });
  });

  it("no brand text, and brand text that is no catalog brand", async () => {
    assert.deepEqual(pick(describeScan(await resolved({ shadeName: "Zq" }))), ["unmatched", "brand_not_read", null]);
    const evidence = { brand: "Maker  X", brandRead: { ...READ, text: "Maker  X" }, shadeName: "Zq" };
    const scan = describeScan(await resolved(evidence, { knownBrand: false }));
    assert.deepEqual(pick(scan), ["unmatched", "brand_not_resolved", "Maker X"]);
    assert.equal(scan.brandSource, "read");
  });

  it("caps the brand text and never reports one a user typed", async () => {
    const long = describeScan(await resolved({ brandRead: { ...READ, text: "x".repeat(200) } }, { knownBrand: false }));
    assert.equal(long.brand.length, 80);
    const typed = { brandId: null, name: "my secret text", source: "hint" };
    const evidence = { brand: "my secret text", brandSource: "hint", shadeName: "Zq" };
    for (const hint of [typed, null]) {
      const scan = describeScan(await resolved(evidence, { hint, knownBrand: false }));
      assert.deepEqual(pick(scan), ["not_in_catalog", "brand_not_resolved", null]);
      assert.equal(scan.brandSource, "hint");
      assert.ok(!JSON.stringify(scan).includes("secret"));
    }
    const sent = { brandRead: { text: "my secret text", confidence: 0, source: "request_quality" } };
    assert.ok(!JSON.stringify(describeScan(await resolved(sent, { knownBrand: false }))).includes("secret"));
  });

  it("brand resolved, name not read or not in the catalog", async () => {
    const noName = await resolved({ brand: "Holo Taco", brandRead: READ });
    assert.deepEqual(pick(describeScan(noName)), ["not_in_catalog", "name_not_read", "Holo Taco"]);
    const newName = await resolved(NAMED, { rows: [row(1, "Other", 0.1)] });
    assert.deepEqual(pick(describeScan(newName)), ["not_in_catalog", "name_not_found", "Holo Taco"]);
  });

  it("a list ordered by color only had no name", async () => {
    const metadata = await resolved(
      { brand: "Holo Taco", brandRead: READ, glassHex: "#aa0000" },
      { rows: [row(1, "Red", null, 0.01)] }
    );
    assert.deepEqual(pick(describeScan(metadata)), ["ask", "name_not_read", "Holo Taco"]);
  });

  it("a pick list says why its first shade was not matched", async () => {
    const mid = (T.question + T.match) / 2;
    const cases = [
      ["name_weak", [row(1, "Other", (T.createCard + T.question) / 2)]],
      ["color_no_hex", [row(1, "Other", mid)]],
      ["color_not_confirmed", [row(1, "Other", mid, T.colorHigh * 2)]],
      ["name_ambiguous", [row(1, "Other", 0.95), row(2, "Another", 0.95)]],
    ];
    for (const [stage, rows] of cases) {
      const scan = describeScan(await resolved({ ...NAMED, glassHex: "#aa0000" }, { rows }));
      assert.deepEqual(pick(scan), ["ask", stage, "Holo Taco"], stage);
    }
    const partial = await resolved({ ...NAMED, shadeNameIncomplete: true }, { rows: [row(1, "Other", 0.95)] });
    assert.equal(partial.resolver.step, "needs_user_candidate_selection");
    assert.equal(describeScan(partial).stage, "name_weak");
  });

  it("a scan left while a photo was still asked for is unfinished, not a missing shade", async () => {
    const evidence = { brand: "Holo Taco", brandRead: READ, surfaces: { front: 1 } };
    const left = await resolved(evidence, { lastNextFrame: pending("bottom", "need_name") });
    assert.equal(left.resolver.step, "create_card");
    assert.deepEqual(pick(describeScan(left)), ["unfinished", "photos_unfinished", "Holo Taco"]);
    // Finalize compares whatever was photographed.
    const finalized = { ...left, resolver: { ...left.resolver, finalizedAt: "2026-12-24T10:00:00Z" } };
    assert.equal(describeScan(finalized).verdict, "not_in_catalog");
    // The clients show the verdict without waiting for these two.
    for (const extra of [pending("box", "need_name"), pending("glass", "tie_break")]) {
      assert.equal(describeScan(await resolved(evidence, { lastNextFrame: extra })).verdict, "not_in_catalog");
    }
    // The front was photographed and its brand did not resolve: that is where it stopped.
    const noBrand = await resolved(
      { brandRead: { ...READ, text: "Maker X" }, surfaces: { front: 1 } },
      { knownBrand: false, lastNextFrame: pending("front", "need_brand") }
    );
    assert.deepEqual(pick(describeScan(noBrand)), ["unfinished", "brand_not_resolved", "Maker X"]);
  });

  it("a provisional match with a required photo outstanding is unfinished, unless finalized or saved", async () => {
    const options = { rows: [row(1, "Zq", 1)] };
    const left = await resolved(NAMED, { ...options, lastNextFrame: pending("front", "need_name") });
    assert.equal(left.resolver.step, "matched_by_name");
    for (const outcome of ["dismissed", "abandoned"]) {
      assert.deepEqual(pick(describeScan(left, outcome)), ["unfinished", "photos_unfinished", "Holo Taco"], outcome);
    }
    for (const outcome of ["added", "wishlisted"]) assert.equal(describeScan(left, outcome).verdict, "matched", outcome);
    const finalized = { ...left, resolver: { ...left.resolver, finalizedAt: "2026-12-24T10:00:00Z" } };
    assert.equal(describeScan(finalized, "dismissed").verdict, "matched");
    const optional = { ...pending("glass", "need_color"), optional: true };
    assert.equal(describeScan(await resolved(NAMED, { ...options, lastNextFrame: optional }), "dismissed").verdict, "matched");
  });

  it("an answer finalizes the photos' verdict, also one stored by a photo taken after the question", async () => {
    const lastNextFrame = pending("front", "need_name");
    for (const [rows, verdict] of [[[row(1, "Zq", 1)], "matched"], [[], "not_in_catalog"]]) {
      const photos = await resolved(NAMED, { rows, lastNextFrame });
      assert.equal(describeScan(photos, "dismissed").verdict, "unfinished");
      const answered = { ...photos, ...keepPhotoVerdict(photos, { resolver: { step: "unmatched_after_resolver" } }) };
      assert.equal(describeScan(answered, "dismissed").verdict, verdict);
      // The create route carries `previous` over as it is.
      const created = { ...answered, resolver: { step: "created_from_capture", previous: answered.resolver.previous } };
      assert.equal(describeScan(created, "added").verdict, verdict);
    }
    const finalized = { resolver: { step: "create_card", finalizedAt: "2026-12-24T10:00:00Z" } };
    assert.equal(keepPhotoVerdict(finalized, {}).resolver.previous.finalizedAt, "2026-12-24T10:00:00Z");
  });

  it("only an unknown barcode", async () => {
    const metadata = await resolved({ gtin: "0012345678905", surfaces: {} }, { lastNextFrame: pending("front", "need_brand") });
    assert.deepEqual(pick(describeScan(metadata)), ["unfinished", "barcode_not_found", null]);
  });

  it("no photos and eval runs are not scans; photos without a stored verdict are unknown", async () => {
    assert.equal(describeScan(null), null);
    assert.equal(describeScan({ pipeline: { ingest: { framesReceived: 0 } } }), null);
    assert.equal(describeScan({ ...(await resolved(NAMED)), source: "bottle-eval" }), null);
    const scan = describeScan({ pipeline: { ingest: { framesReceived: 2 } } });
    assert.deepEqual(scan, { verdict: "unknown", stage: "unknown", brand: null, brandSource: null, frames: 2 });
  });

  it("reports the photos' verdict, not what the user's answer or create made of it", async () => {
    const photos = await resolved(NAMED);
    const created = { ...photos, resolver: { step: "created_from_capture", createdShadeId: 9, previous: photos.resolver } };
    assert.deepEqual(describeScan(created), describeScan(photos));
    const typed = keepPhotoVerdict(photos, { resolver: { step: "matched_by_name" } });
    assert.equal(typed.resolver.step, "matched_by_name");
    assert.equal(describeScan({ ...photos, ...typed }).stage, "name_not_found");
    // A second answer keeps the photos' verdict, not the first answer's.
    assert.deepEqual(keepPhotoVerdict(typed, { resolver: { step: "x" } }).resolver.previous, typed.resolver.previous);
    assert.deepEqual(keepPhotoVerdict({}, { resolver: { step: "x" } }), { resolver: { step: "x" } });
  });
});
