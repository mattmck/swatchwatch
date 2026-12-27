/**
 * Mobile glue for Looks (web: `lib/looks-saved.ts`). The
 * recommender and the catalog requests (`lookFillQueries`) are in `swatchwatch-shared`; this file
 * builds the saved-look snapshots and what the screen hands to the mani sheet.
 */
import {
  MAX_SAVED_LOOKS,
  SKIN_DEPTHS,
  SKIN_UNDERTONES,
  applyStepSwap,
  maniRoleForStep,
  savedLookKey,
  skinToneFrom,
  type Look,
  type LookStep,
  type Polish,
  type PolishStatus,
  type ShoppingItem,
  type SavedLook,
  type SavedLookStep,
  type SkinDepth,
  type SkinTone,
  type SkinUndertone,
  type Vibe,
} from "swatchwatch-shared";
import { formatBuyPriceLine } from "./buy-price";
import { addEntry, entryFromPolish, type ManiEntry } from "./mani";

/**
 * `api-cache` key for the remembered skin tone (scope = user id; same rule as the web's
 * `lib/looks-skin-tone.ts`). The screen rewrites it on every open, so it only lapses after
 * `MAX_AGE_MS` of not opening Looks, and it is wiped on sign-out with the rest of the cache.
 */
export const SKIN_TONE_CACHE_KEY = "looks-skin-tone";

/** Validate a cached value; anything unusable is "no skin tone". */
export function parseCachedSkinTone(value: unknown): SkinTone | null {
  if (typeof value !== "object" || value === null) return null;
  const { undertone, depth } = value as Record<string, unknown>;
  return skinToneFrom(
    (SKIN_UNDERTONES as readonly unknown[]).includes(undertone) ? (undertone as SkinUndertone) : null,
    (SKIN_DEPTHS as readonly unknown[]).includes(depth) ? (depth as SkinDepth) : null,
  );
}

/** The snapshot `POST /api/looks` stores (web: `toSavedLook`); `id` is the look key. */
export function toSavedLook(look: Look, vibe: Vibe, now: Date): SavedLook {
  const steps: SavedLookStep[] = look.steps.map((step) => ({
    role: step.role,
    label: step.label,
    hex: step.hex,
    source: step.source,
    ...(step.polish ? { shadeId: step.polish.id, brand: step.polish.brand, name: step.polish.name } : {}),
  }));
  return {
    id: savedLookKey(look.templateId, steps),
    templateId: look.templateId,
    name: look.name,
    savedAt: now.toISOString(),
    vibe,
    steps,
  };
}

/** What to ask before deleting a saved look, whose share link goes with it. `sharedKeys` null = could not be loaded. */
export function deleteLookQuestion(look: Pick<SavedLook, "id" | "name">, sharedKeys: ReadonlySet<string> | null): string {
  const link = sharedKeys === null ? " If it has a share link, that link will stop working." : sharedKeys.has(look.id) ? " Its share link will stop working." : "";
  return `${look.name} is removed here and on the web.${link}`;
}

/** Newest first, deduped by id, capped at `MAX_SAVED_LOOKS`. */
export function addSavedLook(list: readonly SavedLook[], look: SavedLook): SavedLook[] {
  return [look, ...list.filter((l) => l.id !== look.id)].slice(0, MAX_SAVED_LOOKS);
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

/** Each polish once per role: two accents can end up the same, and the API takes a pair only once. */
const uniqueEntries = (entries: readonly ManiEntry[]) => entries.reduce<ManiEntry[]>((list, entry) => addEntry(list, entry), []);

/** Owned steps of a look as mani-sheet entries ("Wear this"); steps still to add are skipped. */
export function maniEntriesFromLook(look: Pick<Look, "steps">): ManiEntry[] {
  return uniqueEntries(
    look.steps.flatMap((step) => (step.source === "owned" && step.polish ? [entryFromPolish(step.polish, maniRoleForStep(step.role))] : [])),
  );
}

/** Owned steps of a saved look (shade ids, no polish rows) as mani-sheet entries. */
export function maniEntriesFromSavedLook(look: Pick<SavedLook, "steps">): ManiEntry[] {
  return uniqueEntries(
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

/**
 * The recommended looks with this recommendation's swaps on; the recommended polish stays the first
 * alternative. A swap whose polish is no longer among `owned` (by shade id) changes nothing.
 */
export function applySwaps(looks: readonly Look[], overrides: SwapOverrides, key: string, owned: ReadonlyMap<string, Polish>): Look[] {
  const swaps = overrides.key === key ? overrides.swaps : [];
  return looks.map((look) =>
    swaps.reduce((current, { templateId, stepIndex, polish: chosen }) => {
      const polish = owned.get(chosen.id);
      const recommended = look.steps[stepIndex];
      // Its own polish again takes the swap off.
      if (templateId !== look.templateId || !recommended || !polish || recommended.polish?.id === polish.id) return current;
      return applyStepSwap(current, stepIndex, polish);
    }, look),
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
