import {
  COLOR_FAMILY_THRESHOLDS,
  GAP_LIGHTNESS_LIMITS,
  GAP_NEUTRAL_MAX_CHROMA,
  gapCellKey,
  parseGapCellKey,
} from "swatchwatch-shared";

export type GapSquareFilterResult = { ok: true; square: string | null } | { ok: false; error: string };

/**
 * Parse the `gap` query parameter of `GET /api/polishes`: one square of the Gap Map as
 * `hueFamily:lightnessBand`, e.g. `reds:dark` (absent or blank = no filter).
 */
export function parseGapSquareFilter(searchParams: URLSearchParams): GapSquareFilterResult {
  const value = searchParams.get("gap")?.trim().toLowerCase();
  if (!value) return { ok: true, square: null };
  const cell = parseGapCellKey(value);
  if (!cell) {
    return { ok: false, error: `Invalid gap: ${value}. Expected hueFamily:lightnessBand such as reds:dark` };
  }
  return { ok: true, square: gapCellKey(cell) };
}

const t = COLOR_FAMILY_THRESHOLDS;
const L = "s.oklab_l";
const CHROMA = "sqrt(power(s.oklab_a, 2) + power(s.oklab_b, 2))";
const ANGLE = "degrees(atan2(s.oklab_b, s.oklab_a))";
const HUE = `(CASE WHEN ${ANGLE} < 0 THEN ${ANGLE} + 360 ELSE ${ANGLE} END)`;

const HUE_FAMILY_SQL = `CASE
    WHEN ${CHROMA} < ${GAP_NEUTRAL_MAX_CHROMA} THEN 'neutrals'
    WHEN ${HUE} >= ${t.magentaMinHue} OR ${HUE} < ${t.redMinHue} THEN
      CASE WHEN ${L} < ${t.darkPinkMaxLightness} AND (${HUE} >= ${t.berrySplitHue} OR ${HUE} < ${t.redMinHue})
        THEN 'reds' ELSE 'pinks-magentas' END
    WHEN ${HUE} < ${t.redOrangeSplitHue} THEN 'reds'
    WHEN ${HUE} < ${t.yellowMinHue} THEN 'oranges-corals'
    WHEN ${HUE} < ${t.greenMinHue} THEN
      CASE WHEN ${L} < ${t.oliveMaxLightness} AND ${HUE} >= ${t.oliveSplitHue} THEN 'greens' ELSE 'yellows-golds' END
    WHEN ${HUE} < ${t.tealMinHue} THEN 'greens'
    WHEN ${HUE} < ${t.purpleMinHue} THEN 'blues-teals'
    ELSE 'purples-violets'
  END`;

const BAND_CASES = GAP_LIGHTNESS_LIMITS.map(([band, limit]) => `WHEN ${L} < ${limit} THEN '${band}'`).join(" ");
const LIGHTNESS_BAND_SQL = `CASE ${BAND_CASES} ELSE 'light' END`;

/**
 * SQL for the Gap Map square of shade `s`, `hueFamily:lightnessBand`, from its stored display-hex
 * OKLAB: equal to the shared `gapCellKey(classifyHexToGapCell(display hex))`. NULL when the shade
 * has no display hex, so it is on no square.
 */
export const GAP_SQUARE_SQL = `(CASE WHEN ${L} IS NOT NULL THEN (${HUE_FAMILY_SQL}) || ':' || (${LIGHTNESS_BAND_SQL}) END)`;
