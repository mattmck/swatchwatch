"use client";

import { useEffect } from "react";
import { deriveBottleCaptureView } from "swatchwatch-shared";
import { verdictHeadline } from "@/lib/capture-verdict";
import { viewForSurface } from "@/lib/bottle-rapid-add";
import {
  canAddFrame,
  pendingSurfaces,
  canCheck,
  canFinalize,
  rapidAddPhase,
  scanBadge,
  summarizeFrames,
  supersededFrames,
} from "@/lib/rapid-add-flow";
import {
  defaultCameraGuide,
  type CameraGuide,
  type ViewfinderStatus,
} from "@/components/rapid-add/camera-capture";
import type { BottleScan } from "@/hooks/rapid-add/use-bottle-scan";

/** What the page shows for the scan as it is now: the side to photograph, the camera's status, what can be tapped. */
export function useCaptureView(scan: BottleScan) {
  const {
    captureMode,
    flagsFailed,
    bottleSequence,
    session,
    frames,
    frameType,
    bottle,
    activeViewRef,
    manualSurface,
    queuedSkips,
    hints,
    sticky,
    cameraFlash,
    scrollToVerdict,
  } = scan;

  const phase = rapidAddPhase(session);
  const frameSummary = summarizeFrames(frames);
  const hasHints = Boolean(hints.brand.trim() || hints.shadeName.trim());
  const finalizeEnabled = (bottleSequence ? canCheck : canFinalize)({ frames, session, hasHints });
  const badge = phase === "verdict" ? null : scanBadge(session);
  // Keeps scanning after a read, so a repeat read or the next bottle gets an answer (`planLiveBarcode`).
  const scanning = phase !== "resolving";
  const busy = session.busy !== null;

  // The next side is asked for as soon as a photo is taken, while the server still reads it.
  const pending = bottleSequence ? pendingSurfaces(frames) : [];
  const capturePlan = bottleSequence
    ? deriveBottleCaptureView(bottle, { brandKnown: Boolean(sticky.brandId), pending: [...pending, ...queuedSkips] })
    : { view: null, reading: false };
  /** A skip on its way passes its side over like a photo does, but nothing is being read for it. */
  const readingPhotos = pending.length > 0;
  const bottleView = capturePlan.view;
  const activeView = manualSurface && bottleSequence ? viewForSurface(manualSurface, bottleView) : bottleView;
  /** Starting the session does not hold up the next photo in the bottle sequence; anything else does. */
  const captureBusy = bottleSequence ? busy && session.busy !== "starting" : busy;
  useEffect(() => {
    activeViewRef.current = activeView;
  });
  const matching =
    session.busy === "finalizing" ||
    session.busy === "resolving" ||
    (bottleSequence && session.busy === "checking");
  // One auto-shot per prompt: the key changes with every frame taken, so the next prompt re-arms it.
  // Off while a photo has failed: the prompt goes back to that side, and the shutter would
  // otherwise take it again and again while there is no connection.
  const autoCaptureKey =
    phase !== "collecting" || captureBusy || frameSummary.failed > 0
      ? null
      : bottleSequence
        ? activeView
          ? `${frames.length}:${activeView.surface}`
          : null
        : session.labelRequested
          ? `${frames.length}:label`
          : null;
  // The outline follows what is asked for: the bottle prompt's surface, the label after an unknown
  // barcode, else the frame type chip. Barcodes are read anywhere in the frame whatever it shows.
  const cameraGuide: CameraGuide =
    bottleSequence && activeView
      ? activeView.surface
      : session.labelRequested
        ? "label"
        : defaultCameraGuide(frameType);
  // In the bottle sequence a read barcode is one clue, not the end: say what is still happening
  // instead of a green "Scanned", which reads as done.
  const sequenceStatus: ViewfinderStatus | null =
    bottleSequence && phase === "collecting"
      ? matching
        ? { tone: "info", text: "Finding your polish…" }
        : readingPhotos
          ? { tone: "info", text: activeView ? "Reading that photo… keep going" : "Reading your photos…" }
          : badge && activeView
            ? { tone: "info", text: "Barcode read. A few photos to go." }
            : null
      : null;
  /** Every result but the create card (a form) is short enough to sit over the camera on a phone. */
  const verdictAsSheet = session.verdict !== null && session.verdict.kind !== "create_card";
  const viewfinderStatus: ViewfinderStatus | null =
    cameraFlash ??
    (!captureMode.ready && !flagsFailed ? { tone: "info", text: "Getting ready…" } : null) ??
    sequenceStatus ??
    // A result in the sheet is on screen already; only the form further up the page needs pointing at.
    (session.verdict
      ? verdictAsSheet
        ? null
        : { tone: "success", text: verdictHeadline(session.verdict), action: { label: "See result", onClick: scrollToVerdict } }
      : badge
        ? { tone: "success", text: badge.checking ? `Scanned ${badge.gtin} — checking…` : `Scanned ${badge.gtin}` }
        : null);

  const canRetryFrames = phase === "collecting" && !busy && frames.some((f) => f.status === "failed" && !f.retake);
  const canStartOver =
    phase !== "verdict" &&
    (phase !== "collecting" ||
      frames.length > 0 ||
      session.barcode !== null ||
      session.error !== null ||
      bottle.skipped.length > 0);
  const nothingToCheck = bottle.captured.length + pending.length === 0 && !session.barcode && !hasHints;
  /** At the frame cap a retake still fits when it replaces a failed photo of the same side. */
  const hasRoomForFrame = canAddFrame(
    frames.filter((f) => !supersededFrames(frames, activeView?.surface ?? null).includes(f.localId)),
  );

  return {
    phase,
    frameSummary,
    finalizeEnabled,
    badge,
    scanning,
    busy,
    pending,
    readingPhotos,
    activeView,
    captureBusy,
    matching,
    autoCaptureKey,
    cameraGuide,
    viewfinderStatus,
    verdictAsSheet,
    canRetryFrames,
    canStartOver,
    nothingToCheck,
    hasRoomForFrame,
  };
}
