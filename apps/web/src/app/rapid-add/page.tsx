"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef } from "react";
import { batchHeaderLabel } from "swatchwatch-shared";
import { cn } from "@/lib/utils";
import { buildFinishOptions } from "@/lib/finish-options";
import { useReferenceData } from "@/hooks/use-reference-data";
import { useServerWarmUp } from "@/hooks/use-server-warm-up";
import { focusNext } from "@/lib/focus-next";
import { isKeptEntry } from "@/lib/rapid-add-shelf";
import { trackEvent } from "@/lib/telemetry";
import { RunPlaceLine } from "@/components/storage/run-place-line";
import { useRunPlace } from "@/hooks/use-run-place";
import { useUserFeatures } from "@/lib/use-user-features";
import { manualAddHref, verdictHeadline } from "@/lib/capture-verdict";
import { autoShutterArrival, canAddFrame, frameCapMessage } from "@/lib/rapid-add-flow";
import { BottleReadPanel } from "@/components/rapid-add/bottle-read-panel";
import { CameraCapture } from "@/components/rapid-add/camera-capture";
import { FrameStrip } from "@/components/rapid-add/frame-strip";
import { BatchBrandField } from "@/components/rapid-add/batch-brand-field";
import { BottlePromptPanel } from "@/components/rapid-add/bottle-prompt-panel";
import { CaptureQuestionPanel } from "@/components/rapid-add/capture-question-panel";
import { VerdictCard } from "@/components/rapid-add/verdict-card";
import { ShelfList } from "@/components/rapid-add/shelf-list";
import { InventoryModeSwitch, InventoryRunBar } from "@/components/rapid-add/inventory-mode";
import { ReviewPass } from "@/components/rapid-add/review-pass";
import { InstallPrompt } from "@/components/install-prompt";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useBottleScan } from "@/hooks/rapid-add/use-bottle-scan";
import { useBottleCheck } from "@/hooks/rapid-add/use-bottle-check";
import { useScanPhotos } from "@/hooks/rapid-add/use-scan-photos";
import { useScanShelf } from "@/hooks/rapid-add/use-scan-shelf";
import { useScanResume } from "@/hooks/rapid-add/use-scan-resume";
import { useVerdictActions } from "@/hooks/rapid-add/use-verdict-actions";
import { useInventoryRun } from "@/hooks/rapid-add/use-inventory-run";
import { useShelfReview } from "@/hooks/rapid-add/use-shelf-review";
import { useCaptureView } from "@/hooks/rapid-add/use-capture-view";
import {
  ScanError,
  SavedNoticeLine,
  LateFailureLine,
  ResumeNote,
  ShelfError,
  ScannedBarcodeLine,
} from "@/components/rapid-add/scan-messages";
import { ScanHintsForm } from "@/components/rapid-add/scan-hints-form";
import { FieldNote } from "@/components/rapid-add/field-note";
import { FindMatchBar } from "@/components/rapid-add/find-match-bar";

/**
 * On a phone the result sits over the page, so it is seen without scrolling and the camera stays put.
 * No margin or padding under the card: its buttons stick to the bottom of the sheet (#856).
 */
const VERDICT_SHEET_CLASS =
  "max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-40 max-md:mb-0 max-md:max-h-[70dvh] max-md:landscape:[@media(max-height:500px)]:max-h-[90dvh] max-md:overflow-y-auto max-md:overscroll-contain max-md:rounded-t-2xl max-md:border-t max-md:bg-card max-md:pr-(--safe-right) max-md:pl-(--safe-left) max-md:shadow-float";

/**
 * Rapid Add. The page only lays things out: the scan lives in `useBottleScan`, and the other hooks
 * in `hooks/rapid-add/` work on it. Their order matters, because their effects run in it.
 */
export default function RapidAddPage() {
  useServerWarmUp();
  const { finishTypes } = useReferenceData();
  const finishOptions = useMemo(() => buildFinishOptions(finishTypes), [finishTypes]);
  const scan = useBottleScan();
  const check = useBottleCheck(scan);
  const photos = useScanPhotos(scan, check);
  const scanShelf = useScanShelf(scan);
  const resume = useScanResume(scan, check, scanShelf.shelfKey);
  const actions = useVerdictActions(scan, check, scanShelf);
  const inventory = useInventoryRun(scan, photos, scanShelf, actions);
  const review = useShelfReview(scanShelf, inventory);
  const view = useCaptureView(scan);
  const features = useUserFeatures();
  const puttingIn = useRunPlace();
  const {
    captureMode,
    resuming,
    flagsFailed,
    retryFlags,
    bottleSequence,
    session,
    frames,
    frameType,
    setFrameType,
    bottle,
    bottleKey,
    selectSurface,
    queuedSkips,
    readSoFar,
    qualityHint,
    hints,
    setHints,
    sticky,
    handleConfirmBatchBrand,
    handleBatchDone,
    handleSwitchBrand,
    notice,
    lateFailure,
    failedAction,
    setFailedAction,
    verdictRef,
    cameraSectionRef,
    scrollToVerdict,
  } = scan;
  const { runBottleCheck, handleSkipSurface } = check;
  const { handleCapture, handleRetryFrame, handleRetryFailedFrames, removeFailedFrames } = photos;
  const { shelf, shelfPendingKey, shelfError, shelfNote, trackShelf, handleShelfAction, handleShelfUndo, handleClearShelf } =
    scanShelf;
  const {
    handleFinalize,
    handleRetryResolve,
    handleAnswer,
    handleQuestionAction,
    handlePhotographLabel,
    handleAddToCollection,
    handleAddToWishlist,
    handleCreate,
    handlePick,
    handleNoneOfThese,
    handleUndoQuantity,
    handleUndoSave,
    handleNearDupeLink,
    handleScanNext,
    handleStartOver,
  } = actions;
  const {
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
  } = view;

  // A new result (or a new answer on the same card) is shown and announced: focus moves to the card,
  // unless the user is typing.
  const resultHeadline = session.verdict ? verdictHeadline(session.verdict) : null;
  useEffect(() => {
    if (!resultHeadline) return;
    scrollToVerdict();
    if (document.activeElement?.matches("input, textarea")) return;
    verdictRef.current?.querySelector("section")?.focus({ preventScroll: true });
  }, [resultHeadline, scrollToVerdict, verdictRef]);
  // On a phone the card's buttons stay on screen while its end does not (#856): a failed save is said
  // under the card, so it is brought into view.
  const verdictErrorRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (session.error) verdictErrorRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [session.error]);
  // On a phone the switch and the title take the room the camera needs while a bin is gone through.
  const inRun = inventory.on;
  useEffect(() => {
    if (inRun) cameraSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [inRun, cameraSectionRef]);
  // Out of the review: its buttons are gone, so the focus goes to where the run goes on.
  const reviewing = review.step.at !== "closed";
  const wasReviewingRef = useRef(false);
  useEffect(() => {
    if (wasReviewingRef.current && !reviewing) {
      focusNext("[data-run-next]", "#inventory-mode");
      if (inRun) cameraSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    wasReviewingRef.current = reviewing;
  }, [reviewing, inRun, cameraSectionRef]);
  const showAddFrames = bottleSequence && session.verdict?.kind === "add";
  const batchBrandConfirmed = batchHeaderLabel(sticky) !== null;
  const batchBrandField = bottleSequence ? (
    <BatchBrandField
      hints={sticky}
      finishOptions={finishOptions}
      onConfirm={handleConfirmBatchBrand}
      onDone={handleBatchDone}
    />
  ) : null;

  const findMatchHint = !captureMode.ready
    ? flagsFailed
      ? "Not connected yet."
      : "Getting ready…"
    : frameSummary.uploading > 0
      ? "Reading your photos…"
      : !canAddFrame(frames)
        ? frameCapMessage({ bottleSequence })
        : bottleSequence
          ? inventory.on
            ? "Bottles we're sure about are added without a tap."
            : "Nothing is added until you tap Add."
          : "A match is added to your collection; if you already own it you can undo the extra bottle.";
  const retryAction = failedAction && failedAction.message === session.error && !busy ? failedAction : null;
  const retry =
    phase === "resolving" && !busy && session.captureId
      ? () => void handleRetryResolve()
      : retryAction
        ? () => {
            setFailedAction(null);
            retryAction.retry();
          }
        : canRetryFrames
          ? handleRetryFailedFrames
          : undefined;
  // Without the flags the page cannot know which flow to run, and the old one adds without asking (#716).
  const startOverResumed = () => {
    resume.startOver();
    handleStartOver();
  };
  // The line about a scan that was brought back has its own "Start over": one is enough (#1039).
  const resumeOffersStartOver =
    resume.failure !== null || (Boolean(resume.note) && !notice && phase === "collecting" && canStartOver);
  const errorAlert =
    !captureMode.ready && flagsFailed ? (
      <ScanError
        message="Couldn't reach the server, so scanning can't start yet. Check your connection."
        onRetry={retryFlags}
      />
    ) : resume.failure ? (
      <ScanError message={resume.failure} onRetry={resume.retry} />
    ) : session.error ? (
      <ScanError message={session.error} onRetry={retry} />
    ) : null;
  const undoAdd = (key: string, via: "notice" | "shelf") => {
    const entry = shelf.entries.find((candidate) => candidate.key === key);
    if (!entry) return;
    // The automatic add of an inventory run has an undo of its own.
    const undone = entry.auto === "added" ? inventory.undo(entry, via) : handleShelfUndo(entry);
    void undone.then(() =>
      via === "shelf"
        ? focusNext(`[data-shelf-entry="${CSS.escape(key)}"] button`, "[data-run-next]")
        : focusNext("[data-run-next]", "#inventory-mode"),
    );
  };
  /** Clear leaves what waits, and what this run can still undo. */
  const keptRun = inventory.on ? inventory.run : null;
  const keptCount = shelf.entries.filter((entry) => isKeptEntry(entry, keptRun)).length;
  const frameStrip = (
    <FrameStrip frames={frames} onRetry={handleRetryFrame} onRemove={(localId) => removeFailedFrames([localId])} />
  );

  const modeSwitch = inventory.available ? <InventoryModeSwitch inventory={inventory} /> : null;

  const header = (
    <div className="flex items-center justify-between gap-3 md:items-start">
      <div>
        <h1 className="heading-page">Rapid Add</h1>
        <p className="hidden text-muted-foreground md:block landscape:[@media(max-height:500px)]:hidden">
          Take photos of a bottle to see if you already own it — or add it in one tap.
        </p>
      </div>
      {features.manualAdd && (
        <Button asChild variant="outline" size="sm">
          <Link href={manualAddHref({})}>Add manually</Link>
        </Button>
      )}
    </div>
  );

  // The review takes the camera's place; the scan in progress is kept and goes on after it.
  if (reviewing) {
    return (
      <div className="mx-auto max-w-3xl space-y-3 pb-16 md:space-y-5 pointer-coarse:[&_button]:min-h-11">
        {header}
        <ReviewPass review={review} inventory={inventory} entries={shelf.entries} />
      </div>
    );
  }

  return (
    <div
      className={cn(
        "mx-auto max-w-3xl space-y-3 pb-16 md:space-y-5 pointer-coarse:[&_button]:min-h-11",
        // Room to scroll everything out from under the result sheet.
        verdictAsSheet && "max-md:pb-[70dvh] max-md:landscape:[@media(max-height:500px)]:pb-[90dvh]",
      )}
    >
      {header}

      {/* Always there, so a result is said also when focus stays in a field the user is typing in. */}
      <p role="status" className="sr-only">
        {resultHeadline}
      </p>
      {session.verdict && (
        <div ref={verdictRef} className={cn("scroll-mt-4", verdictAsSheet && VERDICT_SHEET_CLASS)}>
          <VerdictCard
            verdict={session.verdict}
            captureId={session.captureId}
            quantityRestored={session.quantityRestored}
            undoing={session.busy === "undoing"}
            busy={session.busy}
            onUndoQuantity={() => void handleUndoQuantity()}
            onAddToCollection={handleAddToCollection}
            onNearDupeLink={handleNearDupeLink}
            onAddToWishlist={(verdict) => void handleAddToWishlist(verdict)}
            onPhotographLabel={handlePhotographLabel}
            onPick={handlePick}
            onNoneOfThese={handleNoneOfThese}
            onCreate={(verdict, edits, status) => void handleCreate(verdict, edits, status)}
            onSwitchBrand={handleSwitchBrand}
            frameStrip={showAddFrames ? frameStrip : undefined}
            onScanNext={handleScanNext}
          />
          {/* A failed Add / Wishlist / create shows right under the card whose buttons retry it. */}
          {errorAlert && (
            <div ref={verdictErrorRef} className={cn("scroll-mb-3", verdictAsSheet ? "mt-3 max-md:px-4 max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))]" : "mt-3")}>
              {errorAlert}
            </div>
          )}
        </div>
      )}

      <Card ref={cameraSectionRef} className="scroll-mt-2 py-3 md:py-6 landscape:[@media(max-height:500px)]:py-3">
        <CardContent className="space-y-3 px-3 md:space-y-4 md:px-6 landscape:[@media(max-height:500px)]:flex landscape:[@media(max-height:500px)]:flex-col">
          {batchBrandConfirmed && batchBrandField}
          {puttingIn && <RunPlaceLine place={puttingIn} />}

          <InventoryRunBar
            inventory={inventory}
            onReview={review.start}
            onUndo={(key) => undoAdd(key, "notice")}
          />
          <SavedNoticeLine notice={session.verdict ? null : notice} onUndo={() => void handleUndoSave()} />
          {resume.failure ? (
            <ResumeNote text="Your last scan is waiting." onStartOver={startOverResumed} />
          ) : (
            resume.note && !notice && phase === "collecting" && (
              <ResumeNote text={resume.note} onStartOver={canStartOver ? startOverResumed : undefined} />
            )
          )}
          {lateFailure && <LateFailureLine message={lateFailure} />}

          {bottleSequence && phase === "collecting" && (
            // Sideways the picture and the shutter come first; the hint on the picture says what to show.
            <div className="landscape:[@media(max-height:500px)]:order-last">
              <BottlePromptPanel
                // Nothing is asked for while the match is looked up: the last ask would flash by.
                view={activeView}
                busyText={resuming ? "Picking up your last scan…" : matching ? "Finding your polish…" : null}
                reading={readingPhotos}
                captured={[...bottle.captured, ...pending]}
                skipped={[...bottle.skipped, ...queuedSkips]}
                nothingToCheck={nothingToCheck}
                disabled={captureBusy}
                onSelectSurface={selectSurface}
                onSkip={() => activeView && handleSkipSurface(activeView.surface)}
              />
            </div>
          )}

          <CameraCapture
            scanBarcodes={scanning && captureMode.ready && !resuming && !inventory.paused}
            captureDisabled={
              !captureMode.ready ||
              resuming ||
              inventory.paused ||
              phase === "verdict" ||
              phase === "resolving" ||
              !hasRoomForFrame ||
              (bottleSequence && (!activeView || captureBusy))
            }
            frameType={activeView?.frameType ?? frameType}
            onFrameTypeChange={setFrameType}
            hideFrameTypeOptions={bottleSequence || !captureMode.ready}
            onCapture={handleCapture}
            scanKey={bottleKey}
            autoCaptureKey={inventory.paused ? null : autoCaptureKey}
            autoCaptureArrival={
              bottleSequence
                ? autoShutterArrival({ frames, surface: activeView?.surface ?? null, nextBottle: inventory.nextBottle })
                : "empty"
            }
            onAutoShutter={(report) => trackEvent("rapid_add.auto_shutter", { ...report, blockers: JSON.stringify(report.blockers) })}
            guide={cameraGuide}
            status={viewfinderStatus}
            onCameraError={(kind) => trackEvent("rapid_add.camera_error", { kind })}
            // What went wrong, and how to go on, between the picture and the shutter.
            // A run that hit the hour's photo limit says so itself, with the time to carry on.
            notice={phase !== "verdict" && !inventory.limit ? errorAlert : null}
          />

          {!showAddFrames && frameStrip}

          {bottleSequence && phase === "collecting" && (
            <BottleReadPanel summary={readSoFar} liveBarcode={session.barcode?.gtin ?? null} />
          )}

          {/* "What we've read" already shows the barcode while the bottle sequence collects. */}
          {badge && !(bottleSequence && phase === "collecting") && <ScannedBarcodeLine badge={badge} />}
          {session.labelRequested && phase === "collecting" && (
            <p className="text-sm text-muted-foreground">
              Now snap the front label, then tap Find match. We&apos;ll remember this barcode for next time.
            </p>
          )}
          {qualityHint && phase === "collecting" && (
            <FieldNote>{qualityHint}</FieldNote>
          )}
        </CardContent>
      </Card>

      {phase === "question" && session.question && (
        <CaptureQuestionPanel
          key={session.question.id}
          question={session.question}
          busy={busy}
          onAnswer={(answer, displayHint) => void handleAnswer(answer, displayHint)}
          onSkip={() => void handleAnswer("skip")}
          onAction={handleQuestionAction}
        />
      )}

      {/* In one place, on or off (#1039). Not above the camera: a small phone has no room for it there (#674). */}
      {modeSwitch}

      {phase !== "verdict" && (
        <FindMatchBar
          matching={matching}
          primary={!bottleSequence || (!activeView && !readingPhotos)}
          disabled={!finalizeEnabled || !captureMode.ready || resuming}
          hint={findMatchHint}
          onFindMatch={() => (bottleSequence ? void runBottleCheck() : void handleFinalize())}
          onStartOver={canStartOver && !resumeOffersStartOver ? handleStartOver : undefined}
          startOverDisabled={session.busy === "finalizing"}
        />
      )}

      {/* Like the brand: below the camera until it is set, on top of it for as long as it is. */}
      {features.storagePlaces && !puttingIn && <RunPlaceLine place={null} />}
      {!batchBrandConfirmed && batchBrandField}

      <ShelfList
        entries={shelf.entries}
        repeatKey={shelf.repeatKey}
        note={shelfNote}
        pendingKey={shelfPendingKey ?? inventory.undoingKey}
        currentKey={session.verdict ? shelf.currentKey : null}
        savingKeys={inventory.saving}
        review={inventory.waiting.length > 0 ? { count: inventory.waiting.length, onReview: review.start } : undefined}
        onAction={(entry, action) => {
          if (action === "review") review.open(entry);
          else if (action === "undo") undoAdd(entry.key, "shelf");
          else void handleShelfAction(entry, action);
        }}
        onManualAdd={(entry) => trackShelf("manual", entry)}
        clear={keptCount === 0 ? "all" : keptCount < shelf.entries.length ? "finished" : null}
        onClear={() => handleClearShelf(keptRun)}
      />
      {shelfError && <ShelfError message={shelfError} />}

      {phase !== "verdict" && (
        <ScanHintsForm
          hints={hints}
          finishOptions={finishOptions}
          locked={session.captureId !== null}
          onChange={(change) => setHints((current) => ({ ...current, ...change }))}
        />
      )}

      <InstallPrompt />
    </div>
  );
}
