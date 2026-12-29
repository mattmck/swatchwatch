/**
 * The photos of one Rapid Add scan on their way to the capture API (#21, #527, #1088): the upload queue, what is sent with
 * a photo and with the start of a scan, and what a refusal means. No DOM, camera or network here.
 */
import type { StickyHints } from "./sticky-hints";
import { hintsToStartMetadata } from "./sticky-hints";
import type { BottleSurface, CaptureFrameType, CaptureGuideRegion } from "../types/capture";

/** Matches the capture API's `guidanceConfig.maxFrames`. */
export const MAX_CAPTURE_FRAMES = 6;

export type FrameUploadStatus = "uploading" | "uploaded" | "failed";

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
  /** Sending it again cannot work: the photo was refused or the scan is full (`scanIsFull`). */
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

/** A barcode as it was read on the device; `engine` names the decoder. */
export interface ReadBarcode {
  gtin: string;
  format: string;
  engine: string;
}

const barcodeFields = (barcode: ReadBarcode) => ({ gtin: barcode.gtin, barcodeFormat: barcode.format, barcodeDecoder: barcode.engine });

/**
 * The part of a frame's `quality` object that both apps send. A detected barcode is included as `gtin`, which the
 * capture API reads as request-supplied evidence when its own OCR finds none.
 */
export function frameQuality(input: {
  source: string;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  barcode?: ReadBarcode | null;
  /** Which side of the bottle this photo shows (bottle flow). */
  surface?: BottleSurface | null;
  /** The outline drawn over the preview, in fractions of this photo; bottle flow only. */
  guideRegion?: CaptureGuideRegion | null;
}): Record<string, unknown> {
  const { source, width, height, sourceWidth, sourceHeight, barcode, surface, guideRegion } = input;
  return {
    source,
    width,
    height,
    sourceWidth,
    sourceHeight,
    ...(barcode ? barcodeFields(barcode) : {}),
    ...(surface ? { surface } : {}),
    ...(guideRegion ? { guideRegion: { ...guideRegion } } : {}),
  };
}

/**
 * Metadata for `POST /api/capture/start`: a scanned GTIN is the strongest evidence. The sticky "going through this
 * brand" hints fill in whatever was not typed for this scan.
 */
export function captureStartMetadata(input: {
  source: string;
  barcode: ReadBarcode | null;
  hints: { brand?: string; shadeName?: string; finish?: string; collection?: string };
  sticky?: StickyHints | null;
}): Record<string, unknown> {
  const typed = Object.fromEntries(
    (["brand", "shadeName", "finish", "collection"] as const).flatMap((key) => {
      const value = input.hints[key]?.trim();
      return value ? [[key, value]] : [];
    })
  );
  return {
    source: input.source,
    ...(input.sticky ? hintsToStartMetadata(input.sticky) : {}),
    ...typed,
    ...(input.barcode ? barcodeFields(input.barcode) : {}),
  };
}

/** A check needs evidence (a photo, a barcode or typed hints), and waits for photos on their way so that it sees them all. */
export function hasScanEvidence(input: { frames: readonly CaptureFrameEntry[]; hasBarcode: boolean; hasHints: boolean }): boolean {
  const { uploading, uploaded } = summarizeFrames(input.frames);
  return uploading === 0 && (uploaded > 0 || input.hasBarcode || input.hasHints);
}

const refusal = (error: unknown) => {
  const { status, body } = (error ?? {}) as { status?: unknown; body?: { code?: unknown } | null };
  return { status, code: body?.code };
};

/** `code` of the capture API's 429 body when the per-user frame cap refuses a photo (#568). */
export const CAPTURE_RATE_LIMITED_CODE = "capture_rate_limited";

/** `code` of the capture API's 409 body when the scan holds all the photos it can (#870). */
export const CAPTURE_SESSION_FULL_CODE = "capture_session_full";

/**
 * The frame cap's refusal: it lasts until the oldest photos of the last hour age out (up to an hour), so trying again
 * in a few seconds cannot work. Any other 429 (a proxy's, say) is not it.
 */
export function isFrameCapError(error: unknown): boolean {
  const { status, code } = refusal(error);
  return status === 429 && code === CAPTURE_RATE_LIMITED_CODE;
}

/** The scan can take no more photos: neither sending this one again nor taking another can work. */
export function scanIsFull(error: unknown): boolean {
  const { status, code } = refusal(error);
  return status === 409 && code === CAPTURE_SESSION_FULL_CODE;
}
