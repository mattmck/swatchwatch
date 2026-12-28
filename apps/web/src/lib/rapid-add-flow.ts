/**
 * Pure state for the Rapid Add page: the capture-frame upload queue, the capture-session
 * state machine, and how adaptive questions render. No DOM or network here; the page
 * wires these reducers to the camera, the barcode scanner and the capture API.
 */
import {
  FRAME_QUALITY_THRESHOLDS,
  hintsToStartMetadata,
  parseBottleSurface,
  shouldCheckBarcodeFrame,
  type BottleSurface,
  type CaptureFrameType,
  type CaptureGuideRegion,
  type CaptureQuestion,
  type CaptureStatus,
  type StickyHints,
} from "swatchwatch-shared";
import type { AutoShutterArrival } from "./auto-shutter";
import type { ScannedBarcode } from "./barcode-scan";
import type { FrameQualityMetrics } from "./camera";
import type { CaptureOutcome, CaptureVerdict } from "./capture-verdict";
import { candidateOptionLabel } from "./capture-verdict";

/** The barcode-check and still-frame decisions are shared with the Expo app (`swatchwatch-shared`). */
export { shouldCheckBarcodeFrame, stillFrameTarget } from "swatchwatch-shared";

/** Longest brand, shade name or collection a scan can start with (the API's `CAPTURE_MAX_TEXT_FIELD_CHARS`). */
export const HINT_MAX_CHARS = 200;

/** Matches the capture API's `guidanceConfig.maxFrames`. */
export const MAX_CAPTURE_FRAMES = 6;

// ---------------------------------------------------------------------------
// Frame upload queue
// ---------------------------------------------------------------------------

export type FrameUploadStatus = "uploading" | "uploaded" | "failed";

export type FrameSource = "web-camera" | "web-file-input";

export interface CaptureFrameEntry {
  localId: string;
  frameType: CaptureFrameType;
  /** JPEG data URL; also used as the thumbnail. */
  dataUrl: string;
  quality: Record<string, unknown>;
  status: FrameUploadStatus;
  attempts: number;
  frameId?: string;
  error?: string;
  /** Sending it again cannot work: the photo was refused (`photoNeedsRetake`) or the scan is full (`scanIsFull`). */
  retake?: boolean;
}

export type FramesAction =
  | {
      type: "added";
      frame: Pick<CaptureFrameEntry, "localId" | "frameType" | "dataUrl" | "quality">;
    }
  /** Photos of a scan that was brought back: on the server already, with no picture here. */
  | { type: "restored"; frames: CaptureFrameEntry[] }
  | { type: "upload_started"; localId: string }
  | { type: "upload_succeeded"; localId: string; frameId: string }
  | { type: "upload_failed"; localId: string; error: string; retake?: boolean }
  | { type: "removed"; localId: string }
  | { type: "dropped"; localId: string }
  | { type: "reset" };

/**
 * New frames start "uploading" (sent at once; in the bottle sequence one after another, in the
 * order taken, and one still waiting may be `dropped`). A failed frame stays in the
 * list with its error so the user can retry it; only failed frames can be removed, since
 * an uploaded frame is already part of the server-side session.
 */
export function framesReducer(
  state: readonly CaptureFrameEntry[],
  action: FramesAction,
): CaptureFrameEntry[] {
  switch (action.type) {
    case "added":
      if (state.length >= MAX_CAPTURE_FRAMES || state.some((f) => f.localId === action.frame.localId)) {
        return [...state];
      }
      return [...state, { ...action.frame, status: "uploading", attempts: 1 }];
    case "restored":
      return action.frames.slice(0, MAX_CAPTURE_FRAMES);
    case "upload_started":
      return state.map((frame) =>
        frame.localId === action.localId && frame.status === "failed"
          ? { ...frame, status: "uploading", attempts: frame.attempts + 1, error: undefined, retake: undefined }
          : frame,
      );
    case "upload_succeeded":
      return state.map((frame) =>
        frame.localId === action.localId
          ? { ...frame, status: "uploaded", frameId: action.frameId, error: undefined }
          : frame,
      );
    case "upload_failed":
      return state.map((frame) =>
        frame.localId === action.localId
          ? { ...frame, status: "failed", error: action.error, retake: action.retake || undefined }
          : frame,
      );
    case "removed":
      return state.filter((frame) => !(frame.localId === action.localId && frame.status === "failed"));
    case "dropped":
      // A photo taken ahead that was never sent, because the server asked for nothing more.
      return state.filter((frame) => !(frame.localId === action.localId && frame.status === "uploading"));
    case "reset":
      return [];
  }
}

export interface FrameSummary {
  total: number;
  uploading: number;
  uploaded: number;
  failed: number;
}

export function summarizeFrames(frames: readonly CaptureFrameEntry[]): FrameSummary {
  return frames.reduce<FrameSummary>(
    (acc, frame) => {
      acc.total += 1;
      acc[frame.status] += 1;
      return acc;
    },
    { total: 0, uploading: 0, uploaded: 0, failed: 0 },
  );
}

/**
 * The failed photos a new photo of `surface` replaces: those of the same side, and any the server
 * refused, since a new photo is the only way on from those (#719). Without this a few failed tries of one side
 * fill the scan's `MAX_CAPTURE_FRAMES` with photos that were never sent.
 */
export function supersededFrames(
  frames: readonly Pick<CaptureFrameEntry, "localId" | "status" | "quality" | "retake">[],
  surface: BottleSurface | null,
): string[] {
  return frames
    .filter(
      (frame) =>
        frame.status === "failed" &&
        (frame.retake || (surface !== null && parseBottleSurface(frame.quality.surface) === surface)),
    )
    .map((frame) => frame.localId);
}

export function canAddFrame(frames: readonly CaptureFrameEntry[]): boolean {
  return frames.length < MAX_CAPTURE_FRAMES;
}

/**
 * Said once a scan has its `MAX_CAPTURE_FRAMES` photos (#527): enough photos were taken, and
 * what Find match does next. On the legacy path Find match also adds the match, so it says so.
 */
export function frameCapMessage(opts: { bottleSequence: boolean }): string {
  return opts.bottleSequence
    ? "That's enough photos. Tap Find match to see what we found."
    : "That's enough photos. Tap Find match to find it and add it to your collection.";
}

export interface FrameQualityInput {
  source: FrameSource;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  metrics: FrameQualityMetrics;
  barcode?: ScannedBarcode | null;
  fileName?: string;
  mimeType?: string;
  fileSize?: number;
  /** Which side of the bottle this frame shows (bottle flow). */
  surface?: BottleSurface | null;
  /** The outline drawn over the preview, in fractions of this frame (`lib/guide-region.ts`); bottle flow only. */
  guideRegion?: CaptureGuideRegion | null;
}

/**
 * The `quality` object sent with a frame. A detected barcode is included as `gtin`, which
 * the capture API reads as request-supplied evidence when its own OCR finds none.
 */
export function buildFrameQuality(input: FrameQualityInput): Record<string, unknown> {
  const quality: Record<string, unknown> = {
    source: input.source,
    width: input.width,
    height: input.height,
    sourceWidth: input.sourceWidth,
    sourceHeight: input.sourceHeight,
    brightness: input.metrics.brightness,
    contrast: input.metrics.contrast,
    sharpness: input.metrics.sharpness,
  };
  if (input.barcode) {
    quality.gtin = input.barcode.gtin;
    quality.barcodeFormat = input.barcode.format;
    quality.barcodeDecoder = input.barcode.engine;
  }
  if (input.fileName !== undefined) quality.fileName = input.fileName;
  if (input.mimeType !== undefined) quality.mimeType = input.mimeType;
  if (input.fileSize !== undefined) quality.fileSize = input.fileSize;
  if (input.surface) quality.surface = input.surface;
  if (input.guideRegion) quality.guideRegion = { ...input.guideRegion };
  return quality;
}

// ---------------------------------------------------------------------------
// Capture session
// ---------------------------------------------------------------------------

export type RapidAddBusy =
  | "starting"
  | "checking"
  | "finalizing"
  | "answering"
  | "resolving"
  | "undoing"
  | "wishlisting"
  | "skipping"
  | "creating";

export interface RapidAddSessionState {
  captureId: string | null;
  status: CaptureStatus | null;
  question: CaptureQuestion | null;
  barcode: ScannedBarcode | null;
  outcome: CaptureOutcome | null;
  verdict: CaptureVerdict | null;
  /** Set once the "I didn't buy another" quantity undo has been applied. */
  quantityRestored: boolean;
  /** The barcode was unknown and the user chose to photograph the label (same session). */
  labelRequested: boolean;
  busy: RapidAddBusy | null;
  error: string | null;
}

export const INITIAL_SESSION_STATE: RapidAddSessionState = {
  captureId: null,
  status: null,
  question: null,
  barcode: null,
  outcome: null,
  verdict: null,
  quantityRestored: false,
  labelRequested: false,
  busy: null,
  error: null,
};

export type SessionAction =
  | { type: "barcode_detected"; barcode: ScannedBarcode }
  | { type: "busy"; busy: RapidAddBusy }
  | { type: "session_started"; captureId: string; status: CaptureStatus }
  | { type: "status_received"; status: CaptureStatus; question?: CaptureQuestion | null }
  | { type: "outcome_received"; outcome: CaptureOutcome }
  | { type: "verdict_resolved"; verdict: CaptureVerdict | null }
  /** The polish of `from`, the card on screen, was changed from somewhere else on the page. */
  | { type: "verdict_refreshed"; from: CaptureVerdict; verdict: CaptureVerdict }
  | { type: "quantity_restored" }
  | { type: "label_requested" }
  | { type: "failed"; error: string }
  | { type: "error_dismissed" }
  | { type: "reset" };

function isFinished(status: CaptureStatus | null): boolean {
  return status === "matched" || status === "unmatched" || status === "cancelled";
}

export function sessionReducer(state: RapidAddSessionState, action: SessionAction): RapidAddSessionState {
  switch (action.type) {
    case "barcode_detected":
      // Once a session has an answer, a new barcode belongs to the next scan (after reset).
      if (isFinished(state.status)) return state;
      if (state.barcode?.gtin === action.barcode.gtin) return state;
      return { ...state, barcode: action.barcode };
    case "busy":
      return { ...state, busy: action.busy, error: null };
    case "session_started":
      return { ...state, captureId: action.captureId, status: action.status, busy: null };
    case "status_received":
      return {
        ...state,
        status: action.status,
        question: action.status === "needs_question" ? action.question ?? null : null,
        busy: isFinished(action.status) ? "resolving" : null,
      };
    case "outcome_received":
      return { ...state, outcome: action.outcome, status: action.outcome.status };
    case "verdict_resolved":
      return { ...state, verdict: action.verdict, busy: null };
    case "verdict_refreshed":
      // Not `busy`: a save of the card may be on its way.
      return state.verdict === action.from ? { ...state, verdict: action.verdict } : state;
    case "quantity_restored":
      return { ...state, quantityRestored: true, busy: null };
    case "label_requested":
      // Unknown barcode → label photo: same session, so the GTIN is learned on the match.
      return { ...state, verdict: null, labelRequested: true, busy: null, error: null };
    case "failed":
      return { ...state, busy: null, error: action.error };
    case "error_dismissed":
      return { ...state, error: null };
    case "reset":
      return INITIAL_SESSION_STATE;
  }
}

/**
 * The dispatch of one request of a scan: once the user has left that scan (`isCurrent` answers
 * false: "Scan next", a new bottle), what the request brings back late changes nothing on
 * screen. The request itself still runs to its end (an add that was on its way is still saved).
 */
export function dispatchWhileCurrent<A>(isCurrent: () => boolean, dispatch: (action: A) => void): (action: A) => void {
  return (action) => {
    if (isCurrent()) dispatch(action);
  };
}

/**
 * The bottle sequence's read-only check, run by itself when the server wants no more photos (a
 * barcode or exact printed name matched, or every side is in) or by "Find match". One at a time
 * per scan: two answers can say "nothing more" at once (a photo's and a skip's), and the second
 * one starts nothing, nor does one that arrives with a verdict up. Results go through
 * `dispatchWhileCurrent`, so nothing lands after "Scan next". A failure leaves the session in the
 * collecting phase with `failure(error)` shown, where "Find match" is the way on.
 */
export async function runCheckOnce(input: {
  /** The scan whose check is running, kept by the caller between calls (a ref). */
  running: { current: number | null };
  currentScan: () => number;
  hasVerdict: () => boolean;
  dispatch: (action: SessionAction) => void;
  /** Asks the server and shows the verdict; it stops at each step once `isCurrent()` is false. */
  check: (isCurrent: () => boolean, apply: (action: SessionAction) => void) => Promise<void>;
  failure: (error: unknown) => string;
}): Promise<void> {
  const scan = input.currentScan();
  if (input.running.current === scan || input.hasVerdict()) return;
  const isCurrent = () => input.currentScan() === scan;
  const apply = dispatchWhileCurrent(isCurrent, input.dispatch);
  input.running.current = scan;
  try {
    apply({ type: "busy", busy: "checking" });
    await input.check(isCurrent, apply);
  } catch (error) {
    apply({ type: "failed", error: input.failure(error) });
  } finally {
    // The next scan's check may have started meanwhile: only this one's mark is cleared.
    if (input.running.current === scan) input.running.current = null;
  }
}

export type RapidAddPhase = "collecting" | "question" | "resolving" | "verdict";

export function rapidAddPhase(
  state: Pick<RapidAddSessionState, "verdict" | "status" | "question">,
): RapidAddPhase {
  if (state.verdict) return "verdict";
  if (isFinished(state.status)) return "resolving";
  if (state.status === "needs_question" && state.question) return "question";
  return "collecting";
}

/**
 * How long one bottle-sequence photo may take to send and be read. Photos are sent one after
 * another, so a request that never settles (a phone browser can leave one hanging after the tab
 * was in the background) would hold up every photo behind it; past this it fails like any
 * other upload and can be retried.
 */
export const FRAME_UPLOAD_TIMEOUT_MS = 45_000;

/**
 * The limit of a request that looks for a match (check, finalize, an answer, a skipped photo).
 * Labels are read during the photo upload, so these only search the catalog; they share the
 * upload's limit so that a slow one is never cut short (#643).
 */
export const MATCH_REQUEST_TIMEOUT_MS = 45_000;

/**
 * The limit of every other request the user waits for (start, result, add, wishlist, create,
 * undo). About three times the slowest first call seen after a quiet period (10.6 s,
 * `docs/scan-timeouts-2026-12.md`).
 */
export const QUICK_REQUEST_TIMEOUT_MS = 30_000;

/**
 * `withTimeout` gave up waiting. The server may still have received and finished the request, so
 * only a request that is safe to repeat may be retried. Every Rapid Add save is: finalize, an answer
 * and a create save one bottle per capture session, and a repeat gets the first one's result (#648).
 */
export class RequestTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RequestTimeoutError";
  }
}

/** `promise`, or a `RequestTimeoutError` with `message` once `ms` have passed without it settling. */
export function withTimeout<T>(promise: Promise<T>, ms: number, message = "it took too long"): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new RequestTimeoutError(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Whether a photo of `surface` is already waiting to be read. The auto-shutter and a live barcode
 * read can both fire for the same moment (the prompt only moves on with the next render), and
 * one photo of a side is enough.
 */
export function surfaceAlreadyPending(
  frames: readonly Pick<CaptureFrameEntry, "status" | "quality">[],
  surface: BottleSurface | null,
): boolean {
  return surface !== null && pendingSurfaces(frames).includes(surface);
}

/**
 * The bottle surfaces of photos taken but not yet answered by the server, in the order taken
 * (`deriveBottleCaptureView`'s `pending`). A barcode-only frame has no surface.
 */
export function pendingSurfaces(frames: readonly Pick<CaptureFrameEntry, "status" | "quality">[]): BottleSurface[] {
  const out: BottleSurface[] = [];
  for (const frame of frames) {
    if (frame.status !== "uploading") continue;
    const surface = parseBottleSurface(frame.quality.surface);
    if (surface) out.push(surface);
  }
  return out;
}

/**
 * What the auto-shutter waits for before the next bottle photo (`AutoShutterArrival`):
 * - the first photo waits for the bottle to be brought into the outline (`empty`), or, when nobody
 *   tapped to go on, for the last bottle to have left it (`next`);
 * - the same side again (the server asked for a retry), or a side asked for right after a live
 *   barcode read that was not also used as that side's photo: the bottle is already there (`none`);
 * - any other later photo waits until the outline looks different from the last photo, i.e. the
 *   bottle was turned (`changed`). It usually has been by the time the prompt arms, because the
 *   next side is asked for as soon as a photo is taken.
 */
export function autoShutterArrival(input: {
  frames: readonly Pick<CaptureFrameEntry, "frameType" | "quality">[];
  surface: BottleSurface | null;
  /** Inventory mode went on by itself, so the last bottle may still be in the hand (#533). */
  nextBottle?: boolean;
}): AutoShutterArrival {
  const last = input.frames[input.frames.length - 1];
  if (!last) return input.nextBottle ? "next" : "empty";
  const lastSurface = parseBottleSurface(last.quality.surface);
  if (!lastSurface) return last.frameType === "barcode" ? "none" : "changed";
  return input.surface !== null && lastSurface === input.surface ? "none" : "changed";
}

/**
 * Whether the moment a live barcode was read can also be the photo of the outlined surface.
 * Only the bottom: its sticker usually carries the barcode and the shade name together, and the
 * user takes the "barcode read" feedback as that side being done. The outline's region must have
 * been sharp and bright enough for a label then; otherwise the bottom is asked for as usual.
 */
export function canUseBarcodeStill(input: {
  bottleSequence: boolean;
  surface: BottleSurface | null;
  regionMetrics: FrameQualityMetrics | null | undefined;
}): boolean {
  if (!input.bottleSequence || input.surface !== "bottom" || !input.regionMetrics) return false;
  const { brightness, sharpness } = input.regionMetrics;
  return (
    sharpness >= FRAME_QUALITY_THRESHOLDS.minSharpness * 0.75 &&
    brightness >= FRAME_QUALITY_THRESHOLDS.minBrightness &&
    brightness <= 0.96
  );
}

/**
 * A live barcode read with no snapshot can only be checked from the session metadata, and only a
 * session that read starts carries the GTIN there (`buildStartMetadata`). For an existing session
 * (e.g. a label photo came first) the check would report a false "unknown barcode", so skip it.
 * In the bottle sequence the read is only kept: the first photo's session start sends it along.
 */
export function canCheckBarcodeFromMetadata(
  session: Pick<RapidAddSessionState, "captureId" | "labelRequested" | "verdict">,
  barcode: ScannedBarcode | null,
  opts: { bottleSequence: boolean } = { bottleSequence: false },
): barcode is ScannedBarcode {
  return shouldCheckBarcodeFrame(session, barcode, opts) && session.captureId === null;
}

/**
 * What a barcode read off the live preview should do, given the scan in progress:
 * - `scan`: nothing scanned yet, so this barcode starts (or joins) the scan;
 * - `repeat`: the barcode this scan already read, so just say so (no new frame);
 * - `next_scan`: another barcode while the result says the bottle was added, so start the next one;
 * - `wait`: a request is in flight, so ignore it for now;
 * - `finish_first`: a different barcode mid-scan (this one already has a barcode), or any other
 *   result on screen, so it is only offered, never switched to. A result waits for the user's
 *   answer (#785), and after photos alone the barcode is often the same bottle's.
 */
export type LiveBarcodeAction = "scan" | "repeat" | "next_scan" | "wait" | "finish_first";

export function planLiveBarcode(
  session: Pick<RapidAddSessionState, "barcode" | "verdict" | "status" | "question" | "busy">,
  gtin: string,
): LiveBarcodeAction {
  const phase = rapidAddPhase(session);
  if (session.barcode?.gtin === gtin) return session.busy ? "wait" : "repeat";
  if (session.busy || phase === "resolving") return "wait";
  if (phase === "verdict") return session.verdict?.kind === "added" ? "next_scan" : "finish_first";
  if (session.barcode) return "finish_first";
  return "scan";
}

/** The barcode this scan already read, seen again while the bottle's photos are taken and checked. */
export function isOwnBarcodeWhileCollecting(
  session: Pick<RapidAddSessionState, "barcode" | "verdict" | "status" | "question">,
  gtin: string,
): boolean {
  return session.barcode?.gtin === gtin && rapidAddPhase(session) === "collecting";
}

/** The barcode of a bottle just dealt with counts as still in view until it was not read for this long. */
export const DONE_BARCODE_QUIET_MS = 4000;

/**
 * The live preview keeps reading the bottle the user has just added or passed on, until they put
 * it down. That is not a new scan. (A read comes at most every `LIVE_BARCODE_REPEAT_MS`; the
 * caller moves `at` along with each one.)
 */
export function isDoneBottleInView(
  done: { gtin: string; at: number } | null,
  gtin: string,
  now: number,
): boolean {
  return done !== null && done.gtin === gtin && now - done.at < DONE_BARCODE_QUIET_MS;
}

/**
 * The "scanned ✓" pill: the barcode was read on the device, and whether the server is still
 * checking it. Null until a barcode is read.
 */
export function scanBadge(state: RapidAddSessionState): { gtin: string; checking: boolean } | null {
  if (!state.barcode) return null;
  return { gtin: state.barcode.gtin, checking: state.busy === "checking" || state.busy === "starting" };
}

/**
 * Finalize needs something to match on: an uploaded frame, a scanned barcode, or typed
 * hints. It waits while any frame is still uploading so the resolver sees every frame.
 */
export function canFinalize(input: {
  frames: readonly CaptureFrameEntry[];
  session: RapidAddSessionState;
  hasHints: boolean;
}): boolean {
  if (input.session.busy) return false;
  if (rapidAddPhase(input.session) !== "collecting") return false;
  const summary = summarizeFrames(input.frames);
  if (summary.uploading > 0) return false;
  return summary.uploaded > 0 || Boolean(input.session.barcode) || input.hasHints;
}

/**
 * A check (read-only) can run as soon as there is something to match on, in the collecting
 * phase: the same rule as `canFinalize`, so the bottle flow never checks half-uploaded frames.
 */
export function canCheck(input: {
  frames: readonly CaptureFrameEntry[];
  session: RapidAddSessionState;
  hasHints: boolean;
}): boolean {
  return canFinalize(input);
}

// ---------------------------------------------------------------------------
// Failed actions (#527)
// ---------------------------------------------------------------------------

/** A tap on the verdict card, the bottle prompt or the shelf that saves something. */
export type RapidAddAction =
  | "add"
  | "create_owned"
  | "create_wishlist"
  | "wishlist"
  | "skip"
  | "undo"
  | "bought_another";

/** A `fetch` that never reached the server: Chrome, Safari and Firefox each word it differently. */
const BROWSER_NETWORK_ERROR = /failed to fetch|load failed|networkerror/i;

/**
 * Why a request failed, in words a user can act on: an expired sign-in, no connection (instead of
 * the browser's own "Failed to fetch"), else the API's own message without its final stop.
 */
export function failureReason(error: unknown): string {
  if ((error as { status?: unknown } | null)?.status === 401) {
    return "your sign-in expired (reload the page to sign in again)";
  }
  const message = error instanceof Error ? error.message.trim().replace(/[.!]+$/, "") : "";
  if (error instanceof TypeError && BROWSER_NETWORK_ERROR.test(message)) return "no connection";
  return message || "network error";
}

const ACTION_FAILURE_COPY: Record<RapidAddAction, string> = {
  add: "Couldn't add it to your collection",
  create_owned: "Couldn't add it to your collection",
  create_wishlist: "Couldn't add it to your wishlist",
  wishlist: "Couldn't add it to your wishlist",
  skip: "Couldn't skip that photo",
  undo: "Couldn't update the quantity",
  bought_another: "Couldn't save the extra bottle",
};

/**
 * What a failed action shows: what failed, why (`failureReason`) and "Try again". The action's own button stays enabled and the page offers the same retry.
 */
export function actionFailureMessage(action: RapidAddAction, error: unknown): string {
  return `${ACTION_FAILURE_COPY[action]}: ${failureReason(error)}. Try again.`;
}

/**
 * A save or undo that failed after the user went on to the next bottle (#789): its card is gone, so the
 * message names the bottle and where to put it right. After a timeout it may have been saved
 * all the same, so it does not say that it was not.
 */
export function lateFailureMessage(action: "add" | "wishlist" | "undo", display: string, error: unknown): string {
  const what = {
    add: `Couldn't add ${display} to your collection`,
    wishlist: `Couldn't add ${display} to your wishlist`,
    undo: `Couldn't take back the extra bottle of ${display}`,
  }[action];
  return `${what}: ${failureReason(error)}. Check it on the shelf below.`;
}

/**
 * What a failed request outside those actions shows. A timeout, no connection or an expired
 * sign-in says what did not happen (`what`) and what to tap (`next`); any other failure keeps the
 * API's own message, else `fallback`.
 */
export function requestFailureMessage(
  error: unknown,
  copy: { what: string; next: string; fallback: string },
): string {
  const reason = failureReason(error);
  if (error instanceof RequestTimeoutError || reason === "no connection" || reason.startsWith("your sign-in expired")) {
    return `${copy.what}: ${reason}. ${copy.next}`;
  }
  return error instanceof Error && error.message ? error.message : copy.fallback;
}

/** `code` of the capture API's 429 body when the per-user frame cap refuses a photo (#568). */
export const CAPTURE_RATE_LIMITED_CODE = "capture_rate_limited";

/** `code` of the capture API's 409 body when the scan holds all the photos it can (#870). */
const CAPTURE_SESSION_FULL_CODE = "capture_session_full";

/** The scan can take no more photos: neither sending this one again nor taking another can work. */
export function scanIsFull(error: unknown): boolean {
  const failure = error as { status?: unknown; body?: { code?: unknown } | null } | null;
  return failure?.status === 409 && failure.body?.code === CAPTURE_SESSION_FULL_CODE;
}

/** The API's own sentence says "Start a new scan", which no button here is called. */
const SCAN_FULL_MESSAGE = "This scan can't take any more photos. Tap Start over to keep going.";

/** Shown for a 429 that is not the frame cap's own (a proxy's, say) or carries no sentence. */
export const FRAME_LIMIT_FALLBACK_MESSAGE = "That's a lot of photos at once. Wait a few minutes and try again.";

/** Seconds until the frame cap takes a photo again, when that is why this one was refused; else null. */
export function frameLimitSeconds(error: unknown): number | null {
  const failure = error as { status?: unknown; body?: { code?: unknown; retryAfterSeconds?: unknown } | null } | null;
  if (failure?.status !== 429 || failure.body?.code !== CAPTURE_RATE_LIMITED_CODE) return null;
  const seconds = failure.body.retryAfterSeconds;
  // The window is an hour: without a number, that is the longest it can be.
  return typeof seconds === "number" && seconds > 0 ? seconds : 3600;
}

/** The server refused the photo itself (unreadable, or too large): sending it again cannot work. */
export function photoNeedsRetake(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return status === 400 || status === 413;
}

/**
 * What a failed photo upload shows. The capture API's per-user frame cap (HTTP 429 with `code`
 * `capture_rate_limited`, #568) answers with a whole sentence that says how long to wait, so it
 * is shown as it is. Any other 429 gets the fallback sentence: its message is whatever
 * `handleResponse` (`lib/api.ts`) could make of the body, down to "Unknown error". Trying again at
 * once would only fail for either. A scan that is full (`scanIsFull`) names this page's button. Anything else says the photo did not send and why.
 */
export function frameUploadFailureMessage(error: unknown): string {
  if (photoNeedsRetake(error)) return "That photo couldn't be used. Take it again, or upload a different one.";
  const reason = error instanceof Error ? error.message.trim() : "";
  if (scanIsFull(error)) return SCAN_FULL_MESSAGE;
  const failure = error as { status?: unknown; body?: unknown } | null;
  if (failure?.status === 429) {
    const code = (failure.body as { code?: unknown } | null | undefined)?.code;
    return code === CAPTURE_RATE_LIMITED_CODE && reason
      ? `${reason} Your photo is kept and goes by itself then.`
      : FRAME_LIMIT_FALLBACK_MESSAGE;
  }
  return `Couldn't send that photo: ${failureReason(error)}. Tap Try again.`;
}

// ---------------------------------------------------------------------------
// Capture mode (#527)
// ---------------------------------------------------------------------------

export interface CaptureMode {
  /** Flags have loaded (or a session already fixed the mode): scanning and photos may start. */
  ready: boolean;
  /** `BOTTLE_CAPTURE_ENABLED` as this scan uses it: the guided bottle sequence, else label / barcode chips and finalize. */
  bottleCapture: boolean;
}

/**
 * Which Rapid Add path a scan takes. Until the server flags load every flag reads false, so a
 * scan started then would take the legacy finalize path (which adds the match) and switch to
 * the check-first bottle sequence mid-scan once the flags arrive. Nothing may start until the
 * flags have loaded (a failed request is not an answer: the page offers "Try again", #716), and a started
 * session keeps the flag value it started with (`lockedBottleCapture`) until the next bottle.
 */
export function resolveCaptureMode(input: {
  flagsLoaded: boolean;
  bottleCaptureFlag: boolean;
  /** The flag value fixed when this scan's capture session started, or null before that. */
  lockedBottleCapture: boolean | null;
}): CaptureMode {
  const ready = input.flagsLoaded || input.lockedBottleCapture !== null;
  const bottleCapture = input.lockedBottleCapture ?? (input.flagsLoaded && input.bottleCaptureFlag);
  return { ready, bottleCapture };
}

/**
 * Metadata for `POST /api/capture/start`: a scanned GTIN is the strongest evidence. Sticky
 * (batch) hints fill the brand, finish and collection a bottle's own hint leaves empty.
 */
export function buildStartMetadata(input: {
  barcode: ScannedBarcode | null;
  hints: { brand?: string; shadeName?: string; finish?: string; collection?: string };
  sticky?: StickyHints | null;
}): Record<string, unknown> {
  const metadata: Record<string, unknown> = { source: "web-rapid-add" };
  const trimmed = (value?: string) => (value && value.trim() ? value.trim() : undefined);
  const sticky = input.sticky ? hintsToStartMetadata(input.sticky) : {};
  const brand = trimmed(input.hints.brand) ?? sticky.brand;
  const shadeName = trimmed(input.hints.shadeName);
  const finish = trimmed(input.hints.finish) ?? sticky.finish;
  const collection = trimmed(input.hints.collection) ?? sticky.collection;
  if (brand) metadata.brand = brand;
  if (shadeName) metadata.shadeName = shadeName;
  if (finish) metadata.finish = finish;
  if (collection) metadata.collection = collection;
  if (input.barcode) {
    metadata.gtin = input.barcode.gtin;
    metadata.barcodeFormat = input.barcode.format;
    metadata.barcodeDecoder = input.barcode.engine;
  }
  return metadata;
}

// ---------------------------------------------------------------------------
// Adaptive questions
// ---------------------------------------------------------------------------

export type QuestionAction = "scan_barcode" | "upload_label_photo";

export type QuestionChoice =
  | { kind: "answer"; label: string; value: string }
  | { kind: "action"; label: string; action: QuestionAction };

export interface QuestionView {
  prompt: string;
  choices: QuestionChoice[];
  allowsFreeText: boolean;
  canSkip: boolean;
}

const ACTION_LABELS: Record<QuestionAction, string> = {
  scan_barcode: "Scan the barcode",
  upload_label_photo: "Add a label photo",
};

/**
 * Turn a capture question's raw options into buttons. `skip` becomes the skip control,
 * `scan_barcode` / `upload_label_photo` become camera actions, `brand + shade` is only a
 * free-text hint, and candidate options ("123: Brand — Shade") become answer buttons.
 */
export function buildQuestionView(question: CaptureQuestion): QuestionView {
  const choices: QuestionChoice[] = [];
  let canSkip = false;
  for (const option of question.options ?? []) {
    const normalized = option.trim();
    if (!normalized) continue;
    if (normalized === "skip") {
      canSkip = true;
    } else if (normalized === "scan_barcode" || normalized === "upload_label_photo") {
      choices.push({ kind: "action", label: ACTION_LABELS[normalized], action: normalized });
    } else if (normalized === "brand + shade") {
      continue;
    } else {
      choices.push({ kind: "answer", label: candidateOptionLabel(normalized), value: normalized });
    }
  }
  return {
    prompt: question.prompt,
    choices,
    allowsFreeText: question.type === "free_text",
    canSkip,
  };
}
