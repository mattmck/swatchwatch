/**
 * "Pick an area" on the photo match page (#105, #989): only the part of the photo inside a box is
 * matched. The box can be drawn, moved and resized by pointer, moved and resized with the arrow
 * keys, or placed with a single tap. It is kept as fractions of the image (0–1), so it does not
 * depend on how large the preview is drawn.
 */

export interface Point {
  x: number;
  y: number;
}

/** A rectangle in image fractions: `x`/`y` top-left, `width`/`height` sizes, all 0–1. */
export interface ImageRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Smallest region side (fraction of the image) that counts as a selection, not a click. */
export const MIN_REGION_FRACTION = 0.04;

/** Where "Pick an area" starts: the middle of the photo. */
export const DEFAULT_REGION: ImageRegion = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };

/** How far one arrow key press moves or resizes the box. */
export const REGION_STEP = 0.05;

/** How close to a corner a press grabs it, in display pixels (a 44 px target). */
export const CORNER_REACH_PX = 22;

/** A press that moved less than this (display pixels) is a tap, not a drag. */
export const TAP_SLOP_PX = 8;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** Keeps repeated steps from drifting (0.1 + 0.2). */
const tidy = (value: number) => Math.round(value * 1e4) / 1e4;

/** The box at the asked position and size, kept inside the photo and no smaller than the minimum. */
function fit(region: ImageRegion): ImageRegion {
  const width = clamp(region.width, MIN_REGION_FRACTION, 1);
  const height = clamp(region.height, MIN_REGION_FRACTION, 1);
  return {
    x: tidy(clamp(region.x, 0, 1 - width)),
    y: tidy(clamp(region.y, 0, 1 - height)),
    width: tidy(width),
    height: tidy(height),
  };
}

export function moveRegion(region: ImageRegion, dx: number, dy: number): ImageRegion {
  return fit({ ...region, x: region.x + dx, y: region.y + dy });
}

/** Grows or shrinks the box from its bottom right corner; the top left corner stays. */
export function resizeRegion(region: ImageRegion, dWidth: number, dHeight: number): ImageRegion {
  return dragCorner(region, "se", dWidth, dHeight);
}

/** Grows or shrinks the box around its own middle (the "Larger" and "Smaller" buttons). */
export function scaleRegion(region: ImageRegion, factor: number): ImageRegion {
  const width = clamp(region.width * factor, MIN_REGION_FRACTION, 1);
  const height = clamp(region.height * factor, MIN_REGION_FRACTION, 1);
  return fit({
    x: region.x + (region.width - width) / 2,
    y: region.y + (region.height - height) / 2,
    width,
    height,
  });
}

/** The same box with its middle on `center` (image fractions): a tap on the photo. */
export function centerRegionOn(region: ImageRegion, center: Point): ImageRegion {
  return fit({ ...region, x: center.x - region.width / 2, y: center.y - region.height / 2 });
}

export function isTap(start: Point, end: Point): boolean {
  return Math.hypot(end.x - start.x, end.y - start.y) < TAP_SLOP_PX;
}

export type RegionCorner = "nw" | "ne" | "sw" | "se";
export const REGION_CORNERS: readonly RegionCorner[] = ["nw", "ne", "sw", "se"];

/** What a press at `point` (display pixels) takes hold of: a corner, the whole box, or nothing. */
export function regionGripAt(
  point: Point,
  region: ImageRegion,
  displayWidth: number,
  displayHeight: number
): RegionCorner | "move" | null {
  const left = region.x * displayWidth;
  const top = region.y * displayHeight;
  const right = left + region.width * displayWidth;
  const bottom = top + region.height * displayHeight;
  // Inside a small box the corners leave the middle free, so it can still be moved.
  const insideX = Math.min(CORNER_REACH_PX, (right - left) / 3);
  const insideY = Math.min(CORNER_REACH_PX, (bottom - top) / 3);
  const nearLeft = point.x >= left - CORNER_REACH_PX && point.x <= left + insideX;
  const nearRight = point.x >= right - insideX && point.x <= right + CORNER_REACH_PX;
  const nearTop = point.y >= top - CORNER_REACH_PX && point.y <= top + insideY;
  const nearBottom = point.y >= bottom - insideY && point.y <= bottom + CORNER_REACH_PX;
  if (nearTop && nearLeft) return "nw";
  if (nearTop && nearRight) return "ne";
  if (nearBottom && nearLeft) return "sw";
  if (nearBottom && nearRight) return "se";
  const inside = point.x >= left && point.x <= right && point.y >= top && point.y <= bottom;
  return inside ? "move" : null;
}

/** The box after one corner was dragged by `dx`/`dy` (image fractions); the opposite corner stays. */
export function dragCorner(region: ImageRegion, corner: RegionCorner, dx: number, dy: number): ImageRegion {
  let left = region.x;
  let top = region.y;
  let right = region.x + region.width;
  let bottom = region.y + region.height;
  if (corner.endsWith("w")) left = clamp(left + dx, 0, right - MIN_REGION_FRACTION);
  else right = clamp(right + dx, left + MIN_REGION_FRACTION, 1);
  if (corner.startsWith("n")) top = clamp(top + dy, 0, bottom - MIN_REGION_FRACTION);
  else bottom = clamp(bottom + dy, top + MIN_REGION_FRACTION, 1);
  return fit({ x: left, y: top, width: right - left, height: bottom - top });
}

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-REGION_STEP, 0],
  ArrowRight: [REGION_STEP, 0],
  ArrowUp: [0, -REGION_STEP],
  ArrowDown: [0, REGION_STEP],
};

/** The box after an arrow key: moved, or resized with Shift. Null for any other key. */
export function regionForKey(region: ImageRegion, key: string, shift: boolean): ImageRegion | null {
  const step = ARROWS[key];
  if (!step) return null;
  return shift ? resizeRegion(region, ...step) : moveRegion(region, ...step);
}

/** The box in words, for a screen reader: "Top left of the photo, 50% wide and 40% tall". */
export function describeRegion(region: ImageRegion): string {
  const third = (middle: number, names: readonly [string, string, string]) =>
    middle < 1 / 3 ? names[0] : middle > 2 / 3 ? names[2] : names[1];
  const row = third(region.y + region.height / 2, ["Top", "Middle", "Bottom"]);
  const column = third(region.x + region.width / 2, [" left", "", " right"]);
  const percent = (value: number) => `${Math.round(value * 100)}%`;
  return `${row}${column} of the photo, ${percent(region.width)} wide and ${percent(region.height)} tall`;
}

/**
 * The region spanned by two pointer positions in display pixels over an element of
 * `displayWidth` × `displayHeight`, in either drag direction, clamped to the image. Null when
 * the box is too small to be a deliberate selection or the element has no size.
 */
export function regionFromDrag(
  start: Point,
  end: Point,
  displayWidth: number,
  displayHeight: number
): ImageRegion | null {
  if (!(displayWidth > 0) || !(displayHeight > 0)) return null;
  const x1 = clamp01(start.x / displayWidth);
  const x2 = clamp01(end.x / displayWidth);
  const y1 = clamp01(start.y / displayHeight);
  const y2 = clamp01(end.y / displayHeight);
  const region = {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
  return region.width >= MIN_REGION_FRACTION && region.height >= MIN_REGION_FRACTION ? region : null;
}

/** Integer source rectangle for drawing the region of a `naturalWidth` × `naturalHeight` image (at least 1 px). */
export function regionToPixels(
  region: ImageRegion,
  naturalWidth: number,
  naturalHeight: number
): { sx: number; sy: number; sw: number; sh: number } {
  const sx = Math.min(naturalWidth - 1, Math.max(0, Math.floor(region.x * naturalWidth)));
  const sy = Math.min(naturalHeight - 1, Math.max(0, Math.floor(region.y * naturalHeight)));
  const sw = Math.max(1, Math.min(naturalWidth - sx, Math.round(region.width * naturalWidth)));
  const sh = Math.max(1, Math.min(naturalHeight - sy, Math.round(region.height * naturalHeight)));
  return { sx, sy, sw, sh };
}

/** CSS percentages for drawing the region box over the preview. */
export function regionStyle(region: ImageRegion): { left: string; top: string; width: string; height: string } {
  const pct = (value: number) => `${(value * 100).toFixed(2)}%`;
  return { left: pct(region.x), top: pct(region.y), width: pct(region.width), height: pct(region.height) };
}
