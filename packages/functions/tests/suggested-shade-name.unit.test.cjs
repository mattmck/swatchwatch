/**
 * The create card's shade-name prefill (lib/suggested-shade-name.ts, #569): a finish word, a
 * product word or a size read off the bottle is never used as the name on its own; a real name
 * that contains such a word is kept; the bottom sticker's name wins; nothing usable = no name.
 * Pure, no database. Run after `npm run build`.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { isLabelTextOnly, suggestShadeName, defaultFinishWords } = require(
  path.join(__dirname, "..", "dist", "lib", "suggested-shade-name.js")
);
const { collectCaptureEvidence } = require(path.join(__dirname, "..", "dist", "lib", "capture-evidence.js"));
const { buildSuggestedShade } = require(path.join(__dirname, "..", "dist", "lib", "bottle-resolver.js"));

// Frames are listed newest first, as the capture handler passes them.
const frame = (surface, extracted) => ({
  frameType: "label",
  quality: { ...(surface ? { surface } : {}), extracted: { source: "vision", ...extracted } },
});
const glass = { frameType: "color", quality: { surface: "glass", extracted: { hex: "#E7B7D9", hexConfidence: 0.8, source: "glass" } } };
const brand = { brandId: "41", name: "I Scream Nails", source: "read" };

describe("isLabelTextOnly — finish words", () => {
  for (const text of [
    "Holographic",
    "HOLOGRAPHIC",
    "holo",
    "Holo graphic",
    "Shimmer",
    "Creme",
    "Crème",
    "Jelly",
    "Glitter",
    "Flakie",
    "Flakies",
    "Magnetic",
    "Topper",
    "Matte",
    "Chrome",
    "Duochrome",
    "Multichrome",
    "Linear Holo",
    "Glow in the Dark",
    "Holographic Finish",
    "Shimmer & Glitter",
    "Holo Glitter Topper",
  ]) {
    it(`"${text}" is no shade name`, () => assert.equal(isLabelTextOnly(text), true));
  }

  it("takes the finish catalog's own names and aliases", () => {
    assert.equal(isLabelTextOnly("Unicorn Dust"), false);
    assert.equal(isLabelTextOnly("Unicorn Dust", ["unicorn dust"]), true);
    assert.equal(isLabelTextOnly("Aurora", ["aurora", "aurora shift"]), true);
    assert.equal(isLabelTextOnly("Aurora Shift Topper", ["aurora shift", "topper"]), true);
  });

  it("the built-in finish words are the default catalog's names and aliases", () => {
    const words = defaultFinishWords();
    for (const word of ["holographic", "holo", "flakie", "topper", "duochrome", "glow in the dark"]) {
      assert.ok(words.includes(word), word);
    }
  });
});

describe("isLabelTextOnly — product words and sizes", () => {
  for (const text of [
    "Nail Polish",
    "NAIL LACQUER",
    "Lacquer",
    "Top Coat",
    "Topcoat",
    "Base Coat",
    "Treatment",
    "Nail Treatment",
    "Nail Varnish",
    "Gel Polish",
    "Mini",
    "Shake well before use",
    "15 ml",
    "15mL",
    "0.5 fl oz",
    "0.5 fl. oz. / 15 ml",
    "0,5 FL OZ",
    "15 ml ℮",
    "15ml e",
    "Nail Lacquer 15 ml",
    "Holographic Nail Polish",
    "Holographic Nail Polish 15ml / 0.5 fl oz",
    "Matte Top Coat",
    "Top Coat 2",
  ]) {
    it(`"${text}" is no shade name`, () => assert.equal(isLabelTextOnly(text), true));
  }

  it("empty text is no shade name", () => {
    assert.equal(isLabelTextOnly(""), true);
    assert.equal(isLabelTextOnly("  -  "), true);
  });
});

describe("isLabelTextOnly — real names are kept", () => {
  for (const text of [
    "Pink Diamond",
    "Holo Taco",
    "Glitter Bomb",
    "Chrome Hearts",
    "Jelly Bean",
    "Flakie Friday",
    "Magnetic Personality",
    "Matte About You",
    "Polish Me Pretty",
    "Base Jumper",
    "Top Shelf",
    "In The Dark",
    "Diamond Top Coat",
    "Holographic Unicorn",
    "5 Golden Rings",
    "100 Layers",
    "42",
    "Gelato",
    "Minimalist",
  ]) {
    it(`"${text}" is a shade name`, () => assert.equal(isLabelTextOnly(text), false));
  }
});

describe("suggestShadeName — I Scream Nails Pink Diamond (#569)", () => {
  // Printed on the bottle: the bottom sticker "Pink Diamond" over the batch code "B81462"; the
  // front label the brand "I Scream Nails". "Holographic" is label text, the finish.
  const front = frame("front", { brand: "I Scream Nails", brandConfidence: 0.9, shadeName: "Holographic", finish: "holographic" });

  it("the bottom sticker's name is the suggestion", () => {
    const evidence = collectCaptureEvidence({}, [glass, frame("bottom", { shadeName: "Pink Diamond" }), front]);
    const suggestion = suggestShadeName(evidence);
    assert.equal(suggestion.name, "Pink Diamond");
    assert.equal(suggestion.source, "read");
    assert.equal(buildSuggestedShade(evidence, brand).shadeName, "Pink Diamond");
  });

  it("the finish word read off the bottom is never the suggestion: the name stays empty", () => {
    // What the create card showed on 2026-12-23: the bottom read came back as "Holographic".
    const evidence = collectCaptureEvidence({}, [glass, frame("bottom", { shadeName: "Holographic" }), front]);
    assert.equal(evidence.shadeName, "Holographic", "matching still sees what was read");
    const suggestion = suggestShadeName(evidence);
    assert.equal(suggestion.name, null);
    assert.equal(suggestion.source, null);
    assert.deepEqual(suggestion.reads, [{ text: "Holographic", surface: "bottom", complete: true, usable: false }]);
    assert.deepEqual(buildSuggestedShade(evidence, brand), {
      brandId: "41",
      brandName: "I Scream Nails",
      brandSource: "read",
      shadeName: null,
      hex: "#E7B7D9",
      finish: "holographic",
      gtin: null,
    });
  });

  it("a bottom photo that reads the name is used whichever bottom photo read the finish word", () => {
    const retried = collectCaptureEvidence({}, [
      frame("bottom", { shadeName: "Pink Diamond" }),
      glass,
      frame("bottom", { shadeName: "Holographic" }),
      front,
    ]);
    assert.equal(suggestShadeName(retried).name, "Pink Diamond");
    const worseRetry = collectCaptureEvidence({}, [
      frame("bottom", { shadeName: "Holographic" }),
      glass,
      frame("bottom", { shadeName: "Pink Diamond" }),
      front,
    ]);
    assert.equal(worseRetry.shadeName, "Holographic", "matching is unchanged: the newest read");
    assert.equal(suggestShadeName(worseRetry).name, "Pink Diamond");
  });

  it("the front's text is never the suggestion", () => {
    const evidence = collectCaptureEvidence({}, [glass, front]);
    assert.equal(evidence.frontShadeName, "Holographic");
    assert.equal(suggestShadeName(evidence).name, null);
    const named = collectCaptureEvidence({}, [frame("front", { brand: "I Scream Nails", shadeName: "Pink Diamond" }), glass]);
    assert.equal(suggestShadeName(named).name, null, "the front is read for the brand only");
  });

  it("product and size text off the box does not stand in for the name", () => {
    const evidence = collectCaptureEvidence({}, [frame("box", { shadeName: "Holographic Nail Polish 15ml" }), glass, front]);
    assert.equal(suggestShadeName(evidence).name, null);
  });
});

describe("suggestShadeName — which read wins", () => {
  it("the bottom sticker's name wins over a name read later off the box", () => {
    const evidence = collectCaptureEvidence({}, [
      frame("box", { shadeName: "Summer Collection" }),
      frame("bottom", { shadeName: "Pink Diamond" }),
    ]);
    assert.equal(evidence.shadeName, "Summer Collection", "matching is unchanged: the newest read");
    assert.equal(suggestShadeName(evidence).name, "Pink Diamond");
  });

  it("of two usable bottom reads the newest photo's wins", () => {
    const evidence = collectCaptureEvidence({}, [
      frame("bottom", { shadeName: "Pink Diamond" }),
      frame("bottom", { shadeName: "Pink Diamonds" }),
    ]);
    assert.equal(suggestShadeName(evidence).name, "Pink Diamond");
  });

  it("a complete name wins over one read only in part", () => {
    const evidence = collectCaptureEvidence({}, [
      frame("bottom", { shadeName: "Pink Dia", shadeNameComplete: false }),
      frame("box", { shadeName: "Pink Diamond" }),
    ]);
    assert.equal(suggestShadeName(evidence).name, "Pink Diamond");
    const partOnly = collectCaptureEvidence({}, [frame("bottom", { shadeName: "Pink Dia", shadeNameComplete: false })]);
    assert.equal(suggestShadeName(partOnly).name, "Pink Dia");
  });

  it("a name off the box or a frame outside the bottle flow is used when the bottom gave none", () => {
    assert.equal(suggestShadeName(collectCaptureEvidence({}, [frame("box", { shadeName: "Pink Diamond" })])).name, "Pink Diamond");
    assert.equal(suggestShadeName(collectCaptureEvidence({}, [frame(null, { shadeName: "Pink Diamond" })])).name, "Pink Diamond");
  });

  it("a real name that contains a finish word is kept when it is the printed name", () => {
    for (const name of ["Holo Taco", "Glitter Bomb", "Chrome Hearts"]) {
      const evidence = collectCaptureEvidence({}, [frame("bottom", { shadeName: name })]);
      assert.equal(suggestShadeName(evidence).name, name);
      assert.equal(buildSuggestedShade(evidence, brand).shadeName, name);
    }
  });

  it("a name the user typed is theirs, whatever it says", () => {
    const answered = collectCaptureEvidence({ answers: { brand_shade: { brand: "I Scream Nails", shadeName: "Holographic" } } }, [
      frame("bottom", { shadeName: "Pink Diamond" }),
    ]);
    assert.deepEqual(
      { name: suggestShadeName(answered).name, source: suggestShadeName(answered).source },
      { name: "Holographic", source: "typed" }
    );
    const hinted = collectCaptureEvidence({ shadeName: "Glitter" }, []);
    assert.equal(suggestShadeName(hinted).name, "Glitter");
  });

  it("evidence without frame reads falls back to its one read name", () => {
    const base = { surfaces: {}, skippedSurfaces: [] };
    assert.equal(suggestShadeName({ ...base, shadeName: "Unicorn Skin" }).name, "Unicorn Skin");
    assert.equal(suggestShadeName({ ...base, shadeName: "Holographic" }).name, null);
    assert.equal(suggestShadeName(base).name, null);
  });

  it("uses the finish words it is given", () => {
    const evidence = collectCaptureEvidence({}, [frame("bottom", { shadeName: "Aurora" })]);
    assert.equal(suggestShadeName(evidence).name, "Aurora");
    assert.equal(suggestShadeName(evidence, ["aurora"]).name, null);
    assert.equal(buildSuggestedShade(evidence, brand, ["aurora"]).shadeName, null);
  });
});

describe("isLabelTextOnly — names in any script (PR 572 review)", () => {
  for (const text of ["Розовый алмаз", "ピンクダイヤモンド", "桜", "Розовый Glitter", "Holo 桜", "Glitter Ελπίδα", "Crème Brûlée", "Über Chic", "نجمة", "Matte 桜 Top Coat"]) {
    it(`"${text}" is a shade name`, () => {
      assert.equal(isLabelTextOnly(text), false);
      assert.equal(isLabelTextOnly(text, undefined, { bottomSticker: true }), false);
    });
  }

  it("punctuation alone is no shade name in any script", () => {
    for (const text of ["...", "—", "・・・", "。", "!?", "℮"]) assert.equal(isLabelTextOnly(text), true, text);
  });

  it("the suggestion keeps them, as before #569", () => {
    for (const name of ["Розовый алмаз", "ピンクダイヤモンド", "桜", "Розовый Glitter", "Holo 桜"]) {
      for (const surface of ["bottom", "box", null]) {
        const evidence = collectCaptureEvidence({}, [frame(surface, { shadeName: name })]);
        assert.equal(suggestShadeName(evidence).name, name, `${name} (${surface})`);
        assert.equal(buildSuggestedShade(evidence, brand).shadeName, name);
      }
    }
  });
});

describe("isLabelTextOnly — label text that was still prefilled (PR 572 review)", () => {
  const labelText = {
    sizes: ["0.5 US FL OZ", "NET 15ML", "e 10ml", "Net Wt 0.5 oz", "½ fl oz", "1/2 fl oz", "1 1/2 FL. OZ.", "15 ml ℮", "Net Contents 15 mL", "0.5 fluid ounces", "Nail Polish Net 15ml"],
    "plural finish and product words": ["Holographics", "Glitters", "Shimmers", "Jellies", "Flakes", "Top Coats", "Nail Polishes", "Lacquers"],
    "product and finish words in other languages": [
      "Vernis à ongles",
      "VERNIS A ONGLES",
      "Vernis",
      "Nagellack",
      "Nagellak",
      "Esmalte",
      "Esmalte de uñas",
      "Smalto",
      "Verniz",
      "Holographique",
      "Holográfico",
      "Vernis à ongles holographique",
      "Nagellack 15 ml",
      "Pailleté",
      "Glitzer",
      "Matt",
    ],
    "a product phrase with marketing or finish words around it": [
      "Vegan Nail Polish",
      "Glossy Top Coat",
      "Super Glossy Top Coat",
      "High Gloss Top Coat",
      "Quick Dry Top Coat",
      "10 Free Nail Lacquer",
      "Vegan Holographic Nail Polish",
      "Long Lasting Gel Polish",
      "Cruelty-Free Nail Polish 15ml",
    ],
  };
  for (const [kind, texts] of Object.entries(labelText)) {
    for (const text of texts) {
      it(`${kind}: "${text}" is no shade name, on any surface`, () => {
        assert.equal(isLabelTextOnly(text), true);
        assert.equal(isLabelTextOnly(text, undefined, { bottomSticker: true }), true);
      });
    }
  }

  it("a marketing word needs a product phrase and a size word needs a size", () => {
    for (const text of ["Vegan 15 ml", "Free 15 ml", "Nail Polish Net", "Top Coat US"]) {
      assert.equal(isLabelTextOnly(text), false, text);
    }
  });

  it("the words around a size or a product phrase are names without one", () => {
    for (const text of ["Net", "E", "US", "Vegan", "Glossy", "Free Spirit", "Shine On", "Super Glossy", "New Moon", "Pro Bono", "Ultra Violet", "Extra Credit", "Volume Up", "Lack of Color", "Glass Slipper", "Moss", "Ices"]) {
      assert.equal(isLabelTextOnly(text), false, text);
    }
  });

  it("the catch-all finish type \"other\" is no label word", () => {
    assert.equal(isLabelTextOnly("Other"), false);
    assert.equal(isLabelTextOnly("Others"), false);
    assert.equal(isLabelTextOnly("Other", ["other", "holographic"]), false);
  });
});

describe("isLabelTextOnly — finish words printed on the bottom sticker (PR 572 review)", () => {
  const bottom = (text, words) => isLabelTextOnly(text, words, { bottomSticker: true });

  for (const text of ["Sheer Glow", "Glitter & Glow", "Glow in the Dark", "Chrome 21", "Holo 3", "Shimmer and Glitter", "Matte Chrome", "21 Chrome", "Linear Holo"]) {
    it(`"${text}" is a name on the bottom sticker and label text elsewhere`, () => {
      assert.equal(bottom(text), false);
      assert.equal(isLabelTextOnly(text), true);
      assert.equal(isLabelTextOnly(text, undefined, { bottomSticker: false }), true);
    });
  }

  for (const text of [
    "Holographic",
    "Holo",
    "Chrome",
    "Glitters",
    "Holo graphic",
    "Holographic Finish",
    "Holo Finish",
    "Holo Effect",
    "Effet Holographique",
    "Top Coat",
    "Matte Top Coat",
    "Top Coat 2",
    "Holographic Nail Polish",
    "Sheer Glow Top Coat",
    "Chrome 15 ml",
    "Sheer Glow 0.5 fl oz",
    "Vernis à ongles",
    "15 ml",
  ]) {
    it(`"${text}" stays label text on the bottom sticker`, () => assert.equal(bottom(text), true));
  }

  it("the bottom rule reaches the suggestion; the box and other frames keep the strict rule", () => {
    for (const name of ["Sheer Glow", "Glitter & Glow", "Glow in the Dark", "Chrome 21", "Holo 3"]) {
      const onBottom = collectCaptureEvidence({}, [frame("bottom", { shadeName: name })]);
      assert.equal(suggestShadeName(onBottom).name, name, `${name} (bottom)`);
      assert.deepEqual(suggestShadeName(onBottom).reads, [{ text: name, surface: "bottom", complete: true, usable: true }]);
      assert.equal(buildSuggestedShade(onBottom, brand).shadeName, name);
      for (const surface of ["box", null]) {
        const elsewhere = collectCaptureEvidence({}, [frame(surface, { shadeName: name })]);
        assert.equal(suggestShadeName(elsewhere).name, null, `${name} (${surface})`);
      }
      const front = collectCaptureEvidence({}, [frame("front", { brand: "I Scream Nails", shadeName: name })]);
      assert.equal(suggestShadeName(front).name, null, `${name} (front)`);
      assert.equal(suggestShadeName({ surfaces: {}, skippedSurfaces: [], shadeName: name }).name, null, `${name} (no frames)`);
    }
    for (const name of ["Holographic", "Top Coat", "Matte Top Coat", "Glossy Top Coat", "NET 15ML"]) {
      const onBottom = collectCaptureEvidence({}, [frame("bottom", { shadeName: name })]);
      assert.equal(suggestShadeName(onBottom).name, null, name);
    }
  });

  it("a multi-word finish alias from the catalog counts its own words", () => {
    assert.equal(bottom("Aurora Shift", ["aurora shift"]), false);
    assert.equal(bottom("Aurora", ["aurora"]), true);
    assert.equal(bottom("Au rora", ["aurora"]), true, "one finish word read in two pieces is still one word");
    assert.equal(bottom("Aurora Finish", ["aurora finish"]), true, "an alias written with a descriptor is a described finish");
    assert.equal(bottom("Aurora and Shift", ["aurora and shift"]), false, "connectors in an alias are not counted, its two finish words are");
  });
});
