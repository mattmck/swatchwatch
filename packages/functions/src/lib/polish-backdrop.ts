import { hexToOklab, oklabDistance } from "swatchwatch-shared";
import sharp from "sharp";
import { normalizeContainerName } from "./blob-storage";

/**
 * Stores whose product photo stands the bottle on a smear of the polish itself. The smear is the
 * polish's color; the bottle is lit so brightly that the vision model reads it far too pale
 * ("Lush Hour", which OPI calls dark purple, came out light lilac), so the smear is measured.
 */
const BACKDROP_SOURCES: ReadonlySet<string> = new Set(["opisitemap"]);

const MEASURED_VERSION_PREFIX = "photo-smear/";
/** `shade.detected_hex_prompt_version` of a measured color; the model's own answer is not used. */
export const POLISH_BACKDROP_VERSION = `${MEASURED_VERSION_PREFIX}v1`;

/** A stored color measured here (any version): it keeps the model's `vision-direct` as its method. */
export function isMeasuredFromBackdrop(promptVersion: unknown): boolean {
  return typeof promptVersion === "string" && promptVersion.startsWith(MEASURED_VERSION_PREFIX);
}

const PHOTO_MAX_PX = 700;
/** The left and right bands of the photo, clear of the bottle and its shadow. */
const BAND_WIDTH = 0.18;
/** Above this many levels around the median (75th percentile) the smear is a shimmer or metallic. */
const TEXTURED_SPREAD = 12;
/** The brightest pixels are reflections. */
const REFLECTION_SHARE = 0.02;
/** A backdrop this white is the studio, not a polish (OPI's own whites measure below it). */
const STUDIO_WHITE = 253;
/** The two bands of one smear are closer than this (OKLAB); further apart it is another photo. */
const MAX_BAND_DIFFERENCE = 0.2;

export function isBackdropSource(source: string | null | undefined): boolean {
  return BACKDROP_SOURCES.has((source ?? "").trim().toLowerCase());
}

/** The store a catalog photo came from: `…/<SOURCE_IMAGE_CONTAINER>/<source>/<file>` (lower case), or null. */
export function sourceOfPhoto(storageUrl: string | null | undefined): string | null {
  const container = normalizeContainerName(process.env.SOURCE_IMAGE_CONTAINER);
  const parts = (storageUrl ?? "").split("/");
  const at = parts.indexOf(container);
  return at >= 0 && at + 2 < parts.length ? parts[at + 1] : null;
}

type Pixel = readonly [number, number, number];

function toHex(rgb: Pixel): string {
  return `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

function percentile(values: number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
}

function perChannel(pixels: readonly Pixel[], reduce: (values: number[]) => number): Pixel {
  return [0, 1, 2].map((channel) => reduce(pixels.map((pixel) => pixel[channel]))) as unknown as Pixel;
}

const medianColor = (pixels: readonly Pixel[]): Pixel => perChannel(pixels, (values) => percentile(values, 0.5));

const toLinear = (value: number): number =>
  value <= 0.04045 * 255 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4;
const fromLinear = (value: number): number =>
  255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);

/** The average light of the pixels: what a shimmer looks like from a step back. */
const averageColor = (pixels: readonly Pixel[]): Pixel =>
  perChannel(pixels, (values) => fromLinear(values.reduce((sum, value) => sum + toLinear(value), 0) / values.length));

/** The color of the polish the bottle stands on, or null when the photo is not laid out that way. */
export async function measurePolishBackdrop(photo: Buffer): Promise<string | null> {
  const { data, info } = await sharp(photo)
    .rotate()
    .resize(PHOTO_MAX_PX, PHOTO_MAX_PX, { fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  const band = Math.max(1, Math.floor(info.width * BAND_WIDTH));
  const left: Pixel[] = [];
  const right: Pixel[] = [];
  // Every second pixel each way is plenty.
  for (let y = 0; y < info.height; y += 2) {
    for (let x = 0; x < band; x += 2) {
      for (const [side, column] of [[left, x], [right, info.width - 1 - x]] as const) {
        const at = (y * info.width + column) * info.channels;
        side.push(info.channels < 3 ? [data[at], data[at], data[at]] : [data[at], data[at + 1], data[at + 2]]);
      }
    }
  }
  const bandColors = [left, right].map((side) => hexToOklab(toHex(medianColor(side))));
  if (oklabDistance(bandColors[0], bandColors[1]) > MAX_BAND_DIFFERENCE) return null;

  const light = (pixel: Pixel): number => pixel[0] + pixel[1] + pixel[2];
  const all = [...left, ...right];
  const reflection = percentile(all.map(light), 1 - REFLECTION_SHARE);
  const smear = all.filter((pixel) => light(pixel) <= reflection);
  const median = medianColor(smear);
  if (median.every((value) => value >= STUDIO_WHITE)) return null;
  const spread = percentile(
    smear.map((pixel) => Math.max(...pixel.map((value, channel) => Math.abs(value - median[channel])))),
    0.75
  );
  return toHex(spread > TEXTURED_SPREAD ? averageColor(smear) : median);
}
