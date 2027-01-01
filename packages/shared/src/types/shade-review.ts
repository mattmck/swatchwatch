import type { DisplayHexSource } from "../color/hex-reconciliation";
import type { ProductCategory } from "../constants/product-categories";

/**
 * Admin review queue for `user_submitted` shades (#45).
 *
 * Shades created through the user polish API start as `status = 'user_submitted'` and stay
 * private to their creator (and anyone holding them in inventory). An admin reviews them via
 * `/api/shades-admin/review` and either approves them (`status = 'active'`), merges them into an
 * existing active shade (inventory rows are reassigned), or rejects them (they stay private).
 */

/** Last admin decision recorded on a shade (`shade.review_status`); null = not reviewed yet. */
export type ShadeReviewStatus = "approved" | "rejected" | "merged";

/** Which slice of the queue to list: never-reviewed submissions, or previously rejected ones. */
export type ShadeReviewQueueState = "pending" | "rejected";

/** Hex columns of a shade plus the hex the app would display (vendor > detected > name). */
export interface ShadeReviewHexes {
  vendorHex: string | null;
  detectedHex: string | null;
  nameHex: string | null;
  displayHex: string | null;
  displaySource: DisplayHexSource;
}

/** An active catalog shade the submission could be merged into. */
export interface ShadeReviewMergeCandidate extends ShadeReviewHexes {
  shadeId: string;
  brand: string;
  name: string;
  finishes: string[];
  collection: string | null;
  colorName: string | null;
  /** Combined pg_trgm score (0–1): name/alias similarity weighted 0.7, brand similarity 0.3. */
  similarity: number;
  /** Best pg_trgm similarity of the shade name or one of its aliases (0–1). */
  nameSimilarity: number;
  /** True when the candidate belongs to the same brand row as the submission. */
  sameBrand: boolean;
  /** OKLAB distance between the two display hexes (null when either has no hex). */
  colorDistance: number | null;
  /** Number of user inventory rows that already reference the candidate. */
  inventoryCount: number;
  /** Signed catalog swatch image URL, when the candidate has a catalog swatch. */
  swatchImageUrl: string | null;
}

/**
 * What speaks against a private shade and its exact catalog match being one polish. `finish`,
 * `collection` and `vendor_code`: both sides have one and they disagree. `color_differs`: both have a
 * color and the two are more than 0.10 OKLAB apart. `holder_declined`: someone who holds the private
 * shade answered "No thanks" to this catalog polish.
 */
export const PRIVATE_MATCH_DIFFERENCES = ["finish", "collection", "vendor_code", "color_differs", "holder_declined"] as const;
export type PrivateMatchDifference = (typeof PRIVATE_MATCH_DIFFERENCES)[number];

/** The one active catalog shade with a submission's brand and name (`shade.name_key`). */
export interface ShadeReviewExactMatch {
  shadeId: string;
  brand: string;
  name: string;
  /** Empty when nothing contradicts the merge. */
  differences: PrivateMatchDifference[];
}

/** `code` of the 409 of a queue merge that something speaks against which the request does not name. */
export const UNSEEN_DIFFERENCES_CODE = "unseen_differences";

/** That 409: nothing was merged. `differences` is everything that speaks against the merge now. */
export interface ShadeReviewUnseenDifferencesResponse {
  error: string;
  code: typeof UNSEEN_DIFFERENCES_CODE;
  differences: PrivateMatchDifference[];
}

/** One `user_submitted` shade awaiting (or after) admin review. */
export interface ShadeReviewItem extends ShadeReviewHexes {
  shadeId: string;
  brandId: string;
  brand: string;
  name: string;
  /** Legacy single finish (part of the shade identity key). */
  finish: string | null;
  finishes: string[];
  collection: string | null;
  colorName: string | null;
  createdAt: string;
  createdByUserId: number | null;
  /** Number of distinct users whose inventory references this shade. */
  submitterCount: number;
  reviewStatus: ShadeReviewStatus | null;
  reviewedAt: string | null;
  reviewedByUserId: number | null;
  reviewNote: string | null;
  /** Product category (#349); set it with `PUT /api/shades-admin/{id}/product-category`. */
  productCategory?: ProductCategory;
  /**
   * Set when exactly one active catalog shade of the brand has this name (the exact-match rule,
   * #1008): such submissions come first in the pending queue. Null for any other.
   */
  exactMatch?: ShadeReviewExactMatch | null;
  /** Best fuzzy (pg_trgm) matches among active catalog shades, best first. */
  candidates: ShadeReviewMergeCandidate[];
}

/** `GET /api/shades-admin/review` */
export interface ShadeReviewListResponse {
  items: ShadeReviewItem[];
  total: number;
  page: number;
  pageSize: number;
  state: ShadeReviewQueueState;
}

/** `GET /api/shades-admin/review/{id}/candidates?q=` */
export interface ShadeReviewCandidatesResponse {
  shadeId: string;
  /** Free-text query used, or null when ranked against the submission's own brand + name. */
  query: string | null;
  candidates: ShadeReviewMergeCandidate[];
}

/**
 * `POST /api/shades-admin/review/{id}/approve`. Every field is optional: omitted fields keep the
 * submitted value; `null` clears a nullable field. `finishes` must be valid finish names.
 */
export interface ShadeReviewApproveRequest {
  brand?: string;
  name?: string;
  finishes?: string[];
  collection?: string | null;
  colorName?: string | null;
  /** Another color than the stored one counts as checked by an admin: no vendor's color replaces it (#1158). */
  vendorHex?: string | null;
  nameHex?: string | null;
  note?: string;
}

/** `POST /api/shades-admin/review/{id}/merge` */
export interface ShadeReviewMergeRequest {
  targetShadeId: string | number;
  /** Add the submitted name as an alias of the target when it differs (default true; false for an exact match). */
  keepNameAsAlias?: boolean;
  /**
   * What the admin has read speaks against this merge and merges anyway. The API looks again: any
   * difference it finds that is not named here is a 409 (`UNSEEN_DIFFERENCES_CODE`), so a queue that
   * was loaded before the polish changed cannot merge unasked.
   */
  acknowledgedDifferences?: PrivateMatchDifference[];
  note?: string;
}

/** `POST /api/shades-admin/review/{id}/reject` */
export interface ShadeReviewRejectRequest {
  note?: string;
}

/** Result of approve / reject. */
export interface ShadeReviewActionResponse {
  shadeId: string;
  /** `shade.status` after the action (`active` after approve, `user_submitted` after reject/merge). */
  status: string;
  reviewStatus: ShadeReviewStatus;
  reviewedAt: string;
  reviewedByUserId: number;
  message: string;
}

/** Result of merging a submission into an active shade. */
export interface ShadeReviewMergeResponse extends ShadeReviewActionResponse {
  targetShadeId: string;
  /** Inventory rows re-pointed from the submission to the target (users without the target). */
  movedInventoryRows: number;
  /** Inventory rows folded into a user's existing target row (then deleted). */
  combinedInventoryRows: number;
  /** Distinct users whose inventory was touched. */
  affectedUserCount: number;
  /** Aliases copied onto the target (source aliases + the submitted name, when it differs). */
  copiedAliasRows: number;
  movedSkuRows: number;
  movedSwatchRows: number;
}

/** The catalog's polish offered for a private one the user holds. */
export interface CatalogMatchOffer {
  shadeId: string;
  brand: string;
  name: string;
  finishes: string[];
  collection: string | null;
  colorName: string | null;
  /** Hex the app displays for it (vendor > detected > name), or null. */
  displayHex: string | null;
}

/**
 * `GET /api/polishes/{id}/catalog-match`: `offer` is null when there is nothing to ask (not a private
 * polish the caller holds, no exact match or several, already declined, or the caller already has the
 * catalog's polish).
 */
export interface CatalogMatchResponse {
  offer: CatalogMatchOffer | null;
}

/** `POST /api/polishes/{id}/catalog-match` */
export interface CatalogMatchAnswerRequest {
  answer: "accept" | "decline";
  /** The `offer.shadeId` the user was shown; the move is refused when it is no longer the match. */
  catalogShadeId: string;
}

/** Answer of `POST /api/polishes/{id}/catalog-match`: the shade the user's polish is on now. */
export interface CatalogMatchAnswerResponse {
  answer: "accept" | "decline";
  shadeId: string;
}
