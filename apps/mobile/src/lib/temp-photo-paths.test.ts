import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isTempPhoto } from "./temp-photo-paths";

describe("isTempPhoto", () => {
  const IOS = "file:///var/mobile/Containers/Data/Application/A1/Library/Caches/";
  const ANDROID = "file:///data/user/0/com.swatchwatch/cache/";

  it("is true for what the camera, the picker and the re-encoder leave in the cache", () => {
    assert.equal(isTempPhoto(`${IOS}ImagePicker/1.jpg`, IOS), true);
    assert.equal(isTempPhoto(`${IOS}ImageManipulator/2.jpg`, IOS.slice(0, -1)), true);
    assert.equal(isTempPhoto(IOS.replace("/var", "/private/var") + "Camera/3.jpg", IOS), true);
    assert.equal(isTempPhoto("file:///data/data/com.swatchwatch/cache/ImagePicker/4.jpg", ANDROID), true);
  });

  it("is false for anything else, the user's own photos above all", () => {
    for (const uri of [
      "ph://ABC/L0/001",
      "content://media/external/images/1",
      "file:///storage/emulated/0/DCIM/Camera/1.jpg",
      "file:///var/mobile/Media/DCIM/100APPLE/IMG_1.JPG",
      `${IOS}collection-export/list.csv`,
      `${IOS}ImagePicker/`,
      `${IOS}ImagePicker/../../Documents/x.jpg`,
      "data:image/jpeg;base64,AAAA",
      "",
    ]) {
      assert.equal(isTempPhoto(uri, IOS), false, uri);
      assert.equal(isTempPhoto(uri, ANDROID), false, uri);
    }
    assert.equal(isTempPhoto("file:///ImagePicker/1.jpg", ""), false);
  });
});
