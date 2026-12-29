"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  BOTTLE_SURFACE_FRAME_TYPE,
  EMPTY_STICKY_HINTS,
  INITIAL_BOTTLE_FLOW_STATE,
  bottleFlowReducer,
  isBatchMode,
  switchBrand,
  withBrandEcho,
  type BottleFlowAction,
  type BottleCameraView,
  type BottleSurface,
  type CaptureBrandRef,
  type CaptureCheckResponse,
  type CaptureReadSummary,
  type CaptureStatusResponse,
  type CaptureFrameType,
  type FinishName,
  type StickyHints,
  type StoragePlaceRef,
} from "swatchwatch-shared";
import { dismissCapture, listAllPolishes, startCapture } from "@/lib/api";
import { trackEvent } from "@/lib/telemetry";
import { createVerdictFunnel } from "@/lib/rapid-add-verdict-events";
import { buildOwnershipSnapshot, type CaptureVerdict, type OwnershipSnapshot } from "@/lib/capture-verdict";
import { type SavedNotice, echoMatchesBatch } from "@/lib/bottle-rapid-add";
import { safeLocalStorage, writeStickyHints } from "@/lib/sticky-hints-store";
import { mayResumeScan, type StoredScan } from "@/lib/rapid-add-resume";
import { useFeatureFlagsState } from "@/lib/use-feature-flags";
import {
  actionFailureMessage,
  buildStartMetadata,
  withTimeout,
  dispatchWhileCurrent,
  framesReducer,
  INITIAL_SESSION_STATE,
  QUICK_REQUEST_TIMEOUT_MS,
  resolveCaptureMode,
  sessionReducer,
  type CaptureFrameEntry,
  type RapidAddAction,
  type SessionAction,
} from "@/lib/rapid-add-flow";
import type { ScannedBarcode } from "@/lib/barcode-scan";
import type { ViewfinderStatus } from "@/components/rapid-add/camera-capture";

/** How long a repeat-read or "still checking" message stays over the camera. */
const CAMERA_FLASH_MS = 2500;

/** Takes the results of a scan in place of the verdict card, while inventory mode is on (`useInventoryRun`). */
export interface InventoryRunHandler {
  /** `dupesChecked`: the lookup for near-duplicates the user owns answered. */
  result: (verdict: CaptureVerdict, check: CaptureCheckResponse, info: { dupesChecked: boolean }) => void;
  checkFailed: () => void;
}

/** What the user typed under "Add hints", sent when a scan starts. */
export interface ScanHints {
  brand: string;
  shadeName: string;
  finish: FinishName | "";
  collection: string;
}

const EMPTY_HINTS: ScanHints = { brand: "", shadeName: "", finish: "", collection: "" };

/**
 * The scan in progress: its capture session, photos, prompts and messages, and how it is reset for
 * the next bottle. The other Rapid Add hooks take what this returns. A `…Ref` holds the latest
 * value for a request that outlives a render.
 */
export function useBottleScan() {
  const { flags, loaded: flagsLoaded, failed: flagsFailed, retry: retryFlags } = useFeatureFlagsState();
  // Guided bottle sequence (flag on), else the label / barcode chips and finalize.
  /** The flag value this scan's capture session started with (null before it starts). */
  const [lockedBottleCapture, setLockedBottleCapture] = useState<boolean | null>(null);
  // Nothing starts until the flags have loaded, and a session keeps the mode it started in (#527).
  const captureMode = resolveCaptureMode({
    flagsLoaded,
    bottleCaptureFlag: flags.bottleCapture,
    lockedBottleCapture,
  });
  const bottleSequence = captureMode.bottleCapture;
  const [sticky, setSticky] = useState<StickyHints>(EMPTY_STICKY_HINTS);
  const [bottle, setBottle] = useState(INITIAL_BOTTLE_FLOW_STATE);
  /** What the server has read from this bottle's photos so far (bottle sequence only). */
  const [readSoFar, setReadSoFar] = useState<CaptureReadSummary | null>(null);
  /** A scan from before a reload may still be brought back (`useScanResume`): nothing starts until that is known. */
  const [resuming, setResuming] = useState(true);
  useEffect(() => {
    // Nearly always there is none, and the camera need not wait for the user's id.
    void Promise.resolve().then(() => {
      if (!mayResumeScan()) setResuming(false);
    });
  }, []);
  /** A surface the user jumped to with a chip, until the next photo is taken. */
  const [manualSurface, setManualSurface] = useState<BottleSurface | null>(null);
  /** Sides being skipped: passed over on screen at once, sent once the photos before them are read. */
  const [queuedSkips, setQueuedSkips] = useState<readonly BottleSurface[]>([]);
  const queuedSkipsRef = useRef<readonly BottleSurface[]>([]);
  const changeQueuedSkips = useCallback((next: readonly BottleSurface[]) => {
    queuedSkipsRef.current = next;
    setQueuedSkips(next);
  }, []);
  /** A chip tapped for a side: a skip of it that has not been sent is taken back. */
  function selectSurface(surface: BottleSurface) {
    changeQueuedSkips(queuedSkipsRef.current.filter((s) => s !== surface));
    setManualSurface(surface);
  }

  const [hints, setHints] = useState(EMPTY_HINTS);
  const [frameType, setFrameType] = useState<CaptureFrameType>("label");
  const [qualityHint, setQualityHint] = useState<string | null>(null);
  /** A short-lived message over the camera (repeat read, still checking), cleared after a moment. */
  const [cameraFlash, setCameraFlash] = useState<ViewfinderStatus | null>(null);
  useEffect(() => {
    if (!cameraFlash) return;
    const timer = setTimeout(() => setCameraFlash(null), CAMERA_FLASH_MS);
    return () => clearTimeout(timer);
  }, [cameraFlash]);
  const verdictRef = useRef<HTMLDivElement | null>(null);
  /** Brings the result into view; where it is a sheet over the page it already is. */
  const scrollToVerdict = useCallback(() => {
    const element = verdictRef.current;
    if (element && getComputedStyle(element).position !== "fixed") {
      element.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);
  /** The latest Scan next handler, for a live read of a new bottle while a verdict shows. */
  const scanNextRef = useRef<() => void>(() => {});

  /** Null while inventory mode is off. */
  const runRef = useRef<InventoryRunHandler | null>(null);
  /** The hourly photo cap refused a photo; `until` is when it takes one again. */
  const [frameLimit, setFrameLimit] = useState<{ until: number } | null>(null);

  const [session, dispatch] = useReducer(sessionReducer, INITIAL_SESSION_STATE);
  const [frames, dispatchFrames] = useReducer(framesReducer, []);
  /** The last action that failed and how to run it again; shown while its message is the error. */
  const [failedAction, setFailedAction] = useState<{ message: string; retry: () => void } | null>(null);
  /** Barcode of the bottle just added or passed on, while it may still be in view. */
  const doneBarcodeRef = useRef<{ gtin: string; at: number } | null>(null);
  const [notice, setNotice] = useState<SavedNotice | null>(null);
  /** A save that failed after the user went on to the next bottle (#789). */
  const [lateFailure, setLateFailure] = useState<string | null>(null);
  /** Shades saved from the shelf during this scan: what its card says about them is out of date (#855). */
  const shelfSavedRef = useRef(new Set<string>());
  // `rapid_add.verdict`: one event per verdict shown and one for what the user did with it.
  const [verdictFunnel] = useState(() => createVerdictFunnel(trackEvent));

  // Latest values for async callbacks that outlive a render.
  const sessionRef = useRef(session);
  const framesRef = useRef(frames);
  const hintsRef = useRef(hints);
  const captureReadyRef = useRef(captureMode.ready);
  const bottleSequenceRef = useRef(bottleSequence);
  const bottleRef = useRef(bottle);
  const stickyRef = useRef(sticky);
  const stickyUserRef = useRef<string | null>(null);
  const activeViewRef = useRef<BottleCameraView | null>(null);
  useEffect(() => {
    sessionRef.current = session;
    framesRef.current = frames;
    hintsRef.current = hints;
    bottleSequenceRef.current = bottleSequence;
    captureReadyRef.current = captureMode.ready && !resuming;
  });

  const applyBottle = useCallback((action: BottleFlowAction) => {
    const next = bottleFlowReducer(bottleRef.current, action);
    bottleRef.current = next;
    setBottle(next);
    return next;
  }, []);

  /** A save failed: say what and why, keep its buttons usable and offer "Try again" (#527). */
  const failAction = useCallback((action: RapidAddAction, error: unknown, retry: () => void) => {
    const message = actionFailureMessage(action, error);
    setFailedAction({ message, retry });
    dispatch({ type: "failed", error: message });
  }, []);

  /** Hints name one bottle. The ref too: the next scan can start before the render. */
  const clearHints = useCallback(() => {
    hintsRef.current = EMPTY_HINTS;
    setHints(EMPTY_HINTS);
  }, []);

  /** Sticky hints in state and ref; `persist` also stores them for this user. */
  const setStickyHints = useCallback((next: StickyHints, persist: boolean) => {
    stickyRef.current = next;
    setSticky(next);
    if (persist) writeStickyHints(safeLocalStorage(), stickyUserRef.current, next);
  }, []);

  // One capture session per scanned item; concurrent frames share the same start request.
  const sessionPromiseRef = useRef<Promise<string> | null>(null);
  /**
   * Bottle-sequence photos are sent one after another, in the order taken: the next side is asked
   * for as soon as a photo is taken, and the server plans each answer from the photos before it.
   */
  const uploadChainRef = useRef<Promise<void>>(Promise.resolve());
  /**
   * Where the run was when this bottle was last photographed or its barcode read (#1117); undefined before that.
   * Its result can come after the user has gone on to the next bin.
   */
  const scanPlaceRef = useRef<StoragePlaceRef | null | undefined>(undefined);
  /** Bumped when a scan is abandoned, so a slow request of the old scan never lands on the next one. */
  const scanRef = useRef(0);
  /** Changes when the user leaves a bottle: a photo the camera is still reading stays behind (#854). */
  const [bottleKey, setBottleKey] = useState(0);
  const cameraSectionRef = useRef<HTMLDivElement | null>(null);

  // Ownership snapshot of the collection, taken before finalize adds the match to it.
  const snapshotRef = useRef<Promise<OwnershipSnapshot | null> | null>(null);
  const loadSnapshot = useCallback(() => {
    snapshotRef.current = withTimeout(listAllPolishes({ scope: "collection" }), QUICK_REQUEST_TIMEOUT_MS)
      .then((polishes) => buildOwnershipSnapshot(polishes))
      .catch(() => null);
    return snapshotRef.current;
  }, []);
  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  /** Shades whose owned dupes the verdict card already looked up this page session. */
  const dupeCheckedRef = useRef(new Set<string>());

  const ensureSession = useCallback(async (barcode: ScannedBarcode | null): Promise<string> => {
    if (sessionRef.current.captureId) return sessionRef.current.captureId;
    if (!sessionPromiseRef.current) {
      dispatch({ type: "busy", busy: "starting" });
      const scan = scanRef.current;
      // The session's mode is fixed here, so a flag can't switch paths mid-scan.
      setLockedBottleCapture(bottleSequenceRef.current);
      // A start that times out may still have made a session on the server. It holds nothing and is
      // closed as abandoned after a day, so the next try simply starts another.
      sessionPromiseRef.current = withTimeout(
        startCapture({
          metadata: buildStartMetadata({
            barcode: barcode ?? sessionRef.current.barcode,
            hints: hintsRef.current,
            sticky: bottleSequenceRef.current ? stickyRef.current : null,
          }),
        }),
        QUICK_REQUEST_TIMEOUT_MS,
      ).then(
        (started) => {
          // The scan was abandoned (e.g. the batch brand changed) while this start was in flight.
          if (scanRef.current !== scan) return started.captureId;
          dispatch({ type: "session_started", captureId: started.captureId, status: started.status });
          sessionRef.current = { ...sessionRef.current, captureId: started.captureId, status: started.status };
          if (bottleSequenceRef.current) {
            applyBottle({ type: "session_started", brandHint: started.brandHint, nextFrame: started.nextFrame });
            // The server's spelling of the batch brand replaces what was typed.
            const batch = stickyRef.current;
            if (started.brandHint && isBatchMode(batch) && echoMatchesBatch(batch, started.brandHint)) {
              setStickyHints(withBrandEcho(batch, started.brandHint), true);
            }
          }
          return started.captureId;
        },
        (error: unknown) => {
          if (scanRef.current === scan) sessionPromiseRef.current = null;
          throw error;
        },
      );
    }
    return sessionPromiseRef.current;
  }, [applyBottle, setStickyHints]);

  /** What a request of scan `scan` brings back is shown only while the user is still on that scan. */
  function scanDispatch(scan: number) {
    return dispatchWhileCurrent<SessionAction>(() => scanRef.current === scan, dispatch);
  }

  /**
   * Tell the server the user moved on from this scan. Sent whether or not something was saved:
   * the server keeps an add or wishlist over it, whichever arrives first. Best effort, since the
   * session is closed as abandoned after a day anyway.
   */
  const dismissSession = useCallback(() => {
    void sessionPromiseRef.current?.then(dismissCapture).catch(() => undefined);
  }, []);
  // Leaving the page with a verdict up. Without one the scan was never answered: that is
  // "abandoned", which the server works out.
  useEffect(
    () => () => {
      if (sessionRef.current.verdict) dismissSession();
    },
    [dismissSession],
  );

  /** The current scan is abandoned: a fresh session, photos and prompts for the next bottle. */
  function resetScan() {
    scanRef.current += 1;
    scanPlaceRef.current = undefined;
    shelfSavedRef.current.clear();
    sessionPromiseRef.current = null;
    // The next scan's photos do not wait behind a request of this one.
    uploadChainRef.current = Promise.resolve();
    setFailedAction(null);
    dispatch({ type: "reset" });
    dispatchFrames({ type: "reset" });
    sessionRef.current = INITIAL_SESSION_STATE;
    framesRef.current = [];
    applyBottle({ type: "reset" });
    setLockedBottleCapture(null);
    setReadSoFar(null);
    setManualSurface(null);
    changeQueuedSkips([]);
    setQualityHint(null);
    setFrameType("label");
  }

  /** Put a scan from before a reload back: its session, the sides it has and the server's ask. */
  const restoreScan = useCallback(
    (status: CaptureStatusResponse, photos: readonly BottleSurface[], stored: StoredScan) => {
      const { captureId, nextFrame } = status;
      // A start already on its way belongs to no scan now.
      scanRef.current += 1;
      sessionPromiseRef.current = Promise.resolve(captureId);
      setLockedBottleCapture(true);
      dispatch({ type: "session_started", captureId, status: status.status });
      if (stored.barcode) dispatch({ type: "barcode_detected", barcode: stored.barcode });
      sessionRef.current = { ...sessionRef.current, captureId, status: status.status, barcode: stored.barcode };
      const frames: CaptureFrameEntry[] = photos.map((surface) => ({
        localId: `restored-${surface}`,
        frameType: BOTTLE_SURFACE_FRAME_TYPE[surface],
        dataUrl: "",
        quality: { surface },
        status: "uploaded",
        attempts: 1,
      }));
      framesRef.current = frames;
      dispatchFrames({ type: "restored", frames });
      setReadSoFar(stored.readSoFar);
      let flow = applyBottle({ type: "session_started", nextFrame });
      for (const surface of photos) flow = applyBottle({ type: "frame_uploaded", surface, nextFrame });
      for (const surface of status.skipped ?? []) flow = applyBottle({ type: "surface_skipped", surface, nextFrame });
      return flow;
    },
    [applyBottle],
  );

  /**
   * A brand change applies to the next session. One already started without photos is dropped so
   * the prompts follow the new brand right away; with photos the change waits for the next bottle.
   */
  function restartUnusedSession() {
    const started = sessionRef.current.captureId !== null || sessionPromiseRef.current !== null;
    if (started && framesRef.current.length === 0 && !sessionRef.current.verdict) resetScan();
  }

  function handleConfirmBatchBrand(next: { brand: string; finish: string | null; collection: string | null }) {
    setStickyHints({ ...EMPTY_STICKY_HINTS, ...next }, true);
    restartUnusedSession();
    // Start the session now so the catalog spelling of the brand and the first prompt come back.
    if (bottleSequence && !resuming && !sessionRef.current.captureId) {
      const scan = scanRef.current;
      void ensureSession(null).catch(() => {
        if (scanRef.current !== scan) return;
        dispatch({ type: "failed", error: "Couldn't reach the server yet. It will retry with your first photo." });
      });
    }
  }

  function handleBatchDone() {
    setStickyHints(EMPTY_STICKY_HINTS, true);
    restartUnusedSession();
  }

  function handleSwitchBrand(read: CaptureBrandRef) {
    setStickyHints(switchBrand(stickyRef.current, read), true);
  }

  return {
    captureMode,
    flagsFailed,
    retryFlags,
    bottleSequence,
    bottleSequenceRef,
    captureReadyRef,
    session,
    dispatch,
    sessionRef,
    sessionPromiseRef,
    scanRef,
    scanPlaceRef,
    scanDispatch,
    ensureSession,
    resetScan,
    resuming,
    setResuming,
    restoreScan,
    dismissSession,
    frames,
    dispatchFrames,
    framesRef,
    uploadChainRef,
    frameType,
    setFrameType,
    bottle,
    bottleRef,
    applyBottle,
    bottleKey,
    setBottleKey,
    doneBarcodeRef,
    activeViewRef,
    manualSurface,
    setManualSurface,
    queuedSkips,
    queuedSkipsRef,
    changeQueuedSkips,
    selectSurface,
    readSoFar,
    setReadSoFar,
    qualityHint,
    setQualityHint,
    hints,
    setHints,
    clearHints,
    sticky,
    stickyRef,
    stickyUserRef,
    setStickyHints,
    handleConfirmBatchBrand,
    handleBatchDone,
    handleSwitchBrand,
    cameraFlash,
    setCameraFlash,
    notice,
    setNotice,
    lateFailure,
    setLateFailure,
    failedAction,
    setFailedAction,
    failAction,
    snapshotRef,
    loadSnapshot,
    dupeCheckedRef,
    shelfSavedRef,
    verdictFunnel,
    scanNextRef,
    runRef,
    frameLimit,
    setFrameLimit,
    verdictRef,
    cameraSectionRef,
    scrollToVerdict,
  };
}

export type BottleScan = ReturnType<typeof useBottleScan>;
