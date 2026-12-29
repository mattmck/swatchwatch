import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CAPTURE_RATE_LIMITED_CODE,
  captureStartMetadata,
  frameQuality,
  framesReducer,
  hasScanEvidence,
  isFrameCapError,
  MAX_CAPTURE_FRAMES,
  scanIsFull,
  summarizeFrames,
  type CaptureFrameEntry,
} from "./frame-queue";

const frame = (localId: string) => ({ localId, frameType: "label" as const, dataUrl: "data:image/jpeg;base64,AA", quality: {} });
const barcode = { gtin: "036000291452", format: "upc_a", engine: "test" };

describe("framesReducer", () => {
  it("adds frames as uploading and tracks success", () => {
    let state = framesReducer([], { type: "added", frame: frame("a") });
    assert.equal(state[0].status, "uploading");
    assert.equal(state[0].attempts, 1);
    state = framesReducer(state, { type: "upload_succeeded", localId: "a", frameId: "f1" });
    assert.equal(state[0].status, "uploaded");
    assert.equal(state[0].frameId, "f1");
  });

  it("keeps failed frames for retry and counts attempts", () => {
    let state = framesReducer([], { type: "added", frame: frame("a") });
    state = framesReducer(state, { type: "upload_failed", localId: "a", error: "offline" });
    assert.equal(state[0].status, "failed");
    assert.equal(state[0].error, "offline");
    state = framesReducer(state, { type: "upload_started", localId: "a" });
    assert.equal(state[0].status, "uploading");
    assert.equal(state[0].attempts, 2);
    assert.equal(state[0].error, undefined);
  });

  it("only retries failed frames and only removes failed frames", () => {
    let state = framesReducer([], { type: "added", frame: frame("a") });
    state = framesReducer(state, { type: "upload_succeeded", localId: "a", frameId: "f1" });
    assert.equal(framesReducer(state, { type: "upload_started", localId: "a" })[0].attempts, 1);
    assert.equal(framesReducer(state, { type: "removed", localId: "a" }).length, 1);
    state = framesReducer(state, { type: "added", frame: frame("b") });
    state = framesReducer(state, { type: "upload_failed", localId: "b", error: "x" });
    assert.deepEqual(
      framesReducer(state, { type: "removed", localId: "b" }).map((f) => f.localId),
      ["a"],
    );
  });

  it("ignores duplicates and frames beyond the limit", () => {
    let state: CaptureFrameEntry[] = [];
    for (let i = 0; i < MAX_CAPTURE_FRAMES + 2; i += 1) {
      state = framesReducer(state, { type: "added", frame: frame(String(i)) });
    }
    assert.equal(state.length, MAX_CAPTURE_FRAMES);
    assert.equal(framesReducer(state, { type: "added", frame: frame("0") }).length, MAX_CAPTURE_FRAMES);
    assert.deepEqual(framesReducer(state, { type: "reset" }), []);
  });

  it("summarizes upload states", () => {
    let state = framesReducer([], { type: "added", frame: frame("a") });
    state = framesReducer(state, { type: "added", frame: frame("b") });
    state = framesReducer(state, { type: "added", frame: frame("c") });
    state = framesReducer(state, { type: "upload_succeeded", localId: "a", frameId: "1" });
    state = framesReducer(state, { type: "upload_failed", localId: "b", error: "x" });
    assert.deepEqual(summarizeFrames(state), { total: 3, uploading: 1, uploaded: 1, failed: 1 });
  });

  it("brings back the photos of a scan, and drops one that was never sent", () => {
    const back = framesReducer([], { type: "restored", frames: Array.from({ length: 8 }, (_, i) => ({ ...frame(String(i)), status: "uploaded" as const, attempts: 1 })) });
    assert.equal(back.length, MAX_CAPTURE_FRAMES);
    const waiting = framesReducer(back.slice(0, 1), { type: "added", frame: frame("next") });
    assert.deepEqual(framesReducer(waiting, { type: "dropped", localId: "next" }).map((f) => f.localId), ["0"]);
    assert.equal(framesReducer(waiting, { type: "dropped", localId: "0" }).length, 2, "one that was sent stays");
  });

  it("says of a photo that sending it again cannot work, until it is tried again", () => {
    const added = framesReducer([], { type: "added", frame: frame("a") });
    const refused = framesReducer(added, { type: "upload_failed", localId: "a", error: "x", retake: true });
    assert.equal(refused[0].retake, true);
    assert.equal(framesReducer(refused, { type: "upload_started", localId: "a" })[0].retake, undefined);
  });
});

describe("what is sent", () => {
  const size = { source: "camera", width: 1, height: 2, sourceWidth: 3, sourceHeight: 4 };

  it("a photo with its size, and the barcode, side and outline only when there are any", () => {
    assert.deepEqual(frameQuality({ ...size, barcode: null, surface: null, guideRegion: null }), size);
    const guideRegion = { x: 0.3, y: 0.2, w: 0.4, h: 0.6 };
    assert.deepEqual(frameQuality({ ...size, barcode, surface: "front", guideRegion }), {
      ...size,
      gtin: "036000291452",
      barcodeFormat: "upc_a",
      barcodeDecoder: "test",
      surface: "front",
      guideRegion,
    });
  });

  it("the start of a scan with what was typed before what is remembered, and nothing blank", () => {
    const sticky = { brand: "Loud", brandCanonical: "Loud Lacquer", brandId: "7", finish: "creme", collection: "Fall" };
    assert.deepEqual(captureStartMetadata({ source: "x", barcode: null, hints: { brand: " " }, sticky }), {
      source: "x",
      brand: "Loud Lacquer",
      finish: "creme",
      collection: "Fall",
    });
    const typed = captureStartMetadata({ source: "x", barcode, hints: { brand: " OPI ", shadeName: "Red", collection: "Summer" }, sticky });
    assert.deepEqual([typed.brand, typed.shadeName, typed.finish, typed.collection, typed.gtin], ["OPI", "Red", "creme", "Summer", "036000291452"]);
    assert.deepEqual(captureStartMetadata({ source: "x", barcode: null, hints: {}, sticky: null }), { source: "x" });
  });

  it("a check waits for photos on their way, and needs something to go by", () => {
    const uploading = framesReducer([], { type: "added", frame: frame("a") });
    const uploaded = framesReducer(uploading, { type: "upload_succeeded", localId: "a", frameId: "1" });
    const failed = framesReducer(uploading, { type: "upload_failed", localId: "a", error: "x" });
    const can = (frames: readonly CaptureFrameEntry[], hasBarcode = false, hasHints = false) => hasScanEvidence({ frames, hasBarcode, hasHints });
    assert.deepEqual([can([]), can(uploaded), can(failed), can([], true), can([], false, true)], [false, true, false, true, true]);
    assert.deepEqual([can(uploading, true, true), can(failed, true)], [false, true]);
  });
});

describe("what a refusal means", () => {
  /** What the clients throw: an `ApiError` with the status, the server's sentence and the parsed body. */
  const apiError = (status: number, message: string, body?: unknown) => Object.assign(new Error(message), { status, body });
  const sentence = "You're on a roll: that's 300 photos in an hour, the most Rapid Add can read. Everything you added is saved. Try again in about 12 minutes.";
  const capped = apiError(429, sentence, { error: sentence, code: "capture_rate_limited", limit: 300, retryAfterSeconds: 700 });

  it("is recognised by status and body code together", () => {
    assert.equal(CAPTURE_RATE_LIMITED_CODE, "capture_rate_limited");
    assert.equal(isFrameCapError(capped), true);
    assert.equal(isFrameCapError(apiError(429, "Too Many Requests", { error: "Too Many Requests" })), false);
    assert.equal(isFrameCapError(apiError(429, "Request failed (429)", null)), false);
    assert.equal(isFrameCapError(apiError(429, "Request failed (429)")), false);
    assert.equal(isFrameCapError(apiError(500, sentence, { code: "capture_rate_limited" })), false);
    assert.equal(isFrameCapError(new Error("offline")), false);
    assert.equal(isFrameCapError(null), false);
    assert.equal(isFrameCapError("boom"), false);
  });

  it("a scan that is full is known by its code too", () => {
    assert.equal(scanIsFull(apiError(409, "x", { code: "capture_session_full" })), true);
    for (const other of [apiError(409, "x", { code: "other" }), apiError(409, "x"), apiError(429, "x", { code: "capture_session_full" }), null]) assert.equal(scanIsFull(other), false);
  });
});
