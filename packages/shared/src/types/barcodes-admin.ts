/**
 * Admin Barcodes tab (#1023): `/api/barcodes-admin/*`. A *shared* code answers every user's scan
 * (`barcode`), a *learned* one only its user's (`user_shade_barcode`). Learned codes leave the API
 * as counts: no field says who learned what.
 */

/** Longest code, as typed, that a lookup or a correction reads. */
export const BARCODE_INPUT_MAX_LENGTH = 40;

export interface BarcodeCoverageBrand {
  brandId: number;
  brand: string;
  /** Active catalog polishes (no accessories) with and without a shared code. */
  shadesWithCode: number;
  shadesWithoutCode: number;
  /** Shared codes in service on the brand's polishes. */
  sharedCodes: number;
  /** Different codes users learned for the brand's catalog polishes, and the polishes they cover. */
  learnedCodes: number;
  learnedShades: number;
}

export interface BarcodeCoverageResponse {
  /** Most polishes without a code first. */
  brands: BarcodeCoverageBrand[];
  /** Over every brand, not only this page. */
  totals: Omit<BarcodeCoverageBrand, "brandId" | "brand"> & { brands: number };
  page: number;
  pageSize: number;
}

export interface BarcodeShadeRef {
  shadeId: number;
  brand: string;
  name: string;
  /** False for a shade that is no longer in the catalog (excluded). */
  active: boolean;
}

/** `learned`: an admin shared a code several users had learned. */
export type SharedBarcodeSource = "ingestion" | "backfill" | "admin" | "learned" | "unknown";

export interface SharedBarcode {
  /** Null for a store product that is not linked to a polish. */
  shade: BarcodeShadeRef | null;
  source: SharedBarcodeSource;
  /** Display name of the store or feed the code came from. */
  sourceName: string | null;
  createdAt: string;
  /** Out of service: it answers no scan, and no feed can bring it back. */
  retired: boolean;
  /** The last admin decision about this code. */
  decidedAt: string | null;
  decidedBy: string | null;
}

/** How many users learned the code for one polish. `shade` is null for users' own private polishes. */
export interface LearnedBarcodeCount {
  shade: BarcodeShadeRef | null;
  userCount: number;
}

export interface BarcodeLookupItem {
  /** The code as it is stored. */
  gtin: string;
  checkDigitValid: boolean;
  shared: SharedBarcode | null;
  learned: LearnedBarcodeCount[];
}

/** One item, or two when an 8-digit code can be read as EAN-8 and as UPC-E. */
export interface BarcodeLookupResponse {
  codes: BarcodeLookupItem[];
}

/** What the admin saw when confirming; a code that changed since is refused (409 `barcode_changed`). */
export interface BarcodeExpectation {
  gtin: string;
  expectedShadeId: number | null;
  expectedRetired: boolean;
}

export type BarcodeRetireRequest = BarcodeExpectation;

export interface BarcodeMoveRequest extends BarcodeExpectation {
  shadeId: number;
}

export interface BarcodeCandidate {
  gtin: string;
  checkDigitValid: boolean;
  shade: BarcodeShadeRef;
  userCount: number;
  /** An admin retired this shared code before. */
  retiredAt: string | null;
}

export interface BarcodeConflictItem {
  gtin: string;
  /** What the code answers for everyone now, if it is shared. */
  shared: BarcodeShadeRef | null;
  learned: LearnedBarcodeCount[];
}

interface BarcodePromotionPage {
  /** How many users must agree (`BARCODE_PROMOTION_MIN_USERS`); null = sharing learned codes is off. */
  minUsers: number | null;
  total: number;
  page: number;
  pageSize: number;
}

export interface BarcodeCandidatesResponse extends BarcodePromotionPage {
  candidates: BarcodeCandidate[];
}

export interface BarcodeConflictsResponse extends BarcodePromotionPage {
  conflicts: BarcodeConflictItem[];
}

/** Promote or dismiss; refused (409 `candidate_changed`) when the shade or the count is no longer this. */
export interface BarcodeCandidateRequest {
  gtin: string;
  shadeId: number;
  userCount: number;
}

export type BarcodeAdminErrorCode = "barcode_not_shared" | "barcode_changed" | "shade_not_active" | "promotion_off" | "candidate_changed";
