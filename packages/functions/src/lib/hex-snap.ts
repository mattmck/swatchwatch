import { hexToOklab, hexToOklch, MEDIUM_CONFIDENCE_MAX_DISTANCE, oklabDistance } from "swatchwatch-shared";
import type { HexDetectionResult } from "./ai-color-detection";
import { isFeatureEnabled, parseFlagValue } from "./feature-flags";
import { extractPaletteCandidates } from "./palette-pick-detection";
import { isBackdropSource, measurePolishBackdrop, POLISH_BACKDROP_VERSION } from "./polish-backdrop";

/**
 * Snap a model-reported hex to the nearest color actually measured from the photo.
 *
 * Vision models are good at deciding *which* part of a photo is the polish but
 * poor at reading its absolute color, while a quantized pixel palette of the
 * same photo usually contains a chip very close to the true lacquer color. The
 * model's hex is therefore treated as a pointer into the palette: it is replaced
 * by the nearest measured chip, unless no chip is within `maxDistance` (then the
 * model's hex is kept, since the palette probably missed the polish region).
 *
 * One case is not left to the model: on a plain product shot (`pickPlainPhotoChip`). The model
 * answers with a few favorite colors (`#D5006D`, `#A500B5`), often the right hue at the wrong
 * lightness, so no chip is near, while the polish is the one real color on the backdrop.
 *
 * `snapHexToPalette` / `snapDetectionToCandidates` are pure. `snapDetectionToImage`
 * is the production post-processing step every `detected_hex` write path runs
 * after `detectHexWithAzureOpenAI` (ingestion sync detection, the batch-submit
 * fallback, the batch poller apply step and the admin `recalc-hex` endpoint),
 * gated by `HEX_DETECTION_SNAP_ENABLED`. The eval `blind-snap` /
 * `image-select-ai-snap` strategies import the same helpers so they cannot drift.
 */

export interface SnapCandidate {
  hex: string;
  /** Optional chip label / share, carried through to the result for reporting. */
  label?: string;
  fraction?: number;
}

export interface HexSnapResult {
  /** The hex to use: the nearest chip when snapped, otherwise the input hex. */
  hex: string;
  snapped: boolean;
  /** Nearest chip, even when it was too far to snap to (null when there are no valid chips). */
  nearest: SnapCandidate | null;
  /** OKLAB distance from the input hex to the nearest chip (null when there are no valid chips). */
  snapDistance: number | null;
  maxDistance: number;
  /**
   * Which rule chose `hex`: the nearest chip or, on a plain product shot, the model's hue
   * (`pickPlainPhotoChip`) or the color next to a shadow's grey (`pickColorOverGrey`).
   */
  matchedBy?: "distance" | "hue" | "color_over_grey";
}

export const DEFAULT_HEX_SNAP_MAX_DISTANCE = MEDIUM_CONFIDENCE_MAX_DISTANCE;

/**
 * `shade.detected_hex_method` for a `vision-direct` detection whose hex was replaced by the
 * nearest measured palette chip. Unsnapped detections keep `vision-direct`, so the two are
 * distinguishable in the hex review queue and the eval exports.
 */
export const HEX_DETECTION_METHOD_VISION_SNAP = "vision-snap";

/** `HEX_SNAP_MAX_DISTANCE` override (OKLAB, > 0); falls back to the MEDIUM threshold. */
export function resolveHexSnapMaxDistance(raw: string | undefined = process.env.HEX_SNAP_MAX_DISTANCE): number {
  const parsed = raw === undefined ? Number.NaN : Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_HEX_SNAP_MAX_DISTANCE;
}

/**
 * `HEX_DETECTION_SNAP_ENABLED` feature flag (default off): only the literal `true`
 * (any case, trimmed) turns the production snap step on. Read at call time, like the
 * other hex-detection knobs, so a setting change applies to the next detection.
 */
export function isHexSnapEnabled(raw?: string): boolean {
  return raw === undefined ? isFeatureEnabled("hexDetectionSnap") : parseFlagValue(raw);
}

const HEX_PATTERN = /^#?[0-9a-f]{6}$/i;

/** Pure: snap `hex` to the nearest of `candidates` in OKLAB if it is within `maxDistance`. */
export function snapHexToPalette(
  hex: string,
  candidates: readonly SnapCandidate[],
  maxDistance: number = DEFAULT_HEX_SNAP_MAX_DISTANCE
): HexSnapResult {
  const target = hexToOklab(hex);
  let nearest: SnapCandidate | null = null;
  let snapDistance: number | null = null;
  for (const candidate of candidates) {
    if (!HEX_PATTERN.test(candidate.hex)) continue;
    const distance = oklabDistance(target, hexToOklab(candidate.hex));
    if (snapDistance === null || distance < snapDistance) {
      nearest = candidate;
      snapDistance = distance;
    }
  }
  const snapped = nearest !== null && snapDistance !== null && snapDistance <= maxDistance;
  return {
    hex: snapped ? normalize(nearest!.hex) : hex,
    snapped,
    nearest,
    snapDistance: snapDistance === null ? null : Math.round(snapDistance * 10000) / 10000,
    maxDistance,
    ...(snapped ? { matchedBy: "distance" as const } : {}),
  };
}

/** A plain backdrop: the largest chip is a neutral covering at least this share of the photo. */
const PLAIN_BACKDROP_MIN_FRACTION = 0.4;
const PLAIN_BACKDROP_MAX_CHROMA = 0.03;
/** Below this OKLCH chroma a color has no usable hue. */
const MIN_HUE_CHROMA = 0.04;
const MAX_NEUTRAL_CHROMA = 0.05;
const MAX_HUE_DIFFERENCE = 45;
const MAX_HUE_LIGHTNESS_DIFFERENCE = 0.35;
const MAX_NEUTRAL_LIGHTNESS_DIFFERENCE = 0.27;
/** Smaller chips are lettering and reflections. */
const MIN_CHIP_FRACTION = 0.004;

/** Grey as a shadow or backdrop measures: no chroma, neither black nor white. */
const GREY_MAX_CHROMA = 0.02;
const GREY_MIN_LIGHTNESS = 0.45;
const GREY_MAX_LIGHTNESS = 0.92;
/** The color that outweighs a grey covers this much of the photo, and this many times the grey. */
const OVER_GREY_MIN_FRACTION = 0.04;
const OVER_GREY_MIN_RATIO = 3;

type Oklch = ReturnType<typeof hexToOklch>;

function hueDifference(a: number, b: number): number {
  const difference = Math.abs(a - b) % 360;
  return difference > 180 ? 360 - difference : difference;
}

/** The OKLCH range hands fall in. */
function looksLikeSkin({ L, C, h }: Oklch): boolean {
  return h >= 35 && h <= 80 && C >= 0.03 && C <= 0.14 && L >= 0.3 && L <= 0.92;
}

interface MeasuredChip {
  chip: SnapCandidate;
  fraction: number;
  color: Oklch;
}

/** The chips of a plain product shot other than its backdrop, largest first; null for any other photo. */
function chipsOffPlainBackdrop(candidates: readonly SnapCandidate[]): MeasuredChip[] | null {
  const [backdrop, ...rest] = candidates
    .filter((chip) => HEX_PATTERN.test(chip.hex) && (chip.fraction ?? 0) >= MIN_CHIP_FRACTION)
    .map((chip) => ({ chip, fraction: chip.fraction ?? 0, color: hexToOklch(chip.hex) }))
    .sort((a, b) => b.fraction - a.fraction);
  const plain =
    backdrop && backdrop.fraction >= PLAIN_BACKDROP_MIN_FRACTION && backdrop.color.C < PLAIN_BACKDROP_MAX_CHROMA;
  return plain ? rest : null;
}

/**
 * Pure: the polish color on a plain product shot, for a model `hex` no chip is near. Null when the
 * photo is not one, or has nothing of the model's hue.
 *
 * Off the backdrop, the chip that covers the most of the photo wins, weighed down the further its
 * hue and lightness are from the model's. Hands and busy scenes are left out on purpose: skin,
 * shadows and props win by area there (checked by eye on 320 store photos, 2026-12-29).
 */
export function pickPlainPhotoChip(hex: string, candidates: readonly SnapCandidate[]): SnapCandidate | null {
  const rest = chipsOffPlainBackdrop(candidates);
  if (!rest) return null;

  const model = hexToOklch(hex);
  const lightnessDifference = (color: Oklch) => Math.abs(color.L - model.L);

  if (model.C < MIN_HUE_CHROMA) {
    const neutrals = rest
      .filter(({ color }) => color.C < MAX_NEUTRAL_CHROMA && lightnessDifference(color) <= MAX_NEUTRAL_LIGHTNESS_DIFFERENCE)
      .sort((a, b) => lightnessDifference(a.color) - lightnessDifference(b.color));
    return neutrals[0]?.chip ?? null;
  }

  const skinAllowed = looksLikeSkin(model);
  const score = ({ fraction, color }: MeasuredChip) =>
    fraction * (1 - hueDifference(color.h, model.h) / (MAX_HUE_DIFFERENCE * 1.5)) * (1 - lightnessDifference(color));
  const matches = rest
    .filter(
      ({ color }) =>
        color.C >= MIN_HUE_CHROMA &&
        hueDifference(color.h, model.h) <= MAX_HUE_DIFFERENCE &&
        lightnessDifference(color) <= MAX_HUE_LIGHTNESS_DIFFERENCE &&
        (skinAllowed || !looksLikeSkin(color))
    )
    .sort((a, b) => score(b) - score(a));
  return matches[0]?.chip ?? null;
}

/** Pure: is `hex` a grey a shadow or backdrop could have? */
export function isGreyHex(hex: string): boolean {
  if (!HEX_PATTERN.test(hex)) return false;
  const { L, C } = hexToOklch(hex);
  return C < GREY_MAX_CHROMA && L >= GREY_MIN_LIGHTNESS && L <= GREY_MAX_LIGHTNESS;
}

/**
 * Pure: the polish color on a plain product shot whose color was read as grey, when a real color
 * covers clearly more of the photo than that grey does (a blue bottle read as its own shadow).
 * Skin-like colors do not count, so a nude polish keeps its grey rather than a hand becoming one.
 */
export function pickColorOverGrey(grey: string, candidates: readonly SnapCandidate[]): SnapCandidate | null {
  if (!isGreyHex(grey)) return null;
  const rest = chipsOffPlainBackdrop(candidates);
  if (!rest) return null;
  const greyFraction = candidates.find((chip) => normalize(chip.hex) === normalize(grey))?.fraction ?? 0;
  const color = rest.find((chip) => chip.color.C >= MIN_HUE_CHROMA && !looksLikeSkin(chip.color));
  return color && color.fraction >= OVER_GREY_MIN_FRACTION && color.fraction >= greyFraction * OVER_GREY_MIN_RATIO
    ? color.chip
    : null;
}

function normalize(hex: string): string {
  return `#${hex.replace(/^#/, "").toUpperCase()}`;
}

// ── Detection post-processing ────────────────────────────────────────────────

/** The parts of a detection result the snap step reads and rewrites. */
export type SnappableDetection = Pick<HexDetectionResult, "hex" | "method">;

/** Why a detection was returned untouched (`null` when its hex was snapped). */
export type HexSnapSkipReason =
  | "disabled"
  | "no_hex"
  | "image_unavailable"
  | "palette_failed"
  | "no_candidates"
  | "too_far";

export interface SnappedDetection<T extends SnappableDetection> {
  /** The detection to store: `hex` and `method` rewritten when snapped, the input otherwise. */
  detection: T;
  /** Snap diagnostics (null when the palette was never consulted). */
  snap: HexSnapResult | null;
  skipped: HexSnapSkipReason | null;
}

/**
 * Pure: replace `detection.hex` with the nearest measured chip when one is within
 * `maxDistance`, or with the one `pickPlainPhotoChip` or `pickColorOverGrey` finds, marking the result `vision-snap`. Confidence, model and prompt version
 * are untouched (the prompt did not change; only the hex was post-processed). A detection
 * without a hex, an empty palette or a too-distant nearest chip returns the input as is.
 */
export function snapDetectionToCandidates<T extends SnappableDetection>(
  detection: T,
  candidates: readonly SnapCandidate[],
  maxDistance: number = resolveHexSnapMaxDistance()
): SnappedDetection<T> {
  if (!detection.hex) {
    return { detection, snap: null, skipped: "no_hex" };
  }
  if (candidates.length === 0) {
    return { detection, snap: null, skipped: "no_candidates" };
  }
  const nearest = snapHexToPalette(detection.hex, candidates, maxDistance);
  const byHue = nearest.snapped ? null : pickPlainPhotoChip(detection.hex, candidates);
  const overGrey = pickColorOverGrey(byHue?.hex ?? nearest.hex, candidates);
  if (!nearest.snapped && !byHue && !overGrey) {
    return { detection, snap: nearest, skipped: "too_far" };
  }
  let snap = nearest;
  if (byHue) snap = { ...nearest, hex: normalize(byHue.hex), snapped: true, matchedBy: "hue" };
  if (overGrey) snap = { ...nearest, hex: normalize(overGrey.hex), snapped: true, matchedBy: "color_over_grey" };
  return {
    detection: { ...detection, hex: snap.hex, method: HEX_DETECTION_METHOD_VISION_SNAP },
    snap,
    skipped: null,
  };
}

export type HexSnapLogLevel = "info" | "warn";

export interface SnapDetectionToImageOptions {
  /** Overrides `isHexSnapEnabled()` (tests, or callers that already checked the flag). */
  enabled?: boolean;
  /** Overrides `resolveHexSnapMaxDistance()`. */
  maxDistance?: number;
  /** The store the photo is from: some are measured whatever the flag says (`lib/polish-backdrop.ts`). */
  source?: string | null;
  /** Short label for log lines (external id, shade id, batch row). */
  label?: string;
  onLog?: (level: HexSnapLogLevel, message: string, data?: Record<string, unknown>) => void;
}

/**
 * Production snap step. `loadImage` must return the bytes of the *same image the model
 * was shown* (the blob behind the proxy URL, the fetched vendor URL, or the decoded data
 * URI); the palette is measured from it with palette-pick's candidate extraction.
 *
 * Never throws and never blocks a write: when the flag is off, the image cannot be
 * loaded, the palette is empty or no chip is close enough, the raw detection is returned
 * (still `vision-direct`) and `skipped` says why.
 */
export async function snapDetectionToImage<T extends SnappableDetection>(
  detection: T,
  loadImage: () => Promise<Buffer | null | undefined>,
  options?: SnapDetectionToImageOptions
): Promise<SnappedDetection<T>> {
  const backdrop = isBackdropSource(options?.source);
  const enabled = options?.enabled ?? isHexSnapEnabled();
  if (!enabled && !backdrop) {
    return { detection, snap: null, skipped: "disabled" };
  }
  if (!detection.hex) {
    return { detection, snap: null, skipped: "no_hex" };
  }

  const prefix = `[hex-snap]${options?.label ? ` ${options.label}` : ""}`;
  const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));

  let bytes: Buffer | null | undefined;
  try {
    bytes = await loadImage();
  } catch (error) {
    options?.onLog?.("warn", `${prefix} Image unavailable; keeping the model hex`, {
      modelHex: detection.hex,
      error: describe(error),
    });
    return { detection, snap: null, skipped: "image_unavailable" };
  }
  if (!bytes || bytes.length === 0) {
    options?.onLog?.("warn", `${prefix} Image unavailable; keeping the model hex`, { modelHex: detection.hex });
    return { detection, snap: null, skipped: "image_unavailable" };
  }

  if (backdrop) {
    try {
      const hex = await measurePolishBackdrop(bytes);
      if (hex) {
        options?.onLog?.("info", `${prefix} Measured the polish behind the bottle`, { modelHex: detection.hex, hex });
        // The certainty was the model's, about its own answer.
        const measured = { ...detection, hex, confidence: null, promptVersion: POLISH_BACKDROP_VERSION };
        return { detection: measured, snap: null, skipped: null };
      }
    } catch (error) {
      options?.onLog?.("warn", `${prefix} The polish behind the bottle could not be measured; keeping the model hex`, {
        modelHex: detection.hex,
        error: describe(error),
      });
    }
    if (!enabled) return { detection, snap: null, skipped: "disabled" };
  }

  let candidates: SnapCandidate[];
  try {
    candidates = await extractPaletteCandidates(bytes);
  } catch (error) {
    options?.onLog?.("warn", `${prefix} Palette extraction failed; keeping the model hex`, {
      modelHex: detection.hex,
      error: describe(error),
    });
    return { detection, snap: null, skipped: "palette_failed" };
  }

  const result = snapDetectionToCandidates(detection, candidates, options?.maxDistance ?? resolveHexSnapMaxDistance());
  options?.onLog?.("info", `${prefix} ${result.skipped === null ? "Snapped" : `Not snapped (${result.skipped})`}`, {
    modelHex: detection.hex,
    hex: result.detection.hex,
    snapped: result.skipped === null,
    matchedBy: result.snap?.matchedBy ?? null,
    nearestChip: result.snap?.nearest?.hex ?? null,
    snapDistance: result.snap?.snapDistance ?? null,
    maxDistance: result.snap?.maxDistance ?? options?.maxDistance ?? null,
    candidates: candidates.length,
  });
  return result;
}
