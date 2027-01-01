"use client";

import { useCallback, useEffect, useRef } from "react";
import {
  onlyOptionalBoxLeft,
  serverWantsNoMoreFrames,
  shouldAutoCheck,
  surfaceFromQuality,
  type BottleSurface,
} from "swatchwatch-shared";
import { addCaptureFrame } from "@/lib/api";
import { trackEvent } from "@/lib/telemetry";
import {
  buildFrameQuality,
  canAddFrame,
  canCheckBarcodeFromMetadata,
  canUseBarcodeStill,
  FRAME_UPLOAD_TIMEOUT_MS,
  frameLimitSeconds,
  frameUploadFailureMessage,
  isDoneBottleInView,
  isOwnBarcodeWhileCollecting,
  photoNeedsRetake,
  scanIsFull,
  surfaceAlreadyPending,
  withTimeout,
  shouldCheckBarcodeFrame,
  stillFrameTarget,
  frameCapMessage,
  planLiveBarcode,
  rapidAddPhase,
  requestFailureMessage,
  supersededFrames,
  type CaptureFrameEntry,
} from "@/lib/rapid-add-flow";
import { guideRegionForFrame } from "@/lib/guide-region";
import { runPlace } from "@/lib/run-place";
import { assessFrameQuality, FRAME_QUALITY_WARNING_COPY } from "@/lib/camera";
import type { ScannedBarcode } from "@/lib/barcode-scan";
import type { CameraCaptureEvent } from "@/components/rapid-add/camera-capture";
import type { BottleCheck } from "@/hooks/rapid-add/use-bottle-check";
import type { BottleScan } from "@/hooks/rapid-add/use-bottle-scan";

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function newLocalId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Photos and live barcode reads: what each one means for the scan, and sending them. */
export function useScanPhotos(scan: BottleScan, check: BottleCheck) {
  const {
    bottleSequenceRef,
    captureReadyRef,
    session,
    dispatch,
    sessionRef,
    scanRef,
    scanPlaceRef,
    ensureSession,
    frames,
    dispatchFrames,
    framesRef,
    uploadChainRef,
    bottleRef,
    applyBottle,
    doneBarcodeRef,
    activeViewRef,
    setManualSurface,
    setReadSoFar,
    setQualityHint,
    stickyRef,
    setCameraFlash,
    scanNextRef,
    frameLimit,
    setFrameLimit,
    runRef,
    scrollToVerdict,
  } = scan;
  const { runBottleCheck, checkBarcode } = check;

  const handleCaptureRef = useRef<(event: CameraCaptureEvent) => void>(() => {});

  const uploadFrame = useCallback(
    async (
      frame: Pick<CaptureFrameEntry, "localId" | "frameType" | "dataUrl" | "quality">,
      barcode: ScannedBarcode | null,
      ahead = false,
    ) => {
      const scan = scanRef.current;
      // Taken ahead of the server's answer, and that answer asked for nothing more (a barcode
      // matched, say): the photo is not needed, so it is dropped instead of read.
      if (ahead && serverWantsNoMoreFrames(bottleRef.current)) {
        framesRef.current = framesRef.current.filter((f) => f.localId !== frame.localId);
        dispatchFrames({ type: "dropped", localId: frame.localId });
        return;
      }
      try {
        const captureId = await ensureSession(barcode);
        const checking =
          frame.frameType === "barcode" &&
          shouldCheckBarcodeFrame(sessionRef.current, barcode, { bottleSequence: bottleSequenceRef.current });
        if (checking) dispatch({ type: "busy", busy: "checking" });
        // The next photo (bottle sequence) and Find match wait for this one, so it may not hang forever.
        const res = await withTimeout(
          addCaptureFrame(captureId, {
            frameType: frame.frameType,
            imageBlobUrl: frame.dataUrl,
            quality: frame.quality,
          }),
          FRAME_UPLOAD_TIMEOUT_MS,
        );
        // The scan was abandoned (Scan next) while this photo was being read: it belongs to no scan now.
        if (scanRef.current !== scan) return;
        // The ref too: what waits behind this photo (a skip) runs before the next render.
        framesRef.current = framesRef.current.map((f) => (f.localId === frame.localId ? { ...f, status: "uploaded" } : f));
        dispatchFrames({ type: "upload_succeeded", localId: frame.localId, frameId: res.frameId });
        if (res.readSoFar && scanRef.current === scan) setReadSoFar(res.readSoFar);
        if (checking && barcode) {
          await checkBarcode(captureId, barcode, res.check);
        } else if (bottleSequenceRef.current && scanRef.current === scan) {
          const next = applyBottle({
            type: "frame_uploaded",
            surface: surfaceFromQuality(frame.quality),
            nextFrame: res.nextFrame,
          });
          const uploaded =
            framesRef.current.filter((f) => f.status === "uploaded" && f.localId !== frame.localId).length + 1;
          // Once every photo taken has been read: check when the server wants nothing more, or
          // only the optional box (most bottles have none; waiting for a tap there looks stuck).
          const waiting = framesRef.current.some((f) => f.status === "uploading" && f.localId !== frame.localId);
          const done =
            shouldAutoCheck(next, uploaded) ||
            (!waiting && onlyOptionalBoxLeft(next, { brandKnown: Boolean(stickyRef.current.brandId) }));
          if (done) await runBottleCheck();
        }
      } catch (error) {
        // A failure of an abandoned scan's photo must not land on the next scan.
        if (scanRef.current !== scan) return;
        framesRef.current = framesRef.current.map((f) => (f.localId === frame.localId ? { ...f, status: "failed" } : f));
        dispatchFrames({
          type: "upload_failed",
          localId: frame.localId,
          error: errorMessage(error, "Upload failed"),
          retake: photoNeedsRetake(error) || scanIsFull(error),
        });
        dispatch({ type: "failed", error: frameUploadFailureMessage(error) });
        const wait = frameLimitSeconds(error);
        if (wait !== null) setFrameLimit({ until: Date.now() + wait * 1000 });
      }
    },
    [setFrameLimit, scanRef, bottleRef, framesRef, dispatchFrames, ensureSession, sessionRef, bottleSequenceRef, dispatch, setReadSoFar, checkBarcode, applyBottle, stickyRef, runBottleCheck],
  );

  /** Send a photo: at once on the legacy path, after the photos before it in the bottle sequence. */
  const sendFrame = useCallback(
    (frame: Pick<CaptureFrameEntry, "localId" | "frameType" | "dataUrl" | "quality">, barcode: ScannedBarcode | null) => {
      if (!bottleSequenceRef.current) {
        void uploadFrame(frame, barcode);
        return;
      }
      const scan = scanRef.current;
      // A photo of a side picked by hand once the server wants nothing more is always sent (#787).
      const ahead = !serverWantsNoMoreFrames(bottleRef.current);
      uploadChainRef.current = uploadChainRef.current.then(() =>
        // A photo of a scan that was abandoned meanwhile is never sent.
        scanRef.current === scan ? uploadFrame(frame, barcode, ahead) : undefined,
      );
    },
    [bottleRef, bottleSequenceRef, scanRef, uploadChainRef, uploadFrame],
  );

  /** Take failed photos off the page, and their message with the last one. */
  const removeFailedFrames = useCallback((localIds: readonly string[]) => {
    const stale = new Set(localIds);
    if (stale.size === 0) return;
    framesRef.current = framesRef.current.filter((f) => !stale.has(f.localId));
    for (const localId of stale) dispatchFrames({ type: "removed", localId });
    if (!framesRef.current.some((f) => f.status === "failed")) dispatch({ type: "error_dismissed" });
  }, [dispatch, dispatchFrames, framesRef]);

  /** A retake of a side replaces its photos that never sent. */
  const dropSupersededFrames = useCallback(
    (surface: BottleSurface | null) => removeFailedFrames(supersededFrames(framesRef.current, surface)),
    [framesRef, removeFailedFrames],
  );

  const handleCapture = useCallback(
    (event: CameraCaptureEvent) => {
      // Flags still loading: which path this scan takes isn't known yet, so nothing starts.
      if (!captureReadyRef.current) {
        if (event.trigger !== "live-scan") setCameraFlash({ tone: "info", text: "Getting ready… try again in a moment." });
        return;
      }
      if (event.trigger === "live-scan" && event.barcode) {
        const { gtin } = event.barcode;
        // The bottle just added or passed on is still in the user's hand.
        if (!sessionRef.current.barcode && isDoneBottleInView(doneBarcodeRef.current, gtin, Date.now())) {
          doneBarcodeRef.current = { gtin, at: Date.now() };
          setCameraFlash({ tone: "info", text: "Done with this one. Show the next bottle." });
          return;
        }
        // The bottle's own code is in view for most of its photos: the picture keeps saying how they go.
        if (bottleSequenceRef.current && isOwnBarcodeWhileCollecting(sessionRef.current, gtin)) return;
        const action = planLiveBarcode(sessionRef.current, gtin);
        switch (action) {
          case "repeat":
            // Photographing the label of an unknown barcode: the code is still in view, so stay quiet.
            if (sessionRef.current.labelRequested) return;
            setCameraFlash({
              tone: "info",
              text: "Already scanned this barcode",
              action:
                sessionRef.current.verdict?.kind === "create_card"
                  ? { label: "See result", onClick: scrollToVerdict }
                  : undefined,
            });
            return;
          case "wait":
            setCameraFlash({ tone: "info", text: "Still checking the last scan…" });
            return;
          case "finish_first":
            setCameraFlash({
              tone: "warning",
              // With no barcode read for this bottle yet, the one in view can be its own.
              text: sessionRef.current.barcode ? `Different barcode (${gtin})` : `Barcode in view (${gtin})`,
              action: {
                label: "Scan it instead",
                onClick: () => {
                  scanNextRef.current();
                  handleCaptureRef.current(event);
                },
              },
            });
            return;
          case "next_scan":
            scanNextRef.current();
            break;
          case "scan":
            break;
        }
      }
      const current = sessionRef.current;
      if (rapidAddPhase(current) === "verdict" || rapidAddPhase(current) === "resolving") return;
      scanPlaceRef.current = runPlace.get();
      if (event.barcode) {
        dispatch({ type: "barcode_detected", barcode: event.barcode });
        sessionRef.current = { ...sessionRef.current, barcode: event.barcode };
      }
      if (!event.frame) {
        // Read live but no snapshot: check the barcode from the session metadata alone.
        const barcode = event.barcode;
        if (canCheckBarcodeFromMetadata(sessionRef.current, barcode, { bottleSequence: bottleSequenceRef.current })) {
          dispatch({ type: "busy", busy: "checking" });
          const scan = scanRef.current;
          void ensureSession(barcode).then(
            (captureId) => (scanRef.current === scan ? checkBarcode(captureId, barcode) : undefined),
            (error: unknown) => {
              if (scanRef.current !== scan) return;
              dispatch({
                type: "failed",
                error: requestFailureMessage(error, {
                  what: "Couldn't start the scan",
                  next: "Tap Find match.",
                  fallback: "Couldn't start the scan.",
                }),
              });
            },
          );
        }
        return;
      }
      const target = stillFrameTarget(event, activeViewRef.current);
      // An auto shot of a side whose photo is already waiting (a barcode read just supplied it).
      if (bottleSequenceRef.current && event.trigger === "auto" && surfaceAlreadyPending(framesRef.current, target.surface)) {
        return;
      }
      if (event.trigger !== "live-scan") dropSupersededFrames(target.surface);
      if (!canAddFrame(framesRef.current)) {
        setCameraFlash({ tone: "info", text: frameCapMessage({ bottleSequence: bottleSequenceRef.current }) });
        return;
      }
      const warnings = assessFrameQuality(event.frame.metrics);
      setQualityHint(warnings.length ? FRAME_QUALITY_WARNING_COPY[warnings[0]] : null);

      const frame = {
        localId: newLocalId(),
        frameType: target.frameType,
        dataUrl: event.frame.dataUrl,
        quality: buildFrameQuality({
          source: event.source,
          width: event.frame.width,
          height: event.frame.height,
          sourceWidth: event.frame.sourceWidth,
          sourceHeight: event.frame.sourceHeight,
          metrics: event.frame.metrics,
          barcode: event.barcode,
          fileName: event.file?.name,
          mimeType: event.file?.type,
          fileSize: event.file?.size,
          surface: target.surface,
          guideRegion: guideRegionForFrame({
            bottleCapture: bottleSequenceRef.current,
            surface: target.surface,
            trigger: event.trigger,
            shown: event.shownGuide,
          }),
        }),
      };
      framesRef.current = [...framesRef.current, { ...frame, status: "uploading", attempts: 1 }];
      dispatchFrames({ type: "added", frame });
      // A surface picked by hand is for one photo.
      setManualSurface(null);
      // How each bottle photo was taken (a hold, a tap, an upload): the share of taps says how
      // well the auto-shutter serves people.
      if (bottleSequenceRef.current && event.trigger !== "live-scan") {
        trackEvent("rapid_add.bottle_photo", { trigger: event.trigger, surface: target.surface });
      }
      sendFrame(frame, event.barcode ?? sessionRef.current.barcode);

      // A barcode read off the bottom sticker: the same moment is the bottom photo too, so the
      // name on the sticker is read even though the user takes "barcode read" as that side done.
      // It is sent after the barcode frame, and dropped if the barcode already matched.
      const still = event.surfaceStill;
      const view = activeViewRef.current;
      if (
        event.trigger === "live-scan" &&
        still &&
        view &&
        canAddFrame(framesRef.current) &&
        !surfaceAlreadyPending(framesRef.current, view.surface) &&
        canUseBarcodeStill({
          bottleSequence: bottleSequenceRef.current,
          surface: view.surface,
          regionMetrics: still.regionMetrics,
        })
      ) {
        dropSupersededFrames(view.surface);
        const surfaceFrame = {
          localId: newLocalId(),
          frameType: view.frameType,
          dataUrl: still.frame.dataUrl,
          quality: buildFrameQuality({
            source: event.source,
            width: still.frame.width,
            height: still.frame.height,
            sourceWidth: still.frame.sourceWidth,
            sourceHeight: still.frame.sourceHeight,
            metrics: still.frame.metrics,
            barcode: event.barcode,
            surface: view.surface,
            guideRegion: guideRegionForFrame({
              bottleCapture: bottleSequenceRef.current,
              surface: view.surface,
              trigger: "auto",
              shown: still.shownGuide,
            }),
          }),
        };
        framesRef.current = [...framesRef.current, { ...surfaceFrame, status: "uploading", attempts: 1 }];
        dispatchFrames({ type: "added", frame: surfaceFrame });
        trackEvent("rapid_add.barcode_still_used", { surface: view.surface });
        sendFrame(surfaceFrame, event.barcode ?? sessionRef.current.barcode);
      }
    },
    [captureReadyRef, sessionRef, activeViewRef, bottleSequenceRef, framesRef, dropSupersededFrames, setQualityHint, dispatchFrames, setManualSurface, sendFrame, setCameraFlash, doneBarcodeRef, scrollToVerdict, scanNextRef, dispatch, scanRef, scanPlaceRef, ensureSession, checkBarcode],
  );
  useEffect(() => {
    handleCaptureRef.current = handleCapture;
  });

  function handleRetryFrame(localId: string) {
    const frame = frames.find((f) => f.localId === localId);
    if (!frame) return;
    dispatchFrames({ type: "upload_started", localId });
    dispatch({ type: "error_dismissed" });
    sendFrame(frame, session.barcode);
  }

  function handleRetryFailedFrames() {
    dispatch({ type: "error_dismissed" });
    for (const frame of frames.filter((f) => f.status === "failed" && !f.retake)) {
      dispatchFrames({ type: "upload_started", localId: frame.localId });
      sendFrame(frame, session.barcode);
    }
  }

  // The photo that hit the hourly limit goes by itself once there is room. After "Start over" or a new
  // bottle there is no failed photo left, and nothing is sent. An inventory run waits for a tap instead
  // (`carryOn`): it would go on taking photos of whatever the camera sees by then. When the mode is
  // switched off after this timer passed, `useInventoryRun` sends it.
  const retryFailedRef = useRef(handleRetryFailedFrames);
  useEffect(() => {
    retryFailedRef.current = handleRetryFailedFrames;
  });
  useEffect(() => {
    if (!frameLimit) return;
    const timer = setTimeout(() => {
      if (runRef.current) return;
      setFrameLimit(null);
      if (framesRef.current.some((f) => f.status === "failed" && !f.retake)) retryFailedRef.current();
    }, Math.max(0, frameLimit.until - Date.now()));
    return () => clearTimeout(timer);
  }, [frameLimit, setFrameLimit, runRef, framesRef]);

  return {
    handleCapture,
    handleRetryFrame,
    handleRetryFailedFrames,
    removeFailedFrames,
  };
}

export type ScanPhotos = ReturnType<typeof useScanPhotos>;
