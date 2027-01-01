/**
 * The dupe check of a polish that does not exist yet, made on the device from what the add form holds (#266,
 * #1088). The API checks the ones that do.
 */
import { isOwnedPolish } from "../inventory/status";
import type { PolishDupesResponse } from "../types/dupes";
import type { Polish } from "../types/polish";
import {
  buildFinishFamilyMap,
  DUPE_LIMITS,
  findDupes,
  prepareDupeCandidates,
  prepareDupeShade,
  type DupeShade,
  type FinishFamilySource,
} from "./dupes";

/** A name as typed, without its case and extra spaces: for telling a repeat of the same add from another one. */
export function typedName(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * The query of `GET /api/polishes-held` for what the add form holds. Only the API can say which polish an add by name
 * takes (`findHeldShadeByName`): it reads the brand's other spellings and the rows that are not owned (#1127).
 */
export function heldPolishQuery(add: { brand?: string; name?: string; finish?: string; finishes?: readonly string[] }): string {
  const fields = { brand: add.brand?.trim(), name: add.name?.trim(), finishes: add.finishes?.join(","), finish: add.finish };
  return Object.entries(fields)
    .flatMap(([key, value]) => (value ? [`${key}=${encodeURIComponent(value)}`] : []))
    .join("&");
}

/**
 * Dupes for a shade that does not exist yet, computed client-side from the entered hex and
 * finishes against the caller's owned shades (`GET /api/polishes?status=owned`) with the same
 * shared rule as the API (`prepareDupeShade` / `findDupes`). `options.finishTypes` are the reference
 * finish types: their `family` grades admin-created finishes the way the API
 * does (#320); without them the built-in families apply. `options.held` is the polish the API says this add would
 * take (`GET /api/polishes-held`). Returns null when that one is owned (saving is another bottle, not a dupe) or
 * when the entered hex is unusable.
 */
export function dupesForNewShade(
  shade: { brand: string; name: string; hex: string; finishes: readonly string[] },
  owned: readonly Polish[],
  options: { limit?: number; finishTypes?: readonly FinishFamilySource[] | null; held?: Pick<Polish, "status"> | null } = {}
): PolishDupesResponse | null {
  const limit = options.limit ?? DUPE_LIMITS.defaultLimit;
  if (options.held && isOwnedPolish(options.held)) return null;
  const ownedPool = owned.filter(isOwnedPolish);

  const target = prepareDupeShade({
    shadeId: "new",
    brand: shade.brand,
    name: shade.name,
    vendorHex: shade.hex,
    finishes: [...shade.finishes],
  });
  if (!target) return null;

  const candidates = prepareDupeCandidates(
    ownedPool.map(
      (polish): DupeShade => ({
        shadeId: polish.id,
        brand: polish.brand,
        name: polish.name,
        vendorHex: polish.vendorHex,
        detectedHex: polish.detectedHex,
        nameHex: polish.nameHex,
        hexAgreement: polish.hexAgreement,
        finish: polish.finish,
        finishes: polish.finishes,
        // A new shade is a color polish: owned toppers and coats are never its dupes (#349).
        productCategory: polish.productCategory,
        extraColors: polish.extraColors,
      })
    )
  );
  const { dupes, candidateCount } = findDupes(target, candidates, {
    finishFamilies: buildFinishFamilyMap(options.finishTypes),
  });
  return {
    target: {
      shadeId: target.shadeId,
      displayHex: target.displayHex,
      displayHexSource: target.displayHexSource,
      finishes: target.finishes,
    },
    dupes: dupes.slice(0, Math.max(1, limit)),
    dupeCount: dupes.length,
    highCount: dupes.filter((dupe) => dupe.grade === "high").length,
    candidateCount,
  };
}
