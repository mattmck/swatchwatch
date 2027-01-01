import type { OKLab } from "./oklab";

/**
 * How far a polish is from a color in a photo (#1016): the OKLAB distance, except that between two
 * pale, nearly colorless shades a difference in tint counts up to three times.
 *
 * Plain OKLAB distance calls a pale pink or a lilac "similar" to a pale grey (0.056 and 0.081), where
 * a person sees another color: with so little color in either, the tint is all there is to tell them
 * apart. The extra weight comes in gradually, so two photo colors that look the same are never graded
 * a step apart because of it:
 *
 * - with the lightness of the photo's color, from where the app calls colors "light" (0.68) to where
 *   it calls them "pale" (0.82, `describeHexColor`). Mid greys and darker keep the plain distance;
 * - with the chroma of the more colorful of the two. A vivid polish keeps its plain distance from a
 *   grey in the photo: it is far away as it is, and its match % would only sink to 0.
 *
 * It is not symmetric, on purpose: only the photo's lightness counts, so every polish listed for one
 * color of the photo is measured alike. The result is on the OKLAB scale, so `confidenceForDistance`
 * and the match % apply to it.
 */
const PALE_FROM_LIGHTNESS = 0.68;
const PALE_FULL_LIGHTNESS = 0.82;
/** With this much color in either of the two, tint counts as plain OKLAB has it. */
const PALE_MAX_CHROMA = 0.12;
/** What tint counts more, between two shades without color. */
const PALE_TINT_WEIGHT = 2;

const share = (value: number) => Math.min(1, Math.max(0, value));

/**
 * How pale and colorless a pair is, from 0 to 1, given the lightness to judge it by. The dupe rule
 * (`dupeDistance`) uses it too, so both weigh the tint of pale colors by the same limits.
 */
export function paleNeutralShare(lightness: number, a: OKLab, b: OKLab): number {
  const chroma = Math.max(Math.hypot(a.a, a.b), Math.hypot(b.a, b.b));
  const pale = share((lightness - PALE_FROM_LIGHTNESS) / (PALE_FULL_LIGHTNESS - PALE_FROM_LIGHTNESS));
  return pale * share(1 - chroma / PALE_MAX_CHROMA);
}

export function photoMatchDistance(photo: OKLab, polish: OKLab): number {
  const tint = Math.hypot(photo.a - polish.a, photo.b - polish.b);
  const weight = 1 + PALE_TINT_WEIGHT * paleNeutralShare(photo.L, photo, polish);
  return Math.hypot(photo.L - polish.L, tint * weight);
}
