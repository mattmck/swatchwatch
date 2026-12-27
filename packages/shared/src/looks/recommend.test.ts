import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { classifyHexColorFamily } from "../color/color-family";
import { finishFamily } from "../color/dupes";
import { resolvePolishFinishes, type Polish } from "../types/polish";
import { MAX_LOOK_STEPS } from "../types/looks";
import {
  ACCENT_MIN_CONTRAST,
  DEFAULT_VIBE,
  LOOK_COUNT,
  LOOK_MIN_BASE_DISTANCE,
  LOOK_TEMPLATES,
  MAX_STEP_ALTERNATIVES,
  applyStepSwap,
  catalogQueriesForLooks,
  fillLooks,
  isEstimatedStep,
  maniEntriesForLook,
  rankTemplatesForVibe,
  recommendLooks,
  shopCandidatesForStep,
  type Look,
  type Vibe,
} from "./recommend";
import { colorDistance } from "../color/oklab";
import { createSeededRandom } from "./seeded-random";

let nextId = 1;
function polish(hex: string, extra: Partial<Polish> = {}): Polish {
  const id = String(nextId++);
  return {
    id,
    shadeId: id,
    userId: "1",
    brand: "Brand",
    name: `Shade ${id}`,
    status: "owned",
    vendorHex: hex,
    finishes: ["creme"],
    createdAt: "",
    updatedAt: "",
    ...extra,
  } as Polish;
}

/** A varied owned collection: neutrals, pinks, reds, berries, blues, greens, purples, metallics, toppers. */
function collection(): Polish[] {
  return [
    polish("#E8D5C4"), // nude
    polish("#D9B8A0"), // beige
    polish("#F4C2C2"), // pale pink
    polish("#F7E7EC", { finishes: ["sheer"] }), // milky
    polish("#FFFFFF"), // white
    polish("#111111"), // black
    polish("#B22222"), // red
    polish("#8B1E3F"), // berry
    polish("#5B2245"), // plum
    polish("#1F3A93"), // navy
    polish("#3AA6B9"), // teal
    polish("#2E8B57"), // green
    polish("#6A0DAD"), // purple
    polish("#C0C0C0", { finishes: ["metallic"] }), // silver chrome
    polish("#D4AF37", { finishes: ["metallic"] }), // gold
    polish("#E6E6FA", { finishes: ["topper"] }), // iridescent topper
    polish("#C9A0DC", { finishes: ["flake"] }), // flakie
    polish("#FF6F61"), // coral
    polish("#F5DEB3", { finishes: ["matte"] }), // matte nude
  ];
}

const vibe = (extra: Partial<Vibe> = {}): Vibe => ({ ...DEFAULT_VIBE, ...extra });

describe("LOOK_TEMPLATES", () => {
  it("has 15–20 templates with unique ids and valid hexes", () => {
    assert.ok(LOOK_TEMPLATES.length >= 15 && LOOK_TEMPLATES.length <= 20, `got ${LOOK_TEMPLATES.length}`);
    assert.equal(new Set(LOOK_TEMPLATES.map((t) => t.id)).size, LOOK_TEMPLATES.length);
    for (const template of LOOK_TEMPLATES) {
      assert.ok(template.steps.some((s) => s.role === "base"), `${template.id} needs a base`);
      for (const step of template.steps) assert.match(step.hex, /^#[0-9A-F]{6}$/, `${template.id}/${step.role}`);
    }
  });

  it("gives every template three colors (base + two accents) with unique step labels", () => {
    for (const template of LOOK_TEMPLATES) {
      const colors = template.steps.filter((s) => s.role !== "topper");
      assert.ok(colors.length >= 3, `${template.id} has ${colors.length} color steps`);
      const keys = template.steps.map((s) => `${s.role}:${s.label}`);
      assert.equal(new Set(keys).size, keys.length, `${template.id} labels`);
      // The Flake vibe adds a topper to templates without one; the result must still fit a saved look.
      const withTopper = template.steps.length + (template.steps.some((s) => s.role === "topper") ? 0 : 1);
      assert.ok(withTopper <= MAX_LOOK_STEPS, `${template.id} has ${withTopper} steps with a topper`);
    }
  });

  it("includes the named looks from the plan", () => {
    const names = new Set(LOOK_TEMPLATES.map((t) => t.name));
    for (const name of [
      "Glazed Donut",
      "Office Neutral",
      "Soft Chrome",
      "Galaxy Fade",
      "Cyber Violet",
      "Berry Gradient",
      "French Modern",
      "Monochrome Slick",
    ]) {
      assert.ok(names.has(name), name);
    }
  });
});

describe("rankTemplatesForVibe", () => {
  it("ranks templates matching occasion, mood and finish first", () => {
    const ranked = rankTemplatesForVibe(vibe({ occasion: "work", mood: "soft", finish: null }), 1);
    const top = ranked.slice(0, 5).map((t) => t.id);
    assert.ok(top.includes("office-neutral"), top.join(","));
    const chrome = rankTemplatesForVibe(vibe({ occasion: "party", mood: "bold", finish: "chrome" }), 1);
    assert.ok(chrome.slice(0, 5).some((t) => t.finishes.includes("chrome")));
  });

  it("is deterministic per seed", () => {
    const a = rankTemplatesForVibe(vibe(), 9).map((t) => t.id);
    assert.deepEqual(a, rankTemplatesForVibe(vibe(), 9).map((t) => t.id));
  });
});

describe("recommendLooks", () => {
  it("returns three looks whose bases are owned when the collection allows it", () => {
    const owned = collection();
    const result = recommendLooks({ polishes: owned, vibe: vibe(), seed: 1 });
    assert.equal(result.looks.length, LOOK_COUNT);
    assert.equal(result.shortfall, false);
    for (const look of result.looks) {
      const base = look.steps.find((s) => s.role === "base");
      assert.ok(base?.polish, `${look.templateId} base`);
      assert.equal(base.source, "owned");
    }
  });

  it("is reproducible per seed", () => {
    const owned = collection();
    const ids = (seed: number) =>
      recommendLooks({ polishes: owned, vibe: vibe(), seed }).looks.map(
        (l) => `${l.templateId}:${l.steps.map((s) => s.polish?.id ?? "-").join("/")}`
      );
    assert.deepEqual(ids(5), ids(5));
    const seen = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((seed) => ids(seed).join("|")));
    assert.ok(seen.size > 1, "shuffling should change the looks");
  });

  it("never reuses a base and keeps bases apart (distance or finish family)", () => {
    for (const seed of [1, 2, 3, 4]) {
      const { looks } = recommendLooks({ polishes: collection(), vibe: vibe({ mood: "bold" }), seed });
      const bases = looks.map((l) => l.steps.find((s) => s.role === "base")!);
      assert.equal(new Set(looks.map((l) => l.templateId)).size, looks.length);
      for (let i = 0; i < bases.length; i++) {
        for (let j = i + 1; j < bases.length; j++) {
          assert.notEqual(bases[i].polish?.id ?? `t${i}`, bases[j].polish?.id ?? `t${j}`);
          const far = colorDistance(bases[i].hex, bases[j].hex) >= LOOK_MIN_BASE_DISTANCE;
          const famA = bases[i].polish ? finishFamily(resolvePolishFinishes(bases[i].polish!)[0] ?? "") : undefined;
          const famB = bases[j].polish ? finishFamily(resolvePolishFinishes(bases[j].polish!)[0] ?? "") : undefined;
          assert.ok(far || (famA && famB && famA !== famB), `seed ${seed}: bases ${i}/${j} too similar`);
        }
      }
    }
  });

  it("picks accents that contrast with the base and with each other", () => {
    for (const seed of [1, 2, 3, 4]) {
      const { looks } = recommendLooks({ polishes: collection(), vibe: vibe({ mood: "playful" }), seed });
      for (const look of looks) {
        const base = look.steps.find((s) => s.role === "base")!;
        const accents = look.steps.filter((s) => s.role === "accent" && s.polish);
        for (const accent of accents) assert.ok(colorDistance(base.hex, accent.hex) >= ACCENT_MIN_CONTRAST, look.templateId);
        if (accents.length === 2) {
          assert.ok(colorDistance(accents[0].hex, accents[1].hex) >= ACCENT_MIN_CONTRAST, `${look.templateId} accents`);
        }
      }
    }
  });

  it("builds looks with three colors, not two", () => {
    for (const v of [vibe(), vibe({ occasion: "party", mood: "bold" }), vibe({ occasion: "work", mood: "edgy" })]) {
      for (const seed of [1, 2, 3]) {
        const { looks } = recommendLooks({ polishes: collection(), vibe: v, seed });
        for (const look of looks) {
          const colors = look.steps.filter((s) => s.role !== "topper");
          assert.ok(colors.length >= 3, `${look.templateId}: ${colors.length} colors`);
        }
      }
    }
  });

  it("never repeats an accent polish across the looks", () => {
    for (const v of [vibe(), vibe({ occasion: "party", mood: "bold" }), vibe({ occasion: "work", mood: "soft" })]) {
      for (const seed of [1, 2, 3, 4, 5]) {
        const { looks } = recommendLooks({ polishes: collection(), vibe: v, seed });
        const accents = looks.flatMap((l) => l.steps).filter((s) => s.role === "accent" && s.polish);
        const ids = accents.map((s) => s.polish!.id);
        assert.equal(new Set(ids).size, ids.length, `seed ${seed}: ${ids.join(",")}`);
        // Nor reuses an earlier look's polish of any role as an accent.
        const used = new Set<string>();
        for (const look of looks) {
          for (const step of look.steps) if (step.role === "accent" && step.polish) assert.ok(!used.has(step.polish.id), look.templateId);
          for (const step of look.steps) if (step.polish) used.add(step.polish.id);
        }
      }
    }
  });

  it("only uses owned polishes in owned-only mode, and says so when fewer than three looks fit", () => {
    const sparse = [polish("#E8D5C4"), polish("#B22222")];
    const result = recommendLooks({ polishes: sparse, vibe: vibe({ ownedOnly: true }), seed: 1 });
    assert.ok(result.looks.length < LOOK_COUNT);
    assert.equal(result.shortfall, true);
    for (const look of result.looks) {
      for (const step of look.steps) assert.equal(step.source, "owned", `${look.templateId}/${step.role}`);
    }
  });

  it("does not count wishlist or archived polishes as owned", () => {
    const notOwned = [
      polish("#E8D5C4", { status: "wishlist" }),
      polish("#B22222", { status: "archived" }),
    ];
    const result = recommendLooks({ polishes: notOwned, vibe: vibe({ ownedOnly: true }), seed: 1 });
    assert.equal(result.looks.length, 0);
    assert.equal(result.ownedCount, 0);
  });

  it("builds three template looks to buy when the user owns nothing", () => {
    const result = recommendLooks({ polishes: [], vibe: vibe(), seed: 1 });
    assert.equal(result.looks.length, LOOK_COUNT);
    for (const look of result.looks) {
      assert.equal(look.ownedSteps, 0);
      for (const step of look.steps) assert.notEqual(step.source, "owned");
    }
  });

  it("fills gaps from the catalog pool and marks them to add", () => {
    const catalogRow = polish("#F7E7EC", { status: undefined, brand: "Catalog", finishes: ["sheer"] });
    const result = recommendLooks({ polishes: [], catalog: [catalogRow], vibe: vibe({ mood: "soft" }), seed: 1 });
    const fromCatalog = result.looks.flatMap((l) => l.steps).filter((s) => s.source === "catalog");
    assert.ok(fromCatalog.length > 0);
    assert.ok(fromCatalog.every((s) => s.polish?.id === catalogRow.id));
  });

  it("never fills a gap with a catalog row the user already owns", () => {
    const owned = polish("#B22222");
    const result = recommendLooks({ polishes: [owned], catalog: [owned], vibe: vibe(), seed: 1 });
    for (const step of result.looks.flatMap((l) => l.steps)) {
      if (step.polish?.id === owned.id) assert.equal(step.source, "owned");
    }
  });

  it("prefers a base with the requested finish", () => {
    const creme = polish("#E8D5C4");
    const matte = polish("#E0C9B5", { finishes: ["matte"] });
    const result = recommendLooks({
      polishes: [creme, matte],
      vibe: vibe({ occasion: "work", mood: "soft", finish: "matte" }),
      seed: 1,
    });
    const bases = result.looks.map((l) => l.steps.find((s) => s.role === "base")!.polish?.id);
    assert.equal(bases[0], matte.id);
  });

  it("uses an owned topper and skips toppers over a glitter base", () => {
    const owned = collection();
    const { looks } = recommendLooks({ polishes: owned, vibe: vibe({ finish: "flake" }), seed: 2 });
    const toppers = looks.flatMap((l) => l.steps).filter((s) => s.role === "topper" && s.polish);
    assert.ok(toppers.length > 0, "expected a topper step");
    for (const step of toppers) {
      const finishes = resolvePolishFinishes(step.polish!);
      assert.ok(finishes.some((f) => ["topper", "flake", "glitter"].includes(f)), finishes.join(","));
    }

    const glitterBase = polish("#C0C0C0", { finishes: ["glitter"] });
    const topper = polish("#E6E6FA", { finishes: ["topper"] });
    const glitterResult = recommendLooks({
      polishes: [glitterBase, topper],
      vibe: vibe({ occasion: "party", mood: "bold", finish: null }),
      seed: 1,
    });
    for (const look of glitterResult.looks) {
      const base = look.steps.find((s) => s.role === "base");
      if (base?.polish?.id === glitterBase.id) {
        assert.ok(!look.steps.some((s) => s.role === "topper" && s.polish?.id === topper.id), look.templateId);
      }
    }
  });

  it("offers up to three owned alternatives per step, never the chosen polish", () => {
    const { looks } = recommendLooks({ polishes: collection(), vibe: vibe(), seed: 1 });
    for (const step of looks.flatMap((l) => l.steps)) {
      assert.ok(step.alternatives.length <= MAX_STEP_ALTERNATIVES);
      assert.ok(step.alternatives.every((alt) => alt.id !== step.polish?.id && alt.status === "owned"));
    }
    assert.ok(looks.some((l) => l.steps.some((s) => s.alternatives.length > 0)));
  });
});

describe("maniEntriesForLook", () => {
  it("maps owned steps to manicure roles and skips steps to add", () => {
    const owned = collection();
    const result = recommendLooks({ polishes: owned, vibe: vibe(), seed: 1 });
    const look = result.looks[0];
    const entries = maniEntriesForLook(look);
    const ownedSteps = look.steps.filter((s) => s.source === "owned");
    assert.equal(entries.length, ownedSteps.length);
    for (const entry of entries) {
      const step = look.steps.find((s) => s.polish?.id === entry.shadeId)!;
      assert.equal(entry.role, step.role === "base" ? "color" : step.role);
    }
  });
});

describe("catalogQueriesForLooks", () => {
  it("asks for the color family of each missing color step and topper finishes for a missing topper", () => {
    const result = recommendLooks({ polishes: [], vibe: vibe({ finish: "flake" }), seed: 1 });
    const queries = catalogQueriesForLooks(result.looks);
    assert.ok(queries.families.length > 0);
    assert.equal(new Set(queries.families).size, queries.families.length);
    assert.equal(queries.toppers, result.looks.some((l) => l.steps.some((s) => s.role === "topper")));
    // Each family carries the gap targets it was derived from, for `?nearHex=`.
    assert.deepEqual(Object.keys(queries.targetsByFamily).sort(), [...queries.families].sort());
    for (const family of queries.families) {
      const targets = queries.targetsByFamily[family]!;
      assert.ok(targets.length > 0);
      assert.deepEqual(targets, [...new Set(targets)].sort());
      for (const hex of targets) assert.equal(classifyHexColorFamily(hex), family);
    }
  });

  it("asks for nothing when every step is owned", () => {
    assert.deepEqual(catalogQueriesForLooks([]), { families: [], targetsByFamily: {}, toppers: false });
  });
});

describe("applyStepSwap", () => {
  it("swaps a step to an alternative, keeps the old owned polish as an alternative and recounts", () => {
    const { looks } = recommendLooks({ polishes: collection(), vibe: vibe(), seed: 1 });
    const look = looks.find((l) => l.steps.some((s) => s.alternatives.length > 0))!;
    const index = look.steps.findIndex((s) => s.alternatives.length > 0);
    const step = look.steps[index];
    const alt = step.alternatives[0];
    const swapped = applyStepSwap(look, index, alt);
    const next = swapped.steps[index];
    assert.equal(next.polish?.id, alt.id);
    assert.equal(next.source, "owned");
    assert.ok(!next.alternatives.some((a) => a.id === alt.id));
    if (step.source === "owned") assert.equal(next.alternatives[0].id, step.polish!.id);
    assert.equal(swapped.ownedSteps, swapped.steps.filter((s) => s.source === "owned").length);
    assert.notEqual(swapped, look);
  });

  it("swaps only the addressed accent when a look has two", () => {
    const { looks } = recommendLooks({ polishes: collection(), vibe: vibe(), seed: 1 });
    const look = looks.find((l) => l.steps.filter((s) => s.role === "accent").length === 2)!;
    assert.ok(look, "setup: a look with two accents");
    const [first, second] = look.steps.flatMap((s, i) => (s.role === "accent" ? [i] : []));
    const replacement = polish("#123456");
    const swapped = applyStepSwap(look, second, replacement);
    assert.equal(swapped.steps[second].polish?.id, replacement.id);
    assert.deepEqual(swapped.steps[first], look.steps[first]);
  });

  it("keeps a polish to buy as the first alternative, so the swap can be undone", () => {
    const { looks } = recommendLooks({ polishes: [], catalog: [polish("#8B1E3F", { status: undefined })], vibe: vibe(), seed: 1, templateIds: ["berry-gradient"] });
    const [base] = looks[0].steps;
    assert.equal(base.source, "catalog");
    const mine = polish("#93284A");
    const swapped = applyStepSwap(looks[0], 0, mine);
    assert.deepEqual(swapped.steps[0].alternatives.map((p) => p.id), [base.polish!.id]);
    assert.deepEqual(shopCandidatesForStep(swapped, 0, [base.polish!], vibe()), [], "not offered twice");
    const back = applyStepSwap(swapped, 0, base.polish!);
    assert.equal(back.steps[0].source, "catalog");
    assert.equal(back.ownedSteps, looks[0].ownedSteps);
  });

  it("returns the look unchanged for an out-of-range step", () => {
    const look = recommendLooks({ polishes: collection(), vibe: vibe(), seed: 1 }).looks[0];
    assert.equal(applyStepSwap(look, look.steps.length, collection()[0]), look);
    assert.equal(applyStepSwap(look, -1, collection()[0]), look);
  });
});

describe("recommendLooks — step hygiene", () => {
  it("never offers a polish already used in another step of the same look as a swap", () => {
    for (const seed of [1, 2, 3]) {
      const { looks } = recommendLooks({ polishes: collection(), vibe: vibe(), seed });
      for (const look of looks) {
        const usedIds = new Set(look.steps.map((s) => s.polish?.id).filter(Boolean));
        for (const step of look.steps) {
          assert.ok(!step.alternatives.some((alt) => usedIds.has(alt.id)), `${look.templateId}/${step.role}`);
        }
      }
    }
  });

  it("never uses a topper or flakie as a base or accent, nor offers one as their swap", () => {
    const owned = [
      polish("#F2DCD5", { finishes: ["sheer"] }),
      polish("#F0E6FF", { finishes: ["topper"] }),
      polish("#F3D6DE", { finishes: ["flake"] }),
      polish("#FFFFFF"),
    ];
    const { looks } = recommendLooks({ polishes: owned, vibe: vibe(), seed: 1 });
    for (const step of looks.flatMap((l) => l.steps).filter((s) => s.role !== "topper")) {
      for (const p of [step.polish, ...step.alternatives].filter((x): x is Polish => Boolean(x))) {
        const finishes = resolvePolishFinishes(p);
        assert.ok(!finishes.includes("topper") && !finishes.includes("flake"), `${step.role}: ${p.id}`);
      }
    }
  });

  it("does not reuse a polish from an earlier look as a later look's base", () => {
    for (const seed of [1, 2, 3, 4]) {
      const { looks } = recommendLooks({ polishes: collection(), vibe: vibe(), seed });
      const used = new Set<string>();
      for (const look of looks) {
        const base = look.steps.find((s) => s.role === "base")!;
        if (base.polish) assert.ok(!used.has(base.polish.id), `seed ${seed}: ${look.templateId}`);
        for (const step of look.steps) if (step.polish) used.add(step.polish.id);
      }
    }
  });
});

describe("recommendLooks — glitter bases", () => {
  it("never puts a glitter base under a look that has a topper step", () => {
    const owned = [polish("#F4C2C2", { finishes: ["glitter"] }), polish("#F3E6E8", { finishes: ["glitter"] })];
    for (const seed of [1, 2, 3]) {
      const { looks } = recommendLooks({ polishes: owned, vibe: vibe({ finish: "flake" }), seed });
      for (const look of looks) {
        const base = look.steps.find((s) => s.role === "base")!;
        assert.ok(!base.polish || !resolvePolishFinishes(base.polish).includes("glitter"), look.templateId);
      }
    }
  });
});

describe("recommendLooks — finish fit", () => {
  it("counts a finish clash against the base threshold (no near-miss glitter nude for Office Neutral)", () => {
    // ~0.11 from the Office Neutral base target: a fine creme match, but too far once the glitter penalty is added.
    const glitter = polish("#BE9A80", { finishes: ["glitter"] });
    const { looks } = recommendLooks({ polishes: [glitter], vibe: vibe({ occasion: "work", mood: "soft" }), seed: 1 });
    assert.ok(looks.length > 0);
    for (const look of looks) assert.notEqual(look.steps[0].polish?.id, glitter.id, look.templateId);
  });
});

describe("shopCandidatesForStep", () => {
  it("returns up to three non-owned catalog shades near the step, never ones the look already uses, owned or top-only for a color step", () => {
    const owned = [polish("#E8D5C4"), polish("#B22222")];
    const { looks } = recommendLooks({ polishes: owned, vibe: vibe(), seed: 1 });
    const look = looks[0];
    const base = look.steps.find((s) => s.role === "base")!;
    const pool = [
      polish("#E9D6C5", { status: undefined, brand: "Cat" }),
      polish("#E7D3C1", { status: undefined, brand: "Cat" }),
      polish("#EAD8C8", { status: undefined, brand: "Cat" }),
      polish("#E6D2C0", { status: undefined, brand: "Cat" }),
      polish("#E8D5C4", { status: undefined, finishes: ["topper"] }),
      owned[0],
      ...(base.polish ? [{ ...base.polish, status: undefined } as Polish] : []),
    ];
    const picks = shopCandidatesForStep(look, look.steps.indexOf(base), pool, vibe());
    assert.ok(picks.length > 0 && picks.length <= 3);
    for (const p of picks) {
      assert.notEqual(p.status, "owned");
      assert.ok(!resolvePolishFinishes(p).includes("topper"));
      assert.ok(!look.steps.some((s) => s.polish?.id === p.id));
    }
  });

  it("returns nothing for a step the look doesn't have", () => {
    const look = recommendLooks({ polishes: collection(), vibe: vibe(), seed: 1 }).looks[0];
    assert.deepEqual(shopCandidatesForStep(look, look.steps.length, collection(), vibe()), []);
  });

  it("matches each accent of a two-accent look to its own template step", () => {
    const { looks } = recommendLooks({ polishes: [], vibe: vibe({ occasion: "work", mood: "edgy" }), seed: 1 });
    const look = looks.find((l) => l.templateId === "monochrome-slick");
    assert.ok(look, "setup: monochrome-slick look");
    const [first, second] = look.steps.flatMap((s, i) => (s.role === "accent" ? [i] : []));
    const near = (hex: string) => polish(hex, { status: undefined, brand: "Cat" });
    const pool = [near(look.steps[first].targetHex), near(look.steps[second].targetHex)];
    assert.deepEqual(shopCandidatesForStep(look, first, pool, vibe()).map((p) => p.id), [pool[0].id]);
    assert.deepEqual(shopCandidatesForStep(look, second, pool, vibe()).map((p) => p.id), [pool[1].id]);
  });
});

describe("catalogQueriesForLooks — includeOwned", () => {
  it("asks for every step's family when includeOwned is set (detail drawer substitutions)", () => {
    const { looks } = recommendLooks({ polishes: collection(), vibe: vibe({ ownedOnly: true }), seed: 1 });
    assert.ok(looks.length > 0 && looks.every((l) => l.missingSteps === 0), "setup: all steps owned");
    assert.deepEqual(catalogQueriesForLooks(looks), { families: [], targetsByFamily: {}, toppers: false });
    const all = catalogQueriesForLooks(looks.slice(0, 1), { includeOwned: true });
    assert.ok(all.families.length > 0);
  });
});

describe("shopCandidatesForStep — base parity with the recommender", () => {
  const catalogRow = (hex: string, finishes: string[]) => polish(hex, { status: undefined, brand: "Cat", finishes });

  it("never offers a glitter base under a look that has a topper step", () => {
    const { looks } = recommendLooks({ polishes: collection(), vibe: vibe({ finish: "flake" }), seed: 2 });
    const look = looks.find((l) => l.steps.some((s) => s.role === "topper"));
    assert.ok(look, "setup: a look with a topper step");
    const base = look.steps.find((s) => s.role === "base")!;
    const glitter = catalogRow(base.targetHex, ["glitter"]);
    const plain = catalogRow(base.targetHex, ["creme"]);
    const picks = shopCandidatesForStep(look, look.steps.indexOf(base), [glitter, plain], vibe({ finish: "flake" }));
    assert.ok(!picks.some((p) => p.id === glitter.id), "glitter base under a topper");
  });

  it("counts the finish clash against the distance limit, like the recommender", () => {
    // Close in color to Office Neutral's base target but the wrong finish family: distance fits, score doesn't.
    const look = recommendLooks({ polishes: collection(), vibe: vibe({ occasion: "work", mood: "soft" }), seed: 1 }).looks.find(
      (l) => l.templateId === "office-neutral"
    );
    assert.ok(look, "setup: office-neutral look");
    const base = look.steps.find((s) => s.role === "base")!;
    const clash = catalogRow("#F0E6FF", ["holographic"]); // ~0.136 from #D8BFAA: fits the distance limit, not once the 0.08 finish penalty is added
    const picks = shopCandidatesForStep({ ...look, steps: look.steps }, look.steps.indexOf(base), [clash], vibe({ occasion: "work", mood: "soft" }));
    assert.equal(picks.length, 0, `${base.targetHex} vs clash`);
  });
});

describe("recommendLooks — includeToppers (#386)", () => {
  const catalogToppers = () => [
    polish("#F8D7E8", { status: "wishlist", finishes: ["glitter"] }),
    polish("#F3C6D3", { status: "wishlist", finishes: ["flake"] }),
    polish("#E3E3EC", { status: "wishlist", finishes: ["topper"] }),
  ];
  const isTopOnly = (p: Polish) => resolvePolishFinishes(p).some((f) => f === "topper" || f === "flake");

  it("defaults to today's behaviour: omitting it equals includeToppers: true", () => {
    const owned = collection();
    const catalog = catalogToppers();
    for (const seed of [1, 2, 3]) {
      const input = { polishes: owned, catalog, vibe: vibe({ finish: "flake" }), seed };
      assert.deepEqual(recommendLooks(input), recommendLooks({ ...input, includeToppers: true }));
    }
  });

  it("has no topper step and uses or offers no topper when off, even for the Flake vibe", () => {
    const owned = collection();
    const catalog = catalogToppers();
    for (const seed of [1, 2, 3, 4, 5]) {
      for (const v of [vibe({ finish: "flake" }), vibe({ occasion: "party", mood: "bold" }), vibe({ ownedOnly: true })]) {
        const off = recommendLooks({ polishes: owned, catalog, vibe: v, seed, includeToppers: false });
        assert.ok(off.looks.length > 0, `seed ${seed}`);
        for (const look of off.looks) {
          assert.ok(!look.steps.some((s) => s.role === "topper"), look.templateId);
          for (const step of look.steps) {
            assert.ok(!step.polish || !isTopOnly(step.polish), `${look.templateId}/${step.role}`);
            assert.ok(!step.alternatives.some(isTopOnly), `${look.templateId}/${step.role} swap`);
          }
        }
      }
    }
  });

  it("changes the looks when the vibe would add a topper", () => {
    const owned = collection();
    const on = recommendLooks({ polishes: owned, vibe: vibe({ finish: "flake" }), seed: 2 });
    const off = recommendLooks({ polishes: owned, vibe: vibe({ finish: "flake" }), seed: 2, includeToppers: false });
    assert.ok(on.looks.some((l) => l.steps.some((s) => s.role === "topper")), "expected a topper with toppers on");
    assert.notDeepEqual(on.looks, off.looks);
  });

  it("is deterministic per seed when off", () => {
    const owned = collection();
    const a = recommendLooks({ polishes: owned, vibe: vibe(), seed: 7, includeToppers: false });
    const b = recommendLooks({ polishes: owned, vibe: vibe(), seed: 7, includeToppers: false });
    assert.deepEqual(a, b);
  });

  it("asks the catalog for no toppers and offers none as a substitute when off", () => {
    const off = recommendLooks({ polishes: [], vibe: vibe({ finish: "flake" }), seed: 1, includeToppers: false });
    assert.equal(catalogQueriesForLooks(off.looks).toppers, false);
    assert.equal(catalogQueriesForLooks(off.looks, { includeOwned: true }).toppers, false);
    const look = recommendLooks({ polishes: collection(), vibe: vibe(), seed: 1, includeToppers: false }).looks[0];
    for (let i = 0; i < look.steps.length; i++) {
      assert.ok(!shopCandidatesForStep(look, i, catalogToppers(), vibe()).some(isTopOnly), `step ${i}`);
    }
  });

  it("lets a full-coverage glitter be a base when toppers are off (no glitter-on-glitter to avoid)", () => {
    const glitter = polish("#F4C2C2", { finishes: ["glitter"] });
    const { looks } = recommendLooks({ polishes: [glitter], vibe: vibe({ finish: "flake" }), seed: 1, includeToppers: false });
    assert.ok(looks.some((l) => l.steps.find((s) => s.role === "base")?.polish?.id === glitter.id));
  });
});

describe("recommendLooks — product categories (#805)", () => {
  const OCCASIONS = ["work", "date", "party", "everyday", "formal"] as const;
  const MOODS = ["soft", "bold", "edgy", "playful"] as const;
  /** `role:id` of every polish used or offered over all occasions and moods. */
  function usedSteps(polishes: Polish[], catalog: Polish[] = []): Set<string> {
    const used = new Set<string>();
    for (const occasion of OCCASIONS) {
      for (const mood of MOODS) {
        for (let seed = 1; seed <= 5; seed++) {
          const { looks } = recommendLooks({ polishes, catalog, vibe: vibe({ occasion, mood }), seed });
          for (const step of looks.flatMap((look) => look.steps)) {
            for (const p of [step.polish, ...step.alternatives]) if (p) used.add(`${step.role}:${p.id}`);
          }
        }
      }
    }
    return used;
  }

  it("never uses a coat, treatment or accessory, owned or from the catalog", () => {
    // Colors that sit right on template bases and accents.
    const others = (status?: "wishlist") =>
      (["base_coat", "top_coat", "treatment", "accessory"] as const).flatMap((productCategory) =>
        ["#F3E6E8", "#D8BFAA", "#B11226", "#111111"].map((hex) =>
          polish(hex, { productCategory, ...(status ? { status } : {}) })
        )
      );
    assert.deepEqual([...usedSteps(others(), others("wishlist"))], []);
  });

  it("uses a topper by category only as a topper, whatever its finish", () => {
    const topper = polish("#B8B8C8", { productCategory: "topper", finishes: ["holographic"] });
    const used = usedSteps([topper]);
    assert.ok(used.has(`topper:${topper.id}`));
    assert.ok(!used.has(`base:${topper.id}`) && !used.has(`accent:${topper.id}`), [...used].join(" "));
  });

  it("offers no coat to buy for a step", () => {
    const [look] = recommendLooks({ polishes: collection(), vibe: vibe(), seed: 1 }).looks;
    const base = look.steps[0];
    const coat = polish(base.targetHex, { productCategory: "base_coat", status: "wishlist", finishes: ["sheer", "creme"] });
    const color = polish(base.targetHex, { productCategory: "color", status: "wishlist", finishes: ["sheer", "creme"] });
    assert.deepEqual(shopCandidatesForStep(look, 0, [coat, color], vibe()).map((p) => p.id), [color.id]);
  });
});

describe("guessed colors", () => {
  /** The only color stored is a guess from the shade's name. */
  const guess = (hex: string, extra: Partial<Polish> = {}) => polish(hex, { vendorHex: undefined, nameHex: hex, ...extra });
  const berry = (input: { owned?: Polish[]; catalog?: Polish[]; ownedOnly?: boolean }) =>
    recommendLooks({
      polishes: input.owned ?? [],
      catalog: input.catalog ?? [],
      vibe: vibe({ ownedOnly: input.ownedOnly ?? false }),
      seed: 1,
      templateIds: ["berry-gradient"],
    }).looks[0];
  // Berry Gradient: base #8B1E3F, gradient #C2185B, accent nail #F06292.
  const measuredNear = () => polish("#93284A");

  it("prefers a measured owned polish, however much closer the guess is", () => {
    const exact = guess("#8B1E3F");
    const near = measuredNear();
    const [base] = berry({ owned: [exact, near] }).steps;
    assert.equal(base.polish?.id, near.id);
    assert.deepEqual(base.alternatives.map((p) => p.id), [exact.id], "the guess is still a swap");
  });

  it("prefers a measured catalog polish over an owned guess, which becomes a swap", () => {
    const own = guess("#8B1E3F");
    const buy = polish("#8B1E3F", { status: undefined });
    const [base] = berry({ owned: [own], catalog: [buy] }).steps;
    assert.equal(base.polish?.id, buy.id);
    assert.equal(base.source, "catalog");
    assert.deepEqual(base.alternatives.map((p) => p.id), [own.id]);
    const ownTip = guess("#C2185B");
    const buyTip = polish("#C2185B", { status: undefined });
    const accent = berry({ owned: [measuredNear(), ownTip], catalog: [buyTip] }).steps[1];
    assert.equal(accent.polish?.id, buyTip.id);
  });

  it("uses a guess when nothing measured fits, the user's own first", () => {
    const own = guess("#8B1E3F");
    const buy = guess("#8B1E3F", { status: undefined });
    const base = berry({ owned: [own], catalog: [buy] }).steps[0];
    assert.equal(base.polish?.id, own.id);
    assert.ok(isEstimatedStep(base));
    assert.equal(berry({ catalog: [buy] }).steps[0].polish?.id, buy.id);
  });

  it("stays with the user's polishes when only owned ones are wanted", () => {
    const owned = [guess("#8B1E3F"), guess("#C2185B")];
    const look = berry({ owned, catalog: [polish("#8B1E3F", { status: undefined })], ownedOnly: true });
    assert.deepEqual(look.steps.map((s) => s.source), ["owned", "owned"]);
  });

  it("lists measured shades to buy first", () => {
    const look = berry({ owned: [measuredNear()] });
    const exact = guess("#8B1E3F", { status: undefined });
    const further = polish("#7A2A40", { status: undefined });
    const shop = shopCandidatesForStep(look, 0, [exact, further], vibe());
    assert.deepEqual(shop.map((p) => p.id), [further.id, exact.id]);
  });
});

describe("fillLooks", () => {
  it("fills the looks on screen and never turns one into another, also with guessed colors", () => {
    const guessed = (p: Polish) => ({ ...p, vendorHex: undefined, nameHex: p.vendorHex }) as Polish;
    const catalog = collection().map((p) => ({ ...p, status: undefined }) as Polish);
    let ranked = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const input = { polishes: collection().map((p, i) => (i % 3 === seed % 3 ? guessed(p) : p)), vibe: vibe({ mood: "bold" }), seed };
      const first = recommendLooks(input);
      const ids = first.looks.map((l) => l.templateId);
      const filled = fillLooks(first, { ...input, catalog });
      assert.deepEqual(filled.looks.map((l) => l.templateId), ids, `seed ${seed}`);
      if (recommendLooks({ ...input, catalog }).looks.some((l, i) => l.templateId !== ids[i])) ranked++;
    }
    assert.ok(ranked > 0, "setup: ranking again would have changed some");
    const first = recommendLooks({ polishes: [], vibe: vibe(), seed: 1 });
    assert.equal(fillLooks(first, { polishes: [], catalog: [], vibe: vibe(), seed: 1 }), first);
  });
});

describe("templateIds", () => {
  it("builds those looks in that order, so a second pass never replaces what is on screen", () => {
    const owned = collection().slice(0, 4);
    const first = recommendLooks({ polishes: owned, vibe: vibe({ mood: "bold" }), seed: 3 });
    const ids = first.looks.map((l) => l.templateId);
    const catalog = collection().map((p) => ({ ...p, status: undefined }));
    const second = recommendLooks({ polishes: owned, catalog, vibe: vibe({ mood: "bold" }), seed: 3, templateIds: ids });
    assert.deepEqual(second.looks.map((l) => l.templateId), ids);
    const reversed = recommendLooks({ polishes: owned, vibe: vibe(), seed: 3, templateIds: ["coral-pop", "classic-red"] });
    assert.deepEqual(reversed.looks.map((l) => l.templateId), ["coral-pop", "classic-red"]);
    assert.deepEqual(recommendLooks({ polishes: [], vibe: vibe(), seed: 1, templateIds: ["gone"] }).looks, []);
  });

  it("gives every step of a template its own label, so a step can be named in a link", () => {
    for (const { id, steps } of LOOK_TEMPLATES) assert.equal(new Set(steps.map((s) => s.label)).size, steps.length, id);
  });
});

describe("looks with one polish (include)", () => {
  const collection = ["#C4113C", "#F4C2C2", "#C9A0DC", "#F5F0EB", "#E8734A", "#1E4D3A", "#FFFFFF", "#D98A9E"].map((hex) => polish(hex));
  const black = polish("#0A0A0A");
  const withBlack = [...collection, black];
  const uses = (look: Look, id: string) => look.steps.filter((s) => s.polish?.id === id).length;

  it("have it once each, whatever the vibe, and never offer it as a swap", () => {
    for (const include of [black, ...collection]) {
      for (const occasion of ["everyday", "party"] as const) {
        const { looks } = recommendLooks({ polishes: withBlack, vibe: vibe({ occasion }), seed: 3, include });
        assert.ok(looks.length > 0, include.vendorHex);
        for (const look of looks) {
          assert.equal(uses(look, include.id), 1, look.name);
          assert.ok(!look.steps.some((s) => s.alternatives.some((a) => a.id === include.id)), look.name);
        }
      }
    }
  });

  it("work for a polish to buy, but not with owned only", () => {
    const toBuy = { ...black, status: undefined } as Polish;
    const { looks } = recommendLooks({ polishes: collection, vibe: vibe(), seed: 1, include: toBuy });
    assert.ok(looks.length > 0);
    for (const look of looks) assert.equal(look.steps.find((s) => s.polish?.id === black.id)!.source, "catalog");
    assert.deepEqual(recommendLooks({ polishes: collection, vibe: vibe({ ownedOnly: true }), seed: 1, include: toBuy }).looks, []);
  });

  it("allow a base to buy as much distance as the catalog's own", () => {
    const toBuy = { ...polish("#000000"), status: undefined } as Polish;
    const input = { polishes: collection, vibe: vibe(), seed: 1, templateIds: ["monochrome-slick"] };
    assert.equal(recommendLooks({ ...input, include: toBuy }).looks[0].steps[0].polish?.id, toBuy.id);
  });

  it("put a topper on top, also with toppers off", () => {
    const topper = polish("#E6E6FA", { finishes: ["topper"] });
    const { looks } = recommendLooks({ polishes: [...collection, topper], vibe: vibe(), seed: 1, include: topper, includeToppers: false });
    assert.ok(looks.length > 0);
    for (const look of looks) assert.equal(look.steps.find((s) => s.polish?.id === topper.id)!.role, "topper");
  });

  it("keep the polish in its step when catalog rows arrive", () => {
    // Among many collections and polishes, also those where a catalog base leaves no room beside the polish.
    const random = createSeededRandom(7);
    const hex = () => `#${Array.from({ length: 3 }, () => Math.floor(random() * 256).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
    const catalog = [...Array.from({ length: 150 }, hex), ...LOOK_TEMPLATES.flatMap((t) => t.steps.map((s) => s.hex))].map(
      (h) => ({ ...polish(h), status: undefined }) as Polish
    );
    let checked = 0;
    for (let run = 0; run < 150; run++) {
      const include = polish(hex());
      const input = { polishes: [include, polish(hex()), polish(hex())], vibe: vibe({ occasion: run % 2 ? "party" : "everyday" }), seed: run, include };
      const first = recommendLooks(input);
      const second = fillLooks(first, { ...input, catalog });
      assert.deepEqual(second.looks.map((l) => l.templateId), first.looks.map((l) => l.templateId));
      for (const [i, look] of second.looks.entries()) {
        const place = (l: Look) => l.steps.findIndex((s) => s.polish?.id === include.id);
        assert.equal(place(look), place(first.looks[i]), `run ${run}, ${look.name}`);
        checked++;
      }
    }
    assert.ok(checked > 300, "setup");
  });

  it("are none for a coat, which is in no look", () => {
    const coat = polish("#FFFFFF", { productCategory: "top_coat" });
    assert.deepEqual(recommendLooks({ polishes: withBlack, vibe: vibe(), seed: 1, include: coat }).looks, []);
  });
});
