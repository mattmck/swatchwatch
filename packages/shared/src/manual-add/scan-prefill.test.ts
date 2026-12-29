import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseScanPrefill, scanPrefillParams, type ScanPrefillParam } from "./scan-prefill";

const parse = (params: Partial<Record<ScanPrefillParam, string>>) => parseScanPrefill((param) => params[param] ?? null);

describe("scan prefill", () => {
  it("carries only what is known", () => {
    assert.deepEqual(scanPrefillParams({ gtin: "036000291452", format: "upc_a", brand: " Essie ", name: " ", captureId: null }), {
      barcode: "036000291452",
      barcodeFormat: "upc_a",
      brand: "Essie",
    });
    assert.deepEqual(scanPrefillParams({ format: "upc_a", name: "Ballet Slippers" }), { name: "Ballet Slippers" }, "a format without a barcode says nothing");
  });

  it("reads back what it wrote", () => {
    const captureId = "3f2b8c1e-6f1a-4c55-9a7e-0b1c2d3e4f50";
    assert.deepEqual(parse(scanPrefillParams({ gtin: "036000291452", format: "upc_a", brand: "Essie", name: "Bordeaux", captureId })), {
      barcode: "036000291452",
      barcodeFormat: "upc_a",
      brand: "Essie",
      name: "Bordeaux",
      captureId,
    });
  });

  it("carries where the bottle goes, or that it goes nowhere, only when that is settled (#1117)", () => {
    assert.deepEqual([scanPrefillParams({ placeId: "31" }), scanPrefillParams({ placeId: null }), scanPrefillParams({})], [{ place: "31" }, { place: "none" }, {}]);
    assert.deepEqual([parse({ place: "31" }), parse({ place: "none" }), parse({ place: "Bin 3" })], [{ place: "31" }, { place: "none" }, {}]);
  });

  it("drops what is malformed", () => {
    assert.deepEqual(parse({ barcode: "<script>", barcodeFormat: "ean_13", brand: "  ", capture: "nope" }), {});
    assert.deepEqual(parse({ barcode: "12345678", barcodeFormat: "ean-13!" }), { barcode: "12345678" });
    assert.equal(parse({ brand: "x".repeat(300) }).brand?.length, 200);
  });
});
