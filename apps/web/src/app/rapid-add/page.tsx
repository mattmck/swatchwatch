"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  EMPTY_STICKY_HINTS,
  INITIAL_BOTTLE_FLOW_STATE,
  bottleFlowReducer,
  createPolishRequestFromCard,
  deriveBottleCaptureView,
  isBatchMode,
  onlyOptionalBoxLeft,
  serverWantsNoMoreFrames,
  shouldAutoCheck,
  surfaceFromQuality,
  switchBrand,
  withBrandEcho,
  type BottleFlowAction,
  type BottleCameraView,
  type BottleSurface,
  type CaptureBrandRef,
  type CaptureCheckCandidate,
  type CaptureCheckResponse,
  type CaptureReadSummary,
  type CaptureFrameType,
  type CreateCardEdits,
  type FinishName,
  type Polish,
  type StickyHints,
  resolveDisplayHex,
  batchHeaderLabel,
} from "swatchwatch-shared";
import { AlertCircle, CircleCheck, Loader2, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  addCaptureFrame,
  answerCaptureQuestion,
  checkCapture,
  createPolish,
  dismissCapture,
  finalizeCapture,
  getCaptureStatus,
  getCurrentUserId,
  getPolishDupeHints,
  getPolishDupes,
  listAllPolishes,
  startCapture,
  getPolish,
  updatePolish,
} from "@/lib/api";
import { buildFinishOptions } from "@/lib/finish-options";
import { useReferenceData } from "@/hooks/use-reference-data";
import { useServerWarmUp } from "@/hooks/use-server-warm-up";
import { trackEvent } from "@/lib/telemetry";
import { createVerdictFunnel, isSavingVerdict } from "@/lib/rapid-add-verdict-events";
import {
  NEAR_DUPE_CARD_MAX,
  NEAR_DUPE_OUTCOMES,
  buildOwnershipSnapshot,
  checkedFromNearDupe,
  manualAddHref,
  ownedEntryAfterVerdict,
  resolveCaptureVerdict,
  verdictHeadline,
  resolveNearDupeVerdict,
  verdictFromBottleCheck,
  verdictFromCheck,
  withOwnedEntry,
  type CaptureVerdict,
  type CheckedVerdict,
  type CreateCardVerdict,
  type NearDupeChoice,
  type NearDupeVerdict,
  type OwnershipSnapshot,
  type PickVerdict,
} from "@/lib/capture-verdict";
import {
  bottleAddQuantity,
  savedNotice,
  type SavedNotice,
  bottleEvidence,
  echoMatchesBatch,
  verdictAfterBottleAdd,
  verdictAfterCreate,
  verdictFromPickedCandidate,
  viewForSurface,
} from "@/lib/bottle-rapid-add";
import { readStickyHints, safeLocalStorage, writeStickyHints } from "@/lib/sticky-hints-store";
import { useFeatureFlagsState } from "@/lib/use-feature-flags";
import {
  ADD_GUARD_EVENTS,
  addGuardTelemetry,
  readSuppressedGuardKeys,
  safeSessionStorage,
  shadeGuardKey,
} from "@/lib/add-guard";
import { trackDupeWarningOutcome, trackDupeWarningShown } from "@/lib/metrics-events";
import {
  actionFailureMessage,
  autoShutterArrival,
  buildFrameQuality,
  buildStartMetadata,
  canAddFrame,
  canCheckBarcodeFromMetadata,
  canUseBarcodeStill,
  FRAME_UPLOAD_TIMEOUT_MS,
  frameUploadFailureMessage,
  isDoneBottleInView,
  photoNeedsRetake,
  pendingSurfaces,
  surfaceAlreadyPending,
  withTimeout,
  shouldCheckBarcodeFrame,
  stillFrameTarget,
  canCheck,
  canFinalize,
  dispatchWhileCurrent,
  failureReason,
  frameCapMessage,
  framesReducer,
  lateFailureMessage,
  INITIAL_SESSION_STATE,
  MATCH_REQUEST_TIMEOUT_MS,
  planLiveBarcode,
  QUICK_REQUEST_TIMEOUT_MS,
  rapidAddPhase,
  requestFailureMessage,
  RequestTimeoutError,
  resolveCaptureMode,
  runCheckOnce,
  scanBadge,
  sessionReducer,
  summarizeFrames,
  supersededFrames,
  type CaptureFrameEntry,
  type QuestionAction,
  type RapidAddAction,
  type SessionAction,
} from "@/lib/rapid-add-flow";
import { guideRegionForFrame } from "@/lib/guide-region";
import { assessFrameQuality, FRAME_QUALITY_WARNING_COPY } from "@/lib/camera";
import {
  EMPTY_SHELF,
  manualSaveNotice,
  readShelf,
  safeShelfStorage,
  shelfActionEvent,
  shelfDupeFromHint,
  shelfQuantity,
  shelfEntryFromVerdict,
  shelfNeedsDupeCheck,
  shelfReducer,
  shelfStartsEntry,
  shelfStorageKey,
  takeManualSave,
  writeShelf,
  type ShelfActed,
  type ShelfEntry,
  type ShelfQuickAction,
  type ShelfTelemetryAction,
} from "@/lib/rapid-add-shelf";
import type { ScannedBarcode } from "@/lib/barcode-scan";
import { detailHref } from "@/lib/detail-href";
import { BottleReadPanel } from "@/components/rapid-add/bottle-read-panel";
import {
  CameraCapture,
  defaultCameraGuide,
  type CameraCaptureEvent,
  type CameraGuide,
  type ViewfinderStatus,
} from "@/components/rapid-add/camera-capture";
import { FrameStrip } from "@/components/rapid-add/frame-strip";
import { BatchBrandField } from "@/components/rapid-add/batch-brand-field";
import { BottlePromptPanel } from "@/components/rapid-add/bottle-prompt-panel";
import { CaptureQuestionPanel } from "@/components/rapid-add/capture-question-panel";
import { VerdictCard } from "@/components/rapid-add/verdict-card";
import { ShelfList } from "@/components/rapid-add/shelf-list";
import { InstallPrompt } from "@/components/install-prompt";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function newLocalId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Funnel extras for a near-dupe verdict (no PII: the catalog shade id only). */
function nearDupeDetails(verdict: NearDupeVerdict) {
  return addGuardTelemetry({
    surface: "rapid-add",
    intent: "own",
    guardKey: shadeGuardKey(verdict.shadeId),
    response: verdict.dupes,
  });
}

/** The match is saved, but its result did not load. */
const RESULT_FAILURE = {
  what: "Couldn't load the result",
  next: "Try again.",
  fallback: "Couldn't load the result. Try again.",
};

/** How long a repeat-read or "still checking" message stays over the camera. */
/** On a phone the result sits over the page, so it is seen without scrolling and the camera stays put. */
const VERDICT_SHEET_CLASS =
  "max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-40 max-md:max-h-[70dvh] max-md:overflow-y-auto max-md:overscroll-contain max-md:rounded-t-2xl max-md:border-t max-md:bg-background max-md:p-3 max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))] max-md:shadow-[0_-12px_40px_rgba(0,0,0,0.25)]";

const CAMERA_FLASH_MS = 2500;

export default function RapidAddPage() {
  useServerWarmUp();
  const { finishTypes } = useReferenceData();
  const finishOptions = useMemo(() => buildFinishOptions(finishTypes), [finishTypes]);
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
  /** A surface the user jumped to with a chip, until the next photo is taken. */
  const [manualSurface, setManualSurface] = useState<BottleSurface | null>(null);

  const [brandHint, setBrandHint] = useState("");
  const [shadeHint, setShadeHint] = useState("");
  const [finishHint, setFinishHint] = useState<FinishName | "">("");
  const [collectionHint, setCollectionHint] = useState("");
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
  const handleCaptureRef = useRef<(event: CameraCaptureEvent) => void>(() => {});

  const [session, dispatch] = useReducer(sessionReducer, INITIAL_SESSION_STATE);
  const [frames, dispatchFrames] = useReducer(framesReducer, []);
  /** The last action that failed and how to run it again; shown while its message is the error. */
  const [failedAction, setFailedAction] = useState<{ message: string; retry: () => void } | null>(null);
  const phase = rapidAddPhase(session);
  const frameSummary = summarizeFrames(frames);
  const hasHints = Boolean(brandHint.trim() || shadeHint.trim());

  // Shelf mode: verdicts across scans, in localStorage per user (7-day expiry, wiped on sign-out).
  const [shelf, dispatchShelf] = useReducer(shelfReducer, EMPTY_SHELF);
  const [shelfKey, setShelfKey] = useState<string | null>(null);
  const [shelfPendingKey, setShelfPendingKey] = useState<string | null>(null);
  const [shelfError, setShelfError] = useState<string | null>(null);
  const nearDupeReportedRef = useRef<NearDupeVerdict | null>(null);
  /** Barcode of the bottle just added or passed on, while it may still be in view. */
  const doneBarcodeRef = useRef<{ gtin: string; at: number } | null>(null);
  /** The result of a save after which the next bottle starts by itself. */
  const advanceRef = useRef<CaptureVerdict | null>(null);
  const [notice, setNotice] = useState<SavedNotice | null>(null);
  /** A save that failed after the user went on to the next bottle (#789). */
  const [lateFailure, setLateFailure] = useState<string | null>(null);
  const lateFailureRef = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    // The user can be anywhere on the page by now (#865).
    if (lateFailure) lateFailureRef.current?.scrollIntoView({ block: "nearest" });
  }, [lateFailure]);
  /** Bottle count a shelf action is setting, by entry: a retry sets the same one, never one more. */
  const shelfTargetRef = useRef(new Map<string, number>());
  /** Shades saved from the shelf during this scan: what its card says about them is out of date (#855). */
  const shelfSavedRef = useRef(new Set<string>());
  /** Bottle count a card's Add is setting: a retry sets the same one, never one more. */
  const cardTargetRef = useRef(new WeakMap<CaptureVerdict, number>());
  /** The pick list the user has already answered (a candidate, or "None of these"). */
  const answeredPickRef = useRef<PickVerdict | null>(null);
  // `rapid_add.verdict`: one event per verdict shown and one for what the user did with it.
  const [verdictFunnel] = useState(() => createVerdictFunnel(trackEvent));
  const shelfRef = useRef(shelf);
  useEffect(() => {
    shelfRef.current = shelf;
  });

  // Latest values for async callbacks that outlive a render.
  const sessionRef = useRef(session);
  const framesRef = useRef(frames);
  const hintsRef = useRef({ brand: brandHint, shadeName: shadeHint, finish: finishHint, collection: collectionHint });
  const captureReadyRef = useRef(captureMode.ready);
  const bottleSequenceRef = useRef(bottleSequence);
  const bottleRef = useRef(bottle);
  const stickyRef = useRef(sticky);
  const stickyUserRef = useRef<string | null>(null);
  const activeViewRef = useRef<BottleCameraView | null>(null);
  useEffect(() => {
    sessionRef.current = session;
    framesRef.current = frames;
    hintsRef.current = { brand: brandHint, shadeName: shadeHint, finish: finishHint, collection: collectionHint };
    bottleSequenceRef.current = bottleSequence;
    captureReadyRef.current = captureMode.ready;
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
  /** Bumped when a scan is abandoned, so a slow request of the old scan never lands on the next one. */
  const scanRef = useRef(0);
  /** Changes when the user leaves a bottle: a photo the camera is still reading stays behind (#854). */
  const [bottleKey, setBottleKey] = useState(0);
  /** The scan whose bottle check is running (`runCheckOnce`). */
  const bottleCheckRef = useRef<number | null>(null);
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

  useEffect(() => {
    let cancelled = false;
    void withTimeout(getCurrentUserId(), QUICK_REQUEST_TIMEOUT_MS)
      .catch(() => null)
      .then((userId) => {
        if (cancelled) return;
        const user = userId === null ? null : String(userId);
        const key = shelfStorageKey(user);
        dispatchShelf({ type: "hydrated", entries: readShelf(safeShelfStorage(), key) });
        // Back from the manual form: say what it saved, and put it on the shelf (#786).
        const saved = takeManualSave(safeSessionStorage());
        if (saved) {
          dispatchShelf({ type: "manual_saved", save: saved });
          setNotice(manualSaveNotice(saved));
        }
        setShelfKey(key);
        stickyUserRef.current = user;
        setStickyHints(readStickyHints(safeLocalStorage(), user), false);
      });
    return () => {
      cancelled = true;
    };
  }, [setStickyHints]);
  useEffect(() => {
    if (shelfKey) writeShelf(safeShelfStorage(), shelfKey, shelf.entries);
  }, [shelf.entries, shelfKey]);

  const trackShelf = useCallback((action: ShelfTelemetryAction, entry?: ShelfEntry) => {
    const event = shelfActionEvent(action, shelfRef.current.entries.length, entry?.verdict);
    trackEvent(event.name, event.properties);
  }, []);

  /** Shades whose owned dupes the verdict card already looked up this page session. */
  const dupeCheckedRef = useRef(new Set<string>());

  /** Near-dupe check for a new catalog shade; failures leave it "New". */
  const checkShelfDupe = useCallback((entry: ShelfEntry) => {
    if (!entry.shadeId || !shelfNeedsDupeCheck(entry)) return;
    const shadeId = entry.shadeId;
    void getPolishDupeHints([shadeId]).then(
      (res) => {
        const dupe = shelfDupeFromHint(res.results[shadeId]);
        if (dupe) dispatchShelf({ type: "dupe_resolved", key: entry.key, dupe });
      },
      () => undefined,
    );
  }, []);

  // Every verdict lands on the shelf: the first of a scan adds (or re-flags) an entry, later
  // ones (Add / ♡ / undo on the card, a label photo after an unknown barcode) update it.
  useEffect(() => {
    if (!session.verdict || !shelfKey) return;
    const entry = shelfEntryFromVerdict(session.verdict, {
      captureId: session.captureId,
      now: Date.now(),
      quantityRestored: session.quantityRestored,
    });
    if (!entry) return;
    const current = shelfRef.current;
    const starts = shelfStartsEntry(current);
    const repeat = starts && current.entries.some((e) => e.key === entry.key);
    dispatchShelf({
      type: "verdict",
      entry,
      clearActed: session.verdict.kind === "owned" && session.quantityRestored,
    });
    if (repeat) trackShelf("repeat_scan", entry);
    else if (starts && !(entry.shadeId && dupeCheckedRef.current.has(entry.shadeId))) checkShelfDupe(entry);
  }, [session.verdict, session.quantityRestored, session.captureId, shelfKey, trackShelf, checkShelfDupe]);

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

  /**
   * Show a verdict from a read-only check (nothing is added yet). A shade the user doesn't own
   * first gets its near-dupe lookup (one call, 2 s cap, never blocking), and the answer is
   * remembered so the shelf doesn't ask again.
   */
  const presentVerdict = useCallback(async (base: CaptureVerdict | null, barcode: ScannedBarcode | null) => {
    const scan = scanRef.current;
    let verdict = base;
    if (base) {
      const result = await resolveNearDupeVerdict(base, {
        suppressed: readSuppressedGuardKeys(safeSessionStorage()),
        loadDupes: (shadeId) => getPolishDupes(shadeId, { limit: NEAR_DUPE_CARD_MAX }),
      });
      if (scanRef.current !== scan) return;
      verdict = result.verdict;
      if (result.answered && base.kind === "checked" && base.shadeId) dupeCheckedRef.current.add(base.shadeId);
      if (result.failure) {
        trackEvent(ADD_GUARD_EVENTS.checkFailed, {
          page: "rapid-add",
          intent: "own",
          shade: base.kind === "checked" ? (base.shadeId ?? "new") : "new",
          reason: result.failure.reason,
        });
      }
      if (verdict?.kind === "near_dupe") {
        trackDupeWarningShown({
          surface: "rapid_add",
          response: verdict.dupes,
          details: nearDupeDetails(verdict),
        });
      }
    }
    dispatch({ type: "verdict_resolved", verdict });
    // Before the render: a photo or skip answered right now must not start another check.
    sessionRef.current = { ...sessionRef.current, verdict };
    if (verdict) {
      verdictFunnel.shown(verdict, { barcodeEngine: barcode?.engine ?? null, frames: framesRef.current.length });
    }
  }, [verdictFunnel]);

  /** Check the bottle sequence's photos (read-only) and show the verdict: match, pick, create card or not found. */
  const runBottleCheck = useCallback(
    () =>
      runCheckOnce({
        running: bottleCheckRef,
        currentScan: () => scanRef.current,
        hasVerdict: () => sessionRef.current.verdict !== null,
        dispatch,
        check: async (isCurrent, apply) => {
          const captureId = await ensureSession(sessionRef.current.barcode);
          if (!isCurrent()) return;
          apply({ type: "busy", busy: "checking" });
          const check = await withTimeout(checkCapture(captureId), MATCH_REQUEST_TIMEOUT_MS);
          if (!isCurrent()) return;
          applyBottle({ type: "check_received", nextFrame: check.nextFrame, brandConflict: check.brandConflict });
          if (check.readSoFar) setReadSoFar(check.readSoFar);
          const barcode = sessionRef.current.barcode;
          await presentVerdict(
            verdictFromBottleCheck(check, { afterNoneOfThese: false, evidence: bottleEvidence(check, barcode?.gtin) }),
            barcode,
          );
        },
        failure: (error) => `Couldn't check that bottle: ${failureReason(error)}. Tap Find match.`,
      }),
    [ensureSession, applyBottle, presentVerdict],
  );

  const checkBarcode = useCallback(
    async (captureId: string, barcode: ScannedBarcode, check?: CaptureCheckResponse) => {
      // A slow check (or its timeout) of a scan the user left must not land on the next one.
      const scan = scanRef.current;
      const apply = dispatchWhileCurrent<SessionAction>(() => scanRef.current === scan, dispatch);
      try {
        apply({ type: "busy", busy: "checking" });
        const answer = check ?? (await withTimeout(checkCapture(captureId), MATCH_REQUEST_TIMEOUT_MS));
        if (scanRef.current !== scan) return;
        await presentVerdict(verdictFromCheck(answer, barcode), barcode);
      } catch (error) {
        apply({
          type: "failed",
          error: `Couldn't check that barcode: ${failureReason(error)}. Tap Find match.`,
        });
      }
    },
    [presentVerdict],
  );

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
        dispatchFrames({
          type: "upload_failed",
          localId: frame.localId,
          error: errorMessage(error, "Upload failed"),
          retake: photoNeedsRetake(error),
        });
        dispatch({ type: "failed", error: frameUploadFailureMessage(error) });
      }
    },
    [ensureSession, checkBarcode, applyBottle, runBottleCheck],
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
    [uploadFrame],
  );

  /** Take failed photos off the page, and their message with the last one. */
  const removeFailedFrames = useCallback((localIds: readonly string[]) => {
    const stale = new Set(localIds);
    if (stale.size === 0) return;
    framesRef.current = framesRef.current.filter((f) => !stale.has(f.localId));
    for (const localId of stale) dispatchFrames({ type: "removed", localId });
    if (!framesRef.current.some((f) => f.status === "failed")) dispatch({ type: "error_dismissed" });
  }, []);

  /** A retake of a side replaces its photos that never sent. */
  const dropSupersededFrames = useCallback(
    (surface: BottleSurface | null) => removeFailedFrames(supersededFrames(framesRef.current, surface)),
    [removeFailedFrames],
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
    [sendFrame, ensureSession, checkBarcode, scrollToVerdict, dropSupersededFrames],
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

  /**
   * Leave a scan that has no result: a wrong photo, or one that is stuck. The server counts the
   * session as abandoned, so nothing is sent.
   */
  function handleStartOver() {
    dispatchShelf({ type: "scan_ended" });
    setBottleKey((key) => key + 1);
    resetScan();
    cameraSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /** What a request of scan `scan` brings back is shown only while the user is still on that scan. */
  function scanDispatch(scan: number) {
    return dispatchWhileCurrent<SessionAction>(() => scanRef.current === scan, dispatch);
  }

  /**
   * `scan`: the scan the request belongs to; a result that comes back after the user left it
   * changes nothing on screen. `acted`: the verdict card whose Add ran finalize, when there is
   * one (its outcome is reported).
   */
  async function resolveVerdict(
    captureId: string,
    scan: number,
    displayHint?: string,
    acted?: CaptureVerdict | null,
  ) {
    const apply = scanDispatch(scan);
    const status = await withTimeout(getCaptureStatus(captureId), QUICK_REQUEST_TIMEOUT_MS);
    apply({
      type: "outcome_received",
      outcome: {
        status: status.status,
        acceptedEntityType: status.acceptedEntityType,
        acceptedEntityId: status.acceptedEntityId,
        metadata: status.metadata,
      },
    });
    if (status.status === "needs_question") {
      apply({ type: "status_received", status: status.status, question: status.question });
      return;
    }
    const snapshot = await (snapshotRef.current ?? loadSnapshot());
    const verdict = await resolveCaptureVerdict(status, snapshot, { displayHint });
    apply({ type: "verdict_resolved", verdict });
    if (verdict) {
      // A result of a scan the user left is not shown, so it is no verdict of its own (the add of
      // the card that ran finalize was reported when finalize answered).
      if (scanRef.current === scan) {
        verdictFunnel.finalized(
          verdict,
          { barcodeEngine: sessionRef.current.barcode?.engine ?? null, frames: framesRef.current.length },
          acted,
        );
      }
      // The collection changed either way.
      const entry = ownedEntryAfterVerdict(verdict);
      if (entry && snapshot) {
        snapshotRef.current = Promise.resolve(withOwnedEntry(snapshot, entry));
      }
    }
  }

  /** The match is saved but loading its verdict failed: fetch the result again. */
  async function handleRetryResolve() {
    const captureId = session.captureId;
    if (!captureId) return;
    const scan = scanRef.current;
    dispatch({ type: "busy", busy: "resolving" });
    try {
      await resolveVerdict(captureId, scan, undefined, session.verdict);
    } catch (error) {
      scanDispatch(scan)({ type: "failed", error: requestFailureMessage(error, RESULT_FAILURE) });
    }
  }

  async function handleFinalize() {
    const scan = scanRef.current;
    const shelfEntry = shelfRef.current.currentKey;
    // "Scan next" while this is on its way: the add is still saved and reported, but its result
    // (or its error) belongs to a bottle the user left and must not land on the next one.
    const apply = scanDispatch(scan);
    const verdict = session.verdict;
    let answered = false;
    dispatch({ type: "busy", busy: "finalizing" });
    try {
      const captureId = await ensureSession(session.barcode);
      apply({ type: "busy", busy: "finalizing" });
      const res = await withTimeout(finalizeCapture(captureId), MATCH_REQUEST_TIMEOUT_MS);
      answered = true;
      // A match is saved by finalize itself: the card's add counts even if loading its result fails.
      if (res.status === "matched") {
        verdictFunnel.outcome(verdict, "added");
        if (verdict && scanRef.current !== scan) markLateSave(shelfEntry, "added");
      }
      apply({ type: "status_received", status: res.status, question: res.question });
      if (res.status === "matched" || res.status === "unmatched") {
        await resolveVerdict(captureId, scan, undefined, verdict);
      }
    } catch (error) {
      // Add on a card, the user moved on or left by a link meanwhile, and it failed before
      // anything was saved (a verdict already counted as added keeps that outcome).
      verdictFunnel.saveFailed(verdict, scanRef.current !== scan);
      if (scanRef.current !== scan && verdict?.display && !answered) {
        setLateFailure(lateFailureMessage("add", verdict.display, error));
      }
      if (error instanceof RequestTimeoutError && verdict && !answered) {
        // Add on a verdict card: say so under the card, with its own Try again.
        if (scanRef.current === scan) failAction("add", error, () => void handleFinalize());
        return;
      }
      apply({
        type: "failed",
        error: requestFailureMessage(
          error,
          answered
            ? RESULT_FAILURE
            : { what: "Couldn't find a match", next: "Tap Find match.", fallback: "Matching failed. Try again." },
        ),
      });
    }
  }

  async function handleAnswer(answer: string, displayHint?: string) {
    const captureId = session.captureId;
    if (!captureId || !session.question) return;
    const questionId = session.question.id;
    let answered = false;
    const scan = scanRef.current;
    const apply = scanDispatch(scan);
    dispatch({ type: "busy", busy: "answering" });
    try {
      const res = await withTimeout(answerCaptureQuestion(captureId, { questionId, answer }), MATCH_REQUEST_TIMEOUT_MS);
      answered = true;
      apply({ type: "status_received", status: res.status, question: res.question });
      if (res.status === "matched" || res.status === "unmatched") {
        await resolveVerdict(captureId, scan, displayHint);
      }
    } catch (error) {
      apply({
        type: "failed",
        error: requestFailureMessage(
          error,
          answered
            ? RESULT_FAILURE
            : { what: "Couldn't send that answer", next: "Try again.", fallback: "Couldn't send that answer. Try again." },
        ),
      });
    }
  }

  /** Unknown barcode → label photo, in the same session so the barcode is learned on the match. */
  function handlePhotographLabel() {
    verdictFunnel.outcome(session.verdict, "label_photo");
    dispatch({ type: "label_requested" });
    setFrameType("label");
    cameraSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /** The funnel outcome of a near-dupe verdict (`dupe.warning_outcome`, once per verdict). */
  function reportNearDupeOutcome(verdict: NearDupeVerdict, choice: NearDupeChoice, via: string) {
    if (nearDupeReportedRef.current === verdict) return;
    nearDupeReportedRef.current = verdict;
    trackDupeWarningOutcome({
      surface: "rapid_add",
      response: verdict.dupes,
      outcome: NEAR_DUPE_OUTCOMES[choice],
      details: { ...nearDupeDetails(verdict), via },
    });
  }

  function handleAddToCollection() {
    const verdict = session.verdict;
    if (verdict?.kind === "near_dupe") reportNearDupeOutcome(verdict, "add_anyway", "button");
    // The guided sequence adds a catalog shade straight to the inventory; a SKU without a shade
    // (and the legacy path) still goes through finalize.
    if (bottleSequence && (verdict?.kind === "checked" || verdict?.kind === "near_dupe") && verdict.shadeId) {
      void handleBottleAdd(verdict);
    } else {
      void handleFinalize();
    }
  }

  /** The save of a bottle the user has left landed: its shelf entry shows it, its card is gone. */
  function markLateSave(key: string | null, acted: ShelfActed | undefined, quantity?: number) {
    if (key) dispatchShelf({ type: "acted", key, acted, quantity });
  }

  /** The card's polish as it is now, when its count matters or the shelf changed it; else null. */
  async function readIfStale(verdict: CheckedVerdict | NearDupeVerdict): Promise<Polish | null> {
    const { shadeId } = verdict;
    const counted = verdict.kind === "checked" && verdict.relationship === "owned";
    if (!shadeId || !(counted || shelfSavedRef.current.has(shadeId))) return null;
    return withTimeout(getPolish(shadeId), QUICK_REQUEST_TIMEOUT_MS);
  }

  async function handleBottleAdd(verdict: CheckedVerdict | NearDupeVerdict) {
    if (!verdict.shadeId) return;
    const scan = scanRef.current;
    const shelfEntry = shelfRef.current.currentKey;
    dispatch({ type: "busy", busy: "finalizing" });
    try {
      const current = await readIfStale(verdict);
      const tried = cardTargetRef.current.get(verdict);
      const quantity =
        tried === undefined || !current
          ? bottleAddQuantity(verdict, current)
          : Math.max(tried, shelfQuantity(current, "add"));
      cardTargetRef.current.set(verdict, quantity);
      // Safe to send again after a timeout: it sets the quantity, it does not count up.
      const updated = await withTimeout(
        updatePolish(verdict.shadeId, {
          status: "owned",
          quantity,
          captureId: session.captureId ?? undefined,
        }),
        QUICK_REQUEST_TIMEOUT_MS,
      );
      void loadSnapshot();
      verdictFunnel.outcome(verdict, "added");
      if (scanRef.current !== scan) {
        markLateSave(shelfEntry, quantity > 1 ? "bought_another" : "added", updated.quantity ?? quantity);
        return;
      }
      const result = verdictAfterBottleAdd(
        verdict.kind === "checked" && verdict.relationship === "owned" ? { ...verdict, quantity: quantity - 1 } : verdict,
        updated.inventoryItemId,
      );
      // "I didn't buy another" on the result card takes back this verdict's add.
      verdictFunnel.follows(result, verdict);
      showSaved(result);
    } catch (error) {
      // The user had moved on, or left by a link, while the add was on its way, and it failed:
      // nothing was saved.
      verdictFunnel.saveFailed(verdict, scanRef.current !== scan);
      if (scanRef.current !== scan) {
        setLateFailure(lateFailureMessage("add", verdict.display, error));
        return;
      }
      failAction("add", error, () => void handleBottleAdd(verdict));
    }
  }

  async function handleCreate(verdict: CreateCardVerdict, edits: CreateCardEdits, status: "owned" | "wishlist") {
    const scan = scanRef.current;
    dispatch({ type: "busy", busy: "creating" });
    try {
      const created = await withTimeout(
        createPolish(createPolishRequestFromCard(verdict.card, edits, status)),
        QUICK_REQUEST_TIMEOUT_MS,
      );
      // Show what was saved: after a timeout this can be the first try's polish, from before the
      // card was edited.
      edits = {
        ...edits,
        brand: created.brand,
        shadeName: created.name,
        hex: resolveDisplayHex(created) ?? edits.hex,
      };
      status = created.status === "wishlist" ? "wishlist" : "owned";
      void loadSnapshot();
      verdictFunnel.outcome(verdict, status === "owned" ? "added" : "wishlisted");
      if (scanRef.current !== scan) return;
      const result = verdictAfterCreate(created, verdict.card, edits, status);
      showSaved(result);
    } catch (error) {
      verdictFunnel.saveFailed(verdict, scanRef.current !== scan);
      if (scanRef.current !== scan) return;
      failAction(status === "owned" ? "create_owned" : "create_wishlist", error, () =>
        void handleCreate(verdict, edits, status),
      );
    }
  }

  /**
   * A pick list is answered once. The verdict that follows waits on the near-dupe lookup (up to
   * 2 s), and a second tap meanwhile must not show a second verdict.
   */
  function answerPick(verdict: PickVerdict): boolean {
    if (answeredPickRef.current === verdict) return false;
    answeredPickRef.current = verdict;
    // The card disables its rows while this is on.
    dispatch({ type: "busy", busy: "checking" });
    return true;
  }

  function handlePick(verdict: PickVerdict, candidate: CaptureCheckCandidate) {
    if (!answerPick(verdict)) return;
    verdictFunnel.outcome(verdict, "picked");
    void presentVerdict(verdictFromPickedCandidate(verdict.check, candidate), session.barcode);
  }

  function handleNoneOfThese(verdict: PickVerdict) {
    if (!answerPick(verdict)) return;
    verdictFunnel.outcome(verdict, "none_of_these");
    const evidence = bottleEvidence(verdict.check, session.barcode?.gtin);
    void presentVerdict(
      verdictFromBottleCheck(verdict.check, { afterNoneOfThese: true, evidence }),
      session.barcode,
    );
  }

  function handleSwitchBrand(read: CaptureBrandRef) {
    setStickyHints(switchBrand(stickyRef.current, read), true);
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
    setQualityHint(null);
    setFrameType("label");
  }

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
    if (bottleSequence && !sessionRef.current.captureId) {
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

  async function handleSkipSurface() {
    const surface = activeView?.surface;
    if (!surface) return;
    const scan = scanRef.current;
    dispatch({ type: "busy", busy: "skipping" });
    try {
      const captureId = await ensureSession(session.barcode);
      if (scanRef.current !== scan) return;
      dispatch({ type: "busy", busy: "skipping" });
      const res = await withTimeout(
        answerCaptureQuestion(captureId, { skipSurface: surface }),
        MATCH_REQUEST_TIMEOUT_MS,
      );
      if (scanRef.current !== scan) return;
      trackEvent("rapid_add.bottle_skip", { surface });
      const next = applyBottle({ type: "surface_skipped", surface, nextFrame: res.nextFrame });
      if (res.readSoFar) setReadSoFar(res.readSoFar);
      setManualSurface(null);
      dispatch({ type: "status_received", status: res.status, question: res.question });
      const uploaded = framesRef.current.filter((f) => f.status === "uploaded").length;
      const done =
        shouldAutoCheck(next, uploaded) ||
        (uploaded > 0 && onlyOptionalBoxLeft(next, { brandKnown: Boolean(stickyRef.current.brandId) }));
      if (done) await runBottleCheck();
    } catch (error) {
      if (scanRef.current !== scan) return;
      failAction("skip", error, () => void handleSkipSurface());
    }
  }

  async function handleAddToWishlist(verdict: CaptureVerdict) {
    if ((verdict.kind !== "checked" && verdict.kind !== "near_dupe") || !verdict.shadeId) return;
    if (verdict.kind === "near_dupe") reportNearDupeOutcome(verdict, "wishlist", "button");
    const checked: CheckedVerdict = verdict.kind === "near_dupe" ? checkedFromNearDupe(verdict) : verdict;
    const scan = scanRef.current;
    const shelfEntry = shelfRef.current.currentKey;
    dispatch({ type: "busy", busy: "wishlisting" });
    try {
      const current = await readIfStale(verdict);
      if (current?.status === "owned") {
        scanDispatch(scan)({ type: "failed", error: "You own this one now, so it stays in your collection." });
        return;
      }
      await withTimeout(
        updatePolish(verdict.shadeId, { status: "wishlist", captureId: session.captureId ?? undefined }),
        QUICK_REQUEST_TIMEOUT_MS,
      );
      verdictFunnel.outcome(verdict, "wishlisted");
      if (scanRef.current !== scan) {
        markLateSave(shelfEntry, "wishlisted");
        return;
      }
      const result: CheckedVerdict = { ...checked, relationship: "wishlisted", wishlistedNow: true };
      showSaved(result);
    } catch (error) {
      verdictFunnel.saveFailed(verdict, scanRef.current !== scan);
      if (scanRef.current !== scan) {
        setLateFailure(lateFailureMessage("wishlist", verdict.display, error));
        return;
      }
      failAction("wishlist", error, () => void handleAddToWishlist(verdict));
    }
  }

  function handleQuestionAction(action: QuestionAction) {
    setFrameType(action === "scan_barcode" ? "barcode" : "label");
    cameraSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function handleUndoQuantity() {
    const verdict = session.verdict;
    if (verdict?.kind !== "owned" || !verdict.shadeId) return;
    const scan = scanRef.current;
    const shelfEntry = shelfRef.current.currentKey;
    dispatch({ type: "busy", busy: "undoing" });
    try {
      await withTimeout(
        updatePolish(verdict.shadeId, { quantity: verdict.previousQuantity }),
        QUICK_REQUEST_TIMEOUT_MS,
      );
      verdictFunnel.undone(verdict);
      if (scanRef.current !== scan) {
        markLateSave(shelfEntry, undefined, verdict.previousQuantity);
        return;
      }
      dispatch({ type: "quantity_restored" });
      const snapshot = await snapshotRef.current;
      if (snapshot) {
        snapshotRef.current = Promise.resolve(
          withOwnedEntry(snapshot, {
            inventoryItemId: verdict.inventoryItemId,
            shadeId: verdict.shadeId,
            brand: "",
            name: verdict.display,
            quantity: verdict.previousQuantity,
            hex: verdict.hex,
          }),
        );
      }
    } catch (error) {
      if (scanRef.current !== scan) {
        setLateFailure(lateFailureMessage("undo", verdict.display, error));
        return;
      }
      failAction("undo", error, () => void handleUndoQuantity());
    }
  }

  async function handleShelfAction(entry: ShelfEntry, action: Exclude<ShelfQuickAction, "manual">) {
    setShelfPendingKey(entry.key);
    if (entry.shadeId) shelfSavedRef.current.add(entry.shadeId);
    setShelfError(null);
    setLateFailure(null);
    trackShelf(action, entry);
    const captureId = entry.captureId ?? undefined;
    try {
      if (entry.shadeId) {
        // The entry can be days old: act on the polish as it is now.
        const current = await withTimeout(getPolish(entry.shadeId), QUICK_REQUEST_TIMEOUT_MS);
        if (action === "wishlist") {
          if (current.status === "owned") {
            setShelfError("You own this one now, so it stays in your collection.");
            return;
          }
          await withTimeout(updatePolish(entry.shadeId, { status: "wishlist", captureId }), QUICK_REQUEST_TIMEOUT_MS);
          dispatchShelf({ type: "acted", key: entry.key, acted: "wishlisted" });
        } else {
          const tried = shelfTargetRef.current.get(entry.key);
          const quantity =
            tried === undefined ? shelfQuantity(current, action) : Math.max(tried, shelfQuantity(current, "add"));
          shelfTargetRef.current.set(entry.key, quantity);
          const updated = await withTimeout(
            updatePolish(entry.shadeId, { status: "owned", quantity, captureId }),
            QUICK_REQUEST_TIMEOUT_MS,
          );
          shelfTargetRef.current.delete(entry.key);
          dispatchShelf({
            type: "acted",
            key: entry.key,
            acted: action === "add" ? "added" : "bought_another",
            quantity: updated.quantity ?? quantity,
          });
        }
      } else if (action === "add" && entry.captureId) {
        // A barcode SKU without a shade: only its capture session can add it.
        const res = await withTimeout(finalizeCapture(entry.captureId), MATCH_REQUEST_TIMEOUT_MS);
        if (res.status !== "matched") throw new Error("That scan needs another look. Scan it again.");
        dispatchShelf({ type: "acted", key: entry.key, acted: "added" });
      }
      // Keep the ownership snapshot right for the next label scan.
      void loadSnapshot();
    } catch (error) {
      // The entry's buttons stay enabled, so tapping the same one again retries.
      setShelfError(actionFailureMessage(action, error));
    } finally {
      setShelfPendingKey(null);
    }
  }

  function handleClearShelf() {
    trackShelf("clear");
    dispatchShelf({ type: "cleared" });
    setShelfError(null);
  }

  /** On to the next bottle. `barcode`: the one read off the bottle the user is done with. */
  function leaveBottle(barcode: ScannedBarcode | null) {
    doneBarcodeRef.current = barcode ? { gtin: barcode.gtin, at: Date.now() } : null;
    dispatchShelf({ type: "scan_ended" });
    setBottleKey((key) => key + 1);
    resetScan();
  }

  /**
   * The result of a save. When it leaves nothing to do on its card, the line above the camera says
   * what was saved and the next bottle starts by itself (the effect below), one tap less.
   */
  function showSaved(result: CaptureVerdict) {
    const saved = savedNotice(result);
    if (saved) {
      setNotice(saved);
      advanceRef.current = result;
    }
    dispatch({ type: "verdict_resolved", verdict: result });
  }

  // Declared after the shelf effect, which records the result first (and needs `shelfKey`).
  useEffect(() => {
    const saved = session.verdict;
    if (!saved || !shelfKey || advanceRef.current !== saved) return;
    advanceRef.current = null;
    leaveBottle(session.barcode);
  });
  // Once the result is off the page: scrolling while it still sits above the camera goes past it.
  const readyForNext = notice !== null && session.verdict === null;
  useEffect(() => {
    if (readyForNext) cameraSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [readyForNext]);

  function handleScanNext() {
    // Cancel on a near-dupe verdict: nothing is added.
    const verdict = sessionRef.current.verdict;
    if (verdict?.kind === "near_dupe") reportNearDupeOutcome(verdict, "cancel", "scan_next");
    // Moving on from a verdict with nothing saved. A save still on its way reports its own outcome.
    if (!isSavingVerdict(sessionRef.current.busy)) verdictFunnel.outcome(verdict, "skipped");
    dismissSession();
    setNotice(null);
    setLateFailure(null);
    leaveBottle(sessionRef.current.barcode);
  }
  useEffect(() => {
    scanNextRef.current = handleScanNext;
  });

  const finalizeEnabled = (bottleSequence ? canCheck : canFinalize)({ frames, session, hasHints });
  const badge = phase === "verdict" ? null : scanBadge(session);
  // Keeps scanning after a read, so a repeat read or the next bottle gets an answer (`planLiveBarcode`).
  const scanning = phase !== "resolving";
  const busy = session.busy !== null;
  const hintsLocked = session.captureId !== null;

  // The next side is asked for as soon as a photo is taken, while the server still reads it.
  const pending = bottleSequence ? pendingSurfaces(frames) : [];
  const capturePlan = bottleSequence
    ? deriveBottleCaptureView(bottle, { brandKnown: Boolean(sticky.brandId), pending })
    : { view: null, reading: false };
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
  const showAddFrames = bottleSequence && session.verdict?.kind === "add";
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
        : capturePlan.reading
          ? { tone: "info", text: activeView ? "Reading that photo… keep going" : "Reading your photos…" }
          : badge && activeView
            ? { tone: "info", text: "Barcode read. A few photos to go." }
            : null
      : null;
  // A new result (or a new answer on the same card) is shown and announced: focus moves to the card,
  // unless the user is typing.
  const resultHeadline = session.verdict ? verdictHeadline(session.verdict) : null;
  useEffect(() => {
    if (!resultHeadline) return;
    scrollToVerdict();
    if (document.activeElement?.matches("input, textarea")) return;
    verdictRef.current?.querySelector("section")?.focus({ preventScroll: true });
  }, [resultHeadline, scrollToVerdict]);
  /** Every result but the create card (a form) is short enough to sit over the camera on a phone. */
  const verdictAsSheet = session.verdict !== null && session.verdict.kind !== "create_card";
  const batchBrandConfirmed = batchHeaderLabel(sticky) !== null;
  const batchBrandField = bottleSequence ? (
    <BatchBrandField
      hints={sticky}
      finishOptions={finishOptions}
      onConfirm={handleConfirmBatchBrand}
      onDone={handleBatchDone}
    />
  ) : null;

  const viewfinderStatus: ViewfinderStatus | null =
    cameraFlash ??
    (!captureMode.ready && !flagsFailed ? { tone: "info", text: "Getting ready…" } : null) ??
    sequenceStatus ??
    (session.verdict
      ? {
          tone: "success",
          text: verdictHeadline(session.verdict),
          action: verdictAsSheet ? undefined : { label: "See result", onClick: scrollToVerdict },
        }
      : badge
        ? { tone: "success", text: badge.checking ? `Scanned ${badge.gtin} — checking…` : `Scanned ${badge.gtin}` }
        : null);

  const retryAction = failedAction && failedAction.message === session.error && !busy ? failedAction : null;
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
  // Without the flags the page cannot know which flow to run, and the old one adds without asking (#716).
  const errorAlert = !captureMode.ready && flagsFailed ? (
    <div role="alert" className="flex flex-wrap items-start gap-2 text-sm text-destructive">
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">Couldn&apos;t reach the server, so scanning can&apos;t start yet. Check your connection.</span>
      <Button type="button" variant="outline" size="sm" onClick={retryFlags}>
        Try again
      </Button>
    </div>
  ) : session.error ? (
    <div role="alert" className="flex flex-wrap items-start gap-2 text-sm text-destructive">
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{session.error}</span>
      {phase === "resolving" && !busy && session.captureId ? (
        <Button type="button" variant="outline" size="sm" onClick={() => void handleRetryResolve()}>
          Try again
        </Button>
      ) : retryAction ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setFailedAction(null);
            retryAction.retry();
          }}
        >
          Try again
        </Button>
      ) : canRetryFrames ? (
        <Button type="button" variant="outline" size="sm" onClick={handleRetryFailedFrames}>
          Try again
        </Button>
      ) : null}
    </div>
  ) : null;

  return (
    <div
      className={cn(
        "mx-auto max-w-3xl space-y-3 pb-16 md:space-y-5 pointer-coarse:[&_button]:min-h-11",
        // Room to scroll everything out from under the result sheet.
        verdictAsSheet && "max-md:pb-[70dvh]",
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
          <Link href={manualAddHref({})}>Manual Add</Link>
        </Button>
      </div>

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
          onNearDupeLink={(verdict) => {
            reportNearDupeOutcome(verdict, "cancel", "dupe_link");
            // Followed while Add anyway / Wishlist is still on its way: that save reports its own
            // outcome, and a save that fails is then the skip.
            verdictFunnel.left(verdict, isSavingVerdict(session.busy));
          }}
          onAddToWishlist={(verdict) => void handleAddToWishlist(verdict)}
          onPhotographLabel={handlePhotographLabel}
          onPick={handlePick}
          onNoneOfThese={handleNoneOfThese}
          onCreate={(verdict, edits, status) => void handleCreate(verdict, edits, status)}
          onSwitchBrand={handleSwitchBrand}
          frameStrip={
            showAddFrames ? (
              <FrameStrip
                frames={frames}
                onRetry={handleRetryFrame}
                onRemove={(localId) => removeFailedFrames([localId])}
              />
            ) : undefined
          }
          onScanNext={handleScanNext}
        />
        {/* A failed Add / Wishlist / create shows right under the card whose buttons retry it. */}
        {errorAlert && <div className="mt-3">{errorAlert}</div>}
        </div>
      )}

      <Card ref={cameraSectionRef} className="scroll-mt-2 py-3 md:py-6 landscape:[@media(max-height:500px)]:py-3">
        <CardContent className="space-y-3 px-3 md:space-y-4 md:px-6 landscape:[@media(max-height:500px)]:flex landscape:[@media(max-height:500px)]:flex-col">
          {batchBrandConfirmed && batchBrandField}

          {/* Always there, so what appears in it is announced. */}
          <div role="status" className="empty:hidden">
            {notice && !session.verdict && (
              <p className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100">
                <CircleCheck className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                <span className="line-clamp-2 min-w-0 flex-1">
                  {notice.text}: <span className="font-medium">{notice.display}</span>
                </span>
                {notice.shadeId && (
                  <Link href={detailHref(notice.shadeId)} className="shrink-0 px-1 py-2 font-medium underline underline-offset-2">
                    View
                  </Link>
                )}
              </p>
            )}
          </div>

          {lateFailure && (
            // The margin keeps it clear of the page's sticky header.
            <p ref={lateFailureRef} role="alert" className="flex scroll-my-20 items-start gap-2 text-sm text-destructive">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">{lateFailure}</span>
            </p>
          )}

          {bottleSequence && phase === "collecting" && (
            // Sideways the picture and the shutter come first; the hint on the picture says what to show.
            <div className="landscape:[@media(max-height:500px)]:order-last">
              <BottlePromptPanel
                view={activeView}
                reading={capturePlan.reading || matching}
                captured={[...bottle.captured, ...pending]}
                skipped={bottle.skipped}
                nothingToCheck={nothingToCheck}
                disabled={busy || frameSummary.uploading > 0}
                onSelectSurface={(surface) => setManualSurface(surface)}
                onSkip={() => void handleSkipSurface()}
              />
            </div>
          )}

          <CameraCapture
            scanBarcodes={scanning && captureMode.ready}
            captureDisabled={
              !captureMode.ready ||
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

          {!showAddFrames && (
            <FrameStrip
              frames={frames}
              onRetry={handleRetryFrame}
              onRemove={(localId) => removeFailedFrames([localId])}
            />
          )}

          {bottleSequence && phase === "collecting" && (
            <BottleReadPanel summary={readSoFar} liveBarcode={session.barcode?.gtin ?? null} />
          )}

          {/* "What we've read" already shows the barcode while the bottle sequence collects. */}
          {badge && !(bottleSequence && phase === "collecting") && (
            <p
              role="status"
              className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100"
            >
              <CircleCheck className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
              <span>
                Scanned <span className="font-mono font-semibold">{badge.gtin}</span>
              </span>
              {badge.checking && (
                <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
                  <Loader2 className="size-3 animate-spin" aria-hidden /> Checking…
                </span>
              )}
            </p>
          )}
          {session.labelRequested && phase === "collecting" && (
            <p className="text-sm text-muted-foreground">
              Now snap the front label, then tap Find match. We&apos;ll remember this barcode for next time.
            </p>
          )}
          {qualityHint && phase === "collecting" && (
            <p className="text-xs text-amber-700 dark:text-amber-400">{qualityHint}</p>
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
        <div className="space-y-2">
          <Button
            type="button"
            variant="brand"
            size="lg"
            className="w-full"
            onClick={() => (bottleSequence ? void runBottleCheck() : void handleFinalize())}
            disabled={!finalizeEnabled || !captureMode.ready}
          >
            {matching ? <Loader2 className="animate-spin" aria-hidden /> : <Search aria-hidden />}
            {matching ? "Matching…" : "Find match"}
          </Button>
          <p className="text-center text-xs text-muted-foreground">
            {!captureMode.ready
              ? flagsFailed
                ? "Not connected yet."
                : "Getting ready…"
              : frameSummary.uploading > 0
              ? "Uploading frames…"
              : !canAddFrame(frames)
              ? frameCapMessage({ bottleSequence })
              : bottleSequence
                ? "Nothing is added until you tap Add."
                : "A match is added to your collection; if you already own it you can undo the extra bottle."}
          </p>
          {canStartOver && (
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              onClick={handleStartOver}
              disabled={session.busy === "finalizing"}
            >
              Start over
            </Button>
          )}
        </div>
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
      {shelfError && (
        <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">{shelfError}</span>
        </p>
      )}

      {phase !== "verdict" && (
        <details className="group rounded-xl border border-border/60 p-4">
          <summary className="cursor-pointer text-sm font-medium">Know the name? Add hints</summary>
          <div className="mt-3 space-y-3">
            <p className="text-xs text-muted-foreground">
              {hintsLocked
                ? "Hints are sent when a scan starts; they'll apply to your next scan."
                : "Brand and shade help when the label is hard to read. With hints alone, Find match works without a photo."}
            </p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Input
                aria-label="Brand hint"
                value={brandHint}
                disabled={hintsLocked}
                onChange={(e) => setBrandHint(e.target.value)}
                placeholder="Brand (e.g. OPI)"
              />
              <Input
                aria-label="Shade hint"
                value={shadeHint}
                disabled={hintsLocked}
                onChange={(e) => setShadeHint(e.target.value)}
                placeholder="Shade (e.g. Big Apple Red)"
              />
              <Select value={finishHint} onValueChange={(value) => setFinishHint(value)} disabled={hintsLocked}>
                <SelectTrigger aria-label="Finish hint">
                  <SelectValue placeholder="Optional finish hint" />
                </SelectTrigger>
                <SelectContent>
                  {finishOptions.map((finish) => (
                    <SelectItem key={finish.value} value={finish.value}>
                      {finish.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                aria-label="Collection hint"
                value={collectionHint}
                disabled={hintsLocked}
                onChange={(e) => setCollectionHint(e.target.value)}
                placeholder="Collection (optional)"
              />
            </div>
          </div>
        </details>
      )}

      <InstallPrompt />
    </div>
  );
}
