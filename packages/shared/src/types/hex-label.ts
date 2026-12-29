/**
 * Admin Hex Labeling tool (admin console tab "Hex Labeling"): hand-picked
 * ground-truth hexes sampled with an eyedropper from a shade's product images.
 * Stored as `color_training_sample` rows with `source_type = 'manual'` and
 * exported by `npm run eval:hex:populate` as `manual` eval cases.
 *
 * Routes (admin-only): `GET /api/hex-labels-admin/queue`, `GET /api/hex-labels-admin/shades/{shadeId}`
 * (one `HexLabelQueueItem`, for the polish detail page),
 * `POST /api/hex-labels-admin/labels`, `DELETE /api/hex-labels-admin/labels/{trainingSampleId}`,
 * `POST|DELETE /api/hex-labels-admin/labels/{trainingSampleId}/promote` and
 * `DELETE /api/hex-labels-admin/shades/{shadeId}/promotion` (promote a label to `shade.vendor_hex`
 * and undo it, #321 / decision D12).
 *
 * A thermal has a second color (#1070). Its label carries both (`extraColor`), Promote writes both and
 * Undo takes both back. `GET /api/hex-labels-admin/thermals?state=` lists the thermals to label, those no
 * picture shows in both states, and the labeled ones; `POST /api/hex-labels-admin/shades/{shadeId}/checked`
 * records that an admin looked at both colors and called them right, and
 * `POST|DELETE /api/hex-labels-admin/shades/{shadeId}/no-picture` that no picture shows both states.
 */

import type { ExtraColor } from "../color/extra-colors";
import type { ProductCategory, ProductCategorySource } from "../constants/product-categories";

/**
 * Where `shade.vendor_hex` came from (`shade.vendor_hex_source`, #321): `vendor` = vendor/catalog
 * data, `manual_label` = an admin promoted the shade's manual label, or typed the color while approving
 * the submission (#1158; there is no label then). Ingestion never overwrites a `manual_label` hex. `user` = picked by the user who made the polish: any vendor color replaces it. Admin-only,
 * with one exception: every viewer is told that a color was picked by a user (`Polish.vendorHexPicked`, #1039)
 * or set by an admin (`vendorHexChecked`, #1132), never by whom or when.
 */
export const VENDOR_HEX_SOURCES = ["vendor", "manual_label", "user"] as const;
export type VendorHexSource = (typeof VENDOR_HEX_SOURCES)[number];

/**
 * Where `shade.finishes` came from (`shade.finishes_source`): `rule` = ingestion / backfills,
 * `admin` = set in the Hex Labeling tool with `PUT /api/shades-admin/{shadeId}/finishes`.
 * Ingestion and the product-text backfill never change an `admin` list. Admin-only.
 */
export const FINISHES_SOURCES = ["rule", "admin"] as const;
export type FinishesSource = (typeof FINISHES_SOURCES)[number];

/** Most finishes an admin can set on one shade. */
export const SHADE_FINISHES_MAX = 8;

/** How the labelled hex was picked. */
export type HexLabelSampleMethod = "canvas" | "eyedropper" | "manual";

/**
 * Averaging window sizes (pixels per side) the canvas eyedropper offers. Odd so the window stays
 * centred on the pointer. The large windows (15–61) average across glitter, flakies and shimmer,
 * where a small window lands on a single particle or a bare patch of base.
 */
export const HEX_LABEL_SAMPLE_SIZES = [1, 3, 5, 9, 15, 25, 41, 61] as const;
export type HexLabelSampleSize = (typeof HEX_LABEL_SAMPLE_SIZES)[number];

/** Where on the image a canvas sample was taken. x/y are normalized 0..1 to the natural image size. */
export interface HexLabelSamplePoint {
  x: number;
  y: number;
  /** Averaging window (pixels per side) around the point. */
  size: number;
  /** Natural image size in pixels when the sample was taken. */
  imageWidth: number;
  imageHeight: number;
}

/** One catalog product image of a shade, served through the signed image proxy. */
export interface HexLabelImage {
  /** `image_asset.image_id`. */
  imageId: string;
  /** Readable URL (`/api/images/{id}` capability, public v2 scope). */
  url: string;
  /** `swatch.swatch_type`, e.g. `source_product` (primary) or `source_gallery`. */
  swatchType: string | null;
  /** Vendor CDN URL the image was downloaded from (`source_image_url`), when known. */
  sourceUrl: string | null;
  /** True for the shade's primary product image. */
  isPrimary: boolean;
}

/** The second color of a thermal as it was picked: often from another image than the first. */
export interface HexLabelExtraColor extends ExtraColor {
  imageId: string | null;
  method: HexLabelSampleMethod | null;
  samplePoint: HexLabelSamplePoint | null;
}

/** The second color users see on a shade (`shade_extra_color`). Admin-only fields beside it. */
export interface ShadeExtraColor extends ExtraColor {
  setAt: string;
  /** When an admin looked at both colors and called them right; null until then, and once either color is another. */
  checkedAt: string | null;
  /** Who did, as the admin pages name a user. */
  checkedBy: string | null;
}

/** A saved manual label (`color_training_sample` row, `source_type = 'manual'`). */
export interface HexLabel {
  trainingSampleId: string;
  shadeId: string;
  /** Picked hex (`#RRGGBB`); null only when `unreliable`. */
  hex: string | null;
  /** True when the admin flagged the shade's images as unusable (`training_status = 'rejected'`). */
  unreliable: boolean;
  /** Image the hex was sampled from. */
  imageId: string | null;
  note: string | null;
  method: HexLabelSampleMethod | null;
  samplePoint: HexLabelSamplePoint | null;
  /** The second color of a thermal; null when none was picked. */
  extraColor: HexLabelExtraColor | null;
  labeledByUserId: string | null;
  labeledAt: string;
}

/** What a store says about a shade: the text the labeler shows while an admin picks its finishes. */
export interface HexLabelVendorText {
  /** `data_source.name` the text came from, e.g. `OrlyShopify`. */
  sourceName: string;
  /** Product description as plain text. */
  descriptionText: string | null;
  /** Product type, options and tags as the store spells them, e.g. `Type_Shimmer`. */
  descriptors: string[];
}

export interface HexLabelQueueItem {
  shadeId: string;
  brand: string;
  name: string;
  finishes: string[];
  /** Provenance of `finishes`; `admin` lists are never changed by ingestion. */
  finishesSource: FinishesSource;
  /** `shade.product_category`; the queue only lists `color` shades. */
  productCategory: ProductCategory;
  productCategorySource: ProductCategorySource;
  vendorHex: string | null;
  detectedHex: string | null;
  nameHex: string | null;
  /** OKLAB distance vendor ↔ detected (`shade.hex_agreement`), null unless both exist. */
  hexAgreement: number | null;
  detectedHexConfidence: number | null;
  detectedHexMethod: string | null;
  /** True when `hexAgreement` exceeds the MEDIUM threshold. */
  flagged: boolean;
  /** Catalog images (primary first). Private user media is never included. */
  images: HexLabelImage[];
  /** Product text of the shade's best listing that has any (brand store first); null when none has. */
  vendorText: HexLabelVendorText | null;
  /** The shade's current manual label, if any. */
  label: HexLabel | null;
  /** Provenance of `vendorHex`; null = unknown / no vendor hex. */
  vendorHexSource: VendorHexSource | null;
  /**
   * The label promoted to `vendorHex` when `vendorHexSource` is `manual_label`; null when none, or
   * when the promoted label was deleted afterwards (the promoted hex is kept) or the color was typed in review.
   */
  promotedLabelId: string | null;
  /** Vendor hex a promotion replaced (restored by Undo); null when not promoted or there was none. */
  vendorHexPrevious: string | null;
  /** The second color users see now; null when the shade has one color. */
  extraColor: ShadeExtraColor | null;
}

export interface HexLabelQueueFilters {
  /** Brand name substring (case-insensitive). */
  brand?: string;
  /** Only shades whose vendor and detected hexes disagree (`hex_agreement > 0.10`). */
  disagreeOnly?: boolean;
  /** Include shades that already have a manual label (listed after unlabeled ones). */
  showLabeled?: boolean;
  /** Include shades without any catalog image (listed after shades with images). */
  includeWithoutImages?: boolean;
  /** Opaque cursor from a previous response's `nextCursor`. */
  cursor?: string;
  /** Page size (default 20, max 100). */
  pageSize?: number;
}

export interface HexLabelQueueResponse {
  items: HexLabelQueueItem[];
  /** Cursor for the next page, or null at the end of the queue. */
  nextCursor: string | null;
  /** Shades matching the brand/disagreement/image filters (labeled or not). */
  total: number;
  /** How many of `total` already have a manual label. */
  labeled: number;
  pageSize: number;
  /** OKLAB distance above which `flagged` is true (MEDIUM_CONFIDENCE_MAX_DISTANCE). */
  disagreementThreshold: number;
}

/** Body of `POST /api/hex-labels-admin/labels` (create or replace the shade's manual label). */
export interface HexLabelRequest {
  shadeId: string;
  /** `#RRGGBB`; required unless `unreliable`. */
  hex?: string | null;
  /** Image the hex was sampled from; must be one of the shade's catalog images. */
  imageId?: string | null;
  /** Flag the shade's images as unusable for ground truth (stored as `rejected`). */
  unreliable?: boolean;
  /** Free-text note (max 1000 characters). */
  note?: string | null;
  method?: HexLabelSampleMethod | null;
  samplePoint?: HexLabelSamplePoint | null;
  /**
   * The second color of a thermal, with the state it shows in (`hex` is the other state). Refused with a
   * 400 when it is too close to `hex` to be a second color, and for a shade that is no thermal. Null takes
   * it away; left out, the label keeps the one it has.
   */
  extraColor?: (ExtraColor & Partial<Omit<HexLabelExtraColor, keyof ExtraColor>>) | null;
}

export interface HexLabelSaveResponse {
  label: HexLabel;
  /** The label this save replaced, so the client can undo by restoring it. */
  previous: HexLabel | null;
}

export interface HexLabelDeleteResponse {
  deleted: string;
}

/**
 * Response of `POST /api/hex-labels-admin/labels/{id}/promote` and of the two undo routes
 * (`DELETE .../labels/{id}/promote`, `DELETE .../shades/{shadeId}/promotion`).
 */
export interface HexLabelPromoteResponse {
  shadeId: string;
  vendorHex: string | null;
  vendorHexSource: VendorHexSource | null;
  promotedLabelId: string | null;
  vendorHexPrevious: string | null;
  /** The second color users see now. */
  extraColor: ShadeExtraColor | null;
  /** False when the request changed nothing (repeat promote, or undo with nothing promoted). */
  changed: boolean;
}

/**
 * The three lists of thermals: `todo` has no second color yet and a picture that may show both states,
 * `no-picture` has no picture at all or an admin found none that shows both, `labeled` has its second color.
 * One whose two colors have become almost the same is `todo` again (`nearlySame`).
 */
export const THERMAL_LABEL_STATES = ["todo", "no-picture", "labeled"] as const;
export type ThermalLabelState = (typeof THERMAL_LABEL_STATES)[number];

export interface ThermalLabelItem {
  shadeId: string;
  brand: string;
  name: string;
  /** The first color, as users see it; null when the shade has none yet. */
  displayHex: string | null;
  extraColor: ShadeExtraColor | null;
  /** How many people own it: a count, never who. */
  owners: number;
  imageCount: number;
  /** The picture the colors were picked from, else the shade's main one. */
  imageUrl: string | null;
  /** An admin said that no picture shows both states. */
  markedNoPicture: boolean;
  /** It has a second color, but the first one is now almost the same: listed under `todo` again. */
  nearlySame: boolean;
}

/** `GET /api/hex-labels-admin/thermals?state=todo|no-picture|labeled&search=`, most owned first. */
export interface ThermalLabelListResponse {
  items: ThermalLabelItem[];
  /** Of all thermals, whatever `search` says. */
  counts: { todo: number; noPicture: number; labeled: number; checked: number };
}

/** Answer of `PUT|DELETE …/shades/{shadeId}/two-colors` and of `POST …/two-colors/undo` (body `{ undoId }`). */
export interface ThermalColorsResponse {
  shadeId: string;
  /** The second color users see now. Left out when the change was saved but could not be read back (#1112). */
  extraColor?: ShadeExtraColor | null;
  /** What Undo of this change needs; null when there is nothing to undo. */
  undoId: string | null;
}

/** Body of `POST …/shades/{shadeId}/checked`: the colors the admin looked at. 409 when they changed since. */
export interface ThermalCheckRequest {
  displayHex: string;
  extraHex: string;
  role: ExtraColor["role"];
}

/**
 * Body of `PUT /api/shades-admin/{shadeId}/finishes` (admin-only): the shade's whole finish list,
 * primary first. Every entry must be a known finish or alias (`finish_type` / `finish_normalization`);
 * an empty list is allowed. The list becomes sticky (`finishesSource = 'admin'`).
 */
export interface ShadeFinishesUpdateRequest {
  finishes: string[];
}

export interface ShadeFinishesUpdateResponse {
  shadeId: string;
  /** Canonical finish names as stored, primary first. */
  finishes: string[];
  finishesSource: FinishesSource;
  /** False when the list was already exactly this (nothing written, nothing logged). */
  changed: boolean;
}
