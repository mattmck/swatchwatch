import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { SavedLook } from "../types/looks";
import type { Polish } from "../types/polish";
import { shoppingItemsForLook } from "./detail";
import { DEFAULT_VIBE, type Look } from "./recommend";
import {
  addSavedLook,
  failedRename,
  namesToSend,
  openSavedLook,
  parseSkinTone,
  savedLookFacts,
  savedLookOrder,
  templateNameOf,
  toSavedLook,
  unknownShadeIds,
} from "./saved-look";

const row = (id: string, name: string, status?: Polish["status"]) =>
  ({ id, brand: "Essie", name, vendorHex: "#8B1E3F", finishes: ["creme"], status }) as Polish;

const saved: SavedLook = {
  id: "berry-gradient:1,2,3",
  templateId: "berry-gradient",
  name: "Berry Gradient",
  savedAt: "2026-12-01T00:00:00.000Z",
  vibe: { occasion: "date", mood: "bold", finish: null, ownedOnly: false },
  steps: [
    { role: "base", label: "Base", hex: "#8B1E3F", source: "owned", shadeId: "1", brand: "Essie", name: "Sold Since" },
    { role: "accent", label: "Gradient", hex: "#C2185B", source: "catalog", shadeId: "2", brand: "Essie", name: "Bought Since" },
    { role: "accent", label: "Accent nail", hex: "#F06292", source: "catalog", shadeId: "3", brand: "Essie", name: "Gone" },
  ],
};

describe("savedLookFacts", () => {
  const trend: SavedLook = {
    ...saved,
    templateId: "new-year-french",
    name: "New Year's Eve: French tips",
    steps: saved.steps.map((step, i) => ({ ...step, label: ["Base", "Tip", "Accent nail"][i] })),
  };

  it("says where a look is from, also under a name of its owner's", () => {
    assert.equal(savedLookFacts(saved).from, "Date · Bold");
    assert.equal(savedLookFacts({ ...saved, name: "Court date" }).from, "Berry Gradient · Date · Bold");
    assert.equal(savedLookFacts(trend).from, "Trending now");
    assert.equal(savedLookFacts({ ...trend, name: "Party" }).from, "New Year's Eve: French tips");
    assert.equal(savedLookFacts({ ...saved, templateId: "retired" }).from, "Date · Bold");
    assert.equal(templateNameOf({ ...trend, name: "Party" }), "New Year's Eve: French tips");
  });

  it("says when it was saved and worn, in the words of the locale", () => {
    const facts = (count: number, locale: string) => savedLookFacts({ ...saved, savedAt: "2026-12-01T12:00:00.000Z", worn: { count, lastOn: "2026-12-24" } }, locale);
    assert.equal(facts(1, "en-US").saved, "Saved Dec 1, 2026");
    assert.equal(facts(1, "en-US").worn, "Worn once, on Dec 24, 2026");
    assert.equal(facts(2, "en-US").worn, "Worn twice, last on Dec 24, 2026");
    assert.equal(facts(3, "en-GB").worn, "Worn 3 times, last on 24 Dec 2026");
    assert.equal(savedLookFacts(saved).worn, null);
    const own = new Date(saved.savedAt).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
    assert.equal(savedLookFacts(saved).saved, `Saved ${own}`, "the device's own without one");
  });
});

describe("openSavedLook", () => {
  const polishes = new Map([row("1", "Sold Since"), row("2", "Bought Since", "owned")].map((p) => [p.id, p]));
  const opened = openSavedLook(saved, polishes);

  it("goes by what the user owns today, not when the look was saved", () => {
    assert.deepEqual(opened.steps.map((s) => s.source), ["catalog", "owned", "template"]);
    assert.equal(opened.ownedSteps, 1);
    assert.deepEqual(shoppingItemsForLook(opened).map((i) => i.label), ["Base", "Accent nail"]);
  });

  it("keeps the name of a polish that is not in the catalog anymore, in the order too", () => {
    assert.deepEqual(opened.steps[2].savedAs, { brand: "Essie", name: "Gone" });
    assert.ok(savedLookOrder(opened).some((s) => s.title === "Accent nail" && s.text.includes("Gone")));
  });

  it("takes time and colors from the template, and does without one that is retired", () => {
    assert.equal(opened.minutes, 30);
    assert.equal(opened.steps[2].targetHex, "#F06292");
    const retired = openSavedLook({ ...saved, templateId: "retired" }, polishes);
    assert.equal(retired.steps[0].targetHex, "#8B1E3F");
  });

  it("keeps the description, time and labels of a look from a computed trend set", () => {
    const steps = saved.steps.map((step, i) => ({ ...step, label: ["Base", "Tip", "Accent nail"][i] }));
    const computed = openSavedLook({ ...saved, templateId: "arriving-now-0123abcd-french", name: "Arriving now: French tips", steps }, polishes);
    assert.equal(computed.description, "Dark red nails with pink tips and one light pink accent nail.");
    assert.equal(computed.difficulty, "medium");
    assert.equal(computed.minutes, 30);
    assert.deepEqual(computed.steps.map((s) => s.targetHex), saved.steps.map((s) => s.hex), "the colors that were saved");
  });

  it("asks only for polishes it does not have", () => {
    assert.deepEqual(unknownShadeIds(saved, polishes), ["3"]);
  });
});

const nude = { id: "12", brand: "Brand", name: "Nude", vendorHex: "#E8D5C4", status: "owned" } as Polish;

const look: Look = {
  templateId: "office-neutral",
  name: "Office Neutral",
  description: "",
  difficulty: "easy",
  minutes: 15,
  ownedSteps: 1,
  missingSteps: 1,
  steps: [
    { role: "base", label: "Base", targetHex: "#D8BFAA", hex: "#E8D5C4", polish: nude, source: "owned", distance: 0.05, alternatives: [] },
    { role: "accent", label: "Accent nail", targetHex: "#A8846A", hex: "#A8846A", polish: null, source: "template", distance: null, alternatives: [] },
  ],
};

describe("toSavedLook", () => {
  it("keeps only what is needed to show and re-wear the look", () => {
    const saved = toSavedLook(look, DEFAULT_VIBE, new Date("2026-10-18T10:00:00Z"));
    assert.equal(saved.id, "office-neutral:12,-");
    assert.equal(saved.savedAt, "2026-10-18T10:00:00.000Z");
    assert.deepEqual(saved.steps, [
      { role: "base", label: "Base", hex: "#E8D5C4", source: "owned", shadeId: "12", brand: "Brand", name: "Nude" },
      { role: "accent", label: "Accent nail", hex: "#A8846A", source: "template" },
    ]);
  });
});

describe("the list of saved looks", () => {
  const one = toSavedLook(look, DEFAULT_VIBE, new Date(1));

  it("adds newest first and dedupes by key", () => {
    const again = { ...one, savedAt: new Date(2).toISOString() };
    assert.deepEqual(addSavedLook([{ ...one, id: "x" }, one], again).map((l) => [l.id, l.savedAt]), [[one.id, again.savedAt], ["x", one.savedAt]]);
  });

  it("never drops a look by itself: only the API knows whether the account is full (#992)", () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ ...one, id: `x${i}` }));
    assert.equal(addSavedLook(many, one).length, 201);
  });
});

describe("a name waiting on this device", () => {
  it("is worth sending until the account has it, or no longer has the look", () => {
    const waiting = [{ id: "a", name: "Court date" }, { id: "b", name: "Gala" }, { id: "gone", name: "Prom" }];
    assert.deepEqual(namesToSend(waiting, [{ id: "a", name: "Office Neutral" }, { id: "b", name: "Gala" }]), [waiting[0]]);
    assert.deepEqual(namesToSend(waiting, []), []);
  });

  it("stays after a rename that failed, unless the API refused the name or has no such look", () => {
    for (const status of [400, 404]) assert.equal(failedRename({ status }), "refused", String(status));
    for (const error of [new TypeError("Failed to fetch"), { status: 0 }, { status: 500 }, { status: 401 }, { status: 429 }, undefined]) {
      assert.equal(failedRename(error), "waiting");
    }
  });
});

describe("parseSkinTone", () => {
  it("accepts a stored choice, fills a missing axis, and treats junk as none", () => {
    assert.deepEqual(parseSkinTone({ undertone: "warm", depth: "tan" }), { undertone: "warm", depth: "tan" });
    assert.deepEqual(parseSkinTone({ depth: "deep" }), { undertone: "neutral", depth: "deep" });
    assert.equal(parseSkinTone(null), null);
    assert.equal(parseSkinTone("warm"), null);
    assert.equal(parseSkinTone({ undertone: "x", depth: "y" }), null);
  });
});
