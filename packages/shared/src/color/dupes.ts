import { isFinishFamily, type FinishFamily } from "../constants/finishes";
import {
  areDupeComparableCategories,
  resolveProductCategory,
  type ProductCategory,
} from "../constants/product-categories";
import type { MatchConfidence } from "../types/color-match";
import type {
  DupeGrade,
  FinishCompatibility,
  PolishDupe,
  PolishDupeHint,
} from "../types/dupes";
import { resolvePolishFinishes } from "../types/polish";
import { normalizeHexColor, resolveDisplayHexDetailed, type DisplayHexSource } from "./hex-reconciliation";
import { hexToOklab, oklabDistance, type OKLab } from "./oklab";
import { confidenceForDistance } from "./thresholds";

/**
 * Dupe finder (issue #265) — pure, dependency-free, shared by the API
 * (`GET /api/polishes/{id}/dupes`, `POST /api/polishes/dupes`) and the web app.
 *
 * ## The rule
 *
 * 1. Each shade's color is its display hex (`resolveDisplayHexDetailed`: vendor > detected >
 *    name). Shades without a usable 6-digit hex are skipped, and so are *estimated* ones whose
 *    only hex is the guess from the color name (`displayHexSource: "name"`, #803): the guess is
 *    often the same generic color for unrelated names, so it can neither warn nor be warned
 *    about, the same rule color search uses (`isEstimatedDisplayHex`).
 * 2. `distance` = OKLAB Euclidean distance between the target and the owned shade.
 *    `colorGrade` = `confidenceForDistance(distance)`: HIGH ≤ 0.05, MEDIUM ≤ 0.10, else LOW —
 *    the same thresholds as photo matching (`POST /api/polishes/match-image`).
 * 3. Finish compatibility (`finishCompatibility`) compares the primary finishes and their
 *    families. Families come from the `finish_type.family` catalog column when the caller
 *    passes it (`buildFinishFamilyMap`, #320), with the static `DUPE_FINISH_FAMILIES` as the
 *    fallback, the same way `CANONICAL_FINISHES` backs the finish catalog:
 *    - `same` (same primary finish) and `compatible` (same family, or any shared finish) keep
 *      the color grade;
 *    - `unknown` (either side lacks finish data) keeps the color grade — missing data should
 *      not hide a likely dupe;
 *    - `different` (known finishes in different families, e.g. holo vs creme) drops the grade
 *      one step: HIGH → MEDIUM, MEDIUM → LOW.
 * 4. Product categories (#349, D-C): a color polish is only compared with color polishes and a
 *    topper only with toppers (`areDupeComparableCategories`); top coats, base coats, treatments
 *    and accessories are never dupes. A shade without a category counts as `color`.
 * 5. Only final grades HIGH and MEDIUM are dupes. They are ordered by grade, then finish
 *    compatibility (same < compatible < unknown < different), then distance, then brand/name,
 *    so a same-finish dupe ranks above an equally graded one with a different finish.
 *
 * ## Complexity
 *
 * `prepareDupeCandidates` converts every owned shade's hex to OKLAB once (O(N)); each target
 * is then a linear scan (O(N)), so a batch of K targets is O(K·N) with no extra queries.
 * Collections are at most a few thousand shades, so a capped batch (K ≤ 100) is well under
 * a million distance evaluations.
 */

/** Limits for the dupe endpoints. */
export const DUPE_LIMITS = {
  /** Default number of dupes returned by `GET /api/polishes/{id}/dupes`. */
  defaultLimit: 5,
  /** Max `limit` accepted by `GET /api/polishes/{id}/dupes`. */
  maxLimit: 20,
  /** Max shade ids per `POST /api/polishes/dupes` request. */
  batchMaxShadeIds: 100,
} as const;

/**
 * Built-in finish families used for compatibility when no catalog is available. Finishes in the
 * same family read alike on the nail; finishes in different families do not. Keys are built-in
 * canonical finish names (`CANONICAL_FINISHES`). Migration `20261018175839000_finish-type-family`
 * seeds the same values into `finish_type.family` (a test keeps them equal). `other`, and a
 * finish with no family, can only ever be `same` (identical name), `compatible` (shared finish)
 * or `unknown`.
 */
export const DUPE_FINISH_FAMILIES: Readonly<Record<string, FinishFamily>> = {
  // Opaque or translucent solid color.
  creme: "solid",
  crelly: "solid",
  jelly: "solid",
  sheer: "solid",
  // Fine reflective particles / foil, including color-shifting shimmers.
  shimmer: "shimmer",
  metallic: "shimmer",
  magnetic: "shimmer",
  duochrome: "shimmer",
  multichrome: "shimmer",
  // Linear/scattered rainbow effect.
  holographic: "holo",
  // Visible particles.
  glitter: "glitter",
  flake: "glitter",
  topper: "glitter",
  // Flat texture.
  matte: "matte",
  // Special effects.
  thermal: "thermal",
  glow: "glow",
};

/** Small alias map so legacy spellings in older rows still find their family. */
const FINISH_ALIASES: Readonly<Record<string, string>> = {
  cream: "creme",
  holo: "holographic",
  flakie: "flake",
  flakies: "flake",
};

/**
 * Finish name (lowercase) → family. A key mapped to `null` is a finish known to have no family;
 * a missing key falls back to nothing (no family). Build it from the finish catalog with
 * `buildFinishFamilyMap`; `DUPE_FINISH_FAMILIES` is the built-in default.
 */
export type FinishFamilyMap = Readonly<Record<string, FinishFamily | null>>;

/** The `finish_type` fields `buildFinishFamilyMap` reads (a `FinishType` or a DB row). */
export interface FinishFamilySource {
  name: string;
  family?: string | null;
}

function hasOwn(map: FinishFamilyMap, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(map, key);
}

function lookupFamily(map: FinishFamilyMap, finish: string): FinishFamily | undefined {
  return hasOwn(map, finish) ? map[finish] ?? undefined : undefined;
}

/**
 * Finish → family map from the finish catalog (`finish_type.family`), layered over the built-in
 * `DUPE_FINISH_FAMILIES`: a catalog row with a `family` key wins for its name (`null` or an
 * unknown value means "no family", even for a built-in name). Names the catalog does not list,
 * and rows without a `family` key at all (older payloads), keep their built-in family. With no
 * catalog (`undefined`, `null` or empty) it returns the built-in map.
 */
export function buildFinishFamilyMap(
  finishTypes: readonly FinishFamilySource[] | null | undefined
): FinishFamilyMap {
  if (!finishTypes || finishTypes.length === 0) return DUPE_FINISH_FAMILIES;
  const map: Record<string, FinishFamily | null> = { ...DUPE_FINISH_FAMILIES };
  for (const type of finishTypes) {
    if (typeof type?.name !== "string") continue;
    const name = type.name.trim().toLowerCase();
    if (!name || type.family === undefined) continue;
    map[name] = isFinishFamily(type.family) ? type.family : null;
  }
  return Object.freeze(map);
}

/** Options for the finish-aware dupe helpers. */
export interface DupeFinishOptions {
  /** Finish → family map (`buildFinishFamilyMap`); defaults to `DUPE_FINISH_FAMILIES`. */
  finishFamilies?: FinishFamilyMap;
}

const FINISH_COMPATIBILITY_RANK: Record<FinishCompatibility, number> = {
  same: 0,
  compatible: 1,
  unknown: 2,
  different: 3,
};

const GRADE_RANK: Record<MatchConfidence, number> = { high: 0, medium: 1, low: 2 };

/** A legacy alias spelling resolves to its finish unless the family map knows the spelling itself. */
function resolveFinishName(lower: string, families: FinishFamilyMap): string {
  if (hasOwn(families, lower)) return lower;
  return Object.prototype.hasOwnProperty.call(FINISH_ALIASES, lower) ? FINISH_ALIASES[lower] : lower;
}

function normalizeFinishList(finishes: readonly string[], families: FinishFamilyMap): string[] {
  const out: string[] = [];
  for (const raw of finishes) {
    const lower = raw.trim().toLowerCase();
    if (!lower) continue;
    const finish = resolveFinishName(lower, families);
    // `other` carries no information about how the shade looks.
    if (finish === "other" || out.includes(finish)) continue;
    out.push(finish);
  }
  return out;
}

/**
 * Family of a finish name, or undefined for `other` and finishes without a family. Pass the
 * catalog map (`buildFinishFamilyMap`) to honor admin-set families; defaults to the built-ins.
 */
export function finishFamily(
  finish: string,
  families: FinishFamilyMap = DUPE_FINISH_FAMILIES
): FinishFamily | undefined {
  const lower = finish.trim().toLowerCase();
  return lookupFamily(families, resolveFinishName(lower, families));
}

/**
 * Compare two finish lists (primary first). See `FinishCompatibility` for the buckets. Pass the
 * catalog map (`buildFinishFamilyMap`) to honor admin-set families; defaults to the built-ins.
 */
export function finishCompatibility(
  targetFinishes: readonly string[],
  candidateFinishes: readonly string[],
  families: FinishFamilyMap = DUPE_FINISH_FAMILIES
): FinishCompatibility {
  const a = normalizeFinishList(targetFinishes, families);
  const b = normalizeFinishList(candidateFinishes, families);
  if (a.length === 0 || b.length === 0) return "unknown";
  if (a[0] === b[0]) return "same";

  const familyA = lookupFamily(families, a[0]);
  const familyB = lookupFamily(families, b[0]);
  if (familyA && familyA === familyB) return "compatible";
  if (a.some((finish) => b.includes(finish))) return "compatible";
  if (familyA && familyB) return "different";
  return "unknown";
}

/** One grade step down: HIGH → MEDIUM → LOW. */
function downgrade(grade: MatchConfidence): MatchConfidence {
  return grade === "high" ? "medium" : "low";
}

/**
 * Grade a pair from its OKLAB distance and finish compatibility. `grade` is null when the
 * pair is not a dupe (final grade LOW).
 */
export function gradeDupe(
  distance: number,
  compatibility: FinishCompatibility
): { colorGrade: MatchConfidence; grade: DupeGrade | null } {
  const colorGrade = confidenceForDistance(distance);
  const finalGrade = compatibility === "different" ? downgrade(colorGrade) : colorGrade;
  return { colorGrade, grade: finalGrade === "low" ? null : finalGrade };
}

/** Sort comparator for dupes: grade, finish compatibility, distance, brand, name. */
export function compareDupes(a: PolishDupe, b: PolishDupe): number {
  return (
    GRADE_RANK[a.grade] - GRADE_RANK[b.grade] ||
    FINISH_COMPATIBILITY_RANK[a.finishCompatibility] - FINISH_COMPATIBILITY_RANK[b.finishCompatibility] ||
    a.distance - b.distance ||
    a.brand.localeCompare(b.brand) ||
    a.name.localeCompare(b.name) ||
    a.shadeId.localeCompare(b.shadeId)
  );
}

/**
 * The fields the dupe finder needs from a shade. A `Polish` row satisfies it, and so does a raw
 * database row (whose missing hexes are `null`).
 */
export interface DupeShade {
  shadeId: string | number;
  brand?: string | null;
  name?: string | null;
  vendorHex?: string | null;
  detectedHex?: string | null;
  nameHex?: string | null;
  hexAgreement?: number | null;
  finish?: string | null;
  finishes?: readonly string[] | null;
  /** `shade.product_category`; missing = `color`. */
  productCategory?: string | null;
}

/** A shade with its display hex resolved and converted to OKLAB once. */
export interface PreparedDupeShade {
  shadeId: string;
  brand: string;
  name: string;
  productCategory: ProductCategory;
  finishes: string[];
  displayHex: string;
  displayHexSource: DisplayHexSource;
  lab: OKLab;
}

/** Resolve a shade's display hex/source and finishes; null when it has no usable hex. */
export function prepareDupeShade(shade: DupeShade): PreparedDupeShade | null {
  const resolution = resolveDisplayHexDetailed({
    vendorHex: shade.vendorHex ?? undefined,
    detectedHex: shade.detectedHex ?? undefined,
    nameHex: shade.nameHex ?? undefined,
    hexAgreement: shade.hexAgreement,
  });
  const displayHex = normalizeHexColor(resolution.hex);
  if (!displayHex) return null;
  return {
    shadeId: String(shade.shadeId),
    brand: shade.brand ?? "",
    name: shade.name ?? "",
    productCategory: resolveProductCategory(shade.productCategory),
    finishes: resolvePolishFinishes(shade),
    displayHex,
    displayHexSource: resolution.source,
    lab: hexToOklab(displayHex),
  };
}

/** Prepare a candidate pool once (O(N)); shades without a usable hex are dropped. */
export function prepareDupeCandidates(shades: readonly DupeShade[]): PreparedDupeShade[] {
  const out: PreparedDupeShade[] = [];
  for (const shade of shades) {
    const prepared = prepareDupeShade(shade);
    if (prepared) out.push(prepared);
  }
  return out;
}

export interface FindDupesResult {
  /** All HIGH/MEDIUM dupes, best first (not limited). */
  dupes: PolishDupe[];
  /** Candidates compared (the pool minus the target itself, other product categories and guessed colors). */
  candidateCount: number;
}

/**
 * All dupes of `target` among `candidates`, best first. The target's own shade id is always
 * excluded. A color guessed from the shade's name, on either side, is never compared. O(N) per target. Pure — callers are responsible for passing only owned shades.
 * `options.finishFamilies` is the catalog family map (`buildFinishFamilyMap`); without it the
 * built-in `DUPE_FINISH_FAMILIES` are used.
 */
export function findDupes(
  target: PreparedDupeShade,
  candidates: readonly PreparedDupeShade[],
  options: DupeFinishOptions = {}
): FindDupesResult {
  const families = options.finishFamilies ?? DUPE_FINISH_FAMILIES;
  const dupes: PolishDupe[] = [];
  let candidateCount = 0;
  if (target.displayHexSource === "name") return { dupes, candidateCount };
  for (const candidate of candidates) {
    if (candidate.shadeId === target.shadeId || candidate.displayHexSource === "name") continue;
    if (!areDupeComparableCategories(target.productCategory, candidate.productCategory)) continue;
    candidateCount += 1;
    const distance = oklabDistance(target.lab, candidate.lab);
    const compatibility = finishCompatibility(target.finishes, candidate.finishes, families);
    const { colorGrade, grade } = gradeDupe(distance, compatibility);
    if (!grade) continue;
    dupes.push({
      shadeId: candidate.shadeId,
      brand: candidate.brand,
      name: candidate.name,
      finishes: candidate.finishes,
      displayHex: candidate.displayHex,
      displayHexSource: candidate.displayHexSource,
      distance: Math.round(distance * 10_000) / 10_000,
      colorGrade,
      grade,
      finishCompatibility: compatibility,
    });
  }
  dupes.sort(compareDupes);
  return { dupes, candidateCount };
}

/** Summarize a dupe list into a compact list-row hint. */
export function summarizeDupes(shadeId: string, dupes: readonly PolishDupe[]): PolishDupeHint {
  return {
    shadeId,
    best: dupes[0] ?? null,
    dupeCount: dupes.length,
    highCount: dupes.filter((dupe) => dupe.grade === "high").length,
  };
}
