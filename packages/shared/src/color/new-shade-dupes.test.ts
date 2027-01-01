import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Polish } from "../types/polish";
import { dupesForNewShade } from "./new-shade-dupes";

function owned(overrides: Partial<Polish>): Polish {
  return {
    id: "10",
    shadeId: "10",
    userId: "1",
    brand: "Brand",
    name: "Shade",
    color: "red",
    status: "owned",
    finishes: ["creme"],
    createdAt: "2026-10-01T00:00:00Z",
    updatedAt: "2026-10-01T00:00:00Z",
    ...overrides,
  };
}

describe("dupesForNewShade", () => {
  it("grades the entered hex against owned shades with the shared rule", () => {
    const result = dupesForNewShade({ brand: "New", name: "One", hex: "#B0303A", finishes: ["creme"] }, [
      owned({ id: "10", vendorHex: "#B1313B", name: "Near Twin" }),
      owned({ id: "11", vendorHex: "#2050F0", name: "Blue" }),
      owned({ id: "12", vendorHex: "#B0303A", name: "Wishlisted", status: "wishlist" }),
    ]);
    assert.ok(result);
    assert.equal(result.target.displayHex, "#B0303A");
    assert.deepEqual(result.dupes.map((d) => d.shadeId), ["10"], "only owned, only close");
    assert.equal(result.dupes[0].grade, "high");
    assert.equal(result.highCount, 1);
    assert.equal(result.candidateCount, 2);
  });

  it("never warns about owned toppers or coats for a new color polish (#349)", () => {
    const result = dupesForNewShade({ brand: "New", name: "Snow", hex: "#F4F4F2", finishes: ["creme"] }, [
      owned({ id: "20", vendorHex: "#F4F4F3", name: "Clear Topper", productCategory: "topper", finishes: ["glitter"] }),
      owned({ id: "21", vendorHex: "#F5F4F2", name: "Top Coat", productCategory: "top_coat" }),
      owned({ id: "22", vendorHex: "#F3F4F2", name: "White Creme", productCategory: "color" }),
    ]);
    assert.ok(result);
    assert.deepEqual(result.dupes.map((d) => d.shadeId), ["22"]);
    assert.equal(result.candidateCount, 1);
  });

  it("grades admin-created finishes with the reference finish families", () => {
    const shade = { brand: "New", name: "One", hex: "#B0303A", finishes: ["creme"] };
    const pool = [owned({ id: "10", vendorHex: "#B1313B", name: "Velvet Twin", finishes: ["velvet"] })];

    const builtIn = dupesForNewShade(shade, pool);
    assert.equal(builtIn?.dupes[0].finishCompatibility, "unknown", "no family: not penalized");
    assert.equal(builtIn?.dupes[0].grade, "high");

    const noFamily = dupesForNewShade(shade, pool, { finishTypes: [{ name: "velvet", family: null }] });
    assert.equal(noFamily?.dupes[0].finishCompatibility, "unknown");

    const different = dupesForNewShade(shade, pool, { finishTypes: [{ name: "velvet", family: "matte" }] });
    assert.equal(different?.dupes[0].finishCompatibility, "different");
    assert.equal(different?.dupes[0].grade, "medium");

    const compatible = dupesForNewShade(shade, pool, { finishTypes: [{ name: "velvet", family: "solid" }] });
    assert.equal(compatible?.dupes[0].finishCompatibility, "compatible");
    assert.equal(compatible?.dupes[0].grade, "high");
  });

  it("returns null for an unusable hex and an empty result when nothing is close", () => {
    assert.equal(dupesForNewShade({ brand: "a", name: "b", hex: "nope", finishes: [] }, []), null);
    const result = dupesForNewShade({ brand: "a", name: "b", hex: "#FFFFFF", finishes: [] }, [owned({ vendorHex: "#000000" })]);
    assert.equal(result?.dupeCount, 0);
  });

  const essies = [
    owned({ id: "10", brand: "Essie", name: "Red Hot", vendorHex: "#C1392C", finishes: ["creme"] }),
    owned({ id: "11", brand: "Essie", name: "Mint", vendorHex: "#98FF98", finishes: ["creme"] }),
    owned({ id: "12", brand: "Essie", name: "Wished", vendorHex: "#C0392B", status: "wishlist" }),
  ];

  it("finds owned near-dupes by hex (wishlist rows never count)", () => {
    const result = dupesForNewShade({ brand: "New", name: "Red", hex: "#C0392B", finishes: ["creme"] }, essies);
    assert.ok(result);
    assert.equal(result.dupeCount, 1);
    assert.equal(result.dupes[0].shadeId, "10");
    assert.equal(result.dupes[0].grade, "high");
  });

  it("returns null without a valid hex", () => {
    assert.equal(dupesForNewShade({ brand: "New", name: "Red", hex: "", finishes: [] }, essies), null);
  });

  it("asks about nothing when the polish the add would take is owned, which only the API can say (#1127)", () => {
    const shade = { brand: "Essie Nails", name: "Red Hot", hex: "#C0392B", finishes: [] };
    assert.equal(dupesForNewShade(shade, essies, { held: owned({ id: "10" }) }), null);
    // Not owned, or none (another finish, or two of the name): the new polish is compared like any other.
    for (const held of [owned({ id: "12", status: "wishlist" }), null]) {
      assert.notEqual(dupesForNewShade({ ...shade, brand: "Essie" }, essies, { held }), null);
    }
  });

  it("passes on an owned thermal's other color, to be drawn (#1127)", () => {
    const extraColors = [{ hex: "#101060", role: "warm" as const }];
    const thermal = [owned({ id: "10", vendorHex: "#C1392C", extraColors })];
    const result = dupesForNewShade({ brand: "New", name: "Red", hex: "#C0392B", finishes: ["creme"] }, thermal);
    assert.deepEqual(result?.dupes[0]?.extraColors, extraColors);
  });

  it("reports no dupes when nothing is close", () => {
    const result = dupesForNewShade({ brand: "New", name: "Navy", hex: "#101060", finishes: [] }, essies);
    assert.equal(result?.dupeCount, 0);
  });

  it("takes the hex as it is typed", () => {
    const own = [owned({ id: "10", vendorHex: "#C1392C" })];
    for (const hex of ["#c0392b", "C0392B", " #C0392B "]) {
      assert.equal(dupesForNewShade({ brand: "New", name: "Red", hex, finishes: ["creme"] }, own)?.dupeCount, 1, hex);
    }
  });
});
