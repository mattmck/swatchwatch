"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef } from "react";
import { batchHeaderLabel } from "swatchwatch-shared";
import { cn } from "@/lib/utils";
import { buildFinishOptions } from "@/lib/finish-options";
import { useReferenceData } from "@/hooks/use-reference-data";
import { useServerWarmUp } from "@/hooks/use-server-warm-up";
import { trackEvent } from "@/lib/telemetry";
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
import { InstallPrompt } from "@/components/install-prompt";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useBottleScan } from "@/hooks/rapid-add/use-bottle-scan";
import { useBottleCheck } from "@/hooks/rapid-add/use-bottle-check";
import { useScanPhotos } from "@/hooks/rapid-add/use-scan-photos";
import { useScanShelf } from "@/hooks/rapid-add/use-scan-shelf";
import { useScanResume } from "@/hooks/rapid-add/use-scan-resume";
import { useVerdictActions } from "@/hooks/rapid-add/use-verdict-actions";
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
  "max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-40 max-md:mb-0 max-md:max-h-[70dvh] max-md:landscape:[@media(max-height:500px)]:max-h-[90dvh] max-md:overflow-y-auto max-md:overscroll-contain max-md:rounded-t-2xl max-md:border-t max-md:bg-card max-md:shadow-float";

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
  const view = useCaptureView(scan);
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
  const { shelf, shelfPendingKey, shelfError, trackShelf, handleShelfAction, handleClearShelf } = scanShelf;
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
          ? "Nothing is added until you tap Add."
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
  const frameStrip = (
    <FrameStrip frames={frames} onRetry={handleRetryFrame} onRemove={(localId) => removeFailedFrames([localId])} />
  );

  return (
    <div
      className={cn(
        "mx-auto max-w-3xl space-y-3 pb-16 md:space-y-5 pointer-coarse:[&_button]:min-h-11",
        // Room to scroll everything out from under the result sheet.
        verdictAsSheet && "max-md:pb-[70dvh] max-md:landscape:[@media(max-height:500px)]:pb-[90dvh]",
      )}
    >
      <div className="flex items-center justify-between gap-3 md:items-start">
        <div>
          <h1 className="heading-page">Rapid Add</h1>
          <p className="hidden text-muted-foreground md:block landscape:[@media(max-height:500px)]:hidden">
            Take photos of a bottle to see if you already own it — or add it in one tap.
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href={manualAddHref({})}>Add manually</Link>
        </Button>
      </div>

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
            scanBarcodes={scanning && captureMode.ready && !resuming}
            captureDisabled={
              !captureMode.ready ||
              resuming ||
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
            autoCaptureKey={autoCaptureKey}
            autoCaptureArrival={
              bottleSequence ? autoShutterArrival({ frames, surface: activeView?.surface ?? null }) : "empty"
            }
            onAutoShutter={(report) => trackEvent("rapid_add.auto_shutter", { ...report, blockers: JSON.stringify(report.blockers) })}
            guide={cameraGuide}
            status={viewfinderStatus}
            onCameraError={(kind) => trackEvent("rapid_add.camera_error", { kind })}
            // What went wrong, and how to go on, between the picture and the shutter.
            notice={phase !== "verdict" ? errorAlert : null}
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

      {phase !== "verdict" && (
        <FindMatchBar
          matching={matching}
          primary={!bottleSequence || (!activeView && !readingPhotos)}
          disabled={!finalizeEnabled || !captureMode.ready || resuming}
          hint={findMatchHint}
          onFindMatch={() => (bottleSequence ? void runBottleCheck() : void handleFinalize())}
          onStartOver={canStartOver ? handleStartOver : undefined}
          startOverDisabled={session.busy === "finalizing"}
        />
      )}

      {!batchBrandConfirmed && batchBrandField}

      <ShelfList
        entries={shelf.entries}
        repeatKey={shelf.repeatKey}
        pendingKey={shelfPendingKey}
        currentKey={session.verdict ? shelf.currentKey : null}
        onAction={(entry, action) => void handleShelfAction(entry, action)}
        onManualAdd={(entry) => trackShelf("manual", entry)}
        onClear={handleClearShelf}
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
