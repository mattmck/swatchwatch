import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Polish } from "swatchwatch-shared";
import { generateHarmonyPalette } from "swatchwatch-shared";
import {
  buildPickManicure,
  suggestPairings,
} from "./pick-for-me";

function polish(id: string, extra: Partial<Polish> = {}): Polish {
  return {
    id,
    shadeId: id,
    userId: "1",
    brand: "B",
    name: `P${id}`,
    color: "x",
    vendorHex: "#FF0000",
    status: "owned",
    createdAt: "",
    updatedAt: "",
    ...extra,
  } as Polish;
}

describe("Pair it", () => {
  const pick = polish("pick", { vendorHex: "#1F4E9C" });
  const complement = polish("complement", { vendorHex: generateHarmonyPalette("#1F4E9C", "complementary")[1] });
  const topper = polish("topper", { productCategory: "topper", vendorHex: "#EEEEEE", finishes: ["topper"] });

  it("suggests owned pairings with the shared rule", () => {
    const pairs = suggestPairings(pick, [pick, complement, topper]);
    assert.deepEqual(
      pairs.map((p) => [p.polish.id, p.role]),
      [
        ["complement", "accent"],
        ["topper", "topper"],
      ],
    );
  });

  it("logs the pick as main color plus only the selected pairings", () => {
    const pairs = suggestPairings(pick, [pick, complement, topper]);
    assert.deepEqual(buildPickManicure(pick, pairs, new Set(["topper"]), "2026-10-18"), {
      wornOn: "2026-10-18",
      polishes: [
        { shadeId: "pick", role: "color" },
        { shadeId: "topper", role: "topper" },
      ],
    });
    assert.deepEqual(buildPickManicure(pick, pairs, new Set(), "2026-10-18").polishes, [{ shadeId: "pick", role: "color" }]);
  });
});
