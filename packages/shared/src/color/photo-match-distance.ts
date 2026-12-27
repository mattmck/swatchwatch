import type { OKLab } from "./oklab";

/**
 * How far a polish is from a color in a photo (#1016): the OKLAB distance, except that between light,
 * nearly colorless shades a difference in tint counts up to about twice.
 *
 * Plain OKLAB distance calls a pale pink or a lilac "similar" to a pale grey (0.056 and 0.081), where
 * a person sees another color: with so little color in either, the tint is all there is to tell them
 * apart. Two pale shades of one tint keep their distance, and so does every pair with real color in it.
 * The result is on the OKLAB scale, so `confidenceForDistance` and the match % apply to it.
 */
const PALE_MIN_LIGHTNESS = 0.6;
/** From this chroma up in both colors, tint counts as plain OKLAB has it. */
const PALE_MAX_CHROMA = 0.06;
/** Extra weight of the tint when one of the two has no color at all. */
const PALE_TINT_WEIGHT = 1.2;

export function photoMatchDistance(photo: OKLab, polish: OKLab): number {
  const dL = photo.L - polish.L;
  const tint = Math.hypot(photo.a - polish.a, photo.b - polish.b);
  // Only the photo's lightness decides, so that every polish listed for a color is measured alike.
  const chroma = Math.min(Math.hypot(photo.a, photo.b), Math.hypot(polish.a, polish.b));
  const weight =
    photo.L < PALE_MIN_LIGHTNESS ? 1 : 1 + PALE_TINT_WEIGHT * Math.max(0, 1 - chroma / PALE_MAX_CHROMA);
  return Math.hypot(dL, tint * weight);
}
