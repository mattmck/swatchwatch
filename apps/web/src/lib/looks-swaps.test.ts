import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Polish } from "swatchwatch-shared";
import type { Look, LookStep } from "./looks";
import { applyLookSwaps, formatLookSwaps, parseLookSwaps, wearEntries, withLookSwap } from "./looks-swaps";
import { buildLooksPageQuery, DEFAULT_LOOKS_STATE, lookShareUrl, parseLooksPlace, trendShareUrl } from "./looks-url";

const polish = (id: string, status?: Polish["status"]) =>
  ({ id, brand: "Brand", name: `Shade ${id}`, vendorHex: "#C2185B", status }) as Polish;
const mine = polish("1", "owned");
const other = polish("2", "owned");
const toBuy = polish("3");

function step(label: string, own: Polish | null, alternatives: Polish[] = []): LookStep {
  const source = !own ? "template" : own.status === "owned" ? "owned" : "catalog";
  return { role: label === "Base" ? "base" : "accent", label, targetHex: "#C2185B", hex: "#C2185B", polish: own, source, distance: null, alternatives };
}
const look = (...steps: LookStep[]): Look => ({
  templateId: "berry-gradient",
  name: "Berry Gradient",
  description: "",
  difficulty: "easy",
  minutes: 30,
  steps,
  ownedSteps: steps.filter((s) => s.source === "owned").length,
  missingSteps: steps.filter((s) => s.source !== "owned").length,
});
const owned = new Map([mine, other].map((p) => [p.id, p]));
const swapTo2 = [{ templateId: "berry-gradient", step: "accent-nail", polishId: "2" }];

describe("looks swaps", () => {
  it("are kept in the URL, and anything malformed there is ignored", () => {
    assert.equal(formatLookSwaps(swapTo2), "berry-gradient.accent-nail.2");
    const params = new URLSearchParams({ swap: "berry-gradient.accent-nail.2_x_a.b.0_<b>.c.1" });
    assert.deepEqual(parseLookSwaps(params), swapTo2);
    assert.deepEqual(parseLookSwaps(new URLSearchParams()), []);
  });

  it("go on again when catalog rows change the look they were made in", () => {
    const before = look(step("Base", mine), step("Accent nail", null, [other]));
    const after = look(step("Base", mine), step("Accent nail", toBuy, [other]));
    for (const recommended of [before, after]) {
      const [swapped] = applyLookSwaps([recommended], swapTo2, owned);
      assert.equal(swapped.steps[1].polish?.id, "2");
      assert.equal(swapped.ownedSteps, 2);
    }
  });

  it("offer the recommended polish first, also one to buy, and choosing it takes the swap off", () => {
    const recommended = look(step("Base", mine), step("Accent nail", toBuy, [other]));
    const [swapped] = applyLookSwaps([recommended], swapTo2, owned);
    assert.deepEqual(swapped.steps[1].alternatives.map((p) => p.id), ["3"]);
    assert.deepEqual(withLookSwap([], recommended, 1, other), swapTo2);
    assert.deepEqual(withLookSwap(swapTo2, recommended, 1, toBuy), []);
  });

  it("change nothing for a polish the user no longer owns or a step the look does not have", () => {
    const recommended = look(step("Base", mine));
    assert.deepEqual(applyLookSwaps([recommended], swapTo2, owned), [recommended]);
    const gone = [{ templateId: "berry-gradient", step: "base", polishId: "9" }];
    assert.deepEqual(applyLookSwaps([recommended], gone, owned), [recommended]);
  });

  it("log a polish once per role", () => {
    const twice = look(step("Base", mine), step("Tip", other), step("Accent nail", other), step("Fade", toBuy));
    assert.deepEqual(wearEntries(twice), [
      { shadeId: "1", role: "color" },
      { shadeId: "2", role: "accent" },
    ]);
  });
});

describe("the page's own URL", () => {
  it("round-trips swaps and the open saved look", () => {
    const place = { swaps: swapTo2, view: "saved", trendId: null, openLook: "berry-gradient:1,-,2" } as const;
    const query = buildLooksPageQuery({ ...DEFAULT_LOOKS_STATE, seed: 7 }, place);
    assert.deepEqual(parseLooksPlace(new URLSearchParams(query)), place);
    assert.equal(new URLSearchParams(query).get("seed"), "7");
  });

  it("round-trips the open trend set, and shares it without the swaps", () => {
    const place = { swaps: swapTo2, view: "trending", trendId: "first-frost", openLook: null } as const;
    assert.deepEqual(parseLooksPlace(new URLSearchParams(buildLooksPageQuery(DEFAULT_LOOKS_STATE, place))), place);
    assert.equal(parseLooksPlace(new URLSearchParams({ view: "trending", set: "<b>" })).trendId, null);
    assert.equal(parseLooksPlace(new URLSearchParams({ view: "other" })).view, "vibe");
    const link = trendShareUrl("https://app.example", "/polishes/looks/", "first-frost");
    assert.equal(link, "https://app.example/polishes/looks/?view=trending&set=first-frost");
  });

  it("ignores a look key that is not one, or outside the Saved tab", () => {
    assert.equal(parseLooksPlace(new URLSearchParams({ view: "saved", look: "<script>" })).openLook, null);
    assert.equal(parseLooksPlace(new URLSearchParams({ look: "berry-gradient:1" })).openLook, null);
  });

  it("keeps the user's own polishes out of a copied link", () => {
    assert.equal(lookShareUrl("https://app.example", "/polishes/looks", DEFAULT_LOOKS_STATE), "https://app.example/polishes/looks");
  });
});
