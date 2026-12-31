const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { hexToOklab, oklabDistance } = require("swatchwatch-shared");

const { isBackdropSource, measurePolishBackdrop, POLISH_BACKDROP_VERSION, sourceOfPhoto } = require("../dist/lib/polish-backdrop");
const { snapDetectionToImage } = require("../dist/lib/hex-snap");

const SMEAR = "#603E71";
const W = 330;
const H = 410;
const rect = (left, width, top, height, background) => ({
  input: { create: { width, height, channels: 3, background } }, left, top,
});
/** A pale bottle in the middle of `background`, as OPI photographs them. */
const photo = (background, extra = []) =>
  sharp({ create: { width: W, height: H, channels: 3, background } })
    .composite([rect(110, 110, 60, 300, "#C9B6E4"), ...extra])
    .png()
    .toBuffer();
const near = (a, b, max = 0.02) => assert.ok(oklabDistance(hexToOklab(a), hexToOklab(b)) < max, `${a} is not ${b}`);
const read = { hex: "#C9B6E4", confidence: 0.9, method: "vision-direct", model: "m", promptVersion: "p", finishes: ["creme"] };

describe("lib/polish-backdrop", () => {
  it("measures the smear, not the bottle or a reflection", async () => {
    near(await measurePolishBackdrop(await photo(SMEAR)), SMEAR);
    near(await measurePolishBackdrop(await photo(SMEAR, [rect(5, 8, 40, 60, "#FFFFFF")])), SMEAR);
  });

  it("averages the light of a shimmer", async () => {
    const pixels = Buffer.alloc(W * H * 3);
    for (let i = 0; i < W * H; i += 1) {
      const bright = Math.floor(i / W / 4) % 3 === 0;
      pixels.set(bright ? [220, 170, 90] : [90, 40, 10], i * 3);
    }
    const shimmer = await sharp(pixels, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
    const [L] = [hexToOklab(await measurePolishBackdrop(shimmer)).L];
    assert.ok(L > hexToOklab("#5A280A").L + 0.05 && L < hexToOklab("#DCAA5A").L - 0.05, String(L));
  });

  it("leaves a studio photo and a photo with two different sides alone, and keeps an off-white polish", async () => {
    assert.equal(await measurePolishBackdrop(await photo("#FFFFFF")), null);
    assert.equal(await measurePolishBackdrop(await photo(SMEAR, [rect(220, 110, 0, H, "#F4E9A0")])), null);
    near(await measurePolishBackdrop(await photo("#EEE9ED")), "#EEE9ED");
  });

  it("knows the store by name and by photo path", () => {
    const url = "https://x.blob.core.windows.net/source-images/opisitemap/-products-lush-hour.jpg";
    const before = process.env.SOURCE_IMAGE_CONTAINER;
    try {
      delete process.env.SOURCE_IMAGE_CONTAINER;
      assert.equal(sourceOfPhoto(url), "opisitemap");
      assert.equal(sourceOfPhoto(null), null);
      assert.equal(sourceOfPhoto("https://x.blob.core.windows.net/user-media/opisitemap/a.jpg"), null);
      // The upload lower-cases the setting, so the URL never has its capitals.
      process.env.SOURCE_IMAGE_CONTAINER = " Photos ";
      assert.equal(sourceOfPhoto(url.replace("source-images", "photos")), "opisitemap");
    } finally {
      if (before === undefined) delete process.env.SOURCE_IMAGE_CONTAINER;
      else process.env.SOURCE_IMAGE_CONTAINER = before;
    }
    assert.equal(isBackdropSource("OpiSitemap"), true);
    assert.equal(isBackdropSource("EssieSitemap"), false);
    assert.equal(isBackdropSource(undefined), false);
  });
});

describe("lib/hex-snap — a store with a smear of the polish", () => {
  const load = async () => photo(SMEAR);

  it("replaces the model's color with snapping off, and says where it came from", async () => {
    const { detection, skipped } = await snapDetectionToImage(read, load, { enabled: false, source: "OpiSitemap" });
    near(detection.hex, SMEAR);
    assert.equal(skipped, null);
    assert.deepEqual(
      { ...detection, hex: null },
      { ...read, hex: null, confidence: null, promptVersion: POLISH_BACKDROP_VERSION }
    );
  });

  it("keeps the model's color for another store, another layout or a missing photo", async () => {
    const keep = async (loadImage, source) =>
      assert.equal((await snapDetectionToImage(read, loadImage, { enabled: false, source })).detection, read);
    await keep(load, "EssieSitemap");
    await keep(() => photo("#FFFFFF"), "OpiSitemap");
    await keep(async () => Buffer.from("no picture"), "OpiSitemap");
    await keep(async () => { throw new Error("gone"); }, "OpiSitemap");
  });
});
