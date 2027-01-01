import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PolishImageMatchResponse } from "swatchwatch-shared";
import {
  clearPhotoMatchSession,
  forgetPhotoMatchResponses,
  getPhotoMatchSession,
  rememberPhotoMatchResponse,
  startPhotoMatchSession,
} from "./photo-match-session";

const photo = { dataUrl: "data:image/png;base64,AA", width: 4, height: 4 };
const crop = { ...photo, width: 2 };
const area = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
const response: PolishImageMatchResponse = {
  extractedColors: [], matches: [], colorMatches: [], candidateCount: 0, scope: "owned",
};

describe("photo-match-session", () => {
  it("keeps the photo and its area when the answers are forgotten", () => {
    startPhotoMatchSession(crop, photo, area);
    rememberPhotoMatchResponse(crop, "owned", response);
    forgetPhotoMatchResponses();
    const session = getPhotoMatchSession();
    assert.equal(session?.responses.size, 0);
    assert.equal(session?.image, crop);
    assert.equal(session?.fullImage, photo);
    assert.deepEqual(session?.region, area);
  });

  it("keeps nothing once cleared (sign-out)", () => {
    startPhotoMatchSession(photo);
    clearPhotoMatchSession();
    assert.equal(getPhotoMatchSession(), null);
    assert.doesNotThrow(forgetPhotoMatchResponses);
  });
});
