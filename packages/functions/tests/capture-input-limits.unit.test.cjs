const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");

const {
  CAPTURE_MAX_TEXT_FIELD_CHARS,
  CaptureBodyTooLargeError,
  clipExtractedText,
  hasLongTextField,
  jsonTooLarge,
  readCaptureJson,
  reencodeCapturePhoto,
} = require("../dist/lib/capture-image");

const square = (edge) =>
  sharp({ create: { width: edge, height: edge, channels: 3, background: { r: 200, g: 30, b: 60 } } });

describe("lib/capture-image (#672)", () => {
  it("re-encodes a photo without its EXIF", async () => {
    const photo = await square(8).jpeg().withExif({ IFD0: { Copyright: "unit-secret" } }).toBuffer();
    const clean = await reencodeCapturePhoto(photo);
    assert.equal((await sharp(clean).metadata()).exif, undefined);
    assert.ok(!clean.includes("unit-secret"));
  });

  it("refuses bytes it cannot decode instead of passing them on", async () => {
    assert.equal(await reencodeCapturePhoto(Buffer.from("not a photo, with a GPS position inside")), null);
  });

  it("takes every raster format the upload allows, with the bytes re-encoding alone gives (#867)", async () => {
    for (const format of ["jpeg", "png", "webp", "gif", "avif"]) {
      const photo = await square(16).toFormat(format).toBuffer();
      const expected = await sharp(photo, { failOn: "none" }).rotate().toBuffer();
      assert.ok((await reencodeCapturePhoto(photo))?.equals(expected), format);
    }
  });

  it("refuses a file that is not a photo, whatever its first bytes claim (#867)", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>`;
    const tiff = await square(4).tiff().toBuffer();
    for (const file of [svg, `  ${svg}`, `<!--ftyp-->${svg}`, `GIF8${svg}`, tiff, ""]) {
      assert.equal(await reencodeCapturePhoto(Buffer.from(file)), null, String(file).slice(0, 20));
    }
  });

  it("decodes photos sent together, each its own (#867)", async () => {
    const photos = await Promise.all([3, 4, 5, 6, 7].map((edge) => square(edge).png().toBuffer()));
    const widths = await Promise.all(
      photos.map(async (photo) => (await sharp(await reencodeCapturePhoto(photo)).metadata()).width)
    );
    assert.deepEqual(widths, [3, 4, 5, 6, 7]);
  });

  it("refuses a photo over the pixel cap", async () => {
    const photo = await square(20).png().toBuffer();
    assert.equal(await reencodeCapturePhoto(photo, 100), null);
    assert.ok(await reencodeCapturePhoto(photo, 400));
  });

  it("measures objects and answers as JSON", () => {
    assert.equal(jsonTooLarge(undefined, 1), false);
    assert.equal(jsonTooLarge("abc", 5), false);
    assert.equal(jsonTooLarge("abcd", 5), true);
    assert.equal(jsonTooLarge({ note: "x".repeat(100) }, 50), true);
  });

  it("finds a long brand, name, finish or barcode wherever evidence is read from (#861)", () => {
    const most = "x".repeat(CAPTURE_MAX_TEXT_FIELD_CHARS);
    const places = [
      (fields) => fields,
      (fields) => ({ extracted: fields }),
      (fields) => ({ answers: fields }),
      (fields) => ({ answers: { brand_shade: fields } }),
    ];
    for (const place of places) {
      for (const key of ["gtin", "upc", "ean", "gtinFormat", "barcodeFormat", "brand", "shadeName", "name", "finish"]) {
        assert.equal(hasLongTextField(place({ [key]: most })), false, key);
        assert.equal(hasLongTextField(place({ [key]: `${most}x` })), true, key);
      }
    }
    // Not searched, so not limited here.
    assert.equal(hasLongTextField({ fileName: `${most}x`, brand: 7, extracted: null, answers: [`${most}x`] }), false);
    for (const value of [undefined, null, "text", 3, []]) assert.equal(hasLongTextField(value), false);
  });

  it("cuts what was read off a photo to the same limit, and nothing shorter", () => {
    const read = { brand: "OPI", shadeName: "Big Apple Red", sizeMl: 15, shadeNameComplete: false };
    assert.deepEqual(clipExtractedText(read), read);
    const cut = clipExtractedText({ shadeName: "\u{1F485}".repeat(CAPTURE_MAX_TEXT_FIELD_CHARS + 5) }).shadeName;
    assert.equal(cut, "\u{1F485}".repeat(CAPTURE_MAX_TEXT_FIELD_CHARS), "no half characters");
  });

  /** A real streamed request; `pulled` counts the chunks the reader took. */
  const streamed = (chunks, headers = {}) => {
    const seen = { pulled: 0 };
    const body = new ReadableStream(
      {
        pull(controller) {
          if (seen.pulled === chunks.length) return controller.close();
          controller.enqueue(Buffer.from(chunks[seen.pulled]));
          seen.pulled += 1;
        },
      },
      { highWaterMark: 0 }
    );
    return { seen, request: new Request("http://localhost/api/capture/start", { method: "POST", headers, body, duplex: "half" }) };
  };

  it("refuses a body declared over the limit without reading it (#759)", async () => {
    const { request, seen } = streamed(["{}"], { "content-length": "101" });
    await assert.rejects(readCaptureJson(request, 100), CaptureBodyTooLargeError);
    assert.equal(seen.pulled, 0);
  });

  it("stops reading at the limit when the length is missing or false (#759)", async () => {
    for (const headers of [{}, { "content-length": "2" }]) {
      const { request, seen } = streamed(Array.from({ length: 50 }, () => "x".repeat(40)), headers);
      await assert.rejects(readCaptureJson(request, 100), CaptureBodyTooLargeError);
      assert.ok(seen.pulled <= 4, `read ${seen.pulled} chunks of 50`);
    }
  });

  it("parses a body within the limit as request.json() would, split characters and BOM included", async () => {
    const bytes = Buffer.from("\uFEFF" + JSON.stringify({ note: "caf\u00e9" }));
    const cut = bytes.length - 3;
    const { request } = streamed([bytes.subarray(0, cut), bytes.subarray(cut)]);
    assert.deepEqual(await readCaptureJson(request, bytes.length), { note: "caf\u00e9" });
    await assert.rejects(readCaptureJson(streamed(["{no"]).request, 100), SyntaxError);
    await assert.rejects(readCaptureJson(new Request("http://localhost/", { method: "POST" }), 100), SyntaxError);
  });
});
