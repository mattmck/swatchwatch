import { oklabDistance, oklabToHex } from "../../color/oklab";
import { LOOK_TEMPLATES, type LookDifficulty, type LookTemplate, type LookTemplateStep } from "../recommend";
import { EDITORIAL_TREND_SETS } from "./editorial";
import { HOLIDAY_TREND_SETS } from "./holidays";
import type { TrendLook, TrendLookStyle, TrendSet, TrendStop } from "./types";

interface StyleShape {
  name: string;
  /** Labels of the two accent steps. */
  accents: readonly [string, string];
  difficulty: LookDifficulty;
  minutes: number;
  describe: (base: string, first: string, second: string) => string;
}

const STYLES: Record<TrendLookStyle, StyleShape> = {
  french: {
    name: "French tips",
    accents: ["Tip", "Accent nail"],
    difficulty: "medium",
    minutes: 30,
    describe: (base, first, second) => `${base} nails with ${first} tips and one ${second} accent nail`,
  },
  gradient: {
    name: "Gradient",
    accents: ["Gradient", "Accent nail"],
    difficulty: "medium",
    minutes: 35,
    describe: (base, first, second) => `${base} melting into ${first}, with one ${second} accent nail`,
  },
  mix: {
    name: "Mixed nails",
    accents: ["Accent nail", "Second accent"],
    difficulty: "easy",
    minutes: 20,
    describe: (base, first, second) => `${base} on most nails, with ${first} and ${second} in between`,
  },
};

export const TREND_LOOK_STYLES = Object.keys(STYLES) as TrendLookStyle[];
const TOPPERS = ["topper", "flake", "glitter"];

/**
 * A polish counts as one of a set's colors within this OKLAB distance, a little over a `high` match
 * (`HIGH_CONFIDENCE_MAX_DISTANCE`). The tab says which of these colors you own, so a pink may not stand
 * in for champagne, nor lilac for silver; both are within the 0.075 of Color Search's "you have this".
 */
export const TREND_MAX_DISTANCE = 0.055;

/** The color of a stop as `#RRGGBB` (uppercase). */
export function trendStopHex(stop: Pick<TrendStop, "lab">): string {
  return oklabToHex(stop.lab).toUpperCase();
}

/**
 * A set's looks as recommender templates (`recommendLooks({ templates })`): the same rules as any
 * other look, with the set's colors as the targets and its finishes preferred. The names and
 * descriptions come from the palette, so they are true for every set.
 */
export function trendLookTemplates(set: TrendSet): LookTemplate[] {
  return set.looks.map((look) => {
    const shape = STYLES[look.style];
    const at = (index: number) => set.stops[index];
    const step = (role: LookTemplateStep["role"], label: string, index: number): LookTemplateStep => ({
      role,
      label,
      hex: trendStopHex(at(index)),
      finishes: role === "topper" ? TOPPERS : set.finishes,
    });
    const [first, second] = look.accents;
    const text = shape.describe(at(look.base).name, at(first).name, at(second).name);
    return {
      id: `${set.id}-${look.style}`,
      name: `${set.title}: ${shape.name}`,
      description: `${text[0].toUpperCase()}${text.slice(1)}${look.topper === undefined ? "" : ", under a sparkly topper"}.`,
      occasions: [set.vibe.occasion],
      moods: [set.vibe.mood],
      finishes: [],
      difficulty: shape.difficulty,
      minutes: shape.minutes + (look.topper === undefined ? 0 : 5),
      maxDistance: TREND_MAX_DISTANCE,
      steps: [
        step("base", "Base", look.base),
        step("accent", shape.accents[0], first),
        step("accent", shape.accents[1], second),
        ...(look.topper === undefined ? [] : [step("topper", "Topper", look.topper)]),
      ],
    };
  });
}

const written = new Map([...HOLIDAY_TREND_SETS, ...EDITORIAL_TREND_SETS].flatMap(trendLookTemplates).map((t) => [t.id, t]));

/** The template of a look, built in or from a written trend set; undefined for a computed or retired one. */
export function lookTemplateById(id: string): LookTemplate | undefined {
  return LOOK_TEMPLATES.find((t) => t.id === id) ?? written.get(id);
}

/** How far apart the colors of one look must be, a little over the recommender's own limits. */
export const TREND_LOOK_CONTRAST = 0.1;

/**
 * Looks for a palette nobody composed by hand: one per style, each on another base, with the first
 * colors that stand apart from it and from each other. The stops are best first.
 */
export function composeTrendLooks(stops: readonly TrendStop[]): TrendLook[] {
  const apart = (a: number, b: number) => oklabDistance(stops[a].lab, stops[b].lab) >= TREND_LOOK_CONTRAST;
  const looks: TrendLook[] = [];
  for (let base = 0; base < stops.length && looks.length < TREND_LOOK_STYLES.length; base++) {
    if (looks.some((look) => !apart(look.base, base))) continue;
    const others = stops.map((_, index) => index).filter((index) => index !== base && apart(index, base));
    const pair = others.flatMap((a, i) => others.slice(i + 1).filter((b) => apart(a, b)).map((b) => [a, b] as const))[0];
    if (pair) looks.push({ style: TREND_LOOK_STYLES[looks.length], base, accents: pair });
  }
  return looks;
}
