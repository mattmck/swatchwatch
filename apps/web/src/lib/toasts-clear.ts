/** Where toasts start on Rapid Add when nothing is in their way: `globals.css`, 4rem below the top. */
const BASE_TOP = 64;
/** A toast of two lines; a second one can open under it. */
const TOAST_HEIGHT = 90;
/** The close button of a toast stands out over its corner. */
const GAP = 14;

/**
 * The top of the toasts so that they stay off a bar at `bar` (px from the top of a screen of `height`),
 * or null where they do that already. The bar scrolls with the page and the toasts do not.
 */
export function toastsTopClearOf(bar: { top: number; bottom: number }, height: number): number | null {
  const below = Math.round(bar.bottom + GAP);
  if (below <= BASE_TOP || bar.top >= BASE_TOP + 2 * TOAST_HEIGHT) return null;
  // Little room under it, on a phone held sideways: above it when one toast fits there.
  const fitsBelow = below + TOAST_HEIGHT <= height;
  return !fitsBelow && bar.top >= BASE_TOP + TOAST_HEIGHT ? null : below;
}
