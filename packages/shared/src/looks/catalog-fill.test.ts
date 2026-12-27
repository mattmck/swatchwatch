import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { classifyHexColorFamily } from "../color/color-family";
import { LOOK_FILL_PAGE_SIZE, lookFillQueries } from "./catalog-fill";
import { describeHexColor, wantedShade } from "./color-words";
import { DEFAULT_VIBE, LOOK_TEMPLATES, recommendLooks, type Look, type LookStep } from "./recommend";
import type { Polish } from "../types/polish";

const polish = (extra: Partial<Polish>) => ({ id: "1", brand: "Brand", name: "Shade", status: "owned", ...extra }) as Polish;

function step(role: LookStep["role"], targetHex: string, own: Polish | null = null): LookStep {
  const source = own ? "owned" : "template";
  return { role, label: role, targetHex, hex: targetHex, polish: own, source, distance: null, alternatives: [] };
}
const look = (...steps: LookStep[]): Pick<Look, "steps"> => ({ steps });

describe("lookFillQueries", () => {
  it("asks the API for the color polishes of each family nearest its gaps, never for an unranked page", () => {
    const queries = lookFillQueries([look(step("base", "#C2185B"), step("accent", "#F06292"), step("accent", "#1F3A93"))]);
    assert.deepEqual(queries.map((q) => q.filters), [
      { families: ["pink"], categories: ["color"], nearHex: ["#C2185B", "#F06292"], pageSize: LOOK_FILL_PAGE_SIZE },
      { families: ["blue"], categories: ["color"], nearHex: ["#1F3A93"], pageSize: LOOK_FILL_PAGE_SIZE },
    ]);
  });

  it("asks for toppers by category, nearest the topper colors the looks want", () => {
    const [query, ...rest] = lookFillQueries([look(step("topper", "#E6E6FA")), look(step("topper", "#C9C9FF"), step("topper", "#e6e6fa"))]);
    assert.deepEqual(rest, []);
    assert.deepEqual(query.filters, { categories: ["topper"], nearHex: ["#C9C9FF", "#E6E6FA"], pageSize: LOOK_FILL_PAGE_SIZE });
  });

  it("ranks every query a vibe can produce", () => {
    for (const finish of [null, "flake"] as const) {
      const { looks } = recommendLooks({ polishes: [], vibe: { ...DEFAULT_VIBE, finish }, seed: 1 });
      const queries = lookFillQueries(looks);
      assert.ok(queries.length > 0);
      for (const { filters } of queries) {
        assert.ok(filters.nearHex!.length > 0);
        assert.equal(filters.categories!.length, 1);
      }
      assert.equal(new Set(queries.map((q) => q.key)).size, queries.length);
    }
  });

  it("asks for nothing for a measured owned polish, but looks for a measured one beside a guess", () => {
    const measured = step("base", "#C2185B", polish({ vendorHex: "#C2185B" }));
    const guessed = step("base", "#C2185B", polish({ nameHex: "#C2185B" }));
    assert.deepEqual(lookFillQueries([look(measured)]), []);
    assert.equal(lookFillQueries([look(guessed)]).length, 1);
    assert.equal(lookFillQueries([look(measured)], { includeOwned: true }).length, 1);
  });
});

describe("describeHexColor", () => {
  it("names every color a look can ask for in words, and says topper for a topper", () => {
    for (const { hex, role } of LOOK_TEMPLATES.flatMap((t) => t.steps)) {
      assert.ok(classifyHexColorFamily(hex));
      assert.match(wantedShade({ role, targetHex: hex }), role === "topper" ? /^[a-z -]+ topper$/ : /^[a-z -]+ shade$/);
    }
  });

  it("follows lightness, and calls a faintly tinted light color by its tint", () => {
    assert.equal(describeHexColor("#F4C2C2"), "pale pink");
    assert.equal(describeHexColor("#1F3A93"), "dark blue");
    assert.equal(describeHexColor("#EBD3D6"), "pale pink");
    assert.equal(describeHexColor("#FFFFFF"), "white");
    assert.equal(describeHexColor("#F5EDE4"), "off-white");
    assert.equal(describeHexColor("nope"), "similar");
  });

  it("calls a deep, saturated red just past the pink line red, and leaves real pinks alone", () => {
    for (const hex of ["#C4113C", "#C72C41", "#C8102E"]) assert.equal(describeHexColor(hex), "red", hex);
    for (const hex of ["#C2185B", "#E0115F", "#D45D6D"]) assert.equal(describeHexColor(hex), "pink", hex);
  });
});
