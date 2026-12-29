/**
 * "The pile" (#1130, `docs/designs/bins-and-storage.md`): a few bottles the user pulled out, and looks from only those.
 * It lives in the address of Looks (`pile=12,48,51`) and nowhere else. What is a pile, which of its bottles
 * go together when no look does, and what is said about the ones left over is decided here for both apps.
 */
import { colorDistance } from "../color/oklab";
import { resolveProductCategory } from "../constants/product-categories";
import { isOwnedPolish } from "../inventory/status";
import type { Polish } from "../types/polish";
import { includedPolishId } from "./included-polish";
import { ACCENT_MIN_CONTRAST, canBeInLook, lookColorOf, type Look } from "./recommend";

/** One bottle goes with nothing, and more than a dozen is a collection. */
export const PILE_MIN = 2;
export const PILE_MAX = 12;

/** The `pile` parameter: polish ids in the order they were picked, each once; anything else in it is dropped. */
export function pileIds(value: string | null | undefined): string[] {
  return [...new Set((value ?? "").split(",").flatMap((part) => includedPolishId(part.trim()) ?? []))];
}

export const pileParam = (ids: readonly string[]): string => ids.join(",");

/** Why a pile cannot be started from this many ticked polishes; null when it can. */
export function pileProblem(count: number): string | null {
  if (count < PILE_MIN) return `Tick at least ${PILE_MIN} polishes for a pile`;
  if (count > PILE_MAX) return `A pile takes ${PILE_MAX} polishes at most`;
  return null;
}

export interface Pile {
  polishes: Polish[];
  /** The user's own, marked Destash: not worn, so in no look, but not somebody else's either. */
  destash: number;
  /** Ids in the address that are neither: on another list of the user's, on none, or no polish at all. */
  notOwned: number;
  /** Owned ones past `PILE_MAX`. */
  cut: number;
}

/** The polishes of a pile's address, from the user's collection by shade id, with what is marked Destash. */
export function pileOf(ids: readonly string[], collection: ReadonlyMap<string, Polish>): Pile {
  const found = ids.flatMap((id) => collection.get(id) ?? []);
  const owned = found.filter(isOwnedPolish);
  const destash = found.filter((polish) => polish.status === "destash").length;
  return {
    polishes: owned.slice(0, PILE_MAX),
    destash,
    notOwned: ids.length - owned.length - destash,
    cut: Math.max(0, owned.length - PILE_MAX),
  };
}

/** Said while a pile is ticked with a Destash polish in it. */
export const PILE_DESTASH_NOTE = "Polishes marked Destash are left out of a pile.";

/** What was left out of a pile's address, a sentence for each reason. */
export function pileDroppedText({ destash, notOwned, cut }: Pick<Pile, "destash" | "notOwned" | "cut">): string[] {
  return [
    ...(destash === 1 ? ["1 polish in this pile is marked Destash, so it was left out."] : []),
    ...(destash > 1 ? [`${destash} polishes in this pile are marked Destash, so they were left out.`] : []),
    ...(notOwned === 1 ? ["1 polish in this pile isn't one you own, so it was left out."] : []),
    ...(notOwned > 1 ? [`${notOwned} polishes in this pile aren't ones you own, so they were left out.`] : []),
    ...(cut > 0 ? [`A pile takes ${PILE_MAX} polishes at most, so the last ${cut === 1 ? "one was" : `${cut} were`} left out.`] : []),
  ];
}

export interface ContrastPair {
  /** In the order of the pile. */
  polishes: [Polish, Polish];
  /** OKLAB distance between the two colors. */
  contrast: number;
}

/**
 * The two polishes that contrast best, for a pile that makes no look: as far apart as the accent of a look must be
 * from its base (`ACCENT_MIN_CONTRAST`), else null. Only what can be painted on a whole nail counts, so no
 * toppers. A color that is only guessed from a name is used when no two measured ones stand apart.
 */
export function bestContrastPair(pile: readonly Polish[]): ContrastPair | null {
  const colors = pile.flatMap((polish) => {
    const color = lookColorOf(polish);
    return color ? [{ polish, ...color }] : [];
  });
  let best: (ContrastPair & { guessed: boolean }) | null = null;
  for (const [i, a] of colors.entries()) {
    for (const b of colors.slice(i + 1)) {
      const contrast = colorDistance(a.hex, b.hex);
      if (contrast < ACCENT_MIN_CONTRAST) continue;
      const guessed = a.estimated || b.estimated;
      if (!best || (best.guessed && !guessed) || (best.guessed === guessed && contrast > best.contrast)) {
        best = { polishes: [a.polish, b.polish], contrast, guessed };
      }
    }
  }
  return best && { polishes: best.polishes, contrast: best.contrast };
}

/** Whether these looks leave the question open what goes with what: none of them puts two polishes together. */
export function needsPair(looks: readonly Pick<Look, "steps">[]): boolean {
  return looks.every((look) => look.steps.filter((step) => step.polish).length < 2);
}

/**
 * Why no two polishes of a pile go together: too few have a color for a nail, or all are alike. `triedRest`: there
 * is no look with the rest of the collection either.
 */
export function noPairText(pile: readonly Polish[], triedRest = false): string {
  const why =
    pile.filter((polish) => lookColorOf(polish)).length < 2
      ? "A look needs two colors, and there aren't two in this pile."
      : "These are all close to one color, so no two of them stand apart.";
  return triedRest ? `${why} The rest of your collection makes no look with them either.` : why;
}

export interface PileLeftOver {
  /** Why it is in no look: nothing fitted, it only goes over another polish, it has no color, or it is a coat or treatment. */
  kind: "unused" | "topper" | "no-color" | "not-a-color";
  polishes: Polish[];
  text: string;
}

const nameList = (polishes: readonly Polish[]): string => {
  const names = polishes.map((polish) => polish.name);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
};

/** The bottles of a pile that are in nothing on screen (`shown`), grouped by why, with what to do about it. */
export function pileLeftOver(pile: readonly Polish[], shown: readonly Polish[]): PileLeftOver[] {
  const used = new Set(shown.map((polish) => polish.id));
  const left = pile.filter((polish) => !used.has(polish.id));
  const kindOf = (polish: Polish): PileLeftOver["kind"] => {
    if (lookColorOf(polish)) return "unused";
    const category = resolveProductCategory(polish.productCategory);
    if (category === "topper" || canBeInLook(polish)) return "topper";
    return category === "color" ? "no-color" : "not-a-color";
  };
  const say: Record<PileLeftOver["kind"], (names: string, one: boolean) => string> = {
    unused: (names, one) => (one ? `${names} is not in these. Try it on its own.` : `${names} are not in these. Try each on its own.`),
    topper: (names, one) => `${names} ${one ? "is" : "are"} not in these. Try ${one ? "it" : "them"} over one of the others.`,
    "no-color": (names, one) => `${names} ${one ? "has" : "have"} no color yet, so ${one ? "it" : "they"} can't be in a look.`,
    "not-a-color": (names, one) => (one ? `${names} isn't a nail color, so it's in no look.` : `${names} aren't nail colors, so they're in no look.`),
  };
  return (["unused", "topper", "no-color", "not-a-color"] as const).flatMap((kind) => {
    const polishes = left.filter((polish) => kindOf(polish) === kind);
    return polishes.length > 0 ? [{ kind, polishes, text: say[kind](nameList(polishes), polishes.length === 1) }] : [];
  });
}
