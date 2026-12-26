import { UNDERTONES, UNDERTONE_LIMITS, type Undertone } from "swatchwatch-shared";

export type ToneFilterResult = { ok: true; tone: Undertone | null } | { ok: false; error: string };

/** Parse the `tone` query parameter of `GET /api/polishes` (one of `UNDERTONES`; absent or blank = no filter). */
export function parseToneFilter(searchParams: URLSearchParams): ToneFilterResult {
  const value = searchParams.get("tone")?.trim().toLowerCase();
  if (!value) return { ok: true, tone: null };
  const tone = UNDERTONES.find((candidate) => candidate === value);
  if (!tone) {
    return { ok: false, error: `Invalid tone: ${value}. Valid tones: ${UNDERTONES.join(", ")}` };
  }
  return { ok: true, tone };
}

const CHROMATIC = `sqrt(power(s.oklab_a, 2) + power(s.oklab_b, 2)) >= ${UNDERTONE_LIMITS.minChroma}`;
const SCORE = `(s.oklab_b + s.oklab_a * ${UNDERTONE_LIMITS.redWeight})`;
const WARM = `(${CHROMATIC} AND ${SCORE} > ${UNDERTONE_LIMITS.minScore})`;
const COOL = `(${CHROMATIC} AND ${SCORE} < -${UNDERTONE_LIMITS.minScore})`;

/**
 * SQL condition on shade `s` equal to the shared `undertone(display hex) = tone`, computed from its
 * stored display-hex OKLAB. A shade without a display hex has no tone, so no condition matches it.
 */
export const TONE_SQL: Record<Undertone, string> = {
  warm: WARM,
  cool: COOL,
  neutral: `(s.oklab_l IS NOT NULL AND NOT ${WARM} AND NOT ${COOL})`,
};
