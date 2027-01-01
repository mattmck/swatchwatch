/**
 * Mani log (issue #269): a manicure history that drives the inventory wear stats.
 *
 * Logging, editing or deleting a manicure recomputes `wearCount` / `lastWornAt` (and fills
 * `triedAt` when it is empty) on the caller's inventory rows for the polishes involved; see
 * `packages/functions/README.md` ("Mani log").
 */

import type { ExtraColor } from "../color/extra-colors";
import type { ProductCategory } from "../constants/product-categories";
import { isOwnedStatus, type PolishStatus } from "./inventory";

/** Roles a polish can play in a manicure, in display order. Mirrors the DB CHECK constraint. */
export const MANICURE_POLISH_ROLES = ["base", "color", "accent", "topper", "other"] as const;

export type ManicurePolishRole = (typeof MANICURE_POLISH_ROLES)[number];

/** Role used when a request omits one. */
export const DEFAULT_MANICURE_POLISH_ROLE: ManicurePolishRole = "color";

/** Most polishes one manicure may reference. */
export const MAX_MANICURE_POLISHES = 20;

/** Longest accepted `notes` (characters). */
export const MAX_MANICURE_NOTES_LENGTH = 2000;

/** True when `value` is one of `MANICURE_POLISH_ROLES` (exact, case-sensitive). */
export function isManicurePolishRole(value: unknown): value is ManicurePolishRole {
  return typeof value === "string" && (MANICURE_POLISH_ROLES as readonly string[]).includes(value);
}

/** What decides whether a polish can be logged; `status` is the caller's own, null when not on their list. */
export interface LoggablePolish {
  status?: PolishStatus | null;
  productCategory?: ProductCategory | null;
}

/**
 * The one rule for what can be logged as worn (#990), shared by the API and the clients: a polish
 * the user owns (`status = 'owned'`; not one on the wishlist, for destash or archived), and never
 * an accessory. A polish already in a mani stays in it when it is no longer owned.
 */
export function canLogAsWorn(polish: LoggablePolish): boolean {
  return isOwnedStatus(polish.status) && polish.productCategory !== "accessory";
}

/** One polish in a logged manicure. */
export interface ManicurePolish {
  /** Shade id (the same id as `Polish.id`). */
  shadeId: string;
  /** The caller's inventory row for the shade; null when it has since been removed. */
  inventoryItemId: string | null;
  role: ManicurePolishRole;
  /** 0-based display order within the manicure. */
  position: number;
  brand: string;
  name: string;
  vendorHex?: string | null;
  detectedHex?: string | null;
  nameHex?: string | null;
  /** The other color of a labeled thermal (`Polish.extraColors`), to draw it as everywhere else. */
  extraColors?: ExtraColor[] | null;
}

/** Longest look name a mani keeps. */
export const MAX_MANICURE_LOOK_NAME_LENGTH = 80;

/** The look a mani was logged from. */
export interface ManicureLook {
  /** The look's key (`savedLookKey`: template or trend set id, then shade ids), whether or not it is saved. */
  key: string;
  /** Its name when the mani was logged. */
  name: string;
}

export interface Manicure {
  id: string;
  /** Calendar date worn, `YYYY-MM-DD` (the user's local date). */
  wornOn: string;
  notes: string | null;
  /** `image_asset` id of the optional photo (owned by the caller). */
  photoImageId: string | null;
  /** Owner-scoped `/api/images/v3.*` URL for the photo; null when there is none or it cannot be served. */
  photoUrl: string | null;
  polishes: ManicurePolish[];
  /** Set when it was logged with a look's "Wear this". */
  look?: ManicureLook | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * A polish reference in a create/update request. Send `shadeId` (the `Polish.id`) or
 * `inventoryItemId`; either must belong to the caller's inventory.
 */
export interface ManicurePolishInput {
  shadeId?: string | number;
  inventoryItemId?: string | number;
  /** Defaults to `color`. */
  role?: ManicurePolishRole;
}

export interface ManicureCreateRequest {
  /** `YYYY-MM-DD`; defaults to today's UTC date. Clients should send the user's local date. Never a future date. */
  wornOn?: string;
  notes?: string | null;
  /** Optional photo: an `image_asset` id the caller owns. `null` clears it on update. */
  photoImageId?: string | number | null;
  /** 1–`MAX_MANICURE_POLISHES` polishes; array order becomes `position`. */
  polishes: ManicurePolishInput[];
  /**
   * A UUID the client makes once per mani it wants to log and sends with every attempt (#990). A
   * repeat (double tap, retry after a lost answer) answers with the first mani and logs nothing.
   */
  clientRequestId?: string;
  /** The look being worn. Kept with the mani while at least one of its polishes is in it. */
  look?: ManicureLook | null;
}

/** Partial update: omitted fields are kept; `polishes`, when sent, replaces the whole list. */
export type ManicureUpdateRequest = Partial<Omit<ManicureCreateRequest, "clientRequestId" | "look">>;

/** Wear stats of one inventory row after a mani-log write. */
export interface ManicureWearStat {
  shadeId: string;
  inventoryItemId: string;
  wearCount: number;
  lastWornAt: string | null;
  triedAt: string | null;
}

/** Create/update response: the manicure plus the recomputed stats of every affected polish. */
export interface ManicureMutationResponse extends Manicure {
  wearStats: ManicureWearStat[];
  /**
   * True when a create repeated a `clientRequestId`: this is the mani the first request logged, as it
   * is now, and nothing in the repeated body was used.
   */
  alreadyLogged?: boolean;
}

/**
 * `PUT /api/manicures/{id}/photo` response (#327). The body is a `NailPhotoUploadRequest`
 * (`{ image: dataUrl }`); the photo is re-encoded and stripped of metadata like a nail photo.
 */
export interface ManicurePhotoResponse {
  manicureId: string;
  /** New `image_asset` id, now the manicure's `photoImageId`. */
  photoImageId: string;
  /** Owner-scoped `/api/images/v3.*` URL (render with the web `PrivateImage`); null if it cannot be signed. */
  photoUrl: string | null;
}

export interface ManicureDeleteResponse {
  message: string;
  id: string;
  wearStats: ManicureWearStat[];
}

export interface ManicureListResponse {
  manicures: Manicure[];
  total: number;
  page: number;
  pageSize: number;
}

/** `GET /api/manicures` query parameters. */
export interface ManicureFilters {
  /** Inclusive lower bound, `YYYY-MM-DD`. */
  from?: string;
  /** Inclusive upper bound, `YYYY-MM-DD`. */
  to?: string;
  /** Only manicures that include this shade. */
  shadeId?: string | number;
  page?: number;
  /** Default 50, max 200. */
  pageSize?: number;
}

/** Manis shown in the polish detail "Worn N times" panel before "Show all". */
export const WEAR_HISTORY_PREVIEW_COUNT = 5;

/** One mani in a polish's wear history, seen from that polish. */
export interface WearHistoryEntry {
  manicureId: string;
  /** `YYYY-MM-DD`. */
  wornOn: string;
  /** Role this polish played; null when the polish is not in the mani. */
  role: ManicurePolishRole | null;
  /** The other polishes of the mani, in display position order. */
  others: ManicurePolish[];
  photoUrl: string | null;
}

/**
 * Wear history of one shade from `GET /api/manicures?shadeId=` rows: newest first (date, then id),
 * at most `limit`. Pure; the panel only reads, wear stats stay derived server-side.
 */
export function buildWearHistory(
  manicures: readonly Manicure[],
  shadeId: string | number,
  limit: number = WEAR_HISTORY_PREVIEW_COUNT
): WearHistoryEntry[] {
  const id = String(shadeId);
  return [...manicures]
    .sort((a, b) => (a.wornOn === b.wornOn ? Number(b.id) - Number(a.id) : a.wornOn < b.wornOn ? 1 : -1))
    .slice(0, Math.max(0, limit))
    .map((manicure) => {
      const mine = manicure.polishes.find((p) => p.shadeId === id);
      return {
        manicureId: manicure.id,
        wornOn: manicure.wornOn,
        role: mine?.role ?? null,
        others: manicure.polishes.filter((p) => p.shadeId !== id).sort((a, b) => a.position - b.position),
        photoUrl: manicure.photoUrl,
      };
    });
}

/** Panel title: "Not worn yet", "Worn 1 time", "Worn 3 times". */
export function wearHistoryTitle(total: number): string {
  if (total <= 0) return "Not worn yet";
  return `Worn ${total} ${total === 1 ? "time" : "times"}`;
}
