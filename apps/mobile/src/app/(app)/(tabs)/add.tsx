import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { Linking, Platform, Pressable, ScrollView, TextInput, View, type LayoutChangeEvent } from "react-native";
import {
  bottleFlowReducer,
  createPolishRequestFromCard,
  deriveBottleCameraView,
  EMPTY_STICKY_HINTS,
  INITIAL_BOTTLE_FLOW_STATE,
  isBatchMode,
  shouldAutoCheck,
  surfaceFromQuality,
  switchBrand,
  withBrandEcho,
  type BottleSurface,
  type CaptureCheckCandidate,
  type CaptureCheckResponse,
  type CaptureFrameType,
  type CaptureReadSummary,
  type CreateCardEdits,
  type CreateCardModel,
  type Polish,
  type StickyHints,
  resolveDisplayHex,
} from "swatchwatch-shared";
import {
  addCaptureFrame,
  answerCaptureQuestion,
  ApiError,
  checkCapture,
  createPolish,
  dismissCapture,
  errorMessage,
  finalizeCapture,
  startCapture,
} from "@/api/client";
import { useAuth } from "@/auth/auth-provider";
import { BatchBrandBar, BottlePrompt } from "@/components/bottle-prompt";
import { BottleReadPanel } from "@/components/bottle-read-panel";
import { FrameStrip } from "@/components/frame-strip";
import { AppText, Button, Card, Chip, ErrorBanner, MIN_TOUCH_TARGET } from "@/components/ui";
import { ShelfList } from "@/components/shelf-list";
import { VerdictCard, type VerdictBusy } from "@/components/verdict-card";
import { fetchOwnedDupes } from "@/lib/add-guard";
import { readCache, writeCache } from "@/lib/api-cache";
import { outcomeUnknown } from "@/lib/collection-writes";
import { useFeatureFlags } from "@/lib/feature-flags";
import { guideOutlineRect, nativeGuideRegion } from "@/lib/guide-outline";
import { prepareJpeg } from "@/lib/image-prep";
import {
  buildFrameQuality,
  buildStartMetadata,
  canCheck,
  createdCandidate,
  deriveBottleVerdict,
  deriveVerdict,
  framesReducer,
  MAX_CAPTURE_FRAMES,
  NATIVE_BARCODE_TYPES,
  nativeShotTarget,
  normalizeNativeBarcode,
  shouldCheckLiveBarcode,
  shouldRetryUpload,
  summarizeFrames,
  UPLOAD_RETRY_DELAYS_MS,
  uploadFailureMessage,
  verdictForCandidate,
  withDupes,
  type CaptureFrameEntry,
  type NativeShotTrigger,
  type RapidAddVerdict,
  type ScannedBarcode,
} from "@/lib/rapid-add";
import { manualAddRoute, namedPolish } from "@/lib/manual-add";
import { CountChangedError } from "@/lib/polish-write";
import { isEarlierTry, savedEarlierText, savedOf } from "@/lib/saved-message";
import { readStickyHintsCache, stickyHintsWriter, writeStickyHintsCache } from "@/lib/sticky-hints";
import {
  countedElsewhere,
  EMPTY_SHELF,
  parseShelfEntries,
  SHELF_CACHE_KEY,
  shelfEntryFromVerdict,
  shelfReducer,
  shelfToStored,
  shelfWrite,
  type ShelfActed,
  type ShelfEntry,
  type ShelfQuickAction,
  type ShelfWrite,
  type UnansweredBottle,
} from "@/lib/shelf";
import { outdatedMessage } from "@/lib/status-change";
import { changePolish } from "@/lib/use-polish-status";
import { useEntryPoints } from "@/lib/use-user-features";
import { useTheme } from "@/theme/theme";

const FRAME_TYPES: { type: CaptureFrameType; label: string }[] = [
  { type: "label", label: "Label" },
  { type: "color", label: "Color" },
  { type: "barcode", label: "Barcode" },
];

type Busy = "checking" | "capturing" | null;

/** The outline on the preview when a photo was taken, for its `quality.guideRegion`. */
interface ShotGuide {
  trigger: NativeShotTrigger;
  /** The surface whose outline was drawn, or null. */
  drawn: BottleSurface | null;
  /** The preview's size in points, or null before it was laid out. */
  preview: { width: number; height: number } | null;
}

function newLocalId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Upgrade a "new to you" verdict to near-dupe when the shopper owns a close shade. */
async function enrich(verdict: RapidAddVerdict): Promise<RapidAddVerdict> {
  if (verdict.kind !== "add" || !verdict.candidate.shadeId) return verdict;
  return withDupes(verdict, await fetchOwnedDupes(verdict.candidate.shadeId));
}

/**
 * Rapid Add (web: `/rapid-add`), native: the rear camera scans retail barcodes on device;
 * frames (tagged barcode / label / color) go to `POST /api/capture/{id}/frame` with retry;
 * `POST /api/capture/{id}/check` answers "own it / on wishlist / near-dupe / new" read-only,
 * and only an explicit tap adds the polish.
 */
export default function RapidAddScreen() {
  const theme = useTheme();
  const { user } = useAuth();
  const scope = user ? String(user.userId) : null;
  const bottle = useFeatureFlags().bottleCapture;
  const show = useEntryPoints();
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const [focused, setFocused] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [frameType, setFrameType] = useState<CaptureFrameType>("label");
  const [frames, dispatchFrames] = useReducer(framesReducer, []);
  const [barcode, setBarcode] = useState<ScannedBarcode | null>(null);
  const [verdict, setVerdict] = useState<RapidAddVerdict | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [verdictBusy, setVerdictBusy] = useState<VerdictBusy>(null);
  const [error, setError] = useState<string | null>(null);
  const [showHints, setShowHints] = useState(false);
  const [brandHint, setBrandHint] = useState("");
  const [shadeHint, setShadeHint] = useState("");
  const [sessionStarted, setSessionStarted] = useState(false);
  const [shelf, dispatchShelf] = useReducer(shelfReducer, EMPTY_SHELF);
  /** User whose saved shelf has been loaded; nothing is written back before that. */
  const [shelfLoadedFor, setShelfLoadedFor] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [shelfBusyKey, setShelfBusyKey] = useState<string | null>(null);
  /** Shelf entry the scan in progress made, so its later Add / ♡ taps update that entry. */
  const shelfKeyRef = useRef<string | null>(null);

  // Values async callbacks need without re-creating them each render.
  const sessionPromise = useRef<Promise<string> | null>(null);
  const captureIdRef = useRef<string | null>(null);
  const barcodeLock = useRef(false);
  /** Bumped by "Scan next": async work from an earlier scan must not touch the new one. */
  const scanGeneration = useRef(0);
  /** Frames queued for this scan, counted when a photo starts so quick taps can't pass the cap. */
  const frameCount = useRef(0);
  const hintsRef = useRef({ brand: "", shadeName: "" });
  /** Each "I bought another" without an answer, by shade id: trying it again must not add a second bottle. */
  const unansweredBottles = useRef(new Map<string, UnansweredBottle>());
  /** The polishes this scan's create card named without getting an answer (`namedPolish`): one may be saved. */
  const unansweredCreates = useRef(new Set<string>());

  // Bottle sequence (BOTTLE_CAPTURE_ENABLED): prompts from the server, a remembered brand for
  // "going through one brand", and the create card. All unused while the flag is off.
  const [flow, dispatchFlow] = useReducer(bottleFlowReducer, INITIAL_BOTTLE_FLOW_STATE);
  const [sticky, setSticky] = useState<StickyHints>(EMPTY_STICKY_HINTS);
  const stickyRef = useRef<StickyHints>(EMPTY_STICKY_HINTS);
  /** A photo type picked under "More options", used for the next photo only. */
  const [manualType, setManualType] = useState<CaptureFrameType | null>(null);
  /** The scan's latest check response, so "None of these" can show the create card without a request. */
  const lastCheckRef = useRef<CaptureCheckResponse | null>(null);
  /** Set when a check has started since the last photo, so the auto-check runs once per photo. */
  const checkedRef = useRef(false);
  /** "What we've read": the latest `readSoFar` from a frame, check or skip response. */
  const [readSoFar, setReadSoFar] = useState<CaptureReadSummary | null>(null);
  /** The camera preview's size, to draw the outline and map it into the photo. */
  const [previewSize, setPreviewSize] = useState<{ width: number; height: number } | null>(null);

  const updateSticky = useCallback(
    (next: StickyHints, save = writeStickyHintsCache) => {
      stickyRef.current = next;
      setSticky(next);
      if (scope) void save(scope, next).catch(() => undefined);
    },
    [scope],
  );

  // The remembered brand comes back per user on launch (sign-out wipes it with the API cache).
  useEffect(() => {
    if (!scope || !bottle) return;
    let cancelled = false;
    void readStickyHintsCache(scope).then((hints) => {
      if (cancelled) return;
      stickyRef.current = hints;
      setSticky(hints);
    });
    return () => {
      cancelled = true;
    };
  }, [scope, bottle]);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  // The shelf is restored per user on launch and saved after every change (ids, names, hexes,
  // verdicts, GTINs and times only); sign-out wipes it with the rest of the API cache.
  useEffect(() => {
    if (!scope) return;
    let cancelled = false;
    void readCache<unknown>(scope, SHELF_CACHE_KEY).then((entry) => {
      if (cancelled) return;
      dispatchShelf({ type: "hydrated", entries: entry ? parseShelfEntries(entry.data) : [] });
      setShelfLoadedFor(scope);
    });
    return () => {
      cancelled = true;
    };
  }, [scope]);

  // Ages on the shelf ("2 min ago") refresh while the tab is open.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (scope && shelfLoadedFor === scope) void writeCache(scope, SHELF_CACHE_KEY, shelfToStored(shelf.entries));
  }, [scope, shelfLoadedFor, shelf.entries]);

  /** Record a final verdict on the shelf (a pick waits for the choice). */
  const recordVerdict = useCallback((verdict: RapidAddVerdict, gtin: string | undefined) => {
    const entry = shelfEntryFromVerdict(verdict, { gtin, captureId: captureIdRef.current, now: Date.now() });
    if (!entry) return;
    shelfKeyRef.current = entry.key;
    dispatchShelf({ type: "verdict", entry });
  }, []);

  const ensureSession = useCallback(
    (scanned: ScannedBarcode | null): Promise<string> => {
      if (!sessionPromise.current) {
        // Only the current scan's promise may write the refs: "Scan next" can replace it while
        // an older start request is still in flight.
        const saveHints = stickyHintsWriter();
        const promise: Promise<string> = startCapture({
          metadata: buildStartMetadata({
            barcode: scanned,
            hints: hintsRef.current,
            sticky: bottle ? stickyRef.current : null,
          }),
        }).then(
          (started) => {
            if (sessionPromise.current === promise) {
              captureIdRef.current = started.captureId;
              setSessionStarted(true);
              if (bottle) {
                dispatchFlow({ type: "session_started", brandHint: started.brandHint, nextFrame: started.nextFrame });
                // Remember the catalog brand the server matched for the remembered text (not a one-off typed hint).
                if (!hintsRef.current.brand.trim()) {
                  const echoed = withBrandEcho(stickyRef.current, started.brandHint);
                  if (echoed !== stickyRef.current) updateSticky(echoed, saveHints);
                }
              }
            }
            return started.captureId;
          },
          (err: unknown) => {
            if (sessionPromise.current === promise) sessionPromise.current = null;
            throw err;
          },
        );
        sessionPromise.current = promise;
      }
      return sessionPromise.current;
    },
    [bottle, updateSticky],
  );

  /**
   * Upload one frame; transient failures retry automatically, then it waits for a manual Retry.
   * The per-user frame cap (429 `capture_rate_limited`) is not retried and shows its own sentence.
   */
  const uploadFrame = useCallback(
    async (frame: Pick<CaptureFrameEntry, "localId" | "frameType" | "dataUrl" | "quality">, scanned: ScannedBarcode | null) => {
      const generation = scanGeneration.current;
      for (let attempt = 0; ; attempt += 1) {
        if (generation !== scanGeneration.current) return;
        try {
          const captureId = await ensureSession(scanned);
          if (generation !== scanGeneration.current) return;
          const res = await addCaptureFrame(captureId, {
            frameType: frame.frameType,
            imageBlobUrl: frame.dataUrl,
            quality: frame.quality,
          });
          dispatchFrames({ type: "upload_succeeded", localId: frame.localId, frameId: res.frameId });
          if (bottle && generation === scanGeneration.current) {
            if (res.readSoFar) setReadSoFar(res.readSoFar);
            checkedRef.current = false;
            dispatchFlow({ type: "frame_uploaded", surface: surfaceFromQuality(frame.quality), nextFrame: res.nextFrame });
          }
          return;
        } catch (err) {
          const delay = UPLOAD_RETRY_DELAYS_MS[attempt];
          if (generation !== scanGeneration.current) return;
          // Anything that is not an ApiError never reached the API: retried like a network failure.
          if (delay !== undefined && shouldRetryUpload(err instanceof ApiError ? err : { status: 0 })) {
            await wait(delay);
            continue;
          }
          const message = errorMessage(err, "Upload failed");
          dispatchFrames({ type: "upload_failed", localId: frame.localId, error: message });
          setError(uploadFailureMessage(err, message));
          return;
        }
      }
    },
    [ensureSession, bottle],
  );

  const addFrame = useCallback(
    async (input: {
      uri: string;
      width: number;
      height: number;
      type: CaptureFrameType;
      source: "mobile-camera" | "mobile-library";
      scanned: ScannedBarcode | null;
      surface?: BottleSurface | null;
      guide: ShotGuide;
    }) => {
      if (frameCount.current >= MAX_CAPTURE_FRAMES) {
        setError(`That's the most photos for one scan (${MAX_CAPTURE_FRAMES}). Tap Check, or remove a failed one.`);
        return { upload: Promise.resolve() };
      }
      frameCount.current += 1;
      let prepared: Awaited<ReturnType<typeof prepareJpeg>>;
      try {
        prepared = await prepareJpeg(input.uri, input, { maxEdge: 1600, compress: 0.7 });
      } catch (err) {
        frameCount.current -= 1;
        throw err;
      }
      const frame = {
        localId: newLocalId(),
        frameType: input.type,
        dataUrl: prepared.dataUrl,
        quality: buildFrameQuality({
          source: input.source,
          width: prepared.width,
          height: prepared.height,
          sourceWidth: input.width,
          sourceHeight: input.height,
          barcode: input.scanned,
          surface: input.surface,
          guideRegion: nativeGuideRegion({
            bottleSequence: bottle,
            drawn: input.guide.drawn,
            surface: input.surface ?? null,
            trigger: input.guide.trigger,
            preview: input.guide.preview,
            frame: { width: prepared.width, height: prepared.height },
          }),
        }),
      };
      dispatchFrames({ type: "added", frame });
      // Wrapped so callers can await the photo being queued without waiting for the upload.
      return { upload: uploadFrame(frame, input.scanned) };
    },
    [uploadFrame, bottle],
  );

  const runCheck = useCallback(
    async (scanned: ScannedBarcode | null) => {
      const generation = scanGeneration.current;
      checkedRef.current = true;
      setBusy("checking");
      setError(null);
      try {
        const captureId = await ensureSession(scanned);
        const res = await checkCapture(captureId);
        const next = await enrich(
          bottle ? deriveBottleVerdict(res, { afterNoneOfThese: false, gtin: scanned?.gtin }) : deriveVerdict(res, scanned?.gtin),
        );
        if (generation !== scanGeneration.current) return;
        lastCheckRef.current = res;
        if (bottle) dispatchFlow({ type: "check_received", nextFrame: res.nextFrame, brandConflict: res.brandConflict });
        if (bottle && res.readSoFar) setReadSoFar(res.readSoFar);
        setVerdict(next);
        recordVerdict(next, scanned?.gtin);
        void Haptics.notificationAsync(
          next.kind === "owned" || next.kind === "near-dupe"
            ? Haptics.NotificationFeedbackType.Warning
            : Haptics.NotificationFeedbackType.Success,
        ).catch(() => undefined);
      } catch (err) {
        if (generation === scanGeneration.current) setError(errorMessage(err, "Matching failed. Try again."));
      } finally {
        if (generation === scanGeneration.current) setBusy(null);
      }
    },
    [ensureSession, recordVerdict, bottle],
  );

  const takeFrame = useCallback(
    /** Resolves once the photo is taken and its upload has finished (or failed). */
    async (
      type: CaptureFrameType,
      scanned: ScannedBarcode | null,
      surface: BottleSurface | null,
      guide: ShotGuide,
    ): Promise<void> => {
      const camera = cameraRef.current;
      if (!camera) return;
      setBusy((b) => b ?? "capturing");
      let upload: Promise<void> = Promise.resolve();
      try {
        const picture = await camera.takePictureAsync({ quality: 0.8, shutterSound: false });
        ({ upload } = await addFrame({
          uri: picture.uri,
          width: picture.width,
          height: picture.height,
          type,
          source: "mobile-camera",
          scanned,
          surface,
          guide,
        }));
      } catch (err) {
        setError(errorMessage(err, "Couldn't take the photo."));
      } finally {
        setBusy((b) => (b === "capturing" ? null : b));
      }
      await upload;
    },
    [addFrame],
  );

  const handleBarcode = useCallback(
    (result: BarcodeScanningResult) => {
      if (barcodeLock.current) return;
      const scanned = normalizeNativeBarcode(result);
      if (!scanned) return;
      barcodeLock.current = true;
      setBarcode(scanned);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
      if (!shouldCheckLiveBarcode(scanned, { bottleSequence: bottle })) {
        // Bottle sequence: the barcode is one more piece of evidence. Its frame's `nextFrame`
        // decides whether to ask for another photo; a catalog match asks for none, so the
        // auto-check below matches it.
        const target = nativeShotTarget({ bottleSequence: true, chipType: "barcode", manualType: null, view: null, barcode: scanned, trigger: "live-scan" });
        void takeFrame(target.frameType, scanned, target.surface, { trigger: "live-scan", drawn: null, preview: null });
        return;
      }
      if (sessionPromise.current) {
        // A session already exists (started by an earlier photo) without this GTIN: it only
        // reaches the resolver through the barcode frame's quality, so check after that upload.
        void takeFrame("barcode", scanned, null, { trigger: "live-scan", drawn: null, preview: null }).then(() => runCheck(scanned));
      } else {
        // A new session carries the GTIN in its start metadata, so check right away; the
        // photo is uploaded alongside as evidence for the resolver.
        void takeFrame("barcode", scanned, null, { trigger: "live-scan", drawn: null, preview: null });
        void runCheck(scanned);
      }
    },
    [runCheck, takeFrame, bottle],
  );

  /** The photo the shutter and "Choose a photo" take next: the prompt's, a "More options" pick, or the chip's. */
  function nextShot(trigger: "shutter" | "file"): { type: CaptureFrameType; surface: BottleSurface | null } {
    const target = nativeShotTarget({ bottleSequence: bottle, chipType: frameType, manualType, view, barcode, trigger });
    return { type: target.frameType, surface: target.surface };
  }

  /** "Can't see it": skip the asked-for surface. Starts the session first when there is none yet, as the web does. */
  async function skipSurface() {
    if (!view) return;
    const generation = scanGeneration.current;
    const surface = view.surface;
    setError(null);
    checkedRef.current = false;
    try {
      const captureId = await ensureSession(barcode);
      if (generation !== scanGeneration.current) return;
      const res = await answerCaptureQuestion(captureId, { skipSurface: surface });
      if (generation === scanGeneration.current) {
        dispatchFlow({ type: "surface_skipped", surface, nextFrame: res.nextFrame });
        if (res.readSoFar) setReadSoFar(res.readSoFar);
      }
    } catch (err) {
      if (generation === scanGeneration.current) setError(errorMessage(err, "Couldn't skip that photo. Try again."));
    }
  }

  /** The create card's Add / Wishlist: the only place a bottle becomes a new catalog polish. */
  async function createFromCard(card: CreateCardModel, edits: CreateCardEdits, status: "owned" | "wishlist") {
    const generation = scanGeneration.current;
    const current = () => generation === scanGeneration.current;
    const asked = { brand: edits.brand, name: edits.shadeName };
    setVerdictBusy(status);
    setError(null);
    try {
      const created = await createPolish(createPolishRequestFromCard(card, edits, status));
      const saved = created.status === "wishlist" ? "wishlist" : "owned";
      if (!current()) return;
      // A repeat of a try that failed on the way back gets the polish that try saved, also under a corrected name.
      const savedEarlier = isEarlierTry(created, asked, unansweredCreates.current) ? savedEarlierText(created) : undefined;
      unansweredCreates.current.clear();
      const { anotherBottle, movedFrom } = savedOf(created);
      const quantity = saved === "owned" ? (created.quantity ?? 1) : undefined;
      const candidate = createdCandidate(created, saved, resolveDisplayHex(created) ?? edits.hex);
      // The catalog had it by that name and the user owns it: ♡ does not take it out of the collection.
      if (status === "wishlist" && saved === "owned" && !savedEarlier) setVerdict({ kind: "owned", candidate, quantity: quantity ?? 1, keptFromWishlist: true });
      else setVerdict({ kind: "added", candidate, status: saved, quantity, anotherBottle, movedFrom, savedEarlier });
      markActed(saved === "owned" ? "added" : "wishlisted", quantity);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (err) {
      if (!current()) return;
      const lost = outcomeUnknown(err);
      if (lost) unansweredCreates.current.add(namedPolish(asked));
      setError(`${errorMessage(err, "Couldn't add it. Try again.")}${lost ? " It may be saved already. If you try again, it won't be added twice." : ""}`);
    } finally {
      if (current()) setVerdictBusy(null);
    }
  }

  /** "None of these": in the bottle flow the last check's suggestion becomes the create card. */
  function noneOfThese() {
    const last = lastCheckRef.current;
    const next: RapidAddVerdict =
      bottle && last ? deriveBottleVerdict(last, { afterNoneOfThese: true, gtin: barcode?.gtin }) : { kind: "not-found", gtin: barcode?.gtin };
    setVerdict(next);
    recordVerdict(next, barcode?.gtin);
  }

  async function pickFromLibrary() {
    setError(null);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 });
      const asset = result.canceled ? null : result.assets[0];
      if (!asset) return;
      const shot = nextShot("file");
      await addFrame({
        uri: asset.uri,
        width: asset.width,
        height: asset.height,
        type: shot.type,
        source: "mobile-library",
        scanned: barcode,
        surface: shot.surface,
        guide: { trigger: "file", drawn: null, preview: null },
      });
      setManualType(null);
    } catch (err) {
      setError(errorMessage(err, "Couldn't use that photo."));
    }
  }

  /** Only a failed frame can be removed (the reducer keeps uploaded ones); it frees its slot. */
  function removeFrame(localId: string) {
    if (frames.some((f) => f.localId === localId && f.status === "failed")) {
      frameCount.current = Math.max(0, frameCount.current - 1);
    }
    dispatchFrames({ type: "removed", localId });
  }

  function retryFrame(localId: string) {
    const frame = frames.find((f) => f.localId === localId);
    if (!frame) return;
    dispatchFrames({ type: "upload_started", localId });
    setError(null);
    void uploadFrame(frame, barcode);
  }

  function markActed(acted: ShelfActed, quantity?: number) {
    if (shelfKeyRef.current) dispatchShelf({ type: "acted", key: shelfKeyRef.current, acted, quantity });
  }

  /**
   * Add, ♡ or another bottle, by what the polish is now (`shelfWrite`). `owned`: it was or became
   * owned although ♡ was tapped, or nothing had to be added.
   */
  async function writeNow(shadeId: string, action: ShelfQuickAction, captureId?: string) {
    const planned: { write?: ShelfWrite; from?: Polish } = {};
    let updated: Polish | null = null;
    try {
      const { polish, wrote } = await changePolish(shadeId, (now) => {
        const tried = action === "bought_another" ? unansweredBottles.current.get(shadeId) : undefined;
        if (tried && countedElsewhere(now, tried)) throw new CountChangedError(now);
        const write = shelfWrite(action, now, tried?.count);
        planned.write = write;
        planned.from = now;
        return write.patch ? { kind: "write", patch: { ...write.patch, captureId } } : { kind: "nothing" };
      });
      if (wrote) updated = polish;
    } catch (err) {
      const count = planned.write?.patch?.quantity;
      if (action === "bought_another") {
        // The bottle may be among those there are now: the next tap shows them, and the one after it adds.
        if (err instanceof CountChangedError) unansweredBottles.current.set(shadeId, { before: err.current, count: err.current.quantity ?? 0 });
        else if (count && outcomeUnknown(err)) unansweredBottles.current.set(shadeId, { before: planned.from!, count });
      }
      throw err;
    }
    unansweredBottles.current.delete(shadeId);
    const plan = planned.write!;
    // The API answers a scan's ♡ with the owned polish when an Add got there in between.
    if (action === "wishlist" && updated?.status === "owned") {
      return { acted: "added" as const, quantity: updated.quantity ?? 1, message: outdatedMessage(updated), alreadyOwned: true };
    }
    return { ...plan, quantity: updated?.quantity ?? plan.quantity, alreadyOwned: !plan.patch && plan.acted === "added" };
  }

  /** A shelf entry's quick action, by what the polish is now (`shelfWrite`); nothing without a tap. */
  async function shelfAction(entry: ShelfEntry, action: ShelfQuickAction) {
    if (!entry.shadeId) return;
    setShelfBusyKey(entry.key);
    setError(null);
    try {
      const { acted, quantity, message } = await writeNow(entry.shadeId, action);
      if (acted) dispatchShelf({ type: "acted", key: entry.key, acted, quantity: acted === "wishlisted" ? undefined : quantity });
      if (message) {
        setError(message);
        return;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (err) {
      setError(errorMessage(err, "Couldn't update that polish. Try again."));
    } finally {
      setShelfBusyKey(null);
    }
  }

  // The handlers below capture the scan they started in: if the shopper taps "Scan next" before
  // the response arrives, the late result must not appear on the next scan.
  async function addCandidate(candidate: CaptureCheckCandidate, status: "owned" | "wishlist") {
    const generation = scanGeneration.current;
    const current = () => generation === scanGeneration.current;
    setVerdictBusy(status);
    setError(null);
    try {
      if (candidate.shadeId) {
        const done = await writeNow(candidate.shadeId, status === "owned" ? "add" : "wishlist", captureIdRef.current ?? undefined);
        if (!current()) return;
        if (!done.acted) {
          setError(done.message ?? null);
          return;
        }
        // "You own this … Nothing was added" is what happened when the bottle was there already.
        if (done.alreadyOwned) setVerdict({ kind: "owned", candidate, quantity: done.quantity ?? 1, keptFromWishlist: status === "wishlist" });
        else setVerdict({ kind: "added", candidate, status, quantity: done.quantity });
        markActed(done.acted, done.acted === "wishlisted" ? undefined : done.quantity);
      } else if (status === "owned" && captureIdRef.current) {
        // A barcode (SKU) match without a catalog shade (only reached for the resolver's own
        // match, never a picked candidate): finalize adds what the resolver matched. Report
        // success only when it confirms a match.
        const finalized = await finalizeCapture(captureIdRef.current);
        if (!current()) return;
        if (finalized.status !== "matched") {
          setError("Couldn't add that one automatically. Try searching for it by name.");
          return;
        }
        setVerdict({ kind: "added", candidate, status });
        markActed("added");
      } else {
        return;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (err) {
      if (current()) setError(errorMessage(err, "Couldn't add it. Try again."));
    } finally {
      if (current()) setVerdictBusy(null);
    }
  }

  async function addBottle(candidate: CaptureCheckCandidate) {
    if (!candidate.shadeId) return;
    const generation = scanGeneration.current;
    const current = () => generation === scanGeneration.current;
    setVerdictBusy("bottle");
    setError(null);
    try {
      const { quantity } = await writeNow(candidate.shadeId, "bought_another", captureIdRef.current ?? undefined);
      if (current()) {
        setVerdict({ kind: "added", candidate, status: "owned", quantity, anotherBottle: true });
        markActed("bought_another", quantity);
      }
    } catch (err) {
      if (current()) setError(errorMessage(err, "Couldn't update the bottle count."));
    } finally {
      if (current()) setVerdictBusy(null);
    }
  }

  async function pickCandidate(candidate: CaptureCheckCandidate) {
    const generation = scanGeneration.current;
    const next = await enrich(verdictForCandidate(candidate));
    if (generation === scanGeneration.current) {
      setVerdict(next);
      recordVerdict(next, barcode?.gtin);
    }
  }

  function scanLabel() {
    setVerdict(null);
    setFrameType("label");
    if (bottle) setManualType("label");
  }

  function scanNext() {
    // The server keeps an add or wishlist over this. Best effort: an open session is closed after a day.
    void sessionPromise.current?.then(dismissCapture).catch(() => undefined);
    scanGeneration.current += 1;
    unansweredCreates.current.clear();
    shelfKeyRef.current = null;
    dispatchShelf({ type: "scan_ended" });
    frameCount.current = 0;
    setVerdictBusy(null);
    sessionPromise.current = null;
    captureIdRef.current = null;
    barcodeLock.current = false;
    hintsRef.current = { brand: "", shadeName: "" };
    dispatchFlow({ type: "reset" });
    lastCheckRef.current = null;
    checkedRef.current = false;
    setReadSoFar(null);
    setManualType(null);
    setSessionStarted(false);
    setBrandHint("");
    setShadeHint("");
    setVerdict(null);
    setBarcode(null);
    setError(null);
    setFrameType("label");
    dispatchFrames({ type: "reset" });
  }

  const summary = summarizeFrames(frames);
  const view = bottle ? deriveBottleCameraView(flow, { brandKnown: isBatchMode(sticky) }) : null;
  const shotType = nextShot("shutter").type;
  const hasHints = Boolean(brandHint.trim() || shadeHint.trim());
  const checkEnabled = canCheck({ frames, hasBarcode: Boolean(barcode), hasHints, busy: busy === "checking" });
  const cameraAllowed = permission?.granted === true;
  const showCamera = focused && cameraAllowed && !verdict && Platform.OS !== "web";
  /** The prompted surface's outline is drawn over the preview (not for a "More options" photo). */
  const outlineSurface = bottle && view && !manualType ? view.surface : null;
  const outline = showCamera && outlineSurface && previewSize ? guideOutlineRect(outlineSurface, previewSize) : null;

  // Once the server asks for nothing more and a photo is in, the check runs without a tap.
  const autoCheckReady = bottle && !verdict && busy === null && summary.uploading === 0 && shouldAutoCheck(flow, summary.uploaded);
  useEffect(() => {
    if (autoCheckReady && !checkedRef.current) void runCheck(barcode);
  }, [autoCheckReady, runCheck, barcode]);

  return (
    <ScrollView contentContainerStyle={{ padding: theme.spacing(4), gap: theme.spacing(4) }} keyboardShouldPersistTaps="handled">
      {verdict ? (
        <VerdictCard
          verdict={verdict}
          busy={verdictBusy}
          onAdd={(c, s) => void addCandidate(c, s)}
          onAddBottle={(c) => void addBottle(c)}
          onPick={(c) => void pickCandidate(c)}
          onNoneOfThese={noneOfThese}
          onScanLabel={scanLabel}
          onAddManually={() => {
            // What the scan read off the bottle rides along when the shopper typed nothing.
            const suggested = lastCheckRef.current?.suggestedShade;
            router.push(
              manualAddRoute({
                gtin: barcode?.gtin ?? suggested?.gtin ?? undefined,
                format: barcode?.format,
                brand: brandHint || suggested?.brandName || undefined,
                name: shadeHint || suggested?.shadeName || undefined,
                captureId: captureIdRef.current,
              }),
            );
          }}
          onScanNext={scanNext}
          onCreate={(card, edits, status) => void createFromCard(card, edits, status)}
          onSwitchBrand={(read) => updateSticky(switchBrand(stickyRef.current, read))}
          frames={frames}
        />
      ) : (
        <>
          <AppText muted>Photograph a bottle to see if you already own it, then add it in one tap.</AppText>

          {bottle && (
            <>
              <BatchBrandBar
                hints={sticky}
                onSetBrand={(brand) => updateSticky({ ...stickyRef.current, brand, brandCanonical: null, brandId: null })}
                onDone={() => updateSticky(EMPTY_STICKY_HINTS)}
              />
              <BottlePrompt
                view={view}
                manualType={manualType}
                disabled={busy !== null}
                onManualType={setManualType}
                onSkip={() => void skipSurface()}
              />
            </>
          )}

          <View
            testID="camera-preview"
            onLayout={(e: LayoutChangeEvent) => {
              const { width, height } = e.nativeEvent.layout;
              setPreviewSize((prev) => (prev && prev.width === width && prev.height === height ? prev : { width, height }));
            }}
            style={{
              height: 360,
              borderRadius: theme.radius.xl,
              overflow: "hidden",
              backgroundColor: "#000",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {showCamera ? (
              <CameraView
                ref={cameraRef}
                style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
                facing="back"
                autofocus="on"
                barcodeScannerSettings={{ barcodeTypes: [...NATIVE_BARCODE_TYPES] }}
                onBarcodeScanned={barcode ? undefined : handleBarcode}
                onMountError={(e) => setCameraError(e.message || "The camera couldn't start.")}
              />
            ) : (
              <CameraPlaceholder
                permissionLoaded={Boolean(permission)}
                granted={cameraAllowed}
                canAskAgain={permission?.canAskAgain ?? true}
                statesRetention={bottle}
                onRequest={() => void requestPermission()}
              />
            )}
            {/* Under the shutter, which the front outline reaches. */}
            {outline && (
              <View
                pointerEvents="none"
                testID="guide-outline"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={{
                  position: "absolute",
                  left: outline.left,
                  top: outline.top,
                  width: outline.width,
                  height: outline.height,
                  borderWidth: 2,
                  borderColor: "rgba(255,255,255,0.9)",
                  borderRadius: theme.radius.xl,
                }}
              />
            )}
            {showCamera && (
              <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: 0, padding: theme.spacing(3), gap: theme.spacing(3) }}>
                {!bottle && (
                  <View style={{ flexDirection: "row", justifyContent: "center", gap: theme.spacing(2) }}>
                    {FRAME_TYPES.map((t) => (
                      <Chip key={t.type} label={t.label} selected={frameType === t.type} onPress={() => setFrameType(t.type)} />
                    ))}
                  </View>
                )}
                <View style={{ alignItems: "center" }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Take a ${shotType} photo`}
                    disabled={busy === "capturing" || summary.total >= MAX_CAPTURE_FRAMES}
                    onPress={() => {
                      const shot = nextShot("shutter");
                      setManualType(null);
                      void takeFrame(shot.type, barcode, shot.surface, { trigger: "shutter", drawn: outlineSurface, preview: previewSize });
                    }}
                    style={({ pressed }) => ({
                      width: 68,
                      height: 68,
                      borderRadius: 34,
                      borderWidth: 4,
                      borderColor: "#fff",
                      backgroundColor: pressed ? theme.colors.brand.pinkSoft : theme.colors.brand.pink,
                      opacity: busy === "capturing" || summary.total >= MAX_CAPTURE_FRAMES ? 0.5 : 1,
                    })}
                  />
                </View>
              </View>
            )}
            {showCamera && !barcode && (
              <View pointerEvents="none" style={{ position: "absolute", top: theme.spacing(3) }}>
                <Chip label={bottle ? "Or scan the barcode" : "Photograph the label, or scan the barcode"} />
              </View>
            )}
          </View>

          {cameraError && <ErrorBanner message={`${cameraError} You can still pick a photo.`} />}

          {bottle && <BottleReadPanel summary={readSoFar} liveBarcode={barcode?.gtin ?? null} />}

          {barcode && (
            <Card style={{ paddingVertical: theme.spacing(3) }}>
              <AppText variant="small">
                Barcode <AppText variant="small" style={{ fontWeight: "700", fontVariant: ["tabular-nums"] }}>{barcode.gtin}</AppText> scanned
                {busy === "checking" ? " — checking your collection…" : "."}
              </AppText>
            </Card>
          )}

          <FrameStrip frames={frames} onRetry={retryFrame} onRemove={removeFrame} />

          <View style={{ gap: theme.spacing(2) }}>
            <Button
              title={busy === "checking" ? "Checking…" : "Check my collection"}
              variant="brand"
              loading={busy === "checking"}
              disabled={!checkEnabled}
              onPress={() => void runCheck(barcode)}
              testID="rapid-add-check"
            />
            <AppText variant="tiny" muted style={{ textAlign: "center" }}>
              {summary.uploading > 0
                ? "Sending photos…"
                : "Checking never changes your collection — you choose what to add."}
            </AppText>
          </View>

          <View style={{ flexDirection: "row", gap: theme.spacing(2) }}>
            <Button title="Choose a photo" variant="outline" compact onPress={() => void pickFromLibrary()} style={{ flex: 1 }} />
            {show.addPhotoMatch && (
              <Button title="Match a look" variant="outline" compact onPress={() => router.push("/match")} style={{ flex: 1 }} testID="add-match" />
            )}
          </View>

          <Card>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Know the name? Add hints"
              accessibilityState={{ expanded: showHints }}
              onPress={() => setShowHints((v) => !v)}
              style={{ minHeight: MIN_TOUCH_TARGET, justifyContent: "center" }}
            >
              <AppText style={{ fontWeight: "600" }}>{showHints ? "▾" : "▸"} Know the name? Add hints</AppText>
            </Pressable>
            {showHints && (
              <View style={{ gap: theme.spacing(2) }}>
                <AppText variant="tiny" muted>
                  {sessionStarted
                    ? "Hints are sent when a scan starts; they apply to your next scan."
                    : "Brand and shade help when the label is hard to read. With hints alone, Check works without a photo."}
                </AppText>
                <HintInput
                  label="Brand hint"
                  value={brandHint}
                  placeholder="Brand (e.g. OPI)"
                  editable={!sessionStarted}
                  onChangeText={(v) => {
                    setBrandHint(v);
                    hintsRef.current = { ...hintsRef.current, brand: v };
                  }}
                />
                <HintInput
                  label="Shade hint"
                  value={shadeHint}
                  placeholder="Shade (e.g. Big Apple Red)"
                  editable={!sessionStarted}
                  onChangeText={(v) => {
                    setShadeHint(v);
                    hintsRef.current = { ...hintsRef.current, shadeName: v };
                  }}
                />
              </View>
            )}
          </Card>
        </>
      )}

      {shelf.entries.length > 0 && (
        <ShelfList
          entries={shelf.entries}
          repeatKey={shelf.repeatKey}
          busyKey={shelfBusyKey}
          now={now}
          onAction={(entry, action) => void shelfAction(entry, action)}
          onOpen={(entry) => entry.shadeId && router.push({ pathname: "/polishes/[id]", params: { id: entry.shadeId } })}
          onClear={() => {
            shelfKeyRef.current = null;
            dispatchShelf({ type: "cleared" });
          }}
        />
      )}

      {error && <ErrorBanner message={error} onRetry={verdict ? undefined : () => setError(null)} />}
    </ScrollView>
  );
}

function HintInput({ label, ...props }: { label: string; value: string; placeholder: string; editable: boolean; onChangeText: (v: string) => void }) {
  const theme = useTheme();
  return (
    <TextInput
      {...props}
      accessibilityLabel={label}
      placeholderTextColor={theme.colors.mutedForeground}
      autoCorrect={false}
      style={{
        borderWidth: 1,
        borderColor: theme.colors.input,
        borderRadius: theme.radius.lg,
        paddingHorizontal: theme.spacing(3),
        paddingVertical: theme.spacing(2),
        minHeight: MIN_TOUCH_TARGET,
        color: theme.colors.foreground,
        opacity: props.editable ? 1 : 0.5,
      }}
    />
  );
}

function CameraPlaceholder({
  permissionLoaded,
  granted,
  canAskAgain,
  statesRetention,
  onRequest,
}: {
  permissionLoaded: boolean;
  granted: boolean;
  canAskAgain: boolean;
  /** Bottle sequence on: say how long the photos are kept. */
  statesRetention: boolean;
  onRequest: () => void;
}) {
  const theme = useTheme();
  if (Platform.OS === "web") {
    return (
      <AppText style={{ color: "#fff", textAlign: "center", padding: theme.spacing(6) }}>
        The camera scanner runs in the iOS / Android app. In this preview, choose a photo or type hints below.
      </AppText>
    );
  }
  if (!permissionLoaded || granted) return null;
  return (
    <View style={{ alignItems: "center", gap: theme.spacing(3), padding: theme.spacing(6) }}>
      <AppText style={{ color: "#fff", textAlign: "center" }}>
        Rapid Add needs the camera to photograph your bottles.{" "}
        {statesRetention
          ? "Photos are only sent to match this bottle and are kept for up to 24 hours."
          : "Photos are only sent to match this bottle."}
      </AppText>
      {canAskAgain ? (
        <Button title="Allow camera" variant="brand" onPress={onRequest} />
      ) : (
        <Button title="Open Settings" variant="brand" onPress={() => void Linking.openSettings()} />
      )}
    </View>
  );
}
