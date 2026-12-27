import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { HeicConversionError } from "./heic-convert";
import type { DownscaledImage } from "./image-downscale";
import { MATCH_PHOTO_ACCEPT, prepareMatchPhoto, type MatchPhotoDeps } from "./match-photo";

const small: DownscaledImage = { dataUrl: "data:image/jpeg;base64,AA", width: 1, height: 1 };
const converted: DownscaledImage = { ...small, width: 2 };
const file = (name: string, type: string) => new File(["photo"], name, { type });
const unreadable = async () => {
  throw new Error("cannot decode");
};
const deps = (heic: boolean, over: Partial<MatchPhotoDeps> = {}): MatchPhotoDeps => ({
  isHeicFile: async () => heic,
  downscale: async () => small,
  convertHeic: async () => converted,
  ...over,
});

describe("prepareMatchPhoto", () => {
  it("uses the browser's own decoder first, for HEIC too (Safari)", async () => {
    assert.equal(await prepareMatchPhoto(file("a.jpg", "image/jpeg"), deps(false)), small);
    assert.equal(await prepareMatchPhoto(file("a.heic", "image/heic"), deps(true)), small);
  });

  it("converts a HEIC photo the browser cannot read, also without a type", async () => {
    for (const type of ["image/heic", ""]) {
      assert.equal(await prepareMatchPhoto(file("a.heic", type), deps(true, { downscale: unreadable })), converted);
    }
  });

  it("refuses with a clear message what nothing can read", async () => {
    await assert.rejects(prepareMatchPhoto(file("a.jpg", "image/jpeg"), deps(false, { downscale: unreadable })), /couldn’t be read/);
    await assert.rejects(prepareMatchPhoto(file("a.pdf", "application/pdf"), deps(false)), /choose a photo/i);
    const broken = async () => {
      throw new HeicConversionError();
    };
    await assert.rejects(
      prepareMatchPhoto(file("a.heic", "image/heic"), deps(true, { downscale: unreadable, convertHeic: broken })),
      /HEIC photo.*JPEG/
    );
  });

  it("lets pickers offer HEIC by its extension", () => {
    assert.match(MATCH_PHOTO_ACCEPT, /image\/\*.*\.heic/);
  });
});
