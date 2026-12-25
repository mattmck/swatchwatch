const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");

const {
  CAPTURE_MAX_FRAME_BODY_BYTES,
  declaredBodyTooLarge,
  jsonTooLarge,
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

  it("refuses a declared body over the limit and lets an undeclared one through", () => {
    const request = (length) => ({ headers: { get: () => length } });
    assert.equal(declaredBodyTooLarge(request(String(CAPTURE_MAX_FRAME_BODY_BYTES + 1)), CAPTURE_MAX_FRAME_BODY_BYTES), true);
    assert.equal(declaredBodyTooLarge(request("100"), CAPTURE_MAX_FRAME_BODY_BYTES), false);
    assert.equal(declaredBodyTooLarge(request(null), CAPTURE_MAX_FRAME_BODY_BYTES), false);
    assert.equal(declaredBodyTooLarge({}, CAPTURE_MAX_FRAME_BODY_BYTES), false);
  });
});
