import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Polish, SavedLook } from "swatchwatch-shared";
import { shoppingItemsForLook } from "./looks-detail";
import { openSavedLook, savedLookFacts, savedLookOrder, templateNameOf, unknownShadeIds } from "./saved-look-view";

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

  it("says when it was saved and worn", () => {
    const day = (iso: string, timeZone?: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium", timeZone });
    assert.equal(savedLookFacts(saved).saved, `Saved ${day(saved.savedAt)}`);
    assert.equal(savedLookFacts(saved).worn, null);
    const worn = (count: number) => savedLookFacts({ ...saved, worn: { count, lastOn: "2026-12-24" } }).worn;
    const lastDay = day("2026-12-24T00:00:00Z", "UTC");
    assert.equal(worn(1), `Worn once, on ${lastDay}`);
    assert.equal(worn(2), `Worn twice, last on ${lastDay}`);
    assert.equal(worn(3), `Worn 3 times, last on ${lastDay}`);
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
