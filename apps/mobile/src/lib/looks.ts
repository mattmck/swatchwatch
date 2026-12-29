/**
 * Mobile glue for Looks. The recommender, the catalog requests (`lookFillQueries`), saved looks and swaps are
 * in `swatchwatch-shared`; this file has what the screen hands to the mani sheet, and what it knows meanwhile.
 */
import {
  maniRoleForStep,
  oncePerRole,
  withChosenSwaps,
  type Look,
  type LookStep,
  type Polish,
  type PolishStatus,
  type ShoppingItem,
  type SavedLook,
  type SavedLookStep,
} from "swatchwatch-shared";
import { formatBuyPriceLine } from "./buy-price";
import { entryFromPolish, type ManiEntry } from "./mani";

/** Shared with the web (`packages/shared/src/looks/saved-look.ts`). */
export { parseSkinTone as parseCachedSkinTone, toSavedLook } from "swatchwatch-shared";

/**
 * `api-cache` key for the remembered skin tone (scope = user id; same rule as the web's
 * `lib/looks-skin-tone.ts`). The screen rewrites it on every open, so it only lapses after
 * `MAX_AGE_MS` of not opening Looks, and it is wiped on sign-out with the rest of the cache.
 */
export const SKIN_TONE_CACHE_KEY = "looks-skin-tone";

/** What to ask before deleting a saved look, whose share link goes with it. `sharedKeys` null = could not be loaded. */
export function deleteLookQuestion(look: Pick<SavedLook, "id" | "name">, sharedKeys: ReadonlySet<string> | null): string {
  const link = sharedKeys === null ? " If it has a share link, that link will stop working." : sharedKeys.has(look.id) ? " Its share link will stop working." : "";
  return `${look.name} is removed here and on the web.${link}`;
}

/** What polishes were moved to since their rows were fetched, by shade id; null = off every list. */
export type MovedStatuses = Readonly<Record<string, PolishStatus | null>>;

export function statusNow(polish: Pick<Polish, "id" | "status">, moved: MovedStatuses): PolishStatus | null {
  return polish.id in moved ? moved[polish.id] : (polish.status ?? null);
}

/**
 * The steps by what is owned now: a look keeps on screen (or in the account) while bottles are added
 * and used up. `ownedIds` null = not known yet, then the look's own word stands.
 */
export function stepsOwnedNow<S extends LookStep | SavedLookStep>(steps: readonly S[], ownedIds: ReadonlySet<string> | null, moved: MovedStatuses): S[] {
  return steps.map((step) => {
    const id = "polish" in step ? step.polish?.id : "shadeId" in step ? step.shadeId : undefined;
    if (!id || (!(id in moved) && !ownedIds)) return step;
    const owned = id in moved ? moved[id] === "owned" : Boolean(ownedIds?.has(id));
    return owned === (step.source === "owned") ? step : { ...step, source: owned ? "owned" : "catalog" };
  });
}

/** Owned steps of a look as mani-sheet entries ("Wear this"); steps still to add are skipped. */
export function maniEntriesFromLook(look: Pick<Look, "steps">): ManiEntry[] {
  return oncePerRole(
    look.steps.flatMap((step) => (step.source === "owned" && step.polish ? [entryFromPolish(step.polish, maniRoleForStep(step.role))] : [])),
  );
}

/** Owned steps of a saved look (shade ids, no polish rows) as mani-sheet entries. */
export function maniEntriesFromSavedLook(look: Pick<SavedLook, "steps">): ManiEntry[] {
  return oncePerRole(
    look.steps.flatMap((step) =>
      step.source === "owned" && step.shadeId
        ? [{ shadeId: step.shadeId, role: maniRoleForStep(step.role), brand: step.brand ?? "", name: step.name ?? step.label, hex: step.hex }]
        : [],
    ),
  );
}

/** Next Shuffle seed: always a different positive integer than the current one. */
export function nextSeed(current: number, random: () => number = Math.random): number {
  const next = 1 + Math.floor(random() * 1_000_000);
  return next === current ? next + 1 : next;
}

/**
 * The polishes the user chose for steps, valid only for the recommendation they were chosen in (`key`:
 * vibe, seed, toppers; a Shuffle or vibe change drops them). They say what was chosen, not the finished
 * look, so they are put on again when catalog rows arrive (web: `lib/looks-swaps.ts`).
 */
export interface SwapOverrides {
  key: string;
  swaps: readonly { templateId: string; stepIndex: number; polish: Polish }[];
}

export const NO_SWAPS: SwapOverrides = { key: "", swaps: [] };

/** Choose `polish` for the step at `stepIndex` (a look can have two accents). */
export function withSwap(overrides: SwapOverrides, key: string, templateId: string, stepIndex: number, polish: Polish): SwapOverrides {
  const others = overrides.key === key ? overrides.swaps.filter((s) => s.templateId !== templateId || s.stepIndex !== stepIndex) : [];
  return { key, swaps: [...others, { templateId, stepIndex, polish }] };
}

/** The recommended looks with this recommendation's swaps on (`withChosenSwaps`, shared with the web). */
export function applySwaps(looks: readonly Look[], overrides: SwapOverrides, key: string, owned: ReadonlyMap<string, Polish>): Look[] {
  const swaps = overrides.key === key ? overrides.swaps : [];
  return withChosenSwaps(
    looks,
    swaps.map(({ templateId, stepIndex, polish }) => ({ templateId, polishId: polish.id, stepIn: () => stepIndex })),
    owned,
  );
}

/** Price line for a shopping item ("$14.00 · as of Oct 21, 2026"); null without a safe link and a price. */
export function shoppingItemPriceLine(item: Pick<ShoppingItem, "price" | "priceSeenAt">, locale?: string): string | null {
  if (!item.price) return null;
  return formatBuyPriceLine({ buyPrice: item.price.amount, buyCurrency: item.price.currency, buyPriceSeenAt: item.priceSeenAt ?? undefined }, locale);
}

/** What is known about the catalog requests (`lookFillQueries`) by key: their rows, or that they failed. */
export type CatalogFills = Readonly<Record<string, Polish[] | "failed">>;

export interface FillState {
  /** The rows of these requests, each polish once. */
  rows: Polish[];
  /** Some are still on their way. */
  loading: boolean;
  /** Some failed: a missing shade is then unknown, not "none". */
  failed: boolean;
}

export function fillState(queries: readonly { key: string }[], fills: CatalogFills): FillState {
  const rows = new Map<string, Polish>();
  let loading = false;
  let failed = false;
  for (const { key } of queries) {
    const fill = fills[key];
    if (fill === undefined) loading = true;
    else if (fill === "failed") failed = true;
    else for (const row of fill) rows.set(row.id, row);
  }
  return { rows: [...rows.values()], loading, failed };
}

/** Drops the failed ones, so that they are asked for again. */
export function withoutFailedFills(fills: CatalogFills): CatalogFills {
  return Object.fromEntries(Object.entries(fills).filter(([, fill]) => fill !== "failed"));
}
