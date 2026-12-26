/**
 * Capture evidence collection (lib/capture-evidence.ts): pure, no database.
 * Covers the legacy evidence rules (request_quality frames, answers.brand_shade
 * precedence) and the bottle-flow additions (brand source, newest frame-read brand,
 * glass hex, per-surface frame counts, skipped surfaces).
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { collectCaptureEvidence, extractFrameEvidence, summarizeCaptureRead } = require(
  path.join(__dirname, "..", "dist", "lib", "capture-evidence.js")
);

const labelFrame = (quality) => ({ frameType: "label", quality });

describe("collectCaptureEvidence", () => {
  it("takes the brand and finish from a front frame but never its shade name or listed pick", () => {
    const front = {
      frameType: "label",
      quality: {
        surface: "front",
        extracted: { brand: "Holo Taco", shadeName: "Rainbow Collection", shadeNameListed: "Unicorn Skin", finish: "holo" },
      },
    };
    const evidence = collectCaptureEvidence({}, [front]);
    assert.equal(evidence.brand, "Holo Taco");
    assert.equal(evidence.finish, "holo");
    assert.equal(evidence.shadeName, undefined);
    assert.equal(evidence.shadeNameListed, undefined);

    const bottom = { frameType: "label", quality: { surface: "bottom", extracted: { shadeName: "Unicorn Skin" } } };
    assert.equal(collectCaptureEvidence({}, [front, bottom]).shadeName, "Unicorn Skin");
    const noSurface = { frameType: "label", quality: { extracted: { shadeName: "Unicorn Skin" } } };
    assert.equal(collectCaptureEvidence({}, [noSurface]).shadeName, "Unicorn Skin", "frames outside the bottle flow are unchanged");
  });

  it("keeps every non-front name read for the create card and marks a typed name (#569)", () => {
    const front = { frameType: "label", quality: { surface: "front", extracted: { brand: "Holo Taco", shadeName: "Holographic" } } };
    const bottom = { frameType: "label", quality: { surface: "bottom", extracted: { shadeName: "Unicorn Skin" } } };
    const partBox = { frameType: "label", quality: { surface: "box", extracted: { shadeName: "Unicorn Sk", shadeNameComplete: false } } };
    const plain = { frameType: "label", quality: { extracted: { shadeName: "Holographic" } } };
    const evidence = collectCaptureEvidence({}, [plain, partBox, bottom, front]);
    assert.equal(evidence.shadeName, "Holographic", "matching keeps the first name-bearing frame's read");
    assert.equal(evidence.shadeNameTyped, undefined);
    assert.deepEqual(evidence.nameReads, [
      { text: "Holographic", surface: null, complete: true },
      { text: "Unicorn Sk", surface: "box", complete: false },
      { text: "Unicorn Skin", surface: "bottom", complete: true },
    ]);

    assert.equal(collectCaptureEvidence({}, [front]).nameReads, undefined, "the front's name is never a name read");
    const typed = collectCaptureEvidence({ shadeName: "Typed Name" }, [bottom]);
    assert.equal(typed.shadeName, "Typed Name");
    assert.equal(typed.shadeNameTyped, true);
    assert.deepEqual(typed.nameReads, [{ text: "Unicorn Skin", surface: "bottom", complete: true }]);
    const answered = collectCaptureEvidence({ answers: { brand_shade: { brand: "Holo Taco", shadeName: "Answered" } } }, []);
    assert.equal(answered.shadeNameTyped, true);
  });

  it("takes a metadata brand as a hint and reports empty surface state", () => {
    const evidence = collectCaptureEvidence({ brand: "OPI" }, []);
    assert.equal(evidence.brand, "OPI");
    assert.equal(evidence.brandSource, "hint");
    assert.equal(evidence.brandRead, undefined);
    assert.deepEqual(evidence.surfaces, {});
    assert.deepEqual(evidence.skippedSurfaces, []);
  });

  it("reads brand and shade from a pipeline label frame and counts its surface", () => {
    const evidence = collectCaptureEvidence({}, [
      labelFrame({
        surface: "bottom",
        extracted: { brand: "Holo Taco", brandConfidence: 0.9, shadeName: "Unicorn Skin" },
      }),
    ]);
    assert.equal(evidence.brand, "Holo Taco");
    assert.equal(evidence.brandSource, "read");
    assert.deepEqual(evidence.brandRead, { text: "Holo Taco", confidence: 0.9, source: "pipeline" });
    assert.equal(evidence.shadeName, "Unicorn Skin");
    assert.deepEqual(evidence.surfaces, { bottom: 1 });
  });

  it("keeps the hinted brand but still reports the brand read from the frame", () => {
    const evidence = collectCaptureEvidence({ brand: "OPI" }, [
      labelFrame({
        surface: "bottom",
        extracted: { brand: "Holo Taco", brandConfidence: 0.9 },
      }),
    ]);
    assert.equal(evidence.brand, "OPI");
    assert.equal(evidence.brandSource, "hint");
    assert.equal(evidence.brandRead.text, "Holo Taco");
  });

  it("uses the newest frame's brand read (frames arrive newest first)", () => {
    const evidence = collectCaptureEvidence({}, [
      labelFrame({ extracted: { brand: "Newest", brandConfidence: 0.7 } }),
      labelFrame({ extracted: { brand: "Older", brandConfidence: 0.99 } }),
    ]);
    assert.deepEqual(evidence.brandRead, { text: "Newest", confidence: 0.7, source: "pipeline" });
    assert.deepEqual(evidence.olderBrandReads, [{ text: "Older", confidence: 0.99 }], "kept to compare (#796)");
    const same = collectCaptureEvidence({}, [labelFrame({ extracted: { brand: "O.P.I." } }), labelFrame({ extracted: { brand: "OPI" } })]);
    assert.equal(same.olderBrandReads, undefined);
  });

  it("two photos with different barcodes give none; the same one, or a misread, changes nothing (#794)", () => {
    const own = "0012345678905";
    const code = (gtin, over = {}) => labelFrame({ surface: "bottom", extracted: { gtin }, ...over });
    const gtinOf = (metadata, ...frames) => collectCaptureEvidence(metadata, frames).gtin;
    assert.equal(gtinOf(null, code("4006381333931"), code(own)), undefined);
    assert.equal(gtinOf({ gtin: own }, code("4006381333931")), undefined, "scanned at the start");
    assert.equal(gtinOf(null, code("4006381333931", { gtin: own })), undefined, "decoded and read in one photo");
    assert.equal(gtinOf(null, code("012345678905"), code(own)), "012345678905", "one code in two spellings");
    assert.equal(gtinOf(null, code(own), code("4006381333932")), own, "a wrong check digit");
    assert.equal(gtinOf(null, code(own), code("96385074")), own, "an 8-digit number");
  });

  it("accepts a glass hex only from a frame the pipeline marked source glass", () => {
    const glass = collectCaptureEvidence({}, [
      { frameType: "color", quality: { surface: "glass", extracted: { hex: "#AA3366", hexConfidence: 0.8, source: "glass" } } },
    ]);
    assert.equal(glass.glassHex, "#AA3366");
    assert.equal(glass.glassHexConfidence, 0.8);
    assert.deepEqual(glass.surfaces, { glass: 1 });

    const noSource = collectCaptureEvidence({}, [
      { frameType: "color", quality: { surface: "glass", extracted: { hex: "#AA3366", hexConfidence: 0.8 } } },
    ]);
    assert.equal(noSource.glassHex, undefined);
    assert.equal(noSource.glassHexConfidence, undefined);

    const clientSupplied = collectCaptureEvidence({}, [
      { frameType: "color", quality: { surface: "glass", hex: "#AA3366" } },
    ]);
    assert.equal(clientSupplied.glassHex, undefined);
  });

  it("reads a closed-set shade pick from the frame", () => {
    const evidence = collectCaptureEvidence({}, [
      labelFrame({ extracted: { shadeNameListed: "Unicorn Skin" } }),
    ]);
    assert.equal(evidence.shadeNameListed, "Unicorn Skin");
  });

  it("v3: an unverified pick is evidence of its own, never the listed pick", () => {
    const evidence = collectCaptureEvidence({}, [
      labelFrame({ surface: "bottom", extracted: { shadeName: "Cinnamon Apple Sangria", shadeNamePick: "Cinnamon Cider 2.0" } }),
    ]);
    assert.equal(evidence.shadeNamePick, "Cinnamon Cider 2.0");
    assert.equal(evidence.shadeNameListed, undefined);
    assert.equal(extractFrameEvidence({ extracted: { shadeNamePick: "X" } }).shadeNamePick, "X", "a pick alone is frame evidence");
    const front = labelFrame({ surface: "front", extracted: { shadeNamePick: "Unicorn Skin" } });
    assert.equal(collectCaptureEvidence({}, [front]).shadeNamePick, undefined, "never from the front");
  });

  it("v3: the shade name is incomplete when the frame that supplied it says so", () => {
    const partial = labelFrame({ surface: "box", extracted: { shadeName: "RION'S BEL", shadeNameComplete: false } });
    const whole = labelFrame({ surface: "bottom", extracted: { shadeName: "Orion's Belt" } });
    assert.equal(collectCaptureEvidence({}, [partial]).shadeNameIncomplete, true);
    assert.equal(collectCaptureEvidence({}, [whole, partial]).shadeNameIncomplete, undefined, "the name came from the whole read");
    assert.equal(collectCaptureEvidence({}, [partial, whole]).shadeNameIncomplete, true);
  });

  it("v3: keeps the front's printed name apart as frontShadeName (never the shade name)", () => {
    const front = labelFrame({ surface: "front", extracted: { brand: "Picture Polish", shadeName: "camelot" } });
    const evidence = collectCaptureEvidence({}, [front]);
    assert.equal(evidence.shadeName, undefined);
    assert.equal(evidence.frontShadeName, "camelot");
    assert.equal(evidence.frontShadeNameIncomplete, undefined);
    const partial = labelFrame({ surface: "front", extracted: { shadeName: "camel", shadeNameComplete: false } });
    assert.equal(collectCaptureEvidence({}, [partial]).frontShadeNameIncomplete, true);
    const typed = labelFrame({ surface: "front", extracted: { shadeName: "camelot", source: "request_quality" } });
    assert.equal(collectCaptureEvidence({}, [typed]).frontShadeName, undefined, "only a name the pipeline read off the front");
  });

  it("counts only known surfaces", () => {
    const evidence = collectCaptureEvidence({}, [
      labelFrame({ surface: "front" }),
      labelFrame({ surface: "front" }),
      labelFrame({ surface: "cap" }),
      labelFrame({ surface: 7 }),
    ]);
    assert.deepEqual(evidence.surfaces, { front: 2 });
  });

  it("reports skipped surfaces from metadata.bottle.skipped and tolerates garbage", () => {
    assert.deepEqual(
      collectCaptureEvidence({ bottle: { skipped: ["front"] } }, []).skippedSurfaces,
      ["front"]
    );
    assert.deepEqual(
      collectCaptureEvidence({ bottle: { skipped: ["front", "cap", 3] } }, []).skippedSurfaces,
      ["front"]
    );
    assert.deepEqual(collectCaptureEvidence({ bottle: { skipped: "front" } }, []).skippedSurfaces, []);
    assert.deepEqual(collectCaptureEvidence({ bottle: "nope" }, []).skippedSurfaces, []);
  });

  it("reads client-supplied request_quality evidence (legacy frames)", () => {
    const evidence = collectCaptureEvidence({}, [
      labelFrame({ brand: "OPI", shadeName: "Big Apple Red" }),
    ]);
    assert.equal(evidence.brand, "OPI");
    assert.equal(evidence.shadeName, "Big Apple Red");
    assert.equal(
      extractFrameEvidence({ brand: "OPI", shadeName: "Big Apple Red" }).source,
      "request_quality"
    );
  });

  it("a pipeline brand with no confidence is an unscored read, not typed text", () => {
    const evidence = collectCaptureEvidence({}, [labelFrame({ extracted: { brand: "Loud Lacquer" } })]);
    assert.deepEqual(evidence.brandRead, { text: "Loud Lacquer", confidence: 0, source: "pipeline" });
    assert.equal(evidence.brandSource, "read");
  });

  it("a client-sent (request_quality) brand is reported with that source, before and after ingest", () => {
    const legacy = collectCaptureEvidence({}, [labelFrame({ brand: "OPI" })]);
    assert.deepEqual(legacy.brandRead, { text: "OPI", confidence: 0, source: "request_quality" });
    // Ingest stores the client evidence under `extracted` with the server-set source.
    const stored = collectCaptureEvidence({}, [
      labelFrame({ brand: "OPI", extracted: { brand: "OPI", source: "request_quality" } }),
    ]);
    assert.deepEqual(stored.brandRead, { text: "OPI", confidence: 0, source: "request_quality" });
  });

  it("keeps a barcode the device decoded on a bottle photo the pipeline also read", () => {
    // Bottle flow: a bottom photo with its barcode sticker in view stays a label frame (OCR and
    // the sticker read run), and the GTIN decoded on the device is still evidence.
    const evidence = collectCaptureEvidence({}, [
      labelFrame({
        surface: "bottom",
        gtin: "4006381333931",
        barcodeFormat: "ean_13",
        extracted: { brand: "Holo Taco", brandConfidence: 0.9, shadeName: "Unicorn Skin" },
      }),
    ]);
    assert.equal(evidence.gtin, "4006381333931");
    assert.equal(evidence.gtinFormat, "ean_13");
    assert.equal(evidence.shadeName, "Unicorn Skin");
  });

  it("a barcode the pipeline read wins over the device-decoded one", () => {
    const extracted = extractFrameEvidence({
      gtin: "4006381333931",
      extracted: { gtin: "0012345678905", gtinFormat: "upc_a", brand: "OPI" },
    });
    assert.equal(extracted.gtin, "0012345678905");
    assert.equal(extracted.gtinFormat, "upc_a");
  });

  it("prefers answers.brand_shade over top-level metadata", () => {
    const evidence = collectCaptureEvidence(
      {
        brand: "Metadata Brand",
        shadeName: "Metadata Shade",
        answers: { brand_shade: { brand: "OPI", shadeName: "Big Apple Red" } },
      },
      []
    );
    assert.equal(evidence.brand, "OPI");
    assert.equal(evidence.shadeName, "Big Apple Red");
    assert.equal(evidence.brandSource, "hint");
  });
});

describe("summarizeCaptureRead", () => {
  const empty = { surfaces: {}, skippedSurfaces: [] };

  it("reports every field read so far and which ones the latest photo added", () => {
    const before = { ...empty, gtin: "4006381333931" };
    const after = {
      ...before,
      brand: "Holo Taco",
      brandSource: "read",
      brandRead: { text: "Holo Taco", confidence: 0.9, source: "pipeline" },
      shadeName: "Unicorn Skn",
      shadeNameListed: "Unicorn Skin",
      glassHex: "#C8A2D6",
      finish: "holographic",
    };
    const brand = { brandId: "7", name: "Holo Taco", source: "read", confidence: 0.9 };
    assert.deepEqual(summarizeCaptureRead(after, brand, before), {
      gtin: "4006381333931",
      brand: { name: "Holo Taco", source: "read", catalogMatch: true },
      shadeName: "Unicorn Skn",
      shadeNameListed: "Unicorn Skin",
      hex: "#C8A2D6",
      finish: "holographic",
      newFields: ["brand", "shadeName", "hex", "finish"],
    });
  });

  it("an unresolved brand is shown as read, with no catalog match", () => {
    const after = { ...empty, brand: "Loud", brandSource: "read", brandRead: { text: "Loud", confidence: 0, source: "pipeline" } };
    assert.deepEqual(summarizeCaptureRead(after, null).brand, { name: "Loud", source: "read", catalogMatch: false });
  });

  it("a typed brand (hint or client text) is a hint", () => {
    const hinted = { ...empty, brand: "Loud", brandSource: "hint" };
    assert.equal(summarizeCaptureRead(hinted, null).brand.source, "hint");
    const typed = { ...empty, brand: "Loud", brandSource: "read", brandRead: { text: "Loud", confidence: 0, source: "request_quality" } };
    assert.equal(summarizeCaptureRead(typed, null).brand.source, "hint");
  });

  it("the resolved brand wins over the raw text, and a hint without a catalog row has no match", () => {
    const after = { ...empty, brand: "loud", brandSource: "hint" };
    const resolved = { brandId: "3", name: "Loud Lacquer", source: "hint" };
    assert.deepEqual(summarizeCaptureRead(after, resolved).brand, { name: "Loud Lacquer", source: "hint", catalogMatch: true });
    const raw = { brandId: null, name: "loud", source: "hint" };
    assert.equal(summarizeCaptureRead(after, raw).brand.catalogMatch, false);
  });

  it("nothing read yet: every field null and no new fields; no `before` means nothing is new", () => {
    assert.deepEqual(summarizeCaptureRead(empty, null), {
      gtin: null, brand: null, shadeName: null, shadeNameListed: null, hex: null, finish: null, newFields: [],
    });
    assert.deepEqual(summarizeCaptureRead({ ...empty, gtin: "4006381333931" }, null).newFields, []);
  });

  it("a listed pick alone counts as a new shade name", () => {
    const after = { ...empty, shadeNameListed: "Unicorn Skin" };
    assert.deepEqual(summarizeCaptureRead(after, null, empty).newFields, ["shadeName"]);
  });
});

describe("collectCaptureEvidence: OCR lines as name evidence (#584)", () => {
  const frame = (surface, ai, over = {}) => labelFrame({ surface, ai, ...over });
  const line = (text, box) => ({ text, ...(box ? { box } : {}) });

  it("keeps the lines of bottom and box frames, also of a frame that read nothing else, never the front's", () => {
    const evidence = collectCaptureEvidence({}, [
      frame("bottom", { ocrLines: [line("PARTY"), line(" FOWL "), line(" ")] }),
      frame("box", { ocrLines: [line("Party Fowl")] }),
      frame("front", { ocrLines: [line("Painted Polish")] }),
      labelFrame({ ai: { ocrLines: [line("no surface")] } }),
    ]);
    assert.deepEqual(evidence.ocrReads, [
      { surface: "bottom", lines: ["PARTY", "FOWL", ""], offBottle: false },
      { surface: "box", lines: ["Party Fowl"], offBottle: false },
    ]);
  });

  it("is absent without stored lines: the raw text's breaks are paragraphs, not lines", () => {
    const evidence = collectCaptureEvidence({}, [frame("bottom", { ocrRawText: "PARTY FOWL 13.2ml\n12M" }), frame("bottom", { ocrLines: [] })]);
    assert.equal(evidence.ocrReads, undefined);
  });

  it("blanks lines outside the client's outline (never joining their neighbours); without an outline or a box nothing is dropped", () => {
    const ocrLines = [line("Party Fowl", [0.4, 0.45, 0.6, 0.55]), line("morgana", [0.02, 0.02, 0.15, 0.08]), line("12M")];
    const guideRegion = { x: 0.3, y: 0.3, w: 0.4, h: 0.4 };
    const inside = collectCaptureEvidence({}, [frame("bottom", { ocrLines }, { guideRegion })]);
    assert.deepEqual(inside.ocrReads[0].lines, ["Party Fowl", "", "12M"]);
    const all = collectCaptureEvidence({}, [frame("bottom", { ocrLines })]);
    assert.deepEqual(all.ocrReads[0].lines, ["Party Fowl", "morgana", "12M"]);
  });

  it("marks a frame whose sticker read found its name off the held bottle or the outline", () => {
    for (const [nameLocation, offBottle] of [["off_bottle", true], ["off_guide", true], ["on_bottle", false], ["unknown", false]]) {
      const evidence = collectCaptureEvidence({}, [frame("bottom", { ocrLines: [line("morgana")], sticker: { nameLocation } })]);
      assert.equal(evidence.ocrReads[0].offBottle, offBottle, nameLocation);
    }
  });
});

describe("collectCaptureEvidence — a name outside the outline (#795)", () => {
  const guideRegion = { x: 0.3, y: 0.3, w: 0.4, h: 0.4 };
  const inside = [0.4, 0.45, 0.6, 0.55];
  const outside = [0.02, 0.05, 0.15, 0.1];
  const nameOf = (shadeName, lines, over = {}) =>
    collectCaptureEvidence(null, [
      {
        frameType: "label",
        quality: {
          surface: "bottom",
          guideRegion,
          extracted: { shadeName },
          ai: { ocrLines: lines.map(([text, box]) => ({ text, box })), sticker: { confidence: 0.9, nameLocation: "off_guide" } },
          ...over,
        },
      },
    ]);

  it("drops a name only the neighbour's text spells, one that spans both included", () => {
    const evidence = nameOf("Morgana", [["PICTURE POLISH", inside], ["MORGANA", outside]]);
    assert.equal(evidence.shadeName, undefined);
    assert.equal(evidence.nameReads, undefined, "nor the create card's prefill");
    assert.equal(nameOf("Moon Flower", [["MOON", inside], ["FLOWER", outside]]).shadeName, undefined);
  });

  it("keeps a name inside the outline, one no line spells, and any name without an outline or typed", () => {
    assert.equal(nameOf("Morgana", [["MORGANA", inside], ["MORGANA", outside]]).shadeName, "Morgana");
    assert.equal(nameOf("Moon Flower", [["MOON", inside], ["FLOWER", inside], ["OPI", outside]]).shadeName, "Moon Flower");
    assert.equal(nameOf("Morgana", [["M0RGANA", outside]]).shadeName, "Morgana");
    assert.equal(nameOf("Morgana", [["MORGANA", outside]], { guideRegion: undefined }).shadeName, "Morgana");
    const typed = { extracted: { shadeName: "Morgana", source: "request_quality" } };
    assert.equal(nameOf("Morgana", [["MORGANA", outside]], typed).shadeName, "Morgana");
  });
});

describe("collectCaptureEvidence — reads that failed (#758)", () => {
  const label = (surface, extracted, ai = {}) => ({ frameType: "label", quality: { surface, extracted, ai } });
  const failed = { ocrFailed: true, sticker: { confidence: 0.9 } };
  const checks = (...frames) => collectCaptureEvidence(null, frames).failedChecks;

  it("marks a name read from a photo whose OCR failed, and only that", () => {
    assert.deepEqual(checks(label("bottom", { shadeName: "A" }, failed)), ["name_ocr"]);
    assert.deepEqual(checks(label("bottom", { shadeNameListed: "A" }, failed)), ["name_ocr"]);
    assert.equal(checks(label("bottom", { shadeName: "A" }, { sticker: { confidence: 0.9 } })), undefined);
    assert.equal(checks(label("bottom", {}, failed), label("bottom", { shadeName: "A" })), undefined, "it gave no name");
    assert.equal(checks(label("bottom", { shadeName: "A", source: "request_quality" }, failed)), undefined, "typed by the user");
  });

  it("marks a front that nothing could read, unless another front photo was read", () => {
    const unread = label("front", {}, { ocrFailed: true, sticker: { confidence: null } });
    const name = label("bottom", { shadeName: "A" });
    assert.deepEqual(checks(name, unread), ["front"]);
    assert.equal(checks(name, unread, label("front", {}, {})), undefined);
    assert.equal(checks(name, label("front", {}, failed)), undefined, "the sticker read did read it");
  });

  it("marks a front whose OCR text nothing parsed, and one with no text whose sticker read failed (#793)", () => {
    const name = label("bottom", { shadeName: "A" });
    const noSticker = { confidence: null, modelCalls: 0 };
    const text = { ocrRawText: "EVENTIDE", sticker: noSticker };
    assert.deepEqual(checks(name, label("front", {}, text)), ["front"], "the parse failed: no name to check with");
    assert.equal(checks(name, label("front", {}, { ...text, llmDeployment: "d", llmConfidence: 0 })), undefined, "the parse found nothing");
    assert.deepEqual(checks(name, label("front", {}, { sticker: { confidence: null, modelCalls: 1 } })), ["front"]);
    assert.equal(checks(name, label("front", {}, { sticker: noSticker })), undefined, "nothing configured is no failure");
    assert.equal(checks(name, label("front", {}, text), label("front", { brand: "B" }, { sticker: { confidence: 0.9 } })), undefined);
  });

  it("marks a name whose photo's sticker read failed (#793)", () => {
    const down = { sticker: { confidence: null, modelCalls: 1 } };
    const box = [{ text: "TOUCAN TANGO" }];
    assert.deepEqual(checks(label("bottom", { shadeName: "A" }, down)), ["name_sticker"], "the text parse alone gave it");
    assert.deepEqual(checks(label("bottom", {}, { ...down, ocrLines: box })), ["name_sticker"], "only OCR lines are left");
    assert.equal(checks(label("bottom", {}, down), label("bottom", { shadeName: "A" }, { sticker: { confidence: 0.9 } })), undefined);
    assert.equal(checks(label("bottom", {}, { ocrLines: box, sticker: { confidence: null, modelCalls: 0 } })), undefined);
    assert.equal(checks(label("bottom", { shadeName: "A", source: "request_quality" }, down)), undefined, "typed by the user");
  });

  it("marks a glass color no model picked, whether the call failed, declined or picked the hand", () => {
    const glass = (reason) => ({
      frameType: "color",
      quality: { surface: "glass", extracted: { hex: "#B4004E", source: "glass" }, ai: { glass: { ...(reason ? { reason } : {}) } } },
    });
    const guessed = (reason) => collectCaptureEvidence(null, [glass(reason)]).glassHexGuessed;
    assert.deepEqual(["model_error", "missing_config", "skin_guard", "unparseable"].map(guessed), [true, true, true, true]);
    assert.equal(guessed(undefined), undefined, "the model's own pick");
  });
});
