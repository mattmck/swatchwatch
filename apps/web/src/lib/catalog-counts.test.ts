import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { catalogCountsLine } from "./catalog-counts";

describe("catalogCountsLine", () => {
  it("rounds down, never up", () => {
    assert.equal(catalogCountsLine({ brands: 89, shades: 7999 }), "80+ brands and 7,500+ polishes so far");
    assert.equal(catalogCountsLine({ brands: 129, shades: 14487 }), "120+ brands and 14,000+ polishes so far");
  });

  it("says nothing below the floor or for an answer without numbers", () => {
    assert.equal(catalogCountsLine({ brands: 24, shades: 5000 }), null);
    assert.equal(catalogCountsLine({ brands: 40, shades: 999 }), null);
    assert.equal(catalogCountsLine({} as never), null);
    assert.equal(catalogCountsLine({ brands: 25, shades: 1000 }), "25+ brands and 1,000+ polishes so far");
  });
});
