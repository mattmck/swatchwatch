/** The polishes of a mani as they are picked in a form, checked and sent (#269, #1088). Pure. */
import { manicureRoleForCategory } from "../constants/product-categories";
import {
  MAX_MANICURE_NOTES_LENGTH,
  MAX_MANICURE_POLISHES,
  type ManicureCreateRequest,
  type ManicurePolish,
  type ManicurePolishRole,
} from "../types/manicure";
import type { ExtraColor } from "../color/extra-colors";
import { resolveDisplayHex, resolvePolishFinishes, type Polish } from "../types/polish";
import { isPastDay } from "./days";

/** Display labels for manicure polish roles (issue #269). */
export const MANICURE_ROLE_LABELS: Record<ManicurePolishRole, string> = {
  base: "Base",
  color: "Color",
  accent: "Accent",
  topper: "Topper",
  other: "Other",
};

/** One polish picked for a mani. */
export interface ManiEntry {
  shadeId: string;
  role: ManicurePolishRole;
  brand: string;
  name: string;
  hex?: string;
  /** The other color of a labeled thermal, to draw it (#1070). */
  extraColors?: ExtraColor[];
}

/**
 * Role a polish gets when first picked, from its product category (#349, `manicureRoleForCategory`): base
 * coats and treatments as `base`, toppers and top coats as `topper`, accessories as `other`. A color polish
 * with a `topper` finish is a `topper` too (catalogs not yet re-classified); every other color polish is `color`.
 */
export function defaultRoleFor(polish: Pick<Polish, "finish" | "finishes" | "productCategory">): ManicurePolishRole {
  const byCategory = manicureRoleForCategory(polish.productCategory) ?? "other";
  if (byCategory !== "color") return byCategory;
  return resolvePolishFinishes(polish).some((finish) => finish.toLowerCase() === "topper") ? "topper" : "color";
}

/** Display hex of a manicure polish (vendor > detected > name, like `resolveDisplayHex`). */
export function manicurePolishHex(polish: Pick<ManicurePolish, "vendorHex" | "detectedHex" | "nameHex">): string | undefined {
  return polish.vendorHex || polish.detectedHex || polish.nameHex || undefined;
}

const withExtra = ({ extraColors }: Pick<Polish, "extraColors">) => (extraColors ? { extraColors } : {});

export function entryFromPolish(polish: Polish, role: ManicurePolishRole = defaultRoleFor(polish)): ManiEntry {
  return { shadeId: polish.id, role, brand: polish.brand, name: polish.name, hex: resolveDisplayHex(polish), ...withExtra(polish) };
}

export function entryFromManicurePolish(polish: ManicurePolish): ManiEntry {
  return { shadeId: polish.shadeId, role: polish.role, brand: polish.brand, name: polish.name, hex: manicurePolishHex(polish), ...withExtra(polish) };
}

/** Each polish once per role: two accents of a look can end up the same, and the API takes a pair only once. */
export function oncePerRole<E extends { shadeId: string | number; role: ManicurePolishRole }>(entries: readonly E[]): E[] {
  const seen = new Set<string>();
  return entries.filter(({ shadeId, role }) => {
    const key = `${shadeId}:${role}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** What a mani form holds, its photo aside. */
export interface ManiFormValues {
  wornOn: string;
  entries: readonly ManiEntry[];
  notes: string;
}

/** What the API would refuse, the first thing first. Each form says it in its own words. */
export type ManiFormProblem =
  | { kind: "no-date" }
  | { kind: "future" }
  | { kind: "no-polishes" }
  | { kind: "too-many" }
  | { kind: "twice"; entry: ManiEntry }
  | { kind: "long-notes" };

export function maniFormProblem(values: ManiFormValues, today: string): ManiFormProblem | null {
  if (!isPastDay(values.wornOn, values.wornOn)) return { kind: "no-date" };
  if (values.wornOn > today) return { kind: "future" };
  if (values.entries.length === 0) return { kind: "no-polishes" };
  if (values.entries.length > MAX_MANICURE_POLISHES) return { kind: "too-many" };
  const once = new Set(oncePerRole(values.entries));
  const twice = values.entries.find((entry) => !once.has(entry));
  if (twice) return { kind: "twice", entry: twice };
  return values.notes.trim().length > MAX_MANICURE_NOTES_LENGTH ? { kind: "long-notes" } : null;
}

/** Request body for create (and update: the polish list is replaced, notes cleared when blank). */
export function buildManicureRequest(values: ManiFormValues): ManicureCreateRequest {
  return {
    wornOn: values.wornOn,
    notes: values.notes.trim() || null,
    polishes: values.entries.map(({ shadeId, role }) => ({ shadeId, role })),
  };
}

/** True when closing the form would lose something: it differs from what it started with. The photo is the app's to compare. */
export function isManiFormChanged(now: ManiFormValues, start: ManiFormValues): boolean {
  const picked = (values: ManiFormValues) => values.entries.map(({ shadeId, role }) => `${shadeId}:${role}`).join();
  return now.wornOn !== start.wornOn || now.notes.trim() !== start.notes.trim() || picked(now) !== picked(start);
}

/** An extra polish logged alongside the main one (e.g. a "Pick for me" pairing). */
export interface QuickLogCompanion {
  id: string;
  role: ManicurePolishRole;
}

/**
 * One-tap "Log today's mani" body for a polish, plus optional companions (pairings) in order.
 * Duplicate `shadeId:role` pairs are dropped, and the list is capped at `MAX_MANICURE_POLISHES`.
 */
export function quickLogRequest(
  polish: Pick<Polish, "id" | "finish" | "finishes" | "productCategory">,
  wornOn: string,
  companions: readonly QuickLogCompanion[] = []
): ManicureCreateRequest {
  const all = [{ id: polish.id, role: defaultRoleFor(polish) }, ...companions].map(({ id, role }) => ({ shadeId: id, role }));
  return { wornOn, polishes: oncePerRole(all).slice(0, MAX_MANICURE_POLISHES) };
}
