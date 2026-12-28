import { hexToOklab } from "swatchwatch-shared";

/** Most target colors one `?nearHex=` request may rank against (a harmony palette plus its source). */
export const NEAR_HEX_MAX_TARGETS = 24;

const HEX_PATTERN = /^#?([0-9a-f]{6})$/i;

export type NearHexFilterResult =
  | { ok: true; targets: string[] }
  | { ok: false; error: string; invalid: string[] };

/**
 * Parse a query parameter of 6-digit hexes, with or without `#` (send `%23` or leave it out),
 * comma-separated and/or repeated. Returns the deduplicated colors as uppercase `#RRGGBB`, sorted
 * (their order never matters and a cache key stays stable), an empty list when the parameter is
 * absent/blank, or an error naming the bad values (callers answer 400).
 */
export function parseHexListParam(searchParams: URLSearchParams, name: string, max: number): NearHexFilterResult {
  const targets = new Set<string>();
  const invalid: string[] = [];

  for (const raw of searchParams.getAll(name)) {
    for (const part of raw.split(",")) {
      const value = part.trim();
      if (!value) continue;
      const match = HEX_PATTERN.exec(value);
      if (match) {
        targets.add(`#${match[1].toUpperCase()}`);
      } else {
        invalid.push(value);
      }
    }
  }

  if (invalid.length > 0) {
    return {
      ok: false,
      invalid,
      error: `Invalid ${name}: ${invalid.join(", ")}. Expected 6-digit hex colors such as E0457B or #E0457B`,
    };
  }
  if (targets.size > max) {
    return { ok: false, invalid: [], error: `${name} accepts at most ${max} colors (got ${targets.size})` };
  }

  return { ok: true, targets: [...targets].sort() };
}

/** The `nearHex` parameter of `GET /api/polishes`: the distance is the minimum over all its colors. */
export function parseNearHexFilter(searchParams: URLSearchParams): NearHexFilterResult {
  return parseHexListParam(searchParams, "nearHex", NEAR_HEX_MAX_TARGETS);
}

/**
 * Parse `within`, the largest OKLAB distance from a `nearHex` target a row may have (0 to 1). With it
 * the list ends where the colors stop matching, so a guessed color close by is not lost behind every
 * measured shade of the catalog. Null when absent; it means nothing without `nearHex`, so that is a 400.
 */
export function parseWithinFilter(
  searchParams: URLSearchParams,
  hasTargets: boolean
): { ok: true; within: number | null } | { ok: false; error: string } {
  const raw = searchParams.get("within")?.trim();
  if (!raw) return { ok: true, within: null };
  if (!hasTargets) return { ok: false, error: "within needs nearHex" };
  const within = Number(raw);
  if (!Number.isFinite(within) || within <= 0 || within > 1) {
    return { ok: false, error: `Invalid within: ${raw}. Expected a distance above 0 and up to 1, such as 0.055` };
  }
  return { ok: true, within };
}

/**
 * SQL rank tier of shade `s` for `?nearHex=` ordering: 0 = display hex from a vendor or detected
 * hex, 1 = estimated (only `name_hex`, a guess from the color name; `isEstimatedDisplayHex` in
 * packages/shared), 2 = no usable display hex. Ordered before the distance so every measured
 * shade outranks every estimated one, whatever their distances.
 */
export const NEAR_HEX_TIER_SQL = `CASE
      WHEN s.oklab_l IS NULL THEN 2
      WHEN NULLIF(s.vendor_hex, '') IS NULL AND NULLIF(s.detected_hex, '') IS NULL THEN 1
      ELSE 0
    END`;

/**
 * Joins the extra color of shade `s` (a thermal's other state, #1070) as `xc`. Not for a shade without a
 * display color: it has no color at all, whatever else is stored (`nearestDistance` in packages/shared).
 */
export const EXTRA_COLOR_JOIN_SQL = `
  LEFT JOIN shade_extra_color xc
    ON xc.shade_id = s.shade_id
   AND xc.position = 1
   AND s.oklab_l IS NOT NULL`;

/** SQL for the OKLAB distance from the stored color of `shade` (an alias with `oklab_*`) to a color. */
export function oklabDistanceSql(shade: string, color: { L: string; a: string; b: string }): string {
  return `sqrt(power(${shade}.oklab_l - ${color.L}, 2) + power(${shade}.oklab_a - ${color.a}, 2) + power(${shade}.oklab_b - ${color.b}, 2))`;
}

/**
 * SQL expression for the OKLAB distance from shade `s` (its stored display-hex OKLAB,
 * `shade.oklab_l/a/b`, migration 20261023001520034_shade-display-oklab) to the nearest target.
 * NULL when the shade has no usable display hex. Target coordinates come from the shared
 * `hexToOklab`, so the value equals `colorDistance(resolveDisplayHex(polish), target)`.
 * Placeholders start at `$firstParamIndex`, three per target.
 *
 * With `extraColors` (the caller joins `EXTRA_COLOR_JOIN_SQL`) a shade is as near as the nearer of its
 * colors, and `roleSql` is the state of the extra color where that one is nearer, else NULL (the first
 * color wins a tie): the shared `nearestDistance` in SQL. Without it only the display color counts, as
 * for the bottle resolver.
 */
export function buildNearHexDistanceSql(
  targets: string[],
  firstParamIndex: number,
  options: { extraColors?: boolean } = {}
): { sql: string; roleSql: string; params: number[] } {
  if (targets.length === 0) {
    throw new Error("buildNearHexDistanceSql needs at least one target");
  }
  const params = targets.flatMap((hex) => {
    const { L, a, b } = hexToOklab(hex);
    return [L, a, b];
  });
  const termsFor = (shade: string) =>
    targets.map((_, i) => {
      const p = firstParamIndex + i * 3;
      return oklabDistanceSql(shade, { L: `$${p}::float8`, a: `$${p + 1}::float8`, b: `$${p + 2}::float8` });
    });
  const least = (terms: string[]) => (terms.length === 1 ? terms[0] : `LEAST(${terms.join(", ")})`);
  const first = termsFor("s");
  if (!options.extraColors) return { sql: least(first), roleSql: "NULL::text", params };
  const extra = termsFor("xc");
  return {
    // LEAST ignores the NULLs of a shade without an extra color.
    sql: least([...first, ...extra]),
    roleSql: `CASE WHEN ${least(extra)} < ${least(first)} THEN xc.role END`,
    params,
  };
}

/**
 * `buildNearHexDistanceSql`, but NULL for a shade whose display hex is only estimated (no vendor
 * or detected hex, so `oklab_*` come from `name_hex`, a guess from the color name; tier 1 of
 * `NEAR_HEX_TIER_SQL`). For callers that treat the distance as evidence about the bottle, such
 * as the bottle resolver: a guessed color must neither confirm nor reject a match.
 */
export function buildMeasuredHexDistanceSql(
  targets: string[],
  firstParamIndex: number
): { sql: string; params: number[] } {
  const distance = buildNearHexDistanceSql(targets, firstParamIndex);
  return {
    sql: `CASE WHEN NULLIF(s.vendor_hex, '') IS NULL AND NULLIF(s.detected_hex, '') IS NULL THEN NULL ELSE ${distance.sql} END`,
    params: distance.params,
  };
}
