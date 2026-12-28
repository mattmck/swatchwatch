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
import { dupeDistance } from "./dupe-distance";
import type { ExtraColor } from "./extra-colors";
import { hexToOklab, type OKLab } from "./oklab";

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
 * 2. `distance` = `dupeDistance` (./dupe-distance.ts, #1041): OKLAB distance as a person sees it,
 *    with tint counting twice (three times between pale neutrals) and lightness counting less
 *    between near-blacks. `colorGrade` (`dupeColorGrade`): HIGH ≤ 0.045, MEDIUM ≤ 0.07, else LOW.
 * 3. Finishes (`dupeFinishes`) are compared as sets, so the order a shop lists them in never
 *    matters. What counts is the effects they show (`visibleEffects`), by family. Families come
 *    from the `finish_type.family` catalog column when the caller passes it
 *    (`buildFinishFamilyMap`, #320), with the static `DUPE_FINISH_FAMILIES` as the fallback, the
 *    same way `CANONICAL_FINISHES` backs the finish catalog:
 *    - the same effects keep the color grade (`same` for the same finishes, else `compatible`);
 *    - other effects are never HIGH. With something in common, a finish or an effect
 *      (`compatible`: a holographic shimmer and a plain one), MEDIUM stays; with nothing in
 *      common (`different`: holo vs creme) the grade drops one step, HIGH → MEDIUM, MEDIUM → LOW;
 *    - `unknown` (either side lacks finish data) keeps the color grade — missing data should
 *      not hide a likely dupe.
 * 4. Product categories (#349, D-C): a color polish is only compared with color polishes and a
 *    topper only with toppers (`areDupeComparableCategories`); top coats, base coats, treatments
 *    and accessories are never dupes. A shade without a category counts as `color`; a color shade
 *    with the finish `topper` counts as a topper.
 * 5. Only final grades HIGH and MEDIUM are returned. They are ordered by grade, then finish
 *    compatibility (same < compatible < unknown < different), then distance, then brand/name,
 *    so a same-finish dupe ranks above an equally graded one with a different finish.
 * 6. HIGH is a dupe and may stop an add (`DUPE_STOP_GRADE`). MEDIUM is a similar color, to be said
 *    on the page ("Similar to 3 you own") and not asked about.
 *
 * ## Complexity
 *
 * `prepareDupeCandidates` converts every owned shade's hex to OKLAB once (O(N)); each target
 * is then a linear scan (O(N)), so a batch of K targets is O(K·N) with no extra queries.
 * Collections are at most a few thousand shades, so a capped batch (K ≤ 100) is well under
 * a million distance evaluations.
 */

/**
 * The loosest grade that interrupts an add with "You already own a close dupe" (#1041), for whatever
 * decides with `isStoppingDupe`: today the web app. `"medium"` would also ask about similar colors.
 * The Expo app does not read it yet and asks about any match: `confirmDupes` in
 * `apps/mobile/src/lib/add-guard.ts` and `withDupes` in `apps/mobile/src/lib/rapid-add.ts`.
 */
export const DUPE_STOP_GRADE: DupeGrade = "high";

/**
 * Limits on `dupeDistance`, from pairs of catalog colors judged by eye (#1041): up to the first, two
 * polishes pass for the same color; up to the second they are similar; past it a person sees
 * another color. Not the Photo Match thresholds: there a photo's own error is part of the distance.
 */
export const DUPE_CLOSE_MAX_DISTANCE = 0.045;
export const DUPE_SIMILAR_MAX_DISTANCE = 0.07;

export function dupeColorGrade(distance: number): MatchConfidence {
  if (distance <= DUPE_CLOSE_MAX_DISTANCE) return "high";
  return distance <= DUPE_SIMILAR_MAX_DISTANCE ? "medium" : "low";
}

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

/** Whether this owned shade is close enough to ask before adding another (`DUPE_STOP_GRADE`). */
export function isStoppingDupe(dupe: Pick<PolishDupe, "grade"> | null | undefined): boolean {
  return dupe != null && GRADE_RANK[dupe.grade] <= GRADE_RANK[DUPE_STOP_GRADE];
}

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

/**
 * Finishes of the shimmer family with a look of their own: one hex says little about a polish that
 * changes color, and a magnetic one has a pattern no shimmer has.
 */
const OWN_EFFECTS: Readonly<Record<string, string>> = {
  magnetic: "magnetic",
  duochrome: "color shift",
  multichrome: "color shift",
};

/** What a normalized finish list shows on the nail; null when no listed finish has a family. */
function visibleEffects(finishes: readonly string[], families: FinishFamilyMap): Set<string> | null {
  const known = finishes.flatMap((finish) => {
    const family = lookupFamily(families, finish);
    return family ? [family === "shimmer" ? (OWN_EFFECTS[finish] ?? family) : family] : [];
  });
  if (known.length === 0) return null;
  const effects = new Set<string>(known.filter((effect) => effect !== "solid"));
  // Nearly every holo, flake and magnetic polish shimmers too, and shops list it or not.
  if (effects.size > 1) effects.delete("shimmer");
  return effects;
}

/**
 * How the finishes of two shades relate for the dupe rule, whatever order they are listed in, and
 * whether they show the same effects. A creme, crelly, jelly or sheer base is no effect, and a
 * shimmer counts only on its own. (`finishCompatibility` goes by the first finish; Looks uses it.)
 */
export function dupeFinishes(
  targetFinishes: readonly string[],
  candidateFinishes: readonly string[],
  families: FinishFamilyMap = DUPE_FINISH_FAMILIES
): { compatibility: FinishCompatibility; sameEffects: boolean } {
  const a = normalizeFinishList(targetFinishes, families);
  const b = normalizeFinishList(candidateFinishes, families);
  if (a.length === 0 || b.length === 0) return { compatibility: "unknown", sameEffects: true };
  const sharesFinish = a.some((finish) => b.includes(finish));
  if (a.length === b.length && a.every((finish) => b.includes(finish))) {
    return { compatibility: "same", sameEffects: true };
  }
  const effectsA = visibleEffects(a, families);
  const effectsB = visibleEffects(b, families);
  // A finish without a family says nothing about the look, so only the name can be compared.
  if (!effectsA || !effectsB) return { compatibility: sharesFinish ? "compatible" : "unknown", sameEffects: true };
  if (effectsA.size === effectsB.size && [...effectsA].every((effect) => effectsB.has(effect))) {
    return { compatibility: "compatible", sameEffects: true };
  }
  const effectFamilies = (finishes: string[]) =>
    finishes.map((finish) => lookupFamily(families, finish)).filter((family) => family && family !== "solid");
  const sharesEffect = effectFamilies(a).some((family) => effectFamilies(b).includes(family));
  return { compatibility: sharesFinish || sharesEffect ? "compatible" : "different", sameEffects: false };
}

/** One grade step down: HIGH → MEDIUM → LOW. */
function downgrade(grade: MatchConfidence): MatchConfidence {
  return grade === "high" ? "medium" : "low";
}

/**
 * Grade a pair from its `dupeDistance`, finish compatibility and effects. `grade` is null when the
 * pair is neither a dupe nor similar (final grade LOW).
 */
export function gradeDupe(
  distance: number,
  compatibility: FinishCompatibility,
  sameEffects = true
): { colorGrade: MatchConfidence; grade: DupeGrade | null } {
  const colorGrade = dupeColorGrade(distance);
  const drops = compatibility === "different" || (!sameEffects && colorGrade === "high");
  const finalGrade = drops ? downgrade(colorGrade) : colorGrade;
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
  /** A thermal's other color: passed on to be drawn, never compared (#1070). */
  extraColors?: ExtraColor[] | null;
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
  extraColors?: ExtraColor[] | null;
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
    ...(shade.extraColors ? { extraColors: shade.extraColors } : {}),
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

/** The category to compare in: some shops list a topper as a polish with the finish "topper". */
function dupeCategory(shade: Pick<PreparedDupeShade, "productCategory" | "finishes">): ProductCategory {
  const topper = shade.finishes.some((finish) => finish.trim().toLowerCase() === "topper");
  return shade.productCategory === "color" && topper ? "topper" : shade.productCategory;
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
  const targetCategory = dupeCategory(target);
  const dupes: PolishDupe[] = [];
  let candidateCount = 0;
  if (target.displayHexSource === "name") return { dupes, candidateCount };
  for (const candidate of candidates) {
    if (candidate.shadeId === target.shadeId || candidate.displayHexSource === "name") continue;
    if (!areDupeComparableCategories(targetCategory, dupeCategory(candidate))) continue;
    candidateCount += 1;
    const distance = dupeDistance(target.lab, candidate.lab);
    const { compatibility, sameEffects } = dupeFinishes(target.finishes, candidate.finishes, families);
    const { colorGrade, grade } = gradeDupe(distance, compatibility, sameEffects);
    if (!grade) continue;
    dupes.push({
      shadeId: candidate.shadeId,
      brand: candidate.brand,
      name: candidate.name,
      finishes: candidate.finishes,
      displayHex: candidate.displayHex,
      displayHexSource: candidate.displayHexSource,
      ...(candidate.extraColors ? { extraColors: candidate.extraColors } : {}),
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
