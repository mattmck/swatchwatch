import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PolishImportRow } from "swatchwatch-shared";
import { rowSummary, sortedTabRows, stripBom, utf8ByteLength } from "./polish-import";

// What the wizard shares with the web is tested in `packages/shared/src/import/import-review.test.ts`.
function row(rowNumber: number, overrides: Partial<PolishImportRow> = {}): PolishImportRow {
  return {
    rowNumber,
    values: { brand: "Essie", name: `Row ${rowNumber}`, finishes: [] },
    matchState: "ambiguous",
    confidence: 0.8,
    candidates: [],
    action: "pending",
    shadeId: null,
    warnings: [],
    errors: [],
    ...overrides,
  };
}

describe("mobile additions", () => {
  it("counts UTF-8 bytes, not characters", () => {
    assert.equal(utf8ByteLength("abc"), 3);
    assert.equal(utf8ByteLength("é"), 2);
    assert.equal(utf8ByteLength("€"), 3);
    assert.equal(utf8ByteLength("💅"), 4);
  });

  it("strips a byte order mark only at the start", () => {
    assert.equal(stripBom("\ufeffBrand,Name"), "Brand,Name");
    assert.equal(stripBom("Brand\ufeff"), "Brand\ufeff");
  });

  it("sorts a tab's rows by row number", () => {
    const rows = [row(5), row(2), row(9, { matchState: "matched" })];
    assert.deepEqual(sortedTabRows(rows, "ambiguous").map((r) => r.rowNumber), [2, 5]);
  });

  it("summarizes a sheet row", () => {
    assert.equal(rowSummary({ values: { brand: "Essie", name: "Ballet Slippers", finishes: ["creme", "shimmer", "glitter"] } }), "Ballet Slippers · Essie · creme, shimmer");
  });
});
