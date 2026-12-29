import { safeOutboundUrl } from "../constants/outbound-links";
import { formatListAmount, listPriceOf, sumListPrices, type ListPriceSubtotal } from "../money/price-totals";
import { resolvePolishFinishes } from "../types/polish";
import type { LookStepRole } from "../types/looks";
import { wantedShade } from "./color-words";
import { stepsByPlacement } from "./describe";
import { LOOK_MOOD_LABELS, LOOK_OCCASION_LABELS, type Look, type LookStep, type Vibe } from "./recommend";

/**
 * Pure helpers behind the Looks cards' extras: the "Add missing items" shopping list, the detail
 * drawer (application order, finish notes), the share text and the skin-tone backdrop. No network,
 * no storage; the page wires them to the UI.
 */

// ── What is possible now ─────────────────────────────────────

export interface LookReadiness {
  /**
   * `ready`: the user owns every color (a topper is an extra), so wearing it is the next step. `partly`:
   * only the base color and maybe more, enough to start from. `no`: without the base there is no look yet.
   */
  wear: "ready" | "partly" | "no";
  /** One line on what is missing; null when the user owns everything. */
  missing: string | null;
}

/** What the user can do with a look today, from the polishes they own. */
export function lookReadiness(look: { steps: readonly Pick<LookStep, "role" | "label" | "source">[] }): LookReadiness {
  const toAdd = look.steps.filter((step) => step.source !== "owned");
  const colors = look.steps.filter((step) => step.role !== "topper");
  const wear = colors.every((step) => step.source === "owned")
    ? colors.length > 0
      ? "ready"
      : "no"
    : colors.some((step) => step.role === "base" && step.source === "owned")
      ? "partly"
      : "no";
  if (toAdd.length === 0) return { wear, missing: null };
  if (toAdd.length === look.steps.length) return { wear, missing: "You'd need every polish for this one." };
  const names = toAdd.map((step) => step.label.toLowerCase());
  if (wear === "ready") return { wear, missing: `You own every color. Only the ${names.join(" and ")} is missing.` };
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return { wear, missing: `You own ${look.steps.length - toAdd.length} of ${look.steps.length}. Still to add: ${list}.` };
}

/**
 * The one main button of a look's card, what is possible now: wear it when its colors are all there, else see
 * what to add, or how to do it. `canWear`: the mani log is on, and there is something to log.
 */
export function lookMainAction(look: { wear: LookReadiness["wear"]; toAdd: number; canWear: boolean }): "wear" | "shop" | "details" {
  if (look.canWear && look.wear === "ready") return "wear";
  return look.toAdd > 0 ? "shop" : "details";
}

// ── Shopping list ────────────────────────────────────────────

export interface ShoppingItem {
  role: LookStepRole;
  label: string;
  /** The template color for this step (what to look for when there is no specific polish). */
  targetHex: string;
  /** What the look calls that color (`LookStep.targetName`). */
  targetName?: string;
  /** The color to show: the polish's display hex, or the target color. */
  hex: string;
  /** The catalog polish to buy, or null when only the target color is known. */
  polish: LookStep["polish"];
  shadeId: string | null;
  /** Validated "Buy from brand" link (http/https only), or null. */
  buyUrl: string | null;
  /** The brand's list price for that link (same product), or null when unknown. */
  price: { amount: number; currency: string } | null;
  /** When the price was last seen (ISO), or null. */
  priceSeenAt: string | null;
  /** A specific catalog shade exists, so it can be wishlisted. */
  canWishlist: boolean;
}

/** The steps of a look the user doesn't own yet. */
export function shoppingItemsForLook(look: Pick<Look, "steps">): ShoppingItem[] {
  return look.steps
    .filter((step) => step.source !== "owned")
    .map((step) => ({
      role: step.role,
      label: step.label,
      targetHex: step.targetHex,
      ...(step.targetName ? { targetName: step.targetName } : {}),
      hex: step.hex,
      polish: step.polish,
      shadeId: step.polish?.id ?? null,
      buyUrl: safeOutboundUrl(step.polish?.buyUrl),
      price: safeOutboundUrl(step.polish?.buyUrl) ? listPriceOf(step.polish) : null,
      priceSeenAt: step.polish?.buyPriceSeenAt ?? null,
      canWishlist: Boolean(step.polish),
    }));
}

/** API-shaped price fields of a shopping item, for `formatBuyPrice` / `BuyFromBrandLink`. */
export function shoppingItemPriceFields(item: Pick<ShoppingItem, "price" | "priceSeenAt">) {
  return item.price
    ? { buyPrice: item.price.amount, buyCurrency: item.price.currency, buyPriceSeenAt: item.priceSeenAt }
    : null;
}

export interface ShoppingSubtotals {
  /** One subtotal per currency, never summed across currencies. */
  subtotals: ListPriceSubtotal[];
  /** Items with no known price (no polish, no buy link, or no price/currency). */
  unpricedCount: number;
}

/** Per-currency subtotal of a shopping list's priced items. */
export function shoppingSubtotals(items: ReadonlyArray<Pick<ShoppingItem, "price" | "priceSeenAt">>): ShoppingSubtotals {
  const { byCurrency, unpricedCount } = sumListPrices(items.map(shoppingItemPriceFields));
  return { subtotals: byCurrency, unpricedCount };
}

/** "$28.00 · €12.00" style text for the subtotals, or null when nothing is priced. */
export function formatShoppingSubtotals(subtotals: readonly ListPriceSubtotal[]): string | null {
  if (subtotals.length === 0) return null;
  return subtotals.map((group) => formatListAmount(group.total, group.currency)).join(" · ");
}

function polishLabel(step: { polish: { brand: string; name: string } | null }): string | null {
  return step.polish ? `${step.polish.name} — ${step.polish.brand}` : null;
}

/** Copyable plain-text shopping list for a look's missing steps. */
export function shoppingListText(look: Pick<Look, "name" | "steps">): string {
  const lines = [`Shopping list for ${look.name}`];
  const items = shoppingItemsForLook(look);
  for (const item of items) {
    const price = item.price ? formatListAmount(item.price.amount, item.price.currency) : null;
    const what = item.polish
      ? `${item.polish.name} — ${item.polish.brand}${price ? `, ${price}` : ""}${item.buyUrl ? ` (${item.buyUrl})` : ""}`
      : `any ${wantedShade(item)}`;
    lines.push(`${item.label}: ${what}`);
  }
  const subtotal = formatShoppingSubtotals(shoppingSubtotals(items).subtotals);
  if (subtotal) lines.push(`Subtotal (brand list prices): ${subtotal}`);
  return lines.join("\n");
}

// ── Share ────────────────────────────────────────────────────

/** Short text for sharing a look: title + vibe, each step, then the link (omitted when `url` is empty, as on the Expo app, which has no web origin). */
export function lookShareText(look: Pick<Look, "name" | "steps">, vibe: Vibe, url?: string): string {
  const lines = [`${look.name} — ${LOOK_OCCASION_LABELS[vibe.occasion]} · ${LOOK_MOOD_LABELS[vibe.mood]}`];
  for (const step of look.steps) {
    if (step.polish) {
      lines.push(`${step.label}: ${step.polish.name} (${step.polish.brand})${step.source === "owned" ? "" : " — to add"}`);
    } else {
      lines.push(`${step.label}: any ${wantedShade(step)} — to add`);
    }
  }
  if (url) lines.push(url);
  return lines.join("\n");
}

// ── Detail drawer ────────────────────────────────────────────

export type ApplicationKind = "base-coat" | "base" | "accent" | "topper" | "top-coat";

/**
 * What the drawer helpers read from a step: a recommended look's `LookStep`, or a step rebuilt from
 * a shared look's public payload (`/l/`, `lib/look-share.ts`).
 */
export type DetailStep = Pick<LookStep, "role" | "label" | "targetHex" | "targetName"> & {
  polish: { brand: string; name: string; finish?: string | null; finishes?: readonly string[] | null } | null;
};

export interface ApplicationStep {
  kind: ApplicationKind;
  title: string;
  text: string;
}

function finishesOf(step: Pick<DetailStep, "polish">): string[] {
  return step.polish ? resolvePolishFinishes(step.polish).map((f) => f.toLowerCase()) : [];
}

function nameOf(step: DetailStep): string {
  return polishLabel(step) ?? `any ${wantedShade(step)}`;
}

/** Which finger takes a look's accent nails, in order. */
const ACCENT_FINGERS = ["ring", "middle", "index"];

/**
 * How to apply a look, in the order to do it: base coat, base color, accent nails, then what goes over the
 * dry base (a blend, tips), topper, top coat. Each step names its polish and the nails it goes on. Where a
 * step goes comes from its label (`stepPlacement`), so a saved look and a shared one read the same.
 */
export function applicationOrder(look: { steps: readonly DetailStep[] }): ApplicationStep[] {
  const { base, nail, tips, fade, cloud, topper } = stepsByPlacement(look.steps);
  const out: ApplicationStep[] = [{ kind: "base-coat", title: "Base coat", text: "One thin coat of clear base coat on every nail; let it dry." }];
  const fingers = nail.map((_, index) => ACCENT_FINGERS[Math.min(index, ACCENT_FINGERS.length - 1)]);
  const others = fingers.length === 0 ? "every nail" : `every nail but the ${fingers.join(" and ")} fingers`;
  for (const step of base) {
    out.push({ kind: "base", title: step.label, text: `Two thin coats of ${nameOf(step)} on ${others}; let each dry before the next.` });
  }
  for (const [index, step] of nail.entries()) {
    out.push({ kind: "accent", title: step.label, text: `Two thin coats of ${nameOf(step)} on the ${fingers[index]} finger of each hand.` });
  }
  // The rest goes over the base color, so not on the accent nails.
  const over = fingers.length === 0 ? "every nail" : "the nails in the base color";
  for (const step of fade) {
    out.push({
      kind: "accent",
      title: step.label,
      text: `Once the base is fully dry, paint a stripe of the base color and a stripe of ${nameOf(step)} side by side on a makeup sponge, and dab it on ${over} until the two blend. Two or three light layers.`,
    });
  }
  for (const step of cloud) {
    out.push({ kind: "accent", title: step.label, text: `With a clean bit of the sponge, dab a little ${nameOf(step)} over the blend, here and there.` });
  }
  for (const step of tips) {
    out.push({
      kind: "accent",
      title: step.label,
      text: `Once the base is fully dry, paint ${nameOf(step)} across the tips of ${over}. A guide sticker or a small brush keeps the edge even.`,
    });
  }
  for (const step of topper) {
    out.push({
      kind: "topper",
      title: step.label,
      text: `Once every color is dry, dab one thin layer of ${nameOf(step)} over all the nails, or only where you want it to show.`,
    });
  }
  const matte = look.steps.some((s) => finishesOf(s).includes("matte"));
  out.push({
    kind: "top-coat",
    title: "Top coat",
    text: matte
      ? "A matte top coat to seal it. A glossy one would undo the matte finish."
      : "A glossy top coat to seal it and smooth any texture.",
  });
  return out;
}

export interface FinishNote {
  finish: string;
  note: string;
}

const FINISH_NOTES: Record<string, string> = {
  matte: "Matte shows every bump, so smooth your nails first and finish with a matte top coat only.",
  holographic: "Holographic effects need bright light and a thin, even layer; a dark base underneath makes them pop.",
  glitter: "Glitter can feel gritty: use a smoothing top coat, and remove with the foil method.",
  flake: "Flakies float in the bottle: shake well, and press them on with a dabbing motion over a dry color.",
  topper: "Toppers are see-through: wear them over a dry color, one thin dab at a time.",
  metallic: "Metallics streak easily: apply thin coats and don't go back over a drying coat.",
  magnetic: "Magnetic polish needs its magnet held over each wet nail for a few seconds before it sets.",
  duochrome: "Duochromes shift color with light and look strongest over a dark base.",
  multichrome: "Multichromes shift through several colors and look strongest over a dark base.",
  chrome: "Chrome looks best over a smooth, fully dry base with a thin layer.",
  jelly: "Jellies are see-through and build up: add coats for depth, and expect nail lines to show.",
  sheer: "Sheer polish is buildable: two or three coats give a milky wash, one gives a hint.",
  thermal: "Thermal polish changes color with temperature; wear it a day before showing it off.",
  glow: "Glow polish needs a light charge to glow and looks strongest over white or a pale base.",
};

/** One practical note per distinct finish among the look's polishes (plain cremes get none). */
export function finishNotes(look: { steps: readonly DetailStep[] }): FinishNote[] {
  const seen = new Set<string>();
  const notes: FinishNote[] = [];
  for (const step of look.steps) {
    for (const finish of finishesOf(step)) {
      const note = Object.hasOwn(FINISH_NOTES, finish) ? FINISH_NOTES[finish] : null;
      if (!note || seen.has(finish)) continue;
      seen.add(finish);
      notes.push({ finish, note });
    }
  }
  return notes;
}
