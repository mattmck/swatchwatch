import type { ExtraColor } from "../color/extra-colors";
import type { PolishStatus } from "./inventory";

export type CaptureStatus =
  | "processing"
  | "matched"
  | "needs_question"
  | "unmatched"
  | "cancelled";

/**
 * How a capture session ended, weakest first: a later, stronger ending replaces an earlier one
 * (a dismissed bottle added from the shelf is `added`), never the other way round.
 * - `abandoned`: no activity for 24 hours (set by the hourly timer)
 * - `dismissed`: the user scanned the next bottle or left the verdict without saving, or the save left the
 *   polish as `destash` / `archived`
 * - `wishlisted` / `added`: the bottle went onto the wishlist / into the collection
 *
 * Separate from `CaptureStatus`, which says what the resolver made of the photos.
 */
export const CAPTURE_SESSION_OUTCOMES = ["abandoned", "dismissed", "wishlisted", "added"] as const;
export type CaptureSessionOutcome = (typeof CAPTURE_SESSION_OUTCOMES)[number];

export type CaptureFrameType = "barcode" | "label" | "color" | "other";

/** Photographed surfaces of one bottle. */
export const BOTTLE_SURFACES = ["front", "bottom", "glass", "box"] as const;
export type BottleSurface = (typeof BOTTLE_SURFACES)[number];

/** Frame type the capture API gets for each surface (front/bottom/box → label, glass → color). */
export const BOTTLE_SURFACE_FRAME_TYPE: Record<BottleSurface, CaptureFrameType> = {
  front: "label",
  bottom: "label",
  glass: "color",
  box: "label",
};

/** The surface named by `value` (exact, lowercase), or `null`. */
export function parseBottleSurface(value: unknown): BottleSurface | null {
  return typeof value === "string" && (BOTTLE_SURFACES as readonly string[]).includes(value)
    ? (value as BottleSurface)
    : null;
}

/** Why the capture flow asks for another photo. */
export type CaptureFrameRequestReason =
  | "need_brand"
  | "need_name"
  | "need_color"
  | "tie_break"
  | "retry_quality";

/** The next photo the server wants: which surface, how to ask for it, and whether it may be skipped. */
export interface CaptureFrameRequestSpec {
  surface: BottleSurface;
  frameType: CaptureFrameType;
  prompt: string;
  hint?: string;
  reason: CaptureFrameRequestReason;
  optional: boolean;
}

/** Where a brand on a capture session came from. */
export type CaptureBrandSource = "hint" | "barcode" | "read";

export interface CaptureBrandRef {
  /** Catalog brand id; null when the brand is not in the catalog. */
  brandId: string | null;
  name: string;
  source: CaptureBrandSource;
  confidence?: number;
}

/** Best-effort shade details for a bottle the catalog could not match, to prefill the add form. */
export interface CaptureSuggestedShade {
  brandId: string | null;
  brandName: string | null;
  brandSource: CaptureBrandSource | null;
  shadeName: string | null;
  hex: string | null;
  finish: string | null;
  gtin: string | null;
}

/** The brand the user typed disagrees with the brand read from the bottle. */
export interface CaptureBrandConflict {
  hinted: CaptureBrandRef;
  read: CaptureBrandRef;
}

/** The brand hint the user gave at session start, as the server understood it. */
export interface CaptureBrandHintEcho {
  raw: string;
  /** Catalog brand id when the hint matched a catalog brand. */
  brandId: string | null;
  /** Canonical brand name when matched, else the raw text. */
  name: string;
}

export type CaptureQuestionType = "single_select" | "multi_select" | "free_text" | "boolean";

export type CaptureQuestionStatus = "open" | "answered" | "skipped" | "expired";

export interface CaptureGuidanceConfig {
  recommendedFrameTypes: CaptureFrameType[];
  maxFrames: number;
}

export interface CaptureQuestion {
  id: string;
  key: string;
  prompt: string;
  type: CaptureQuestionType;
  options?: string[];
  status: CaptureQuestionStatus;
  createdAt: string;
}

export interface CaptureStartRequest {
  metadata?: Record<string, unknown>;
  /**
   * Admin only (403 for anyone else): the Azure OpenAI deployment that reads this session's
   * labels, one of the host's `AZURE_OPENAI_EVAL_LABEL_DEPLOYMENTS` (else 400). For evaluations.
   */
  labelDeployment?: string;
}

export interface CaptureStartResponse {
  captureId: string;
  status: CaptureStatus;
  uploadUrls: string[];
  guidanceConfig: CaptureGuidanceConfig;
  /** Present only while `BOTTLE_CAPTURE_ENABLED` is on, when the request carried a brand hint. */
  brandHint?: CaptureBrandHintEcho;
  /** First photo to take; present only while `BOTTLE_CAPTURE_ENABLED` is on. */
  nextFrame?: CaptureFrameRequestSpec | null;
  /** The request's `labelDeployment`, echoed when it was accepted; absent without one. */
  labelDeployment?: string;
}

/**
 * The outline a client drew over its camera preview for a bottle-flow surface photo, sent as
 * `quality.guideRegion`: `{ x, y, w, h }` as 0–1 fractions of the frame image AS SENT (x/y =
 * top-left), not of the visible (cropped) preview. The server measures the glass color inside it
 * and drops a printed name read far outside it; a missing or invalid region (a side < 0.05, or
 * anything outside 0–1) means the server's default outline. Send none when the mapping is not
 * known exactly (uploads, a preview whose crop is unknown).
 */
export interface CaptureGuideRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CaptureFrameRequest {
  imageId?: number;
  imageBlobUrl?: string;
  frameType: CaptureFrameType;
  /** Advisory frame details (`surface`, `gtin`, metrics, `guideRegion?: CaptureGuideRegion`, …). */
  quality?: Record<string, unknown>;
}

/** A field the bottle flow can read from a photo. */
export type CaptureReadField = "gtin" | "brand" | "shadeName" | "hex" | "finish";

/**
 * What the session has read from its photos so far (bottle flow, `BOTTLE_CAPTURE_ENABLED` on), so
 * the camera screen can show "barcode 4006…, brand Holo Taco, name Unicorn Skin" as photos arrive.
 */
export interface CaptureReadSummary {
  gtin: string | null;
  /** `catalogMatch` is true when the brand resolved to a catalog brand; `source` as on `suggestedShade`. */
  brand: { name: string; source: CaptureBrandSource; catalogMatch: boolean } | null;
  /** Shade name as printed (OCR or vision). */
  shadeName: string | null;
  /** Closest catalog shade name the vision read picked from the brand's list. */
  shadeNameListed: string | null;
  /** Lacquer color measured from the glass photo. */
  hex: string | null;
  finish: string | null;
  /** Fields the latest photo added (empty for a skip or a check). */
  newFields: CaptureReadField[];
}

export interface CaptureFrameResponse {
  received: boolean;
  captureId: string;
  frameId: string;
  status: CaptureStatus;
  /**
   * Present when the frame is a `barcode` frame whose `quality.gtin` is a valid on-device
   * decoded barcode: the same read-only verdict as `POST /api/capture/{captureId}/check`, so a
   * scan resolves in one round trip without OCR. Absent otherwise (and if the check failed).
   */
  check?: CaptureCheckResponse;
  /** Next photo to take (`null` = nothing more to ask); present only while `BOTTLE_CAPTURE_ENABLED` is on. */
  nextFrame?: CaptureFrameRequestSpec | null;
  /** Bottle flow only: what the session has read so far. */
  readSoFar?: CaptureReadSummary;
}

/** The optional JSON body of `POST /api/capture/{captureId}/finalize`. */
export interface CaptureFinalizeRequest {
  /** Where the bottle goes (#1117), one of the caller's places. Never moves a polish they already have. */
  storagePlaceId?: string | null;
}

export interface CaptureFinalizeResponse {
  captureId: string;
  status: CaptureStatus;
  question?: CaptureQuestion;
}

export interface CaptureStatusResponse {
  captureId: string;
  status: CaptureStatus;
  topConfidence?: number;
  acceptedEntityType?: "shade" | "sku";
  acceptedEntityId?: string;
  metadata?: Record<string, unknown>;
  question?: CaptureQuestion;
  /** How the scan ended; absent while it is open. */
  outcome?: CaptureSessionOutcome;
  /** Next photo to take (`null` = nothing more to ask); present only while `BOTTLE_CAPTURE_ENABLED` is on. */
  nextFrame?: CaptureFrameRequestSpec | null;
  /** Sides the session holds a photo of, and sides the user skipped (both with `nextFrame` only). */
  photographed?: BottleSurface[];
  skipped?: BottleSurface[];
}

/** `POST /api/capture/{captureId}/undo`; the body may be left out. */
export interface CaptureUndoRequest {
  /**
   * "I didn't buy another": when the polish was changed after the scan counted its bottle, take one bottle
   * off the count there is now instead of refusing (409 `changed_since`).
   */
  takeOneBottle?: boolean;
  /** `saveId` of a save of this scan that got no answer: if it is still on its way, it writes nothing. */
  pendingSaveId?: string;
}

/** `POST /api/capture/{captureId}/undo`: the scan's last save was taken back. */
export interface CaptureUndoResponse {
  captureId: string;
  shadeId: string;
  /**
   * The polish as it is after the undo: as it was before the save (a wishlist entry, say), or with one
   * bottle less (`takeOneBottle`); null when it is no longer the user's.
   */
  restored: { status: PolishStatus; quantity: number } | null;
  /** The save had created the shade, and it is gone too. */
  shadeDeleted: boolean;
}

export interface CaptureAnswerRequest {
  questionId?: string;
  /** Required unless `skipSurface` is sent. */
  answer?: unknown;
  /** Skip an optional photo instead of answering a question. */
  skipSurface?: BottleSurface;
  /** As for `CaptureFinalizeRequest`: an answer can be what adds the polish. */
  storagePlaceId?: string | null;
}

export interface CaptureAnswerResponse {
  captureId: string;
  status: CaptureStatus;
  question?: CaptureQuestion;
  /** Next photo to take (`null` = nothing more to ask); present only while `BOTTLE_CAPTURE_ENABLED` is on. */
  nextFrame?: CaptureFrameRequestSpec | null;
  /** Bottle flow only: what the session has read so far. */
  readSoFar?: CaptureReadSummary;
}

/** Response of `POST /api/capture/{captureId}/dismiss`. */
export interface CaptureDismissResponse {
  captureId: string;
  /** The session's stored outcome: `dismissed`, or `wishlisted` / `added` when it was saved first. */
  outcome: CaptureSessionOutcome;
}

/** Body of `POST /api/capture/{captureId}/auto-add` (inventory mode, #533). */
export interface CaptureAutoAddRequest {
  /** The shade the check matched; any other is refused. */
  shadeId: string;
  /** Where the bottle goes (#1117), one of the caller's places. Never moves a polish they already have. */
  storagePlaceId?: string | null;
}

/**
 * Response of `POST /api/capture/{captureId}/auto-add`. It only ever adds a polish that is not on
 * the caller's list at all, and a repeat for the same scan gets the first one's answer.
 */
export interface CaptureAutoAddResponse {
  captureId: string;
  /**
   * - `added`: this scan put the polish in the collection (now, or on an earlier try);
   * - `exists`: nothing was written, the caller already has a row for it (`status`, `quantity`);
   * - `undone`: the add was taken back before, so a late repeat adds nothing.
   */
  result: "added" | "exists" | "undone";
  status?: PolishStatus;
  quantity?: number;
}

/**
 * `code` of the 409 that refuses an automatic add: the session's last check did not match that shade
 * with confidence, or the shade is no polish to add (excluded, an accessory, merged).
 */
export const CAPTURE_AUTO_ADD_REFUSED_CODES = ["no_confident_match", "shade_not_addable"] as const;
export type CaptureAutoAddRefusedCode = (typeof CAPTURE_AUTO_ADD_REFUSED_CODES)[number];

/**
 * Response of `DELETE /api/capture/{captureId}/auto-add`, which takes that add back:
 * - `removed`: the polish is off the list again;
 * - `one_less`: a bottle was counted on top of it since, so only the automatic one is taken off;
 * - `kept`: the polish on the list is not as that add left it (rated, worn, moved, photographed, or
 *   removed and added again), so it is left alone;
 * - `nothing`: this scan added nothing by itself; an add still on its way is refused.
 */
export interface CaptureAutoAddUndoResponse {
  captureId: string;
  result: "removed" | "one_less" | "kept" | "nothing";
  /** Bottles owned after `one_less`. */
  quantity?: number;
}

/**
 * Response of `POST /api/capture/{captureId}/take-back` (body `{ saveId }`), for a save of the review
 * pass whose answer was lost and that the user then answered differently:
 * - `restored`: it had landed, and nothing of it is left: the polish is as it was before it, or off the list;
 * - `kept`: it had landed and the polish is not as it left it (changed since, or its row was folded into
 *   another by a merge), or what was there before is not known, so it is left alone;
 * - `nothing`: it had not landed; if it still arrives it is refused.
 */
export interface CaptureTakeBackResponse {
  captureId: string;
  result: "restored" | "kept" | "nothing";
}

/**
 * How the caller relates to a matched shade, from their own inventory rows' `status`.
 * - `owned`: at least one row has `status = 'owned'` (`quantity` is those rows' total)
 * - `wishlisted`: no owned row, but at least one `status = 'wishlist'` row
 * - `notOwned`: no row for the shade, or only `destash` / `archived` rows
 */
export type CaptureOwnershipRelationship = "owned" | "wishlisted" | "notOwned";

export interface CaptureOwnership {
  relationship: CaptureOwnershipRelationship;
  /** Total quantity of the `owned` rows; present only when `relationship === "owned"`. */
  quantity?: number;
}

/** Resolver outcome as finalize would compute it (check never persists it). */
export type CaptureCheckOutcome = "matched" | "needs_question" | "unmatched";

export interface CaptureCheckCandidate {
  entityType: "shade" | "sku";
  entityId: string;
  /** Shade the entity resolves to (a SKU's shade_id); null for a SKU without a shade. */
  shadeId: string | null;
  display: string;
  /** 0–1 resolver confidence. */
  confidence: number;
  ownership: CaptureOwnership;
  /** Display hex of the shade (vendor > detected > name) for a swatch; absent when unknown. */
  hex?: string;
  /** The shade's finishes, so its swatch can be painted with them; absent when none is recorded. */
  finishes?: string[];
  /** The other color of a labeled thermal, to draw it; the match never goes by it (#1070). */
  extraColors?: ExtraColor[];
  /** Catalog brand of the shade. */
  brandId?: string;
  /** OKLAB distance between the glass photo's hex and this candidate's display hex, when a glass hex was picked (absent for a guessed one). */
  colorDistance?: number;
}

/**
 * Response of `POST /api/capture/{captureId}/check`: the resolver's answer plus the
 * caller's relationship to each match, computed read-only. The session status is
 * returned unchanged; nothing about inventory or the session is written.
 */
export interface CaptureCheckResponse {
  captureId: string;
  /** The session's stored status, unchanged by the check. */
  status: CaptureStatus;
  outcome: CaptureCheckOutcome;
  /** Confidence of the top result (0 when nothing matched). */
  confidence: number;
  /** The matched entity when `outcome === "matched"`. */
  match?: CaptureCheckCandidate;
  /** Ranked candidates the resolver considered (includes the match when there is one). */
  candidates: CaptureCheckCandidate[];
  /** Question key finalize would open for `needs_question` (not persisted by check). */
  questionKey?: string;
  /** Next photo to take (`null` = nothing more to ask); present only while `BOTTLE_CAPTURE_ENABLED` is on. */
  nextFrame?: CaptureFrameRequestSpec | null;
  /** Prefill for an unmatched bottle; present only while `BOTTLE_CAPTURE_ENABLED` is on. */
  suggestedShade?: CaptureSuggestedShade;
  /** Set when the typed brand and the brand read from the bottle disagree. */
  brandConflict?: CaptureBrandConflict;
  /** Bottle flow only: what the session has read so far. */
  readSoFar?: CaptureReadSummary;
}
