import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_STICKY_HINTS, type CaptureQuestion, type StickyHints } from "swatchwatch-shared";
import type { ScannedBarcode } from "./barcode-scan";
import {
  actionFailureMessage,
  autoShutterArrival,
  buildFrameQuality,
  buildQuestionView,
  buildStartMetadata,
  canAddFrame,
  canCheck,
  canCheckBarcodeFromMetadata,
  canFinalize,
  canUseBarcodeStill,
  dispatchWhileCurrent,
  FRAME_LIMIT_FALLBACK_MESSAGE,
  frameCapMessage,
  frameLimitSeconds,
  frameUploadFailureMessage,
  failureReason,
  framesReducer,
  FRAME_UPLOAD_TIMEOUT_MS,
  INITIAL_SESSION_STATE,
  MATCH_REQUEST_TIMEOUT_MS,
  MAX_CAPTURE_FRAMES,
  pendingSurfaces,
  planLiveBarcode,
  QUICK_REQUEST_TIMEOUT_MS,
  rapidAddPhase,
  requestFailureMessage,
  RequestTimeoutError,
  resolveCaptureMode,
  runCheckOnce,
  scanIsFull,
  scanBadge,
  sessionReducer,
  shouldCheckBarcodeFrame,
  stillFrameTarget,
  summarizeFrames,
  surfaceAlreadyPending,
  withTimeout,
  type CaptureFrameEntry,
  type RapidAddSessionState,
  type SessionAction,
  supersededFrames,
  photoNeedsRetake,
  isDoneBottleInView,
  isOwnBarcodeWhileCollecting,
  lateFailureMessage,
  DONE_BARCODE_QUIET_MS,
} from "./rapid-add-flow";

const barcode: ScannedBarcode = { gtin: "4006381333931", format: "ean_13", engine: "native" };

function frame(localId: string) {
  return { localId, frameType: "label" as const, dataUrl: "data:image/jpeg;base64,AA==", quality: {} };
}

function question(overrides: Partial<CaptureQuestion>): CaptureQuestion {
  return {
    id: "q1",
    key: "candidate_select",
    prompt: "Pick one",
    type: "single_select",
    status: "open",
    createdAt: "2026-10-17T00:00:00Z",
    ...overrides,
  };
}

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
    assert.equal(canAddFrame(state), false);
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
});

describe("sessionReducer / rapidAddPhase", () => {
  it("walks collecting → resolving → verdict", () => {
    let state = sessionReducer(INITIAL_SESSION_STATE, { type: "barcode_detected", barcode });
    assert.equal(state.barcode?.gtin, barcode.gtin);
    state = sessionReducer(state, { type: "busy", busy: "starting" });
    state = sessionReducer(state, { type: "session_started", captureId: "c1", status: "processing" });
    assert.equal(state.busy, null);
    assert.equal(rapidAddPhase(state), "collecting");

    state = sessionReducer(state, { type: "busy", busy: "finalizing" });
    state = sessionReducer(state, { type: "status_received", status: "matched" });
    assert.equal(state.busy, "resolving");
    assert.equal(rapidAddPhase(state), "resolving");

    state = sessionReducer(state, {
      type: "verdict_resolved",
      verdict: { kind: "added", display: "X", priorOwnership: "none" },
    });
    assert.equal(rapidAddPhase(state), "verdict");
    assert.equal(state.busy, null);
  });

  it("enters the question phase and leaves it after a skip", () => {
    let state = sessionReducer(
      { ...INITIAL_SESSION_STATE, captureId: "c1", status: "processing" },
      { type: "status_received", status: "needs_question", question: question({}) },
    );
    assert.equal(rapidAddPhase(state), "question");
    state = sessionReducer(state, { type: "status_received", status: "processing" });
    assert.equal(state.question, null);
    assert.equal(rapidAddPhase(state), "collecting");
  });

  it("ignores new barcodes once a session has finished", () => {
    const finished: RapidAddSessionState = { ...INITIAL_SESSION_STATE, status: "matched" };
    assert.equal(sessionReducer(finished, { type: "barcode_detected", barcode }), finished);
  });

  it("records failures, clears them on the next action, and resets", () => {
    let state = sessionReducer(INITIAL_SESSION_STATE, { type: "busy", busy: "finalizing" });
    state = sessionReducer(state, { type: "failed", error: "nope" });
    assert.equal(state.busy, null);
    assert.equal(state.error, "nope");
    state = sessionReducer(state, { type: "busy", busy: "finalizing" });
    assert.equal(state.error, null);
    assert.equal(sessionReducer(state, { type: "reset" }), INITIAL_SESSION_STATE);
  });

  it("marks the quantity undo", () => {
    const state = sessionReducer({ ...INITIAL_SESSION_STATE, busy: "undoing" }, { type: "quantity_restored" });
    assert.equal(state.quantityRestored, true);
    assert.equal(state.busy, null);
  });
});

describe("runCheckOnce (the bottle check that needs no tap)", () => {
  const verdict = { kind: "added", display: "Bottle A", priorOwnership: "none" } as const;

  /** The page around the check: its state, its scan counter and one photo already read. */
  function page() {
    const running: { current: number | null } = { current: null };
    const calls: { resolve: () => void; reject: (error: Error) => void }[] = [];
    const page = {
      state: sessionReducer(INITIAL_SESSION_STATE, { type: "session_started", captureId: "a", status: "processing" }),
      scan: 0,
      calls,
      /** What the page does when an answer says the server wants nothing more, and on "Find match". */
      check: () =>
        runCheckOnce({
          running,
          currentScan: () => page.scan,
          hasVerdict: () => page.state.verdict !== null,
          dispatch: (action) => {
            page.state = sessionReducer(page.state, action);
          },
          check: async (_isCurrent, apply) => {
            await new Promise<void>((resolve, reject) => calls.push({ resolve, reject }));
            apply({ type: "verdict_resolved", verdict });
          },
          failure: (error) => `${(error as Error).message}. Tap Find match.`,
        }),
      scanNext() {
        page.scan += 1;
        page.state = INITIAL_SESSION_STATE;
      },
      /** Whether "Find match" can be tapped. */
      button: () => canFinalize({ frames: [{ ...frame("f1"), status: "uploaded", attempts: 1 }], session: page.state, hasHints: false }),
    };
    return page;
  }

  it("fires once when two answers ask for nothing more, and not again once the verdict is up", async () => {
    const p = page();
    const first = p.check();
    const second = p.check();
    assert.equal(p.calls.length, 1);
    assert.equal(p.state.busy, "checking");
    p.calls[0].resolve();
    await Promise.all([first, second]);
    assert.equal(p.state.verdict, verdict);
    await p.check();
    assert.equal(p.calls.length, 1);
  });

  it("changes nothing after Scan next, whether it succeeds or fails, and the next bottle gets its own check", async () => {
    for (const settle of ["resolve", "reject"] as const) {
      const p = page();
      const late = p.check();
      p.scanNext();
      const own = p.check();
      assert.equal(p.calls.length, 2, "the next scan does not wait for the old one");
      p.calls[0][settle](new Error("offline"));
      await late;
      assert.equal(p.state.verdict, null);
      assert.equal(p.state.error, null);
      await p.check();
      assert.equal(p.calls.length, 2, "the old check ending does not let a second one of this scan in");
      p.calls[1].resolve();
      await own;
      assert.equal(p.state.verdict, verdict);
    }
  });

  it("falls back to the Find match button when it fails", async () => {
    const p = page();
    const auto = p.check();
    assert.equal(p.button(), false);
    p.calls[0].reject(new Error("offline"));
    await auto;
    assert.equal(p.state.verdict, null);
    assert.equal(p.state.error, "offline. Tap Find match.");
    assert.equal(p.button(), true);
    const tapped = p.check();
    p.calls[1].resolve();
    await tapped;
    assert.equal(p.state.verdict, verdict);
  });
});

describe("dispatchWhileCurrent", () => {
  /** The page's session state and scan counter: "Scan next" bumps the counter and resets. */
  function page() {
    const page = {
      state: INITIAL_SESSION_STATE,
      scan: 0,
      dispatch(action: SessionAction) {
        page.state = sessionReducer(page.state, action);
      },
      /** The dispatch a request started now keeps for its results. */
      request() {
        const scan = page.scan;
        return dispatchWhileCurrent<SessionAction>(() => page.scan === scan, page.dispatch);
      },
      scanNext() {
        page.scan += 1;
        page.dispatch({ type: "reset" });
      },
    };
    return page;
  }
  const bottleA = { kind: "added", display: "Bottle A", priorOwnership: "none" } as const;
  const bottleB = { kind: "added", display: "Bottle B", priorOwnership: "unknown" } as const;

  it("shows a finalize result while the user is still on that scan", () => {
    const p = page();
    p.dispatch({ type: "session_started", captureId: "a", status: "processing" });
    const finalize = p.request();
    p.dispatch({ type: "busy", busy: "finalizing" });
    finalize({ type: "status_received", status: "matched" });
    assert.equal(p.state.busy, "resolving");
    finalize({ type: "verdict_resolved", verdict: bottleA });
    assert.equal(p.state.verdict, bottleA);
    assert.equal(rapidAddPhase(p.state), "verdict");
  });

  it("keeps a late finalize result off the next bottle's card", () => {
    const p = page();
    p.dispatch({ type: "session_started", captureId: "a", status: "processing" });
    // Add runs finalize for bottle A; the user taps Scan next and bottle B gets its verdict.
    const finalize = p.request();
    p.dispatch({ type: "busy", busy: "finalizing" });
    p.scanNext();
    p.dispatch({ type: "session_started", captureId: "b", status: "processing" });
    p.dispatch({ type: "verdict_resolved", verdict: bottleB });
    const onScreen = p.state;

    // Bottle A's finalize answers now: status, outcome and verdict of the old scan.
    finalize({ type: "busy", busy: "finalizing" });
    finalize({ type: "status_received", status: "matched" });
    finalize({ type: "outcome_received", outcome: { status: "matched" } });
    finalize({ type: "verdict_resolved", verdict: bottleA });
    assert.equal(p.state, onScreen);
    assert.equal(p.state.verdict, bottleB);
    assert.equal(p.state.captureId, "b");
  });

  it("keeps a late finalize error and a late question off the next scan", () => {
    const p = page();
    const finalize = p.request();
    p.dispatch({ type: "busy", busy: "finalizing" });
    p.scanNext();
    const onScreen = p.state;
    finalize({ type: "failed", error: "Matching failed. Try again." });
    finalize({ type: "status_received", status: "needs_question", question: question({}) });
    assert.equal(p.state, onScreen);
    assert.equal(p.state.error, null);
    assert.equal(rapidAddPhase(p.state), "collecting");
  });

  it("lets the next scan's own requests through", () => {
    const p = page();
    const old = p.request();
    p.scanNext();
    const next = p.request();
    old({ type: "failed", error: "old" });
    next({ type: "failed", error: "new" });
    assert.equal(p.state.error, "new");
  });
});

describe("canFinalize", () => {
  const ready: RapidAddSessionState = { ...INITIAL_SESSION_STATE, captureId: "c1", status: "processing" };
  const uploaded = framesReducer(framesReducer([], { type: "added", frame: frame("a") }), {
    type: "upload_succeeded",
    localId: "a",
    frameId: "1",
  });

  it("needs evidence: an uploaded frame, a barcode or hints", () => {
    assert.equal(canFinalize({ frames: [], session: INITIAL_SESSION_STATE, hasHints: false }), false);
    assert.equal(canFinalize({ frames: [], session: INITIAL_SESSION_STATE, hasHints: true }), true);
    assert.equal(canFinalize({ frames: uploaded, session: ready, hasHints: false }), true);
    assert.equal(
      canFinalize({ frames: [], session: { ...INITIAL_SESSION_STATE, barcode }, hasHints: false }),
      true,
    );
  });

  it("waits for uploads and busy requests, and stops after a verdict", () => {
    const uploading = framesReducer(uploaded, { type: "added", frame: frame("b") });
    assert.equal(canFinalize({ frames: uploading, session: ready, hasHints: false }), false);
    assert.equal(canFinalize({ frames: uploaded, session: { ...ready, busy: "finalizing" }, hasHints: false }), false);
    assert.equal(
      canFinalize({
        frames: uploaded,
        session: { ...ready, status: "matched", verdict: { kind: "add", evidence: {} } },
        hasHints: false,
      }),
      false,
    );
  });
});

describe("buildStartMetadata / buildFrameQuality", () => {
  it("puts the scanned GTIN and trimmed hints in the session metadata", () => {
    assert.deepEqual(
      buildStartMetadata({ barcode, hints: { brand: " OPI ", shadeName: "", finish: "creme" } }),
      {
        source: "web-rapid-add",
        brand: "OPI",
        finish: "creme",
        gtin: "4006381333931",
        barcodeFormat: "ean_13",
        barcodeDecoder: "native",
      },
    );
    assert.deepEqual(buildStartMetadata({ barcode: null, hints: {} }), { source: "web-rapid-add" });
  });

  it("sends frame metrics and the barcode as quality", () => {
    const quality = buildFrameQuality({
      source: "web-file-input",
      width: 1200,
      height: 1600,
      sourceWidth: 3024,
      sourceHeight: 4032,
      metrics: { brightness: 0.5, contrast: 0.2, sharpness: 0.05 },
      barcode,
      fileName: "bottle.jpg",
      mimeType: "image/jpeg",
      fileSize: 123,
    });
    assert.equal(quality.gtin, "4006381333931");
    assert.equal(quality.barcodeDecoder, "native");
    assert.equal(quality.sharpness, 0.05);
    assert.equal(quality.fileName, "bottle.jpg");
    const noBarcode = buildFrameQuality({
      source: "web-camera",
      width: 1,
      height: 1,
      sourceWidth: 1,
      sourceHeight: 1,
      metrics: { brightness: 0, contrast: 0, sharpness: 0 },
    });
    assert.equal("gtin" in noBarcode, false);
    assert.equal("fileName" in noBarcode, false);
    assert.equal("guideRegion" in noBarcode, false);
  });

  it("sends the guide outline only when one is given", () => {
    const base = {
      source: "web-camera" as const,
      width: 900,
      height: 1600,
      sourceWidth: 1080,
      sourceHeight: 1920,
      metrics: { brightness: 0.5, contrast: 0.2, sharpness: 0.05 },
      surface: "glass" as const,
    };
    const region = { x: 0.3, y: 0.4, w: 0.4, h: 0.2 };
    assert.deepEqual(buildFrameQuality({ ...base, guideRegion: region }).guideRegion, region);
    assert.equal("guideRegion" in buildFrameQuality({ ...base, guideRegion: null }), false);
  });
});

describe("buildQuestionView", () => {
  it("turns frame requests into camera actions with a skip", () => {
    const view = buildQuestionView(
      question({ key: "capture_frame", options: ["scan_barcode", "upload_label_photo", "skip"] }),
    );
    assert.deepEqual(
      view.choices.map((c) => (c.kind === "action" ? c.action : c.value)),
      ["scan_barcode", "upload_label_photo"],
    );
    assert.equal(view.canSkip, true);
    assert.equal(view.allowsFreeText, false);
  });

  it("offers free text for brand + shade", () => {
    const view = buildQuestionView(
      question({ key: "brand_shade", type: "free_text", options: ["brand + shade", "upload_label_photo", "skip"] }),
    );
    assert.equal(view.allowsFreeText, true);
    assert.deepEqual(view.choices, [{ kind: "action", label: "Add a label photo", action: "upload_label_photo" }]);
  });

  it("renders candidates with readable labels and the raw value as the answer", () => {
    const view = buildQuestionView(question({ options: ["42: OPI — Big Apple Red", "skip"] }));
    assert.deepEqual(view.choices, [{ kind: "answer", label: "OPI — Big Apple Red", value: "42: OPI — Big Apple Red" }]);
  });
});

describe("barcode check flow", () => {
  const started: RapidAddSessionState = {
    ...INITIAL_SESSION_STATE,
    captureId: "c1",
    status: "processing",
    barcode,
  };

  it("shows the barcode as read (✓) while the server is checking, then plainly read", () => {
    assert.equal(scanBadge(INITIAL_SESSION_STATE), null);
    assert.deepEqual(scanBadge({ ...started, busy: "checking" }), { gtin: barcode.gtin, checking: true });
    assert.deepEqual(scanBadge(started), { gtin: barcode.gtin, checking: false });
  });

  it("a check verdict is shown while the session stays open (nothing finalized)", () => {
    const state = sessionReducer(
      { ...started, busy: "checking" },
      { type: "verdict_resolved", verdict: { kind: "unknown_barcode", gtin: barcode.gtin } },
    );
    assert.equal(rapidAddPhase(state), "verdict");
    assert.equal(state.status, "processing");
    assert.equal(state.busy, null);
  });

  it("'Photograph the label' leaves the verdict and keeps the session and barcode for the label frame", () => {
    const withVerdict = sessionReducer(started, {
      type: "verdict_resolved",
      verdict: { kind: "unknown_barcode", gtin: barcode.gtin },
    });
    const next = sessionReducer(withVerdict, { type: "label_requested" });
    assert.equal(next.verdict, null);
    assert.equal(next.captureId, "c1");
    assert.deepEqual(next.barcode, barcode);
    assert.equal(next.labelRequested, true);
    assert.equal(rapidAddPhase(next), "collecting");
    assert.equal(canFinalize({ frames: [], session: next, hasHints: false }), true);
  });

  it("a reset clears the label request", () => {
    const next = sessionReducer({ ...started, labelRequested: true }, { type: "reset" });
    assert.equal(next.labelRequested, false);
  });
});

describe("canCheckBarcodeFromMetadata", () => {
  it("only a session this read starts carries the GTIN in its metadata", () => {
    assert.equal(canCheckBarcodeFromMetadata(INITIAL_SESSION_STATE, barcode), true);
  });

  it("not in the bottle sequence: the barcode rides along in the start metadata instead", () => {
    assert.equal(canCheckBarcodeFromMetadata(INITIAL_SESSION_STATE, barcode, { bottleSequence: true }), false);
  });

  it("an already started session (label photo first) never learns it from a frameless read", () => {
    assert.equal(canCheckBarcodeFromMetadata({ ...INITIAL_SESSION_STATE, captureId: "c1" }, barcode), false);
  });

  it("not while photographing the label for an unknown barcode, after a verdict, or without a barcode", () => {
    assert.equal(canCheckBarcodeFromMetadata({ ...INITIAL_SESSION_STATE, labelRequested: true }, barcode), false);
    assert.equal(
      canCheckBarcodeFromMetadata({ ...INITIAL_SESSION_STATE, verdict: { kind: "unknown_barcode", gtin: barcode.gtin } }, barcode),
      false,
    );
    assert.equal(canCheckBarcodeFromMetadata(INITIAL_SESSION_STATE, null), false);
  });
});

describe("shouldCheckBarcodeFrame", () => {
  const afterFront: RapidAddSessionState = { ...INITIAL_SESSION_STATE, captureId: "c1", status: "processing" };

  it("a decoded barcode is checked at once outside the bottle sequence", () => {
    assert.equal(shouldCheckBarcodeFrame(afterFront, barcode, { bottleSequence: false }), true);
  });

  it("not in the bottle sequence: a barcode read while turning to the bottom keeps the server's nextFrame", () => {
    // Regression: after the front photo, the bottom's (or side's) barcode was checked as a plain
    // barcode scan and the verdict replaced the "Now the bottom" prompt before it was taken.
    assert.equal(shouldCheckBarcodeFrame(afterFront, barcode, { bottleSequence: true }), false);
    assert.equal(shouldCheckBarcodeFrame(INITIAL_SESSION_STATE, barcode, { bottleSequence: true }), false);
  });

  it("not while photographing the label for an unknown barcode, after a verdict, or without a barcode", () => {
    const opts = { bottleSequence: false };
    assert.equal(shouldCheckBarcodeFrame({ ...afterFront, labelRequested: true }, barcode, opts), false);
    assert.equal(
      shouldCheckBarcodeFrame({ ...afterFront, verdict: { kind: "unknown_barcode", gtin: barcode.gtin } }, barcode, opts),
      false,
    );
    assert.equal(shouldCheckBarcodeFrame(afterFront, null, opts), false);
  });
});

describe("stillFrameTarget", () => {
  const bottom = { surface: "bottom" as const, frameType: "label" as const };

  it("a bottle photo with a barcode in view stays the prompted surface's frame", () => {
    // Regression: the bottom's barcode sticker turned the bottom photo into a barcode frame with
    // no surface, so it skipped OCR and the sticker read and the bottom was never counted.
    for (const trigger of ["shutter", "auto", "file"] as const) {
      assert.deepEqual(stillFrameTarget({ frameType: "barcode", barcode, trigger }, bottom), {
        frameType: "label",
        surface: "bottom",
      });
    }
  });

  it("a live barcode read is a barcode frame with no surface", () => {
    assert.deepEqual(stillFrameTarget({ frameType: "barcode", barcode, trigger: "live-scan" }, bottom), {
      frameType: "barcode",
      surface: null,
    });
  });

  it("outside the bottle sequence the camera's frame type is kept", () => {
    assert.deepEqual(stillFrameTarget({ frameType: "barcode", barcode, trigger: "shutter" }, null), {
      frameType: "barcode",
      surface: null,
    });
    assert.deepEqual(stillFrameTarget({ frameType: "label", barcode: null, trigger: "shutter" }, null), {
      frameType: "label",
      surface: null,
    });
  });
});

describe("bottle flow additions", () => {
  const baseQuality = {
    source: "web-camera" as const,
    width: 1,
    height: 1,
    sourceWidth: 1,
    sourceHeight: 1,
    metrics: { brightness: 0, contrast: 0, sharpness: 0 },
  };

  it("adds the surface to frame quality only when set", () => {
    assert.equal(buildFrameQuality({ ...baseQuality, surface: "glass" }).surface, "glass");
    assert.equal("surface" in buildFrameQuality(baseQuality), false);
    assert.equal("surface" in buildFrameQuality({ ...baseQuality, surface: null }), false);
  });

  it("fills start metadata from sticky hints when the per-bottle hint is empty", () => {
    const sticky: StickyHints = {
      ...EMPTY_STICKY_HINTS,
      brand: "loud",
      brandCanonical: "Loud Lacquer",
      finish: "creme",
    };
    const metadata = buildStartMetadata({ barcode: null, hints: {}, sticky });
    assert.equal(metadata.brand, "Loud Lacquer");
    assert.equal(metadata.finish, "creme");
    assert.equal("collection" in metadata, false);
  });

  it("lets a typed per-bottle hint beat the sticky one", () => {
    const sticky: StickyHints = { ...EMPTY_STICKY_HINTS, brand: "loud", brandCanonical: "Loud Lacquer", finish: "creme" };
    const metadata = buildStartMetadata({ barcode: null, hints: { brand: "OPI", finish: "glitter" }, sticky });
    assert.equal(metadata.brand, "OPI");
    assert.equal(metadata.finish, "glitter");
  });

  it("ignores null sticky hints", () => {
    assert.deepEqual(buildStartMetadata({ barcode: null, hints: {}, sticky: null }), { source: "web-rapid-add" });
  });

  describe("canCheck", () => {
    const collecting: RapidAddSessionState = { ...INITIAL_SESSION_STATE, captureId: "c1", status: "processing" };
    const one = framesReducer([], { type: "added", frame: frame("a") });
    const uploaded = framesReducer(one, { type: "upload_succeeded", localId: "a", frameId: "1" });

    it("is false while a frame uploads and true once one is uploaded", () => {
      assert.equal(canCheck({ frames: one, session: collecting, hasHints: false }), false);
      assert.equal(canCheck({ frames: uploaded, session: collecting, hasHints: false }), true);
    });

    it("is false without evidence or while busy", () => {
      assert.equal(canCheck({ frames: [], session: INITIAL_SESSION_STATE, hasHints: false }), false);
      assert.equal(canCheck({ frames: [], session: INITIAL_SESSION_STATE, hasHints: true }), true);
      assert.equal(canCheck({ frames: uploaded, session: { ...collecting, busy: "checking" }, hasHints: false }), false);
    });

    it("is allowed in the collecting phase but not in a question", () => {
      const asking: RapidAddSessionState = {
        ...collecting,
        status: "needs_question",
        question: question({}),
      };
      assert.equal(canCheck({ frames: uploaded, session: asking, hasHints: false }), false);
    });
  });
});

describe("planLiveBarcode", () => {
  const other = "0123456789012";
  const checked = { kind: "checked", relationship: "owned", shadeId: "1" } as unknown as RapidAddSessionState["verdict"];

  it("starts a scan when nothing has been read", () => {
    assert.equal(planLiveBarcode(INITIAL_SESSION_STATE, barcode.gtin), "scan");
  });

  it("calls the same code a repeat, or waits while it is being checked", () => {
    const read = { ...INITIAL_SESSION_STATE, barcode };
    assert.equal(planLiveBarcode(read, barcode.gtin), "repeat");
    assert.equal(planLiveBarcode({ ...read, busy: "checking" }, barcode.gtin), "wait");
    assert.equal(planLiveBarcode({ ...read, verdict: checked }, barcode.gtin), "repeat");
  });

  it("starts the next bottle on a new code once the bottle was added", () => {
    const added = { kind: "added" } as unknown as RapidAddSessionState["verdict"];
    assert.equal(planLiveBarcode({ ...INITIAL_SESSION_STATE, barcode, verdict: added }, other), "next_scan");
    assert.equal(
      planLiveBarcode({ ...INITIAL_SESSION_STATE, barcode, verdict: checked, busy: "wishlisting" }, other),
      "wait",
    );
  });

  it("only offers a new code mid-scan or while a result waits for an answer", () => {
    assert.equal(planLiveBarcode({ ...INITIAL_SESSION_STATE, barcode }, other), "finish_first");
    for (const kind of ["checked", "near_dupe", "owned", "add", "unknown_barcode", "pick", "create_card"]) {
      const verdict = { kind } as unknown as RapidAddSessionState["verdict"];
      assert.equal(planLiveBarcode({ ...INITIAL_SESSION_STATE, barcode, verdict }, other), "finish_first");
      // A result from photos alone: the code may well be the same bottle's.
      assert.equal(planLiveBarcode({ ...INITIAL_SESSION_STATE, verdict }, other), "finish_first");
    }
  });

  it("waits while a finished session resolves", () => {
    assert.equal(planLiveBarcode({ ...INITIAL_SESSION_STATE, status: "matched" }, other), "wait");
  });
});

describe("resolveCaptureMode", () => {
  const base = { flagsLoaded: true, bottleCaptureFlag: true, lockedBottleCapture: null };

  it("is not ready, and reads the flag as off, until the flags have loaded", () => {
    assert.deepEqual(resolveCaptureMode({ ...base, flagsLoaded: false }), {
      ready: false,
      bottleCapture: false,
    });
  });

  it("follows the loaded flag", () => {
    assert.deepEqual(resolveCaptureMode(base), { ready: true, bottleCapture: true });
    assert.deepEqual(resolveCaptureMode({ ...base, bottleCaptureFlag: false }), {
      ready: true,
      bottleCapture: false,
    });
  });

  it("keeps the mode a session started with, whatever the flag reads later", () => {
    assert.deepEqual(resolveCaptureMode({ ...base, bottleCaptureFlag: true, lockedBottleCapture: false }), {
      ready: true,
      bottleCapture: false,
    });
    assert.deepEqual(
      resolveCaptureMode({ ...base, flagsLoaded: false, bottleCaptureFlag: false, lockedBottleCapture: true }),
      { ready: true, bottleCapture: true },
    );
  });
});

describe("lateFailureMessage", () => {
  it("names the bottle the user has left, and where to look", () => {
    assert.equal(
      lateFailureMessage("add", "OPI — Big Apple Red", new RequestTimeoutError("it took too long")),
      "Couldn't add OPI — Big Apple Red to your collection: it took too long. Check it on the shelf below.",
    );
  });
});

describe("actionFailureMessage", () => {
  it("says what failed, why, and to try again", () => {
    assert.equal(
      actionFailureMessage("add", new Error("Service unavailable.")),
      "Couldn't add it to your collection: Service unavailable. Try again.",
    );
    assert.equal(
      actionFailureMessage("create_wishlist", new Error("Brand is required")),
      "Couldn't add it to your wishlist: Brand is required. Try again.",
    );
    assert.equal(actionFailureMessage("skip", new Error("Conflict")), "Couldn't skip that photo: Conflict. Try again.");
  });

  it("falls back to a network error when the failure has no message", () => {
    assert.equal(actionFailureMessage("wishlist", "boom"), "Couldn't add it to your wishlist: network error. Try again.");
    assert.equal(actionFailureMessage("undo", new Error("  ")), "Couldn't update the quantity: network error. Try again.");
  });
});

describe("frameLimitSeconds", () => {
  it("is the wait of the frame cap's own refusal, and nothing for any other failure", () => {
    const refused = (status: number, body: unknown) => Object.assign(new Error("x"), { status, body });
    assert.equal(frameLimitSeconds(refused(429, { code: "capture_rate_limited", retryAfterSeconds: 720 })), 720);
    assert.equal(frameLimitSeconds(refused(429, { code: "capture_rate_limited" })), 3600);
    assert.equal(frameLimitSeconds(refused(429, { error: "slow down" })), null);
    assert.equal(frameLimitSeconds(refused(409, { code: "capture_rate_limited", retryAfterSeconds: 720 })), null);
    assert.equal(frameLimitSeconds(new TypeError("Failed to fetch")), null);
  });
});

describe("frameUploadFailureMessage", () => {
  /**
   * What `handleResponse` in `lib/api.ts` throws for a JSON body: an `ApiError` with the HTTP
   * status, `error` / `message` (else "Request failed") as its message, and the body.
   */
  const apiError = (status: number, body: Record<string, unknown>) =>
    Object.assign(new Error(String(body.error || body.message || "Request failed")), { status, body });
  const sentence = "You're on a roll: that's 300 photos in an hour, the most Rapid Add can read. Everything you added is saved. Try again in about 12 minutes.";

  it("shows the capture API's own sentence for the per-user frame cap (429 with its code)", () => {
    const body = { error: sentence, code: "capture_rate_limited", limit: 300, retryAfterSeconds: 700 };
    assert.equal(frameUploadFailureMessage(apiError(429, body)), `${sentence} Your photo is kept and goes by itself then.`);
    assert.equal(frameLimitSeconds(apiError(429, body)), 700);
    assert.equal(frameLimitSeconds(apiError(429, { ...body, code: "other" })), null);
    assert.equal(frameLimitSeconds(apiError(500, body)), null);
  });

  it("has its own sentence for a 429 that is not the frame cap's", () => {
    // An empty or non-JSON body: `handleResponse` makes it { error: "Unknown error" }.
    assert.equal(frameUploadFailureMessage(apiError(429, { error: "Unknown error" })), FRAME_LIMIT_FALLBACK_MESSAGE);
    // JSON with no `error` or `message`: "Request failed".
    assert.equal(frameUploadFailureMessage(apiError(429, {})), FRAME_LIMIT_FALLBACK_MESSAGE);
    // Someone else's 429 (a proxy's), whatever it says.
    assert.equal(frameUploadFailureMessage(apiError(429, { error: "Too Many Requests" })), FRAME_LIMIT_FALLBACK_MESSAGE);
    assert.equal(frameUploadFailureMessage(apiError(429, { error: sentence, code: "other" })), FRAME_LIMIT_FALLBACK_MESSAGE);
    // A 429 with no body at all.
    assert.equal(frameUploadFailureMessage(Object.assign(new Error("Unknown error"), { status: 429 })), FRAME_LIMIT_FALLBACK_MESSAGE);
  });

  it("falls back when the frame cap's body has no sentence", () => {
    const blank = Object.assign(new Error("   "), { status: 429, body: { code: "capture_rate_limited" } });
    assert.equal(frameUploadFailureMessage(blank), FRAME_LIMIT_FALLBACK_MESSAGE);
  });

  it("names the button that starts again for a scan that is full, which no other photo can help (#870)", () => {
    const full = "This scan can't take any more photos. Start a new scan to keep going.";
    const error = apiError(409, { error: full, code: "capture_session_full" });
    assert.equal(frameUploadFailureMessage(error), "This scan can't take any more photos. Tap Start over to keep going.");
    assert.equal(scanIsFull(error), true);
    assert.equal(photoNeedsRetake(error), false);
    // A cancelled scan is a 409 too.
    const cancelled = apiError(409, { error: "Cannot add frames to a cancelled session" });
    assert.equal(scanIsFull(cancelled), false);
    assert.equal(frameUploadFailureMessage(cancelled), "Couldn't send that photo: Cannot add frames to a cancelled session. Tap Try again.");
  });

  it("says the photo did not send and to try again for every other failure", () => {
    assert.equal(
      frameUploadFailureMessage(apiError(500, { error: "Failed to save capture frame" })),
      "Couldn't send that photo: Failed to save capture frame. Tap Try again.",
    );
    assert.equal(frameUploadFailureMessage(new Error("it took too long")), "Couldn't send that photo: it took too long. Tap Try again.");
    assert.equal(frameUploadFailureMessage(new TypeError("Failed to fetch")), "Couldn't send that photo: no connection. Tap Try again.");
    assert.equal(frameUploadFailureMessage(null), "Couldn't send that photo: network error. Tap Try again.");
  });
});

describe("failureReason", () => {
  it("never shows a browser's own words for a request that did not get through", () => {
    // Chrome, Safari and Firefox.
    for (const message of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."]) {
      assert.equal(failureReason(new TypeError(message)), "no connection");
    }
  });

  it("says to sign in again when the sign-in has expired", () => {
    const expired = Object.assign(new Error("Unauthorized"), { status: 401 });
    assert.equal(failureReason(expired), "your sign-in expired (reload the page to sign in again)");
  });

  it("keeps the API's own message, else a network error", () => {
    assert.equal(failureReason(new Error("Brand is required.")), "Brand is required");
    assert.equal(failureReason(new TypeError("x is not a function")), "x is not a function");
    assert.equal(failureReason("boom"), "network error");
  });

  it("is what a failed request outside the save actions shows too", () => {
    const copy = { what: "Couldn't find a match", next: "Tap Find match.", fallback: "Matching failed. Try again." };
    assert.equal(requestFailureMessage(new TypeError("Load failed"), copy), "Couldn't find a match: no connection. Tap Find match.");
  });
});

describe("supersededFrames", () => {
  const frame = (localId: string, surface: string | null, status: CaptureFrameEntry["status"]) => ({
    localId,
    status,
    quality: surface ? { surface } : {},
  });

  it("drops the failed photos of the side being photographed again", () => {
    const frames = [
      frame("a", "front", "failed"),
      frame("b", "front", "uploaded"),
      frame("c", "bottom", "failed"),
      frame("d", "front", "failed"),
      frame("e", null, "failed"),
    ];
    assert.deepEqual(supersededFrames(frames, "front"), ["a", "d"]);
    assert.deepEqual(supersededFrames(frames, "glass"), []);
  });

  it("drops a photo the server refused, whatever side is photographed next", () => {
    const frames = [{ ...frame("a", null, "failed"), retake: true }, frame("b", "bottom", "failed")];
    assert.deepEqual(supersededFrames(frames, "front"), ["a"]);
    assert.deepEqual(supersededFrames(frames, null), ["a"]);
  });

  it("drops nothing for a photo of no particular side", () => {
    assert.deepEqual(supersededFrames([frame("e", null, "failed")], null), []);
  });
});

describe("frameCapMessage", () => {
  it("says enough photos were taken and what Find match does", () => {
    assert.equal(
      frameCapMessage({ bottleSequence: true }),
      "That's enough photos. Tap Find match to see what we found.",
    );
    // The legacy path's Find match adds the match, so the copy says so.
    assert.match(frameCapMessage({ bottleSequence: false }), /^That's enough photos\. Tap Find match .*add it to your collection\.$/);
  });
});

describe("photos taken ahead of the server (bottle sequence)", () => {
  const taken = (surface: string | null, status: CaptureFrameEntry["status"], frameType: CaptureFrameEntry["frameType"] = "label") => ({
    frameType,
    status,
    quality: surface ? { surface } : {},
  });

  it("framesReducer drops a photo that is still waiting, never one already sent or failed", () => {
    let state = framesReducer([], { type: "added", frame: frame("a") });
    state = framesReducer(state, { type: "added", frame: frame("b") });
    state = framesReducer(state, { type: "added", frame: frame("c") });
    state = framesReducer(state, { type: "upload_succeeded", localId: "a", frameId: "f1" });
    state = framesReducer(state, { type: "upload_failed", localId: "c", error: "offline" });
    state = framesReducer(state, { type: "dropped", localId: "a" });
    state = framesReducer(state, { type: "dropped", localId: "c" });
    assert.deepEqual(state.map((f) => f.localId), ["a", "b", "c"]);
    state = framesReducer(state, { type: "dropped", localId: "b" });
    assert.deepEqual(state.map((f) => f.localId), ["a", "c"]);
  });

  it("pendingSurfaces lists the surfaces still being read, in the order taken", () => {
    const frames = [
      taken("front", "uploaded"),
      taken(null, "uploading", "barcode"),
      taken("bottom", "uploading"),
      taken("glass", "failed", "color"),
      taken("glass", "uploading", "color"),
      taken("nonsense", "uploading"),
    ];
    assert.deepEqual(pendingSurfaces(frames), ["bottom", "glass"]);
    assert.deepEqual(pendingSurfaces([]), []);
  });

  it("the first photo waits for the bottle to be brought in", () => {
    assert.equal(autoShutterArrival({ frames: [], surface: "front" }), "empty");
  });

  it("a later side waits for the bottle to be turned", () => {
    assert.equal(autoShutterArrival({ frames: [taken("front", "uploading")], surface: "bottom" }), "changed");
    assert.equal(autoShutterArrival({ frames: [taken(null, "uploaded")], surface: "bottom" }), "changed");
  });

  it("the same side again, or a side asked for right after a barcode read, does not wait for a change", () => {
    assert.equal(autoShutterArrival({ frames: [taken("front", "uploaded")], surface: "front" }), "none");
    assert.equal(autoShutterArrival({ frames: [taken(null, "uploaded", "barcode")], surface: "bottom" }), "none");
  });

  it("uses the barcode moment as the bottom photo only when the outline was sharp and bright enough", () => {
    const sharp = { brightness: 0.6, contrast: 0.2, sharpness: 0.02 };
    assert.equal(canUseBarcodeStill({ bottleSequence: true, surface: "bottom", regionMetrics: sharp }), true);
    assert.equal(canUseBarcodeStill({ bottleSequence: false, surface: "bottom", regionMetrics: sharp }), false);
    assert.equal(canUseBarcodeStill({ bottleSequence: true, surface: "front", regionMetrics: sharp }), false);
    assert.equal(canUseBarcodeStill({ bottleSequence: true, surface: "box", regionMetrics: sharp }), false);
    assert.equal(canUseBarcodeStill({ bottleSequence: true, surface: "bottom", regionMetrics: null }), false);
    assert.equal(canUseBarcodeStill({ bottleSequence: true, surface: "bottom", regionMetrics: { ...sharp, sharpness: 0.004 } }), false);
    assert.equal(canUseBarcodeStill({ bottleSequence: true, surface: "bottom", regionMetrics: { ...sharp, brightness: 0.05 } }), false);
    assert.equal(canUseBarcodeStill({ bottleSequence: true, surface: "bottom", regionMetrics: { ...sharp, brightness: 0.99 } }), false);
  });
});

describe("one photo per side, and no photo holds up the rest forever", () => {
  it("surfaceAlreadyPending is true only for a side whose photo is still being read", () => {
    const frames = [
      { status: "uploading" as const, quality: { surface: "bottom" } },
      { status: "uploaded" as const, quality: { surface: "front" } },
      { status: "failed" as const, quality: { surface: "glass" } },
    ];
    assert.equal(surfaceAlreadyPending(frames, "bottom"), true);
    assert.equal(surfaceAlreadyPending(frames, "front"), false);
    assert.equal(surfaceAlreadyPending(frames, "glass"), false);
    assert.equal(surfaceAlreadyPending(frames, null), false);
  });

  it("withTimeout passes a result or an error through and rejects a request that never settles", async () => {
    assert.equal(await withTimeout(Promise.resolve(7), 1000, "late"), 7);
    await assert.rejects(withTimeout(Promise.reject(new Error("boom")), 1000, "late"), /boom/);
    await assert.rejects(withTimeout(new Promise(() => {}), 10, "took too long"), /took too long/);
  });
});

describe("request limits (#643)", () => {
  /** A few turns of the promise queue, so a rejected timer reaches the code waiting on it. */
  const settle = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  };

  /** Runs `body` with `setTimeout` under the test's control. */
  async function withFakeTimers(body: (tick: (ms: number) => Promise<void>) => Promise<void>) {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      await body(async (ms) => {
        mock.timers.tick(ms);
        await settle();
      });
    } finally {
      mock.timers.reset();
    }
  }

  it("never cuts a match short before the slowest requests seen", () => {
    // docs/scan-timeouts-2026-12.md: slowest photo 33.9 s, slowest first call 10.6 s.
    assert.ok(FRAME_UPLOAD_TIMEOUT_MS > 33_900);
    assert.ok(MATCH_REQUEST_TIMEOUT_MS >= FRAME_UPLOAD_TIMEOUT_MS);
    assert.ok(QUICK_REQUEST_TIMEOUT_MS > 2 * 10_600);
  });

  it("gives up exactly at the limit, and ignores an answer that comes later", async () => {
    await withFakeTimers(async (tick) => {
      let answer: (value: string) => void = () => {};
      const seen: string[] = [];
      const request = withTimeout(new Promise<string>((resolve) => (answer = resolve)), MATCH_REQUEST_TIMEOUT_MS).then(
        (value) => seen.push(value),
        (error: unknown) => seen.push((error as Error).name),
      );
      await tick(MATCH_REQUEST_TIMEOUT_MS - 1);
      assert.deepEqual(seen, []);
      await tick(1);
      answer("late");
      await request;
      assert.deepEqual(seen, ["RequestTimeoutError"]);
    });
  });

  it("a check that hangs ends with a message and Find match can run it again", async () => {
    await withFakeTimers(async (tick) => {
      let state = sessionReducer(INITIAL_SESSION_STATE, { type: "session_started", captureId: "a", status: "processing" });
      let calls = 0;
      const running: { current: number | null } = { current: null };
      const check = () =>
        runCheckOnce({
          running,
          currentScan: () => 0,
          hasVerdict: () => state.verdict !== null,
          dispatch: (action) => {
            state = sessionReducer(state, action);
          },
          check: async (_isCurrent, apply) => {
            calls += 1;
            await withTimeout(calls === 1 ? new Promise(() => {}) : Promise.resolve(), MATCH_REQUEST_TIMEOUT_MS);
            apply({ type: "verdict_resolved", verdict: { kind: "added", display: "A", priorOwnership: "none" } });
          },
          failure: (error) => `Couldn't check that bottle: ${(error as Error).message}. Tap Find match.`,
        });
      const first = check();
      assert.equal(state.busy, "checking");
      await tick(MATCH_REQUEST_TIMEOUT_MS);
      await first;
      assert.equal(state.error, "Couldn't check that bottle: it took too long. Tap Find match.");
      assert.equal(state.captureId, "a", "the session is kept for the retry");
      const frames: CaptureFrameEntry[] = [{ ...frame("f1"), status: "uploaded", attempts: 1 }];
      assert.equal(canCheck({ frames, session: state, hasHints: false }), true);
      await check();
      assert.equal(state.verdict?.kind, "added");
    });
  });

  it("says what timed out and what to tap, and shows any other error as before", () => {
    const copy = { what: "Couldn't find a match", next: "Tap Find match.", fallback: "Matching failed. Try again." };
    assert.equal(
      requestFailureMessage(new RequestTimeoutError("it took too long"), copy),
      "Couldn't find a match: it took too long. Tap Find match.",
    );
    assert.equal(requestFailureMessage(new Error("Session is over"), copy), "Session is over");
    assert.equal(requestFailureMessage(null, copy), "Matching failed. Try again.");
    assert.match(actionFailureMessage("add", new RequestTimeoutError("it took too long")), /it took too long\. Try again\.$/);
  });
});

describe("a photo the server cannot use (#675)", () => {
  const rejected = (status: number) => Object.assign(new Error("That photo could not be read."), { status });

  it("asks for a retake for a 400 or a 413, where sending the same bytes again cannot work", () => {
    for (const status of [400, 413]) {
      assert.equal(photoNeedsRetake(rejected(status)), true);
      assert.equal(
        frameUploadFailureMessage(rejected(status)),
        "That photo couldn't be used. Take it again, or upload a different one.",
      );
    }
    for (const error of [rejected(500), new TypeError("Failed to fetch"), null]) {
      assert.equal(photoNeedsRetake(error), false);
    }
  });

  it("remembers that on the frame until it is sent again", () => {
    const frame = { localId: "a", frameType: "label" as const, dataUrl: "data:", quality: {} as never };
    let frames = framesReducer([], { type: "added", frame });
    frames = framesReducer(frames, { type: "upload_failed", localId: "a", error: "no", retake: true });
    assert.equal(frames[0].retake, true);
    frames = framesReducer(frames, { type: "upload_started", localId: "a" });
    assert.equal(frames[0].retake, undefined);
  });
});

describe("isOwnBarcodeWhileCollecting", () => {
  const scanned = { ...INITIAL_SESSION_STATE, barcode: { gtin: "1", format: "ean_13" as const, engine: "native" as const } };
  it("is the scan's own code, until there is a result", () => {
    assert.equal(isOwnBarcodeWhileCollecting(scanned, "1"), true);
    assert.equal(isOwnBarcodeWhileCollecting(scanned, "2"), false);
    assert.equal(isOwnBarcodeWhileCollecting(INITIAL_SESSION_STATE, "1"), false);
    assert.equal(isOwnBarcodeWhileCollecting({ ...scanned, verdict: { kind: "add", evidence: {} } }, "1"), false);
  });
});

describe("isDoneBottleInView (#675)", () => {
  const done = { gtin: "1", at: 1000 };
  it("holds for the same barcode until it has been out of view for a while", () => {
    assert.equal(isDoneBottleInView(done, "1", 1000 + DONE_BARCODE_QUIET_MS - 1), true);
    assert.equal(isDoneBottleInView(done, "1", 1000 + DONE_BARCODE_QUIET_MS), false);
  });
  it("never holds back another bottle", () => {
    assert.equal(isDoneBottleInView(done, "2", 1001), false);
    assert.equal(isDoneBottleInView(null, "1", 1001), false);
  });
});
