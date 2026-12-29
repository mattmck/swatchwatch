/**
 * The dupe check of a polish that does not exist yet, made on the device from what the add form holds (#266,
 * #1088). The API checks the ones that do.
 */
import { shadeNameKey } from "../matching/shade-name-key";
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
 * The owned polish with this brand and shade name, or null. The name is compared by its key, as the server does
 * (`shade.name_key`), which takes "Do You Lilac It" for the "Do You Lilac It?" they own (#1041). The rest of the
 * server's rule (`packages/functions/src/lib/manual-add.ts`) is not here: a brand's other names, whether the picked
 * finishes fit, and that two matches count as none. So the form can offer another bottle of a polish that saving
 * does not add to.
 */
export function findOwnedSameShade<P extends Pick<Polish, "status" | "brand" | "name">>(
  shade: { brand: string; name: string },
  owned: readonly P[]
): P | null {
  const brand = typedName(shade.brand);
  const name = shadeNameKey(shade.name);
  if (!brand || !name) return null;
  return owned.find((polish) => isOwnedPolish(polish) && typedName(polish.brand) === brand && shadeNameKey(polish.name) === name) ?? null;
}

/**
 * Dupes for a shade that does not exist yet, computed client-side from the entered hex and
 * finishes against the caller's owned shades (`GET /api/polishes?status=owned`) with the same
 * shared rule as the API (`prepareDupeShade` / `findDupes`). `options.finishTypes` are the reference
 * finish types: their `family` grades admin-created finishes the way the API
 * does (#320); without them the built-in families apply. Returns null when the user already
 * owns a shade with the same brand and name (saving it is a quantity increase, not a dupe) or
 * when the entered hex is unusable.
 */
export function dupesForNewShade(
  shade: { brand: string; name: string; hex: string; finishes: readonly string[] },
  owned: readonly Polish[],
  options: { limit?: number; finishTypes?: readonly FinishFamilySource[] | null } = {}
): PolishDupesResponse | null {
  const limit = options.limit ?? DUPE_LIMITS.defaultLimit;
  const ownedPool = owned.filter(isOwnedPolish);
  if (findOwnedSameShade(shade, ownedPool)) return null;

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
