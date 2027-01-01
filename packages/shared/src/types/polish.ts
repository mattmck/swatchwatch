import type { CANONICAL_FINISHES } from "../constants/finishes";
import { isShopList } from "../constants/shop-handles";
import type { ColorFamily } from "../color/color-family";
import type { ExtraColor, ThermalState } from "../color/extra-colors";
import type { ProductCategory } from "../constants/product-categories";
import type { ArchiveReason, PolishExpectation, PolishStatus } from "./inventory";
import type { StoragePlaceRef } from "./storage-place";

export interface Polish {
  /** Canonical shade identifier (global across all users) */
  id: string;
  /** Alias for clarity when joining with catalog/shade tables */
  shadeId: string;
  /** User-specific inventory row id (undefined when the user does not own it) */
  inventoryItemId?: string;
  userId: string;
  brand: string;
  name: string;
  color: string;
  /** Hex from vendor/retailer product data (e.g. Shopify variant options) */
  vendorHex?: string;
  /** `vendorHex` was picked by the user who made the polish: it is not the brand's color, also once it is in the catalog. */
  vendorHexPicked?: boolean;
  /** `vendorHex` was set by an admin from a label: not the brand's word either (#1132). One typed in the review queue counts as the brand's. Who and when stay admin-only. */
  vendorHexChecked?: boolean;
  /** Hex detected by AI from the product image */
  detectedHex?: string;
  /** Hex inferred from the product color name via AI or builtin lookup */
  nameHex?: string;
  /** Model self-reported confidence (0–1) for `detectedHex`; null/undefined when not recorded */
  detectedHexConfidence?: number | null;
  /** Detection strategy that produced `detectedHex` (`vision-direct`, `palette-pick`, `region-crop`, `ensemble`, `client-supplied`, …) */
  detectedHexMethod?: string | null;
  /** Azure OpenAI deployment name that produced `detectedHex` */
  detectedHexModel?: string | null;
  /** Prompt revision used for `detectedHex` (`PROMPT_VERSION` in the functions package) */
  detectedHexPromptVersion?: string | null;
  /** ISO-8601 time `detectedHex` was last written */
  detectedHexAt?: string | null;
  /**
   * OKLAB distance between `vendorHex` and `detectedHex` (null unless both exist).
   * Stored on the shade (`shade.hex_agreement`); > 0.10 (MEDIUM) counts as a disagreement.
   */
  hexAgreement?: number | null;
  /**
   * Color family derived from the display hex (vendor > detected > name), or
   * `multichrome` for color-shifting finishes. Stored on the shade as the generated
   * `shade.color_family` column; null when the shade has no usable hex.
   * See `classifyColorFamily`.
   */
  colorFamily?: ColorFamily | null;
  /**
   * OKLAB distance from the display hex to the nearest `nearHex` target (`GET /api/polishes?nearHex=`),
   * or from an extra color when that is nearer: equal to the shared `nearestDistance(polish, target)`;
   * grade it with the shared dupe thresholds. Null when the shade has no usable display hex; absent when
   * the request had no `nearHex`.
   */
  colorDistance?: number | null;
  /**
   * The state of a thermal whose color gave `colorDistance`, when that is the extra color ("Matches when
   * warm"). Null when the display color matched; absent when the request had no `nearHex`.
   */
  colorDistanceRole?: ThermalState | null;
  /**
   * The other color of a polish that has two, today a labeled thermal (`shade_extra_color`, #1070). The
   * first color is the display hex, and its state the opposite of `role`; read both with `twoColors`. Null
   * or absent for every other polish. Read-only: only an admin sets it.
   */
  extraColors?: ExtraColor[] | null;
  /**
   * What kind of product the shade is (`shade.product_category`, #349): `color`, `topper`,
   * `top_coat`, `base_coat`, `treatment` or `accessory`. Missing from older responses; treat
   * that as `color` (`resolveProductCategory`).
   */
  productCategory?: ProductCategory;
  /**
   * Legacy single finish (the shade's identity/primary finish). Kept populated for
   * backward compatibility; prefer `finishes` (or `resolvePolishFinishes`) for display.
   */
  finish?: FinishName;
  /** All finishes for the shade, primary first (e.g. `["shimmer", "holographic"]`). */
  finishes?: FinishName[];
  /**
   * Finishes the AI read from the photo (`shade.detected_finishes`), a guess. Sent only when the
   * shade has no finish of its own and no admin emptied it on purpose. Show them through
   * `resolveShownFinishes`; never save them as `finishes`.
   */
  detectedFinishes?: FinishName[] | null;
  collection?: string;
  /**
   * True only when the shade is the caller's own private `user_submitted` shade (created by
   * them, not yet approved or merged): its creator may still correct brand, name, finishes and
   * color through `PUT /api/polishes/{id}` (catalog write rule, #224). Absent/false for catalog
   * shades and never true for another user's submission.
   */
  ownSubmitted?: boolean;
  quantity?: number;
  /**
   * Inventory status (`owned | wishlist | destash | archived`). Null/undefined when the caller
   * has no inventory row for this shade (a plain catalog entry).
   */
  status?: PolishStatus | null;
  /** Derived: `status === "owned"` and `triedAt` is null. False for catalog-only rows. */
  isUntried?: boolean;
  /** ISO-8601 time the user first tried the polish; null = never tried. */
  triedAt?: string | null;
  /** ISO-8601 time of the last logged wear (read-only for now; written by the mani log). */
  lastWornAt?: string | null;
  /** Number of logged wears (read-only for now). 0 for owned rows that were never worn. */
  wearCount?: number | null;
  /** Price paid per bottle (`user_inventory_item.purchase_price`, 2 decimals). */
  purchasePrice?: number | null;
  /** ISO 4217 currency code for `purchasePrice` (e.g. `USD`). */
  purchaseCurrency?: string | null;
  /** The user's own details below are null when not set or cleared, and for a catalog-only row. */
  size?: string | null;
  purchaseDate?: string | null;
  expirationDate?: string | null;
  rating?: number | null;
  notes?: string | null;
  swatchImageUrl?: string;
  sourceImageUrls?: string[];
  /**
   * Reserved; not populated by the polishes API. The private on-nail photo is served by
   * `GET /api/inventory/{inventoryItemId}/nail-photo` (`NailPhotoResponse`, #270).
   */
  nailImageUrl?: string;
  /**
   * "Buy from brand" link: the stored source product URL (absolute http/https, no
   * credentials; validated server-side). Absent when the shade has no stored product URL.
   * When a shade has several source products the API picks one deterministically
   * (enabled source first, then most recently seen). No affiliate parameters.
   */
  buyUrl?: string;
  /**
   * The brand's list price for the `buyUrl` product (same chosen product), in major units
   * (e.g. `12.5`), as the connector last saw it. A vendor price, never the user's
   * `purchasePrice`. Present only together with `buyCurrency`; absent when the product has no
   * price or its store currency is unknown.
   */
  buyPrice?: number;
  /** ISO 4217 currency of `buyPrice` (e.g. `"USD"`); prices are never converted or summed across currencies. */
  buyCurrency?: string;
  /** When the connector fetched the product that `buyPrice` came from (ISO 8601). */
  buyPriceSeenAt?: string;
  /** The user's own tags; null when there are none. */
  tags?: string[] | null;
  /**
   * Where the user keeps it (#1117), for a polish they have (`owned`, `destash`); null for any other, and when
   * it lives nowhere. Their own words: never on a shared page. Read it with `placeOfPolish`.
   */
  storagePlace?: StoragePlaceRef | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Returns the best available hex for display: vendor > detected > name.
 * See `resolveDisplayHexDetailed` (color/hex-reconciliation.ts) for the variant
 * that reports the source, vendor↔detected agreement and review flags.
 */
export function resolveDisplayHex(
  polish: Pick<Polish, "vendorHex" | "detectedHex" | "nameHex">
): string | undefined {
  return polish.vendorHex || polish.detectedHex || polish.nameHex || undefined;
}

/** A built-in finish name, derived from the `CANONICAL_FINISHES` seeded-defaults list. */
export type PolishFinish = (typeof CANONICAL_FINISHES)[number];

/**
 * Any finish name the API accepts or returns: the built-in `PolishFinish` names (kept for
 * editor autocomplete) plus runtime names from admin-managed `finish_type` rows.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export type FinishName = PolishFinish | (string & {});

/**
 * Returns the finishes stored for a polish: the multi-finish `finishes` list when
 * present, otherwise the legacy single `finish` (so older payloads keep rendering).
 * For forms and requests; what is shown goes through `resolveShownFinishes` or `resolveShownOwnFinishes`.
 */
export function resolvePolishFinishes(
  polish: { finish?: string | null; finishes?: readonly string[] | null }
): string[] {
  const out: string[] = [];
  const push = (value: string | null | undefined) => {
    const trimmed = value?.trim();
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
  };
  if (polish.finishes && polish.finishes.length > 0) {
    polish.finishes.forEach(push);
  } else {
    push(polish.finish);
  }
  return out;
}

type FinishesOfPolish = { finish?: string | null; finishes?: readonly string[] | null; detectedFinishes?: readonly string[] | null };

/** The polish's own finishes as they are shown: without a shop's list that was stored as one ("all-products", #1132). */
export function resolveShownOwnFinishes(polish: FinishesOfPolish): string[] {
  return resolvePolishFinishes(polish).filter((finish) => !isShopList(finish));
}

/**
 * The finishes to show for a polish: its own, or, when it has none, what the AI read from the photo
 * (`guessed`). Forms use `resolvePolishFinishes`, so a guess is never saved as the polish's own.
 */
export function resolveShownFinishes(polish: FinishesOfPolish): { finishes: string[]; guessed: boolean } {
  const own = resolveShownOwnFinishes(polish);
  if (own.length > 0) return { finishes: own, guessed: false };
  const guess = resolvePolishFinishes({ finishes: polish.detectedFinishes });
  return { finishes: guess, guessed: guess.length > 0 };
}

/** True when the polish shows `finish` among its finishes, guessed ones included (case-insensitive). */
export function polishHasFinish(
  polish: FinishesOfPolish,
  finish: string
): boolean {
  const target = finish.trim().toLowerCase();
  if (!target) return false;
  return resolveShownFinishes(polish).finishes.some((value) => value.toLowerCase() === target);
}

// Canonical entities (from schema)
export interface Brand {
  brand_id: number;
  name_canonical: string;
}

export interface Shade {
  shade_id: number;
  brand_id: number;
  product_line_id?: number;
  shade_name_canonical: string;
  finish?: string;
  /** Canonical multi-finish list (`shade.finishes text[]`). */
  finishes?: string[];
  collection?: string;
  release_year?: number;
  status: string;
  color_name?: string;
  vendor_hex?: string;
  detected_hex?: string;
  name_hex?: string;
  /** detected_hex provenance (migration 20261017024958000_shade-detected-hex-provenance) */
  detected_hex_confidence?: number | null;
  detected_hex_method?: string | null;
  detected_hex_model?: string | null;
  detected_hex_prompt_version?: string | null;
  detected_hex_at?: string | null;
  /** OKLAB distance vendor_hex ↔ detected_hex (generated column) */
  hex_agreement?: number | null;
}

export interface PolishCreateRequest {
  /**
   * The same add sent again after no answer came (a lost connection, a server error). Without a
   * `captureId` it may already be saved, so a polish found on the user's list is not counted as another
   * bottle. With one the server knows: a scan with nothing saved for it counts in full, as the first time.
   */
  retry?: boolean;
  /**
   * Rapid Add capture session this add came from; it must be the caller's own (404 otherwise,
   * nothing saved). The session's outcome is recorded from the status the polish has after the
   * save: `owned` → `added`, `wishlist` → `wishlisted`, else `dismissed`; an update that neither sends `status` nor
   * adds the polish records none. A create also marks the session matched with the shade.
   */
  captureId?: string;
  /**
   * Update only, with `captureId`: names this one save (a UUID), so that sending it again changes
   * nothing more and `POST /api/capture/{captureId}/take-back` can put the polish back as it was.
   */
  saveId?: string;
  /**
   * Optional shade id when attaching an existing catalog entry to a user's collection.
   * When omitted, a new shade (brand/name) will be created or matched by name.
   */
  shadeId?: string;
  brand: string;
  name: string;
  /**
   * Catalog fields: `color`, `vendorHex`, `detectedHex`, `nameHex`, `finish` and `finishes`
   * are written to the shared shade ONLY when this request creates it. Adopting, matching or
   * updating an existing shared shade never changes them (the caller's own private
   * `user_submitted` shade is the exception: its creator may correct them).
   */
  color: string;
  vendorHex?: string;
  detectedHex?: string;
  nameHex?: string;
  /** Legacy single finish. When `finishes` is omitted it is treated as `[finish]`. */
  finish?: FinishName;
  /**
   * Multi-finish list. The first entry is the primary finish (used for the legacy
   * `finish` column). Unknown values are ignored; aliases are normalized. Never derived
   * from `tags`.
   */
  finishes?: FinishName[];
  collection?: string;
  /**
   * Create only: a barcode scanned in Rapid Add for this polish (EAN-13 / UPC-A / UPC-E /
   * EAN-8, as decoded). Remembered on the resulting shade for the caller only, so their next
   * scan of the bottle matches; never written to the shared catalog. 400 when not a valid
   * GTIN. Ignored by PUT.
   */
  barcode?: string;
  /** Decoder format of `barcode` (`ean_13`, `upc_a`, `upc_e`, `ean_8`), used to read 8-digit codes. */
  barcodeFormat?: string;
  /**
   * Bottles. A create never lowers the count of a polish the caller has already: by brand and name it is
   * added to the count of an `owned` one, by `shadeId` (or for a `destash` one) it is ignored, and only
   * `addBottle` or an update changes the count.
   */
  quantity?: number;
  /**
   * One bottle more than the user has at that moment (the first on a new, wishlist or archived row), for
   * a client whose own count may be old. Not together with `quantity` (400). PUT takes it only
   * with `saveId`, whose repeat adds nothing, and ignores it otherwise. With `retry` and no
   * `captureId`, a polish the user has keeps its count.
   */
  addBottle?: boolean;
  /**
   * Inventory status. When omitted, a NEW inventory row is `owned` unless `quantity` is
   * exactly 0 (then `wishlist`, so clients that predate the status model keep working); an
   * existing row keeps its stored status. Nothing moves to the wishlist automatically:
   * running out sends `archived` (decision D5).
   */
  status?: PolishStatus;
  /**
   * Why the polish is archived; only allowed with `status: "archived"`. Recorded as an
   * `inventory_event` when the request archives the row (default `used_up` from owned,
   * `decluttered` from destash); sent again while already archived, it corrects the reason of
   * the current archive.
   */
  archiveReason?: ArchiveReason;
  /**
   * Undo of an archive (the toast's Undo): puts back the status and the bottles the archive recorded and
   * removes its event. `status` and `quantity` count only for an archive with no such record. Changes nothing
   * when the polish is not archived. Not allowed with `status: "archived"` or `archiveReason`.
   */
  undoArchive?: boolean;
  /** ISO-8601 date or date-time the polish was first tried; `null` clears it (back to untried). */
  triedAt?: string | null;
  /** Price paid, >= 0 with at most 2 decimals (max 99,999,999.99); `null` clears it. */
  purchasePrice?: number | null;
  /** ISO 4217 three-letter currency code (normalized to upper case); `null` clears it. */
  purchaseCurrency?: string | null;
  /** `null` clears it (a missing key keeps the stored value), like `notes` and `tags`. */
  size?: string | null;
  /** `YYYY-MM-DD`; `null` clears it (a missing key keeps the stored value). */
  purchaseDate?: string | null;
  expirationDate?: string;
  /** Whole number 1-5; `null` clears it (a missing key keeps the stored value). */
  rating?: number | null;
  notes?: string | null;
  /** An empty list keeps the stored tags; `null` clears them. */
  tags?: string[] | null;
  /**
   * Where the user keeps it: the id of one of their places (404 `place_not_found` for any other), or `null` for
   * none. Left out: as it is, and none for a polish that comes out of the wishlist or the archive. Written only
   * for a polish that is `owned` or `destash` after the save; a create, or an update with a `captureId`, does not
   * move one that was so before.
   */
  storagePlaceId?: string | null;
}

export type PolishUpdateRequest = Partial<PolishCreateRequest> & {
  /**
   * Write only while the polish is still as the client read it; else nothing is written and the answer is
   * 409 with the polish as it is (`PolishChangedResponse`). Left out: no condition. A repeat of a save the
   * API knows by its `saveId` is answered as the first one was, whatever this says.
   */
  expected?: PolishExpectation;
  /**
   * The change is the Undo of a move out of the wishlist or the archive, so the polish goes back to a list it was
   * on before. With `wishlist`, the API then does not remember it as a polish that came from the collection; with
   * `archived` (and no `archiveReason`), it keeps the reason of the archive there was and records no new one.
   */
  undoAdd?: boolean;
  /**
   * The user saw this `quantity` in a field for it and saved it. Without it, a move out of the wishlist or the
   * archive with the very number the row kept counts as no number, because a client that writes from its row
   * sends that without anyone having looked at it: the polish then has one bottle.
   */
  quantityTyped?: boolean;
};

/** 409 of `PUT` and `DELETE /api/polishes/{id}`: the polish is not as `expected` said, and nothing was written. */
export interface PolishChangedResponse {
  error: string;
  code: "polish_changed";
  polish: Polish;
}

/**
 * What a polish on the list can hold of the user's own. `dates`: bought or expires. `worn`: it is in their mani
 * log, which keeps it also when the polish is removed; everything else is deleted, the photo for good.
 */
export const POLISH_DETAIL_KINDS = ["rating", "notes", "tags", "size", "price", "dates", "tried", "photo", "worn"] as const;
export type PolishDetailKind = (typeof POLISH_DETAIL_KINDS)[number];

/** The optional JSON body of `DELETE /api/polishes/{id}`. */
export interface PolishDeleteRequest {
  /**
   * Only the ♡ goes. A polish that was somewhere before the wishlist goes back there with everything on it.
   * One that was on no list is deleted; when it holds something of the user's own, only with `confirmed`
   * (else 409 `polish_has_details`). 409 `polish_changed` when the polish is not on the wishlist.
   */
  offWishlist?: boolean;
  /** The user was asked: their own details on the polish (notes, rating, photo, …) are deleted with it. */
  confirmed?: boolean;
  /** As for `PolishUpdateRequest`. */
  expected?: PolishExpectation;
}

/**
 * 409 of `DELETE /api/polishes/{id}` without `confirmed`: the row carries something of the user's own
 * (`details`), which would go with it. Nothing was deleted: ask the user, naming it. `details` is empty for a
 * wishlist polish that was archived, owned or in Destash before and holds nothing else: send `offWishlist`.
 */
export interface PolishHasDetailsResponse {
  error: string;
  code: "polish_has_details";
  details: PolishDetailKind[];
}

export interface PolishDeleteResponse {
  message: string;
  id: string;
  /**
   * With `offWishlist`: the polish as it is now, where it was before it went on the wishlist (`status` null:
   * on no list).
   */
  polish?: Polish;
}

/** What `POST /api/polishes` did, so a client never has to guess it from the polish. */
export interface PolishSaved {
  /** `catalog`: the shared catalog's polish. `private`: a polish only its holder can see. */
  as: "catalog" | "private";
  /** The polish was on the caller's list already: that row was changed, none was added. */
  alreadyHeld: boolean;
  /**
   * An owned polish was named again (a create by brand and name, not by id) and its count went up; what
   * was written on it (notes, rating, size, tags, price) was kept. Left out when no bottle was added: a
   * `retry`, or a create that asked for `wishlist` or `destash`, which leaves the polish owned.
   */
  anotherBottle?: true;
  /** The list the polish was on until this save, when the save moved it ("Moved from your wishlist"). */
  movedFrom?: PolishStatus;
}

/** `201` body of `POST /api/polishes`: the polish, and what was saved. */
export interface PolishCreateResponse extends Polish {
  saved: PolishSaved;
}

/** `GET /api/polishes-held`: the polish on the caller's list that an add by this brand and name would take (#1127). */
export interface HeldPolishResponse {
  polish: Polish | null;
}

/**
 * `409` body of `PUT /api/polishes/{id}` when renaming the caller's own private `user_submitted`
 * shade (`Polish.ownSubmitted`) to a brand + name another shade the caller can see already has.
 * Nothing was changed. `existingShadeId` is that shade's id (string, like `Polish.id`).
 */
export interface ShadeIdentityTakenResponse {
  error: string;
  code: "shade_identity_taken";
  existingShadeId: string;
}

export interface PolishListResponse {
  polishes: Polish[];
  total: number;
  page: number;
  pageSize: number;
}

/** Most ids one `GET /api/polishes/ids` sends. */
export const POLISH_IDS_MAX = 5_000;

/** `GET /api/polishes/ids`: everything the filters of the list find, by id and in the list's order. */
export interface PolishIdsResponse {
  /** At most `limit` of them (default and most `POLISH_IDS_MAX`). */
  ids: string[];
  /** How many there are. */
  total: number;
}

export interface PolishFilters {
  brand?: string;
  /** Matches shades that have this finish among their finishes (or as the legacy `finish`). */
  finish?: FinishName;
  /** Matches shades that have ANY of these finishes. */
  finishes?: FinishName[];
  color?: string;
  tags?: string[];
  search?: string;
  /** `collection` = only rows with `status === "owned"`; `catalog` = only the shared catalog, no private shades and no accessories. */
  scope?: "all" | "collection" | "catalog";
  /**
   * Legacy alias: `owned` ≡ `status=owned`, `wishlist` ≡ `status=wishlist` (prefer `status`), and
   * `not-owned`: everything the caller could add, catalog-only shades included, which `status` cannot say.
   */
  availability?: "all" | "owned" | "wishlist" | "not-owned";
  /** Only inventory rows with one of these statuses (sent as `status=owned,destash`). */
  status?: PolishStatus[];
  /** Only owned rows that were never tried (`untried=true`). */
  untried?: boolean;
  tone?: "warm" | "cool" | "neutral";
  /** Matches shades in ANY of these color families (`?family=red,pink`). */
  families?: ColorFamily[];
  /** Only shades whose display hex lies in this gap map cell (`gapCellKey`, `?gap=reds:dark`). */
  gap?: string;
  /** Matches shades in ANY of these product categories (`?category=color,topper`). */
  categories?: ProductCategory[];
  /**
   * Rank by OKLAB distance from the display hex to the nearest of these colors (`#RRGGBB` or
   * `RRGGBB`, at most 24), nearest first; replaces `sortBy`/`sortOrder` and fills
   * `Polish.colorDistance`. Combines with every other filter and paging.
   */
  nearHex?: string[];
  /** With `nearHex`: only polishes at most this far (OKLAB, 0 to 1) from a target. */
  within?: number;
  /** Only polishes the user has that live in this place (its id), or nowhere (`none`). */
  place?: string;
  sortBy?:
    | "name"
    | "brand"
    | "createdAt"
    | "rating"
    | "status"
    | "finish"
    | "collection";
  sortOrder?: "asc" | "desc";
  page?: number;
  pageSize?: number;
}

// Catalog search types
export interface CatalogSearchResult {
  shadeId: string;
  brand: string;
  name: string;
  finish?: string;
  finishes?: string[];
  collection?: string;
  /** Color family of the shade (see `Polish.colorFamily`). */
  colorFamily?: ColorFamily | null;
  /** Product category (see `Polish.productCategory`). */
  productCategory?: ProductCategory;
  similarity: number;
  /** "Buy from brand" link (see `Polish.buyUrl`); absent when none is stored. */
  buyUrl?: string;
  /** Brand list price for the buy link (see `Polish.buyPrice`); only with `buyCurrency`. */
  buyPrice?: number;
  buyCurrency?: string;
  buyPriceSeenAt?: string;
}

/** One color of the catalog's color chart: a real polish's color and finishes, and nothing that names it. */
export interface CatalogColor {
  /** `#RRGGBB`, from the brand or from a product photo, never guessed from the name. */
  hex: string;
  finishes: string[];
}

/** `GET /api/catalog/stats`: totals of the shared catalog (active, accessories left out) and a sample of its colors. */
export interface CatalogStatsResponse {
  brands: number;
  shades: number;
  /** At most 150 different colors, spread evenly over hues and lightness; fewer in a small catalog. */
  colors: CatalogColor[];
}

export interface CatalogSearchResponse {
  results: CatalogSearchResult[];
  query: string;
  total: number;
}

// Admin hex review (GET /api/polishes-admin/hex-review)

/** Sort order for the admin hex-review queue. */
export type HexReviewSort = "agreement" | "confidence";

export interface HexReviewItem {
  shadeId: string;
  brand: string;
  name: string;
  status: string;
  vendorHex: string | null;
  detectedHex: string | null;
  nameHex: string | null;
  detectedHexConfidence: number | null;
  detectedHexMethod: string | null;
  detectedHexModel: string | null;
  detectedHexPromptVersion: string | null;
  detectedHexAt: string | null;
  hexAgreement: number | null;
  /** Hex the app would display today (vendor > detected > name). */
  displayHex: string | null;
  /** Column `displayHex` came from. */
  displaySource: "vendor" | "detected" | "name" | "none";
  /** True when vendor and detected hexes disagree by more than the MEDIUM threshold. */
  flagged: boolean;
}

export interface HexReviewResponse {
  items: HexReviewItem[];
  total: number;
  page: number;
  pageSize: number;
  sort: HexReviewSort;
  /** OKLAB distance above which `flagged` is true (MEDIUM_CONFIDENCE_MAX_DISTANCE). */
  disagreementThreshold: number;
}

export interface CatalogShadeDetail {
  shadeId: string;
  brand: string;
  brandId: string;
  name: string;
  finish?: string;
  finishes?: string[];
  collection?: string;
  releaseYear?: number;
  status: string;
  /** Product category (see `Polish.productCategory`). */
  productCategory?: ProductCategory;
  aliases: string[];
  /** "Buy from brand" link (see `Polish.buyUrl`); absent when none is stored. */
  buyUrl?: string;
  /** Brand list price for the buy link (see `Polish.buyPrice`); only with `buyCurrency`. */
  buyPrice?: number;
  buyCurrency?: string;
  buyPriceSeenAt?: string;
}
