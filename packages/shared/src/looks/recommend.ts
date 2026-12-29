/**
 * Looks (`/polishes/looks`, `docs/looks-experience-plan.md`): pick a vibe, get three complete
 * nail looks built from the polishes you own, with the gaps you could buy to finish each one.
 *
 * Everything here is pure and seedable (like "Pick for me" in web `pick-for-me.ts`): the vibe, the
 * polishes and the seed go in, the same looks come out. It runs client-side (web page and Expo screen) on
 * the list the client already fetched; there is no recommendation endpoint. Lives in
 * `swatchwatch-shared` so web and mobile recommend the same looks (re-exported by
 * `apps/web/src/lib/looks.ts`).
 *
 * ## How a look is built
 *
 * 1. **Templates.** `LOOK_TEMPLATES` holds 18 named looks (Glazed Donut, Office Neutral, …). Each
 *    has target hexes per step (Base, two accents such as Accent nail + Tip so every look has three
 *    colors, optional Topper), the occasions/moods/finishes
 *    it suits, and a difficulty/time. No text about its colors: an accent may be any harmony of the
 *    base, so the description is written from the polishes chosen (`describeLook`). `rankTemplatesForVibe` scores them: +3 occasion match, +3
 *    mood match, +2 finish match, plus a seeded jitter (`TEMPLATE_JITTER`) so Shuffle varies.
 * 2. **Base.** Owned polishes ranked by OKLAB distance to the template's base hex plus a finish
 *    penalty (`finishPenalty`: 0 when the polish has a preferred finish, then by the shared
 *    finish-family rule from `color/dupes.ts`). The vibe's finish preference overrides the base
 *    step's finishes (except Flake, which asks for a topper). A base's score (distance + finish
 *    penalty) must be within `BASE_MAX_DISTANCE`; among the near-ties (`BASE_TIE_BAND`) the seed picks one (with a skin tone only among
 *    the near-ties of the adjusted score, `SKIN_TIE_BAND`).
 *    An optional skin tone (see below) nudges that score after the cut-off.
 * 3. **Accent.** Targets are the template's accent hex plus the harmony rotation of the chosen
 *    base (`generateHarmonyColors`: complementary, analogous or monochromatic). Candidates must
 *    be within `ACCENT_MAX_DISTANCE` of a target and at least `ACCENT_MIN_CONTRAST` from the
 *    base and from the look's other accent; among them, contrast with the base is rewarded
 *    ("maximize contrast within harmony"). Steps are addressed by index (`applyStepSwap`,
 *    `shopCandidatesForStep`), since a look has two `accent` steps.
 * 4. **Topper.** Owned topper/flake/glitter polishes (`TOPPER_FINISHES`, `topper` first), nearest
 *    the template's topper hex. No glitter-on-glitter: a look with a topper step never gets a
 *    glitter-family base (and a topper is skipped over one).
 * 5. **Gaps.** A step with no owned match is filled from the catalog pool (non-owned rows, same
 *    scoring, within `CATALOG_MAX_DISTANCE`) and otherwise left as the template swatch; both are
 *    "Add" steps. `catalogQueriesForLooks` tells the page which color families to fetch.
 *    Toppers and flakies are never a base or accent; a swap never offers a polish another step of
 *    the same look uses. Coats, treatments and accessories are in no look at all (`product_category`).
 * 6. **Diversity.** Looks are chosen greedily, one per round, from every remaining template,
 *    ranked by vibe score + jitter + `OWNED_BASE_BONUS` (owned base) + `OWNED_BONUS` × owned share.
 *    A base or accent may not be any polish an earlier look used (toppers may repeat), and a base must be at
 *    least `LOOK_MIN_BASE_DISTANCE` from earlier bases unless both finish families are known and
 *    differ.
 * 7. **Owned only.** Every required step must be owned (optional toppers are dropped instead);
 *    templates that can't be built are skipped, and `shortfall` says fewer than three fit.
 * 8. **Include toppers** (`includeToppers`, default on, #386). Off drops every topper step before
 *    anything is picked (including the Flake vibe's added topper), so no look has a topper, no
 *    topper is fetched from the catalog or offered as a substitute, and the glitter-on-glitter
 *    rule no longer applies (a full-coverage glitter may be a base).
 * 9. **Skin tone** (optional `skinTone`, `looks/skin-tone.ts`). An undertone (cool / neutral / warm)
 *    and depth (fair … deep) add a small adjustment to base and accent scores AFTER the distance
 *    cut-offs: cool favours blue–purple–pink–berry and cool reds, warm favours coral–orange–warm
 *    red–gold–olive (`SKIN_UNDERTONE_WEIGHT`, bigger than `BASE_TIE_BAND` so it decides near-ties);
 *    fair/light avoid pale low-chroma shades close to the skin and like mid tones, tan/deep avoid
 *    dark muted shades that vanish and like higher chroma and lighter-than-skin picks. It is a soft
 *    preference, never a filter (owned still beats a catalog gap, templates keep their identity),
 *    and no skin tone leaves every result exactly as it was.
 * 10. **Guessed colors** (`isEstimatedDisplayHex`: the only color stored is a guess from the
 *    shade's name). A guess is chosen only when no measured shade fits the step, from the collection
 *    or, unless owned only, from the catalog; the owned guesses are then offered as swaps. So an
 *    owned guess still leads to a catalog query (`catalogQueriesForLooks`), and every list puts
 *    measured shades first. Clients label a guess "Estimated color".
 * 11. **With one polish** (`include`, "Looks with this polish"): every look has that polish, in the step
 *    whose template color is nearest it and where the rules above allow it (its finish is not held
 *    against it). As an accent it decides which bases and other accents fit beside it. Templates with no
 *    place for it are left out, so there may be fewer looks or none. The second pass (`fillLooks`)
 *    keeps it in the step of the first.
 * 12. **Around a pile** (`pile`, #1130: a few bottles the user pulled out, with the rest of the collection
 *    allowed too): every look has one of them at least, each step takes one of them before any other that fits,
 *    looks with more of them rank higher, and rule 6 lets several looks share one (never as the base). For looks from
 *    *only* the pile pass just those as `polishes`; none of this applies then.
 */
import type { ColorFamily } from "../color/color-family";
import { classifyHexColorFamily } from "../color/color-family";
import { finishCompatibility, finishFamily } from "../color/dupes";
import { generateHarmonyColors } from "../color/harmonies";
import { isEstimatedDisplayHex } from "../color/estimated-hex";
import { TOPPER_FINISHES } from "../color/pair-it";
import { hexToOklab, oklabDistance, colorDistance, type OKLab } from "../color/oklab";
import { isOwnedPolish } from "../inventory/status";
import type { ManicurePolishRole } from "../types/manicure";
import { resolveDisplayHex, resolvePolishFinishes, type Polish } from "../types/polish";
import { resolveProductCategory } from "../constants/product-categories";
import type { LookFinish, LookMood, LookOccasion, LookStepRole, LookStepSource, LookVibe } from "../types/looks";
import type { SkinTone } from "../types/looks";
import { colorsCountedAs } from "./counts-as";
import { describeLook } from "./describe";
import { SKIN_TIE_BAND, skinToneAdjustment } from "./skin-tone";
import { createSeededRandom, type RandomSource } from "./seeded-random";

// ── Vibe ─────────────────────────────────────────────────────

// The vibe vocabulary is shared with the API (saved looks), so it lives in `types/looks.ts`.

export const LOOK_OCCASION_LABELS: Record<LookOccasion, string> = {
  work: "Work",
  date: "Date",
  party: "Party",
  everyday: "Everyday",
  formal: "Formal",
};
export const LOOK_MOOD_LABELS: Record<LookMood, string> = {
  soft: "Soft",
  bold: "Bold",
  edgy: "Edgy",
  playful: "Playful",
};
export const LOOK_FINISH_LABELS: Record<LookFinish, string> = {
  gloss: "Gloss",
  matte: "Matte",
  chrome: "Chrome",
  holo: "Holo",
  flake: "Flake",
  sheer: "Sheer",
};

export type Vibe = LookVibe;

/** The vibe the page opens with (no "trending" data yet, so a safe everyday default). */
export const DEFAULT_VIBE: Vibe = { occasion: "everyday", mood: "soft", finish: null, ownedOnly: false };

/** Polish finish names each finish preference accepts (lowercase; `chrome` covers admin-added types). */
export const LOOK_FINISH_POLISH_FINISHES: Record<LookFinish, readonly string[]> = {
  gloss: ["creme", "crelly", "jelly"],
  matte: ["matte"],
  chrome: ["metallic", "chrome", "magnetic", "duochrome", "multichrome"],
  holo: ["holographic"],
  flake: ["flake", "glitter", "topper"],
  sheer: ["sheer", "jelly"],
};

// ── Templates ────────────────────────────────────────────────

export type LookDifficulty = "easy" | "medium" | "advanced";
/** How an accent relates to the chosen base: a harmony rotation of it, or the template hex only. */
export type LookAccentHarmony = "complementary" | "analogous" | "monochromatic" | "fixed";

export interface LookTemplateStep {
  role: LookStepRole;
  /** Display label, e.g. "Base", "Tip", "Accent nail", "Topper". */
  label: string;
  /** Target color (`#RRGGBB`, uppercase). */
  hex: string;
  /** What a trend set calls this color, e.g. "midnight black". */
  colorName?: string;
  /** Preferred polish finishes (lowercase); empty/omitted = any. */
  finishes?: readonly string[];
  /** Accent steps only (default `fixed`). */
  harmony?: LookAccentHarmony;
  /** Optional steps are dropped (not marked "Add") in owned-only mode. Toppers are always optional. */
  optional?: boolean;
}

export interface LookTemplate {
  id: string;
  name: string;
  /** Title of the trend set it belongs to. */
  setTitle?: string;
  occasions: readonly LookOccasion[];
  moods: readonly LookMood[];
  finishes: readonly LookFinish[];
  difficulty: LookDifficulty;
  /** Rough application time, minutes. */
  minutes: number;
  steps: readonly LookTemplateStep[];
  /**
   * How far (OKLAB) a base or accent may be from its target, when the look promises its colors (a
   * trend set). Omitted: the wider limits of a vibe, where the whole look matters more than each color.
   */
  maxDistance?: number;
}

const SOLID = ["creme", "crelly", "jelly"] as const;
const SHEER = ["sheer", "jelly"] as const;
// `metallic` first: finish compatibility compares against the first preferred finish, and `chrome` has no built-in family.
const CHROME = ["metallic", "chrome", "magnetic"] as const;
const SPARKLE = ["topper", "flake", "glitter"] as const;

/** Built-in looks: defaults for every vibe and the fallback when the collection is sparse. */
export const LOOK_TEMPLATES: readonly LookTemplate[] = [
  {
    id: "glazed-donut",
    name: "Glazed Donut",
    occasions: ["everyday", "date", "formal"],
    moods: ["soft"],
    finishes: ["sheer", "chrome"],
    difficulty: "easy",
    minutes: 20,
    steps: [
      { role: "base", label: "Base", hex: "#F3E6E8", finishes: SHEER },
      { role: "accent", label: "Accent nail", hex: "#E2BCC8", harmony: "monochromatic", optional: true },
      { role: "accent", label: "Tip", hex: "#D8C8F0", harmony: "analogous", optional: true },
      { role: "topper", label: "Chrome glaze", hex: "#F5F0FF", finishes: ["topper", ...CHROME], optional: true },
    ],
  },
  {
    id: "office-neutral",
    name: "Office Neutral",
    occasions: ["work", "everyday"],
    moods: ["soft"],
    finishes: ["gloss", "matte"],
    difficulty: "easy",
    minutes: 15,
    steps: [
      { role: "base", label: "Base", hex: "#D8BFAA", finishes: SOLID },
      { role: "accent", label: "Accent nail", hex: "#A8846A", harmony: "monochromatic", optional: true },
      { role: "accent", label: "Tip", hex: "#F5EDE4", finishes: SOLID, harmony: "fixed", optional: true },
    ],
  },
  {
    id: "soft-chrome",
    name: "Soft Chrome",
    occasions: ["date", "party", "formal"],
    moods: ["soft", "edgy"],
    finishes: ["chrome"],
    difficulty: "medium",
    minutes: 25,
    steps: [
      { role: "base", label: "Base", hex: "#EBD3D6", finishes: SOLID },
      { role: "accent", label: "Accent nail", hex: "#C49AA8", harmony: "monochromatic", optional: true },
      { role: "accent", label: "Tip", hex: "#C0C0C8", finishes: CHROME, harmony: "fixed", optional: true },
      { role: "topper", label: "Chrome", hex: "#E3E3EC", finishes: [...CHROME, "topper"], optional: true },
    ],
  },
  {
    id: "galaxy-fade",
    name: "Galaxy Fade",
    occasions: ["party"],
    moods: ["bold", "playful"],
    finishes: ["holo", "flake"],
    difficulty: "advanced",
    minutes: 40,
    steps: [
      { role: "base", label: "Base", hex: "#1B1F4B", finishes: SOLID },
      { role: "accent", label: "Fade", hex: "#5B2A86", harmony: "analogous" },
      { role: "accent", label: "Nebula", hex: "#A8307A", harmony: "analogous", optional: true },
      { role: "topper", label: "Stardust", hex: "#C9C9FF", finishes: SPARKLE, optional: true },
    ],
  },
  {
    id: "cyber-violet",
    name: "Cyber Violet",
    occasions: ["party"],
    moods: ["edgy", "bold"],
    finishes: ["chrome", "holo"],
    difficulty: "medium",
    minutes: 30,
    steps: [
      { role: "base", label: "Base", hex: "#7A2BE2", finishes: [...CHROME, ...SOLID] },
      { role: "accent", label: "Accent nail", hex: "#00C8E0", harmony: "complementary" },
      { role: "accent", label: "Tip", hex: "#FF2E9A", harmony: "analogous", optional: true },
    ],
  },
  {
    id: "berry-gradient",
    name: "Berry Gradient",
    occasions: ["date", "formal", "everyday"],
    moods: ["bold"],
    finishes: ["gloss", "sheer"],
    difficulty: "medium",
    minutes: 30,
    steps: [
      { role: "base", label: "Base", hex: "#8B1E3F", finishes: SOLID },
      { role: "accent", label: "Gradient", hex: "#C2185B", harmony: "monochromatic" },
      { role: "accent", label: "Accent nail", hex: "#F06292", harmony: "monochromatic", optional: true },
    ],
  },
  {
    id: "french-modern",
    name: "French Modern",
    occasions: ["work", "formal", "date", "everyday"],
    moods: ["soft"],
    finishes: ["gloss", "sheer"],
    difficulty: "medium",
    minutes: 25,
    steps: [
      { role: "base", label: "Base", hex: "#F2DCD5", finishes: SHEER },
      { role: "accent", label: "Tip", hex: "#FFFFFF", finishes: ["creme"], harmony: "fixed" },
      { role: "accent", label: "Accent nail", hex: "#D98A9E", harmony: "analogous", optional: true },
    ],
  },
  {
    id: "monochrome-slick",
    name: "Monochrome Slick",
    occasions: ["formal", "party", "work"],
    moods: ["edgy"],
    finishes: ["gloss", "matte"],
    difficulty: "easy",
    minutes: 20,
    steps: [
      { role: "base", label: "Base", hex: "#111111", finishes: SOLID },
      { role: "accent", label: "Accent nail", hex: "#4A4A4A", harmony: "monochromatic" },
      { role: "accent", label: "Tip", hex: "#9E9E9E", harmony: "monochromatic", optional: true },
    ],
  },
  {
    id: "classic-red",
    name: "Classic Red",
    occasions: ["date", "formal"],
    moods: ["bold"],
    finishes: ["gloss"],
    difficulty: "easy",
    minutes: 15,
    steps: [
      { role: "base", label: "Base", hex: "#B11226", finishes: SOLID },
      { role: "accent", label: "Accent nail", hex: "#D4AF37", finishes: CHROME, harmony: "fixed", optional: true },
      { role: "accent", label: "Tip", hex: "#5C0A16", finishes: SOLID, harmony: "monochromatic", optional: true },
    ],
  },
  {
    id: "milk-bath",
    name: "Milk Bath",
    occasions: ["everyday", "work"],
    moods: ["soft", "playful"],
    finishes: ["sheer", "flake"],
    difficulty: "easy",
    minutes: 20,
    steps: [
      { role: "base", label: "Base", hex: "#F7EFE9", finishes: SHEER },
      { role: "accent", label: "Accent nail", hex: "#F2B8C6", harmony: "analogous", optional: true },
      { role: "accent", label: "Tip", hex: "#B8D8C2", harmony: "fixed", optional: true },
      { role: "topper", label: "Flakes", hex: "#F3C6D3", finishes: ["flake", "topper"], optional: true },
    ],
  },
  {
    id: "coral-pop",
    name: "Coral Pop",
    occasions: ["everyday", "party"],
    moods: ["playful", "bold"],
    finishes: ["gloss"],
    difficulty: "easy",
    minutes: 20,
    steps: [
      { role: "base", label: "Base", hex: "#FF6F61", finishes: SOLID },
      { role: "accent", label: "Accent nail", hex: "#2EC4B6", harmony: "complementary" },
      { role: "accent", label: "Tip", hex: "#FFD166", harmony: "analogous", optional: true },
    ],
  },
  {
    id: "matte-mauve",
    name: "Matte Mauve",
    occasions: ["work", "everyday"],
    moods: ["soft"],
    finishes: ["matte"],
    difficulty: "easy",
    minutes: 15,
    steps: [
      { role: "base", label: "Base", hex: "#9E7A8B", finishes: ["matte"] },
      { role: "accent", label: "Accent nail", hex: "#C9A9B5", harmony: "analogous", optional: true },
      { role: "accent", label: "Tip", hex: "#5E4352", harmony: "monochromatic", optional: true },
    ],
  },
  {
    id: "golden-hour",
    name: "Golden Hour",
    occasions: ["date", "party"],
    moods: ["soft", "bold"],
    finishes: ["chrome"],
    difficulty: "medium",
    minutes: 25,
    steps: [
      { role: "base", label: "Base", hex: "#B07A4F", finishes: [...CHROME, "shimmer"] },
      { role: "accent", label: "Accent nail", hex: "#E8C27A", finishes: CHROME, harmony: "analogous" },
      { role: "accent", label: "Tip", hex: "#7A3E2B", harmony: "analogous", optional: true },
    ],
  },
  {
    id: "holo-dream",
    name: "Holo Dream",
    occasions: ["party", "date"],
    moods: ["playful"],
    finishes: ["holo"],
    difficulty: "medium",
    minutes: 25,
    steps: [
      { role: "base", label: "Base", hex: "#B8B8C8", finishes: ["holographic"] },
      { role: "accent", label: "Accent nail", hex: "#D9A8F0", harmony: "analogous" },
      { role: "accent", label: "Tip", hex: "#A8D8F0", harmony: "analogous", optional: true },
    ],
  },
  {
    id: "forest-velvet",
    name: "Forest Velvet",
    occasions: ["formal", "date"],
    moods: ["edgy", "bold"],
    finishes: ["gloss", "matte"],
    difficulty: "medium",
    minutes: 25,
    steps: [
      { role: "base", label: "Base", hex: "#1E4D3A", finishes: SOLID },
      { role: "accent", label: "Accent nail", hex: "#C9A227", finishes: CHROME, harmony: "fixed" },
      { role: "accent", label: "Tip", hex: "#7A9A6E", harmony: "monochromatic", optional: true },
    ],
  },
  {
    id: "ocean-jelly",
    name: "Ocean Jelly",
    occasions: ["everyday", "party"],
    moods: ["playful"],
    finishes: ["sheer", "gloss"],
    difficulty: "easy",
    minutes: 20,
    steps: [
      { role: "base", label: "Base", hex: "#3AA6B9", finishes: ["jelly", "sheer"] },
      { role: "accent", label: "Accent nail", hex: "#1F3A93", harmony: "analogous" },
      { role: "accent", label: "Tip", hex: "#9FE2D6", harmony: "analogous", optional: true },
    ],
  },
  {
    id: "pink-sparkle",
    name: "Pink Sparkle",
    occasions: ["party", "date", "everyday"],
    moods: ["playful", "soft"],
    finishes: ["flake"],
    difficulty: "easy",
    minutes: 20,
    steps: [
      { role: "base", label: "Base", hex: "#F4C2C2", finishes: SOLID },
      { role: "accent", label: "Accent nail", hex: "#D96C9A", harmony: "monochromatic", optional: true },
      { role: "accent", label: "Tip", hex: "#C9A0DC", harmony: "analogous", optional: true },
      { role: "topper", label: "Glitter", hex: "#F8D7E8", finishes: SPARKLE, optional: true },
    ],
  },
  {
    id: "oxblood-matte",
    name: "Oxblood Matte",
    occasions: ["formal", "party", "date"],
    moods: ["edgy"],
    finishes: ["matte"],
    difficulty: "easy",
    minutes: 20,
    steps: [
      { role: "base", label: "Base", hex: "#4A0E1C", finishes: ["matte"] },
      { role: "accent", label: "Accent nail", hex: "#111111", finishes: SOLID, harmony: "fixed" },
      { role: "accent", label: "Tip", hex: "#B08D57", finishes: CHROME, harmony: "fixed", optional: true },
    ],
  },
];

/** Topper step added to templates without one when the vibe asks for Flake. */
const FLAKE_TOPPER_STEP: LookTemplateStep = {
  role: "topper",
  label: "Topper",
  hex: "#E6E6FA",
  finishes: SPARKLE,
  optional: true,
};

// ── Tuning ───────────────────────────────────────────────────

export const LOOK_COUNT = 3;
/** Largest base score (OKLAB distance to the target + finish penalty) for an owned base. */
export const BASE_MAX_DISTANCE = 0.14;
/** Owned bases scoring within this of the best are near-ties; the seed picks among them. */
export const BASE_TIE_BAND = 0.03;
/** Largest OKLAB distance from an accent target (template hex or harmony rotation of the base). */
export const ACCENT_MAX_DISTANCE = 0.15;
/** An accent must differ from the base by at least this much (else it reads as the same color). */
export const ACCENT_MIN_CONTRAST = 0.08;
/** Weight of contrast-with-base in accent scoring (higher = bolder accents). */
export const ACCENT_CONTRAST_WEIGHT = 0.25;
/** Largest OKLAB distance from the target for a topper (toppers are mostly picked by finish). */
export const TOPPER_MAX_DISTANCE = 0.3;
/** Largest OKLAB distance from the target for a catalog gap fill. */
export const CATALOG_MAX_DISTANCE = 0.2;
/** Bases of two looks must be at least this far apart, unless their finish families differ. */
export const LOOK_MIN_BASE_DISTANCE = 0.1;
/** Most owned "Swap" alternatives offered per step. */
export const MAX_STEP_ALTERNATIVES = 3;
/** Rank bonus for a fully owned look (scaled by the owned share of its steps). */
export const OWNED_BONUS = 2;
/** Extra rank bonus when the base is owned, so an owned base beats the template jitter. */
export const OWNED_BASE_BONUS = 4;
/** Max seeded jitter added to a template's vibe score. */
export const TEMPLATE_JITTER = 2;

const VIBE_WEIGHTS = { occasion: 3, mood: 3, finish: 2 } as const;

// ── Results ──────────────────────────────────────────────────


export interface LookStep {
  role: LookStepRole;
  label: string;
  /** The template's target color for this step. */
  targetHex: string;
  /** What the look calls that color, e.g. "midnight black"; without it the words come from the hex. */
  targetName?: string;
  /** The color to show: the polish's display hex, or the target when there is no polish. */
  hex: string;
  /** null when no polish matched (a template swatch to "Add"). */
  polish: Polish | null;
  source: LookStepSource;
  /** OKLAB distance from the polish to the step target (null without a polish). */
  distance: number | null;
  /**
   * Polishes for "Swap" (never the chosen one): the next-best owned ones, measured colors first. After
   * a swap (`applyStepSwap`) also the polish it replaced, which may be one to buy.
   */
  alternatives: Polish[];
}

export interface Look {
  templateId: string;
  name: string;
  /** Its colors in words, from the polishes in it now (`describeLook`). */
  description: string;
  difficulty: LookDifficulty;
  minutes: number;
  steps: LookStep[];
  ownedSteps: number;
  missingSteps: number;
}

export interface LooksResult {
  looks: Look[];
  /** Fewer than `LOOK_COUNT` looks could be built (owned-only with a sparse collection). */
  shortfall: boolean;
  /** Owned polishes considered. */
  ownedCount: number;
}

export interface RecommendLooksInput {
  /** The user's polishes; only `owned` ones are used as owned steps. */
  polishes: readonly Polish[];
  /** Catalog rows for gap fills (owned rows are ignored). */
  catalog?: readonly Polish[];
  vibe: Vibe;
  seed: number;
  /** Looks wanted (default `LOOK_COUNT`). */
  count?: number;
  /** Topper steps on (default `true`, today's behaviour); off drops them from every look (#386). */
  includeToppers?: boolean;
  /** Optional skin tone (default: `vibe.skinTone`, else none = today's looks). */
  skinTone?: SkinTone | null;
  /**
   * Looks to choose from instead of `LOOK_TEMPLATES`: a trend set's (`trendLookTemplates`). They are
   * ways to wear one palette, so rule 6 does not apply: one owned gold serves every look that wants it.
   */
  templates?: readonly LookTemplate[];
  /**
   * Build exactly these templates, in this order, instead of ranking them all. For a client that
   * recommends once from the collection and again with catalog rows: the second pass fills the gaps
   * of the looks already on screen and never replaces them. One that cannot be built is left out.
   */
  templateIds?: readonly string[];
  /** A polish every look must have, owned or not. With `vibe.ownedOnly` one the user does not own has no look. */
  include?: Polish | null;
  /** Ids of owned polishes the looks are built around: every look has one at least, and they come first in each step. */
  pile?: ReadonlySet<string>;
  /** With `include`, the label of the step it goes in per template id: a second pass keeps the first one's. */
  includeSteps?: Readonly<Record<string, string>>;
}

// ── Internals ────────────────────────────────────────────────

const HEX_RE = /^#[0-9A-Fa-f]{6}$/;

/**
 * OKLAB conversion memo for the hot path: one recommendation compares every candidate with several
 * targets per template, so parsing each hex once (instead of per `colorDistance` call) makes it
 * about 4× faster (~150 → ~35 ms for 2,000 owned polishes). Bounded so it can't grow without limit.
 */
const LAB_CACHE_MAX = 10_000;
const labCache = new Map<string, OKLab>();

function labOf(hex: string): OKLab {
  let lab = labCache.get(hex);
  if (!lab) {
    if (labCache.size >= LAB_CACHE_MAX) labCache.clear();
    lab = hexToOklab(hex);
    labCache.set(hex, lab);
  }
  return lab;
}

/** `colorDistance` through the memo (same result). */
function dist(a: string, b: string): number {
  return oklabDistance(labOf(a), labOf(b));
}

interface Candidate {
  polish: Polish;
  hex: string;
  finishes: string[];
  /** Family of the primary finish (undefined when unknown). */
  family: string | undefined;
  /** The product is a topper (`product_category`), whatever its finishes say. */
  topperProduct: boolean;
  /** The color is only a guess from the shade's name. */
  estimated: boolean;
  /** One of the pile the looks are built around. */
  inPile: boolean;
}

/** Null for a polish without a usable color, and for coats, treatments and accessories (#805). */
function toCandidate(polish: Polish, pile?: ReadonlySet<string>): Candidate | null {
  const category = resolveProductCategory(polish.productCategory);
  if (category !== "color" && category !== "topper") return null;
  const hex = resolveDisplayHex(polish);
  if (!hex || !HEX_RE.test(hex)) return null;
  const finishes = resolvePolishFinishes(polish).map((f) => f.toLowerCase());
  return {
    polish,
    hex: hex.toUpperCase(),
    finishes,
    family: finishes[0] ? finishFamily(finishes[0]) : undefined,
    topperProduct: category === "topper",
    estimated: isEstimatedDisplayHex(polish),
    inPile: pile?.has(polish.id) ?? false,
  };
}

/** Whether a polish can be in a look at all: a color or topper whose color is known. */
export function canBeInLook(polish: Polish): boolean {
  return toCandidate(polish) !== null;
}

/** The color a polish has as a base or accent; null for one that only goes on top, and for one in no look at all. */
export function lookColorOf(polish: Polish): { hex: string; estimated: boolean } | null {
  const candidate = toCandidate(polish);
  return candidate && !isTopOnly(candidate) ? { hex: candidate.hex, estimated: candidate.estimated } : null;
}

/** 0 when the polish has a preferred finish; otherwise by the shared finish-compatibility rule. */
function finishPenalty(candidateFinishes: readonly string[], preferred: readonly string[] | undefined): number {
  if (!preferred || preferred.length === 0) return 0;
  if (candidateFinishes.some((f) => preferred.includes(f))) return 0;
  switch (finishCompatibility(preferred, candidateFinishes)) {
    case "same":
      return 0;
    case "compatible":
      return 0.02;
    case "unknown":
      return 0.04;
    default:
      return 0.08;
  }
}

function topperRank(candidate: Candidate): number {
  // A topper by category ranks with the `topper` finish, as in Pair it (#349).
  if (candidate.topperProduct) return 0;
  const index = TOPPER_FINISHES.findIndex((f) => candidate.finishes.includes(f));
  return index < 0 ? Number.POSITIVE_INFINITY : index;
}

function isTopperCandidate(candidate: Candidate): boolean {
  return Number.isFinite(topperRank(candidate));
}

/** Toppers (by category or finish) and flakies only go on top; full-coverage glitters may still be a base or accent. */
function isTopOnly(candidate: Candidate): boolean {
  return candidate.topperProduct || candidate.finishes.includes("topper") || candidate.finishes.includes("flake");
}

interface Scored {
  candidate: Candidate;
  score: number;
  distance: number;
}

/** A chosen base, for the diversity rule. */
interface ChosenBase {
  id: string | null;
  hex: string;
  family: string | undefined;
}

function diverseFrom(hex: string, family: string | undefined, id: string | null, chosen: readonly ChosenBase[]): boolean {
  return chosen.every((base) => {
    if (id !== null && base.id === id) return false;
    if (dist(hex, base.hex) >= LOOK_MIN_BASE_DISTANCE) return true;
    return Boolean(family && base.family && family !== base.family);
  });
}

function stepFinishes(step: LookTemplateStep, vibe: Vibe): readonly string[] | undefined {
  if (step.role === "base" && vibe.finish && vibe.finish !== "flake") return LOOK_FINISH_POLISH_FINISHES[vibe.finish];
  return step.finishes;
}

function templateSteps(template: LookTemplate, vibe: Vibe, includeToppers = true): readonly LookTemplateStep[] {
  if (!includeToppers) return template.steps.filter((s) => s.role !== "topper");
  if (vibe.finish === "flake" && !template.steps.some((s) => s.role === "topper")) {
    return [...template.steps, FLAKE_TOPPER_STEP];
  }
  return template.steps;
}

/** The colors that count as a step's own: more than one only for a black that must be met (`colorsCountedAs`). */
function stepColors(template: Pick<LookTemplate, "maxDistance">, step: LookTemplateStep): string[] {
  return template.maxDistance === undefined ? [step.hex] : colorsCountedAs(step.hex);
}

const nearest = (hex: string, colors: readonly string[]): number => Math.min(...colors.map((color) => dist(hex, color)));

function scoreBase(c: Candidate, step: LookTemplateStep, colors: readonly string[], vibe: Vibe): Scored {
  const distance = nearest(c.hex, colors);
  return { candidate: c, distance, score: distance + finishPenalty(c.finishes, stepFinishes(step, vibe)) };
}

/** Nudge a base/accent score by the skin tone (a no-op without one). Applied after the distance cut-offs. */
function withSkinTone(scored: Scored, skinTone: SkinTone | null): Scored {
  return skinTone ? { ...scored, score: scored.score + skinToneAdjustment(scored.candidate.hex, skinTone) } : scored;
}

/** `otherHexes`: the look's other accent colors, which this one must also differ from. */
function scoreAccent(
  c: Candidate,
  step: LookTemplateStep,
  targets: readonly string[],
  baseHex: string,
  otherHexes: readonly string[] = []
): Scored | null {
  const distance = nearest(c.hex, targets);
  if (distance > ACCENT_MAX_DISTANCE) return null;
  const contrast = dist(c.hex, baseHex);
  if (contrast < ACCENT_MIN_CONTRAST) return null;
  if (otherHexes.some((hex) => dist(c.hex, hex) < ACCENT_MIN_CONTRAST)) return null;
  return {
    candidate: c,
    distance,
    score: distance - ACCENT_CONTRAST_WEIGHT * Math.min(contrast, 0.4) + finishPenalty(c.finishes, step.finishes),
  };
}

function scoreTopper(c: Candidate, step: LookTemplateStep): Scored | null {
  if (!isTopperCandidate(c)) return null;
  const distance = dist(c.hex, step.hex);
  if (distance > TOPPER_MAX_DISTANCE) return null;
  return { candidate: c, distance, score: topperRank(c) * 0.05 + distance * 0.5 + finishPenalty(c.finishes, step.finishes) };
}

/** Best first; the pile before the rest, and every measured color before every guessed one, whatever their scores. */
function sortScored(list: Scored[]): Scored[] {
  return list.sort(
    (a, b) =>
      Number(b.candidate.inPile) - Number(a.candidate.inPile) ||
      Number(a.candidate.estimated) - Number(b.candidate.estimated) ||
      a.score - b.score ||
      a.candidate.polish.brand.localeCompare(b.candidate.polish.brand) ||
      a.candidate.polish.name.localeCompare(b.candidate.polish.name) ||
      a.candidate.polish.id.localeCompare(b.candidate.polish.id)
  );
}

function seededRandom(seed: number, salt: string): RandomSource {
  let hash = seed >>> 0;
  for (let i = 0; i < salt.length; i++) hash = Math.imul(hash ^ salt.charCodeAt(i), 0x01000193) >>> 0;
  return createSeededRandom(hash);
}

// ── Public API ───────────────────────────────────────────────

/** Vibe score of a template (no jitter): +3 occasion, +3 mood, +2 finish preference. */
export function vibeScore(template: LookTemplate, vibe: Vibe): number {
  return (
    (template.occasions.includes(vibe.occasion) ? VIBE_WEIGHTS.occasion : 0) +
    (template.moods.includes(vibe.mood) ? VIBE_WEIGHTS.mood : 0) +
    (vibe.finish && template.finishes.includes(vibe.finish) ? VIBE_WEIGHTS.finish : 0)
  );
}

/** Templates best-first for a vibe, with a seeded jitter so Shuffle changes the order. */
export function rankTemplatesForVibe(vibe: Vibe, seed: number): LookTemplate[] {
  const random = seededRandom(seed, "templates");
  return LOOK_TEMPLATES.map((template) => ({ template, score: vibeScore(template, vibe) + random() * TEMPLATE_JITTER }))
    .sort((a, b) => b.score - a.score || a.template.id.localeCompare(b.template.id))
    .map((entry) => entry.template);
}

interface BuildContext {
  vibe: Vibe;
  owned: Candidate[];
  catalog: Candidate[];
  chosenBases: ChosenBase[];
  /** Polishes used by earlier looks (any step); never a later look's base or accent. */
  usedIds: Set<string>;
  seed: number;
  includeToppers: boolean;
  skinTone: SkinTone | null;
  /** The polish every look must have. */
  include: Candidate | null;
  includeSteps: Readonly<Record<string, string>>;
  pile: ReadonlySet<string> | undefined;
}

const pileSteps = (steps: readonly LookStep[], pile: ReadonlySet<string>): number =>
  steps.filter((step) => step.polish && pile.has(step.polish.id)).length;

function emptyStep(step: LookTemplateStep, alternatives: Polish[]): LookStep {
  return {
    role: step.role,
    label: step.label,
    targetHex: step.hex,
    ...(step.colorName ? { targetName: step.colorName } : {}),
    hex: step.hex,
    polish: null,
    source: "template",
    distance: null,
    alternatives,
  };
}

function filledStep(step: LookTemplateStep, scored: Scored, source: LookStepSource, alternatives: Polish[]): LookStep {
  return {
    role: step.role,
    label: step.label,
    targetHex: step.hex,
    ...(step.colorName ? { targetName: step.colorName } : {}),
    hex: scored.candidate.hex,
    polish: scored.candidate.polish,
    source,
    distance: Math.round(scored.distance * 10_000) / 10_000,
    alternatives,
  };
}

/** The polish for a step from its two sorted lists: a guessed color only when neither has a measured one. */
function pickSource(owned: readonly Scored[], catalog: readonly Scored[]): "owned" | "catalog" | null {
  if (owned[0] && !owned[0].candidate.estimated) return "owned";
  if (catalog[0] && !catalog[0].candidate.estimated) return "catalog";
  return owned[0] ? "owned" : catalog[0] ? "catalog" : null;
}

const asSwaps = (list: readonly Scored[]): Polish[] =>
  // Extra headroom: alternatives used by other steps are filtered out at the end.
  list.slice(0, MAX_STEP_ALTERNATIVES * 2).map((s) => s.candidate.polish);

/** Whether a base or accent is close enough for this template; toppers are picked by finish. */
const closeEnough = (template: LookTemplate) => (scored: Scored) => scored.distance <= (template.maxDistance ?? Infinity);

/** One look from a template, or null: with `ctx.include`, in the first step that has a place for it. */
function buildLook(template: LookTemplate, ctx: BuildContext): Look | null {
  const { include } = ctx;
  if (!include) return buildLookWith(template, ctx, null);
  if (ctx.vibe.ownedOnly && !isOwnedPolish(include.polish)) return null;
  const kept = ctx.includeSteps[template.id];
  const places = templateSteps(template, ctx.vibe, ctx.includeToppers)
    .filter((step) => (step.role === "topper") === isTopOnly(include) && (kept === undefined || step.label === kept))
    .sort((a, b) => dist(include.hex, a.hex) - dist(include.hex, b.hex));
  for (const place of places) {
    const look = buildLookWith(template, ctx, place);
    if (look) return look;
  }
  return null;
}

/**
 * Build one look from a template, or null when it can't be built (owned-only, or no diverse base). `place`
 * is the step that gets `ctx.include`; null when it does not, or there is none.
 */
function buildLookWith(template: LookTemplate, ctx: BuildContext, place: LookTemplateStep | null): Look | null {
  const { vibe } = ctx;
  const include = place && ctx.include;
  const steps = templateSteps(template, vibe, ctx.includeToppers);
  const baseStep = steps.find((s) => s.role === "base");
  if (!baseStep) return null;
  // No glitter-on-glitter: a look with a topper step never gets a glitter base.
  const hasTopper = steps.some((s) => s.role === "topper");
  // The included polish is spoken for: no other step takes it or offers it as a swap.
  const used = new Set<string>(include ? [include.polish.id] : []);
  const includeSource = include && isOwnedPolish(include.polish) ? "owned" : "catalog";
  const out: LookStep[] = [];
  const close = closeEnough(template);
  const baseColors = stepColors(template, baseStep);
  /** What an accent of this look may be close to, on a base of `baseHex`. */
  const accentTargets = (step: LookTemplateStep, baseHex: string) => {
    const harmony = step.harmony ?? "fixed";
    return [...stepColors(template, step), ...(harmony === "fixed" ? [] : generateHarmonyColors(baseHex, harmony))];
  };
  /** An accent that has to be in the look decides which bases it can have. */
  const suitsInclude = (baseHex: string) => {
    if (!include || place?.role !== "accent") return true;
    const scored = scoreAccent(include, place, accentTargets(place, baseHex), baseHex);
    return scored !== null && close(scored);
  };

  // Base.
  const baseRanked = sortScored(
    ctx.owned
      .filter((c) => !isTopOnly(c) && !used.has(c.polish.id) && !ctx.usedIds.has(c.polish.id) && !(hasTopper && c.family === "glitter"))
      .map((c) => scoreBase(c, baseStep, baseColors, vibe))
      .filter((s) => s.score <= BASE_MAX_DISTANCE && close(s) && suitsInclude(s.candidate.hex))
      .map((s) => withSkinTone(s, ctx.skinTone))
      .filter((s) => diverseFrom(s.candidate.hex, s.candidate.family, s.candidate.polish.id, ctx.chosenBases))
  );
  const includedBase = include && place === baseStep ? scoreBase(include, baseStep, baseColors, vibe) : null;
  // As far as any owned base, or any to buy, may be.
  const includeMax = includeSource === "owned" ? BASE_MAX_DISTANCE : CATALOG_MAX_DISTANCE;
  if (includedBase && (includedBase.distance > includeMax || !close(includedBase) || (hasTopper && include!.family === "glitter"))) return null;
  if (!includedBase && baseRanked.length === 0 && vibe.ownedOnly) return null;
  // Looked at only when the collection has no measured base.
  const baseCatalog =
    includedBase || vibe.ownedOnly || (baseRanked[0] && !baseRanked[0].candidate.estimated)
      ? []
      : sortScored(
          ctx.catalog
            .filter((c) => !isTopOnly(c) && !used.has(c.polish.id) && !(hasTopper && c.family === "glitter"))
            .map((c) => scoreBase(c, baseStep, baseColors, vibe))
            .filter((s) => s.score <= CATALOG_MAX_DISTANCE && close(s) && suitsInclude(s.candidate.hex))
            .map((s) => withSkinTone(s, ctx.skinTone))
            .filter((s) => diverseFrom(s.candidate.hex, s.candidate.family, s.candidate.polish.id, ctx.chosenBases))
        );
  const baseSource = pickSource(baseRanked, baseCatalog);
  let baseHex: string;
  let baseFamily: string | undefined;
  if (includedBase) {
    out.push(filledStep(baseStep, includedBase, includeSource, asSwaps(baseRanked)));
    baseHex = includedBase.candidate.hex;
    baseFamily = includedBase.candidate.family;
  } else if (baseSource === "owned") {
    // With a skin tone the near-ties narrow to the best adjusted scores, so the preference decides
    // among equally good bases and the seed only breaks what is still tied.
    const tieBand = ctx.skinTone ? SKIN_TIE_BAND : BASE_TIE_BAND;
    const best = baseRanked[0];
    const ties = baseRanked.filter(
      ({ candidate, score }) =>
        candidate.inPile === best.candidate.inPile && candidate.estimated === best.candidate.estimated && score <= best.score + tieBand
    );
    const pick = ties[Math.floor(seededRandom(ctx.seed, template.id)() * ties.length)];
    out.push(filledStep(baseStep, pick, "owned", asSwaps(baseRanked.filter((s) => s !== pick))));
    used.add(pick.candidate.polish.id);
    baseHex = pick.candidate.hex;
    baseFamily = pick.candidate.family;
  } else if (baseSource === "catalog") {
    const pick = baseCatalog[0];
    out.push(filledStep(baseStep, pick, "catalog", asSwaps(baseRanked)));
    used.add(pick.candidate.polish.id);
    baseHex = pick.candidate.hex;
    baseFamily = pick.candidate.family;
  } else {
    if (!diverseFrom(baseStep.hex, undefined, null, ctx.chosenBases)) return null;
    out.push(emptyStep(baseStep, []));
    baseHex = baseStep.hex;
    baseFamily = undefined;
  }

  // Accents and topper, in template order.
  for (const step of steps) {
    if (step.role === "base") continue;
    if (step.role === "topper" && baseFamily === "glitter") continue;

    let rank: (c: Candidate) => Scored | null;
    // Accents are never a polish an earlier look used (toppers may repeat: few people own many).
    if (step.role === "accent") {
      const targets = accentTargets(step, baseHex);
      const otherAccents = out.filter((s) => s.role === "accent").map((s) => s.hex);
      // The accent that has to be in the look comes first, also when its step is a later one.
      if (include && place?.role === "accent" && step !== place) otherAccents.push(include.hex);
      rank = (c) => {
        const scored =
          isTopOnly(c) || ctx.usedIds.has(c.polish.id) ? null : scoreAccent(c, step, targets, baseHex, otherAccents);
        return scored && close(scored) ? withSkinTone(scored, ctx.skinTone) : null;
      };
    } else {
      rank = (c) => scoreTopper(c, step);
    }

    const included = include && step === place ? rank(include) : null;
    if (include && step === place && !included) return null;
    const ownedRanked = sortScored(
      ctx.owned.filter((c) => !used.has(c.polish.id)).flatMap((c) => rank(c) ?? [])
    );
    if (included) {
      out.push(filledStep(step, included, includeSource, asSwaps(ownedRanked)));
      continue;
    }
    if (ownedRanked.length === 0 && vibe.ownedOnly) {
      if (step.optional || step.role === "topper") continue;
      return null;
    }
    const catalogRanked =
      vibe.ownedOnly || (ownedRanked[0] && !ownedRanked[0].candidate.estimated)
        ? []
        : sortScored(
            ctx.catalog
              .filter((c) => !used.has(c.polish.id))
              .flatMap((c) => {
                const scored = rank(c);
                return scored && scored.distance <= CATALOG_MAX_DISTANCE ? [scored] : [];
              })
          );
    const source = pickSource(ownedRanked, catalogRanked);
    if (!source) {
      out.push(emptyStep(step, []));
      continue;
    }
    const pick = source === "owned" ? ownedRanked[0] : catalogRanked[0];
    out.push(filledStep(step, pick, source, asSwaps(source === "owned" ? ownedRanked.slice(1) : ownedRanked)));
    used.add(pick.candidate.polish.id);
  }

  if (ctx.pile && pileSteps(out, ctx.pile) === 0) return null;

  // A swap never offers a polish another step of this look already uses.
  const finalSteps = out.map((step) => ({
    ...step,
    alternatives: step.alternatives.filter((alt) => !used.has(alt.id)).slice(0, MAX_STEP_ALTERNATIVES),
  }));
  const ownedSteps = finalSteps.filter((s) => s.source === "owned").length;
  return {
    templateId: template.id,
    name: template.name,
    description: describeLook(finalSteps),
    difficulty: template.difficulty,
    minutes: template.minutes,
    steps: finalSteps,
    ownedSteps,
    missingSteps: finalSteps.length - ownedSteps,
  };
}

/**
 * Three (or `count`) diverse looks for a vibe. Pure: the same input gives the same looks.
 */
export function recommendLooks(input: RecommendLooksInput): LooksResult {
  const count = input.count ?? LOOK_COUNT;
  const owned = input.polishes.filter(isOwnedPolish).flatMap((p) => toCandidate(p, input.pile) ?? []);
  const ownedIds = new Set(owned.map((c) => c.polish.id));
  const catalog = (input.catalog ?? [])
    .filter((p) => !isOwnedPolish(p) && !ownedIds.has(p.id))
    .flatMap((p) => toCandidate(p) ?? []);

  const templates = input.templates ?? LOOK_TEMPLATES;
  const random = seededRandom(input.seed, "templates");
  const jitter = new Map(templates.map((t) => [t.id, random() * TEMPLATE_JITTER]));

  const include = input.include ? toCandidate(input.include) : null;
  if (input.include && !include) return { looks: [], shortfall: true, ownedCount: owned.length };
  const ctx: BuildContext = {
    vibe: input.vibe,
    owned,
    catalog,
    chosenBases: [],
    usedIds: new Set(),
    seed: input.seed,
    // A look with a topper has a step for it, whatever is said about toppers in general.
    includeToppers: (input.includeToppers ?? true) || Boolean(include && isTopOnly(include)),
    include,
    includeSteps: input.includeSteps ?? {},
    pile: input.pile,
    skinTone: input.skinTone ?? input.vibe.skinTone ?? null,
  };
  const fixed = input.templateIds;
  const remaining = fixed
    ? fixed.flatMap((id) => templates.find((t) => t.id === id) ?? [])
    : [...templates];
  const looks: Look[] = [];

  while (looks.length < count && remaining.length > 0) {
    let best: { look: Look; template: LookTemplate; rank: number } | null = null;
    // A fixed list is taken in its order, one template per round.
    for (const template of fixed ? remaining.slice(0, 1) : remaining) {
      const look = buildLook(template, ctx);
      if (!look) continue;
      const rank =
        vibeScore(template, input.vibe) +
        (jitter.get(template.id) ?? 0) +
        (look.steps[0].source === "owned" ? OWNED_BASE_BONUS : 0) +
        (OWNED_BONUS * look.ownedSteps) / look.steps.length +
        (input.pile ? (OWNED_BONUS * pileSteps(look.steps, input.pile)) / look.steps.length : 0);
      if (!best || rank > best.rank) best = { look, template, rank };
    }
    if (!best) {
      if (!fixed) break;
      remaining.shift();
      continue;
    }
    looks.push(best.look);
    remaining.splice(remaining.indexOf(best.template), 1);
    if (input.templates) continue;
    for (const { polish } of best.look.steps) {
      if (polish && polish.id !== include?.polish.id && !input.pile?.has(polish.id)) ctx.usedIds.add(polish.id);
    }
    const base = best.look.steps.find((s) => s.role === "base")!;
    if (include && base.polish?.id === include.polish.id) continue;
    const baseFinishes = base.polish ? resolvePolishFinishes(base.polish).map((f) => f.toLowerCase()) : [];
    ctx.chosenBases.push({
      id: base.polish?.id ?? null,
      hex: base.hex,
      family: baseFinishes[0] ? finishFamily(baseFinishes[0]) : undefined,
    });
  }

  return { looks, shortfall: looks.length < count, ownedCount: owned.length };
}

/**
 * The second pass of a two-pass client: the looks of `first` (built from the collection alone) with
 * their gaps filled from `input.catalog`. The same looks in the same order: with catalog rows the
 * ranking can differ, and a look must not turn into another one on screen. One that the new rows
 * leave no room for stays as it was.
 */
export function fillLooks(first: LooksResult, input: Omit<RecommendLooksInput, "templateIds" | "count" | "includeSteps">): LooksResult {
  if (!input.catalog?.length) return first;
  const included = (look: Look) => look.steps.filter((s) => s.polish && s.polish.id === input.include?.id).map((s) => [look.templateId, s.label]);
  const { looks } = recommendLooks({
    ...input,
    count: first.looks.length,
    templateIds: first.looks.map((l) => l.templateId),
    includeSteps: Object.fromEntries(first.looks.flatMap(included)),
  });
  const filled = new Map(looks.map((l) => [l.templateId, l]));
  return { ...first, looks: first.looks.map((l) => filled.get(l.templateId) ?? l) };
}

/** Manicure role for a look step ("base" in a look is the color coat, not a base coat). */
export function maniRoleForStep(role: LookStepRole): ManicurePolishRole {
  return role === "base" ? "color" : role;
}

/** Owned steps of a look as mani-log entries ("Wear this"); steps to add are skipped. */
export function maniEntriesForLook(look: Pick<Look, "steps">): { shadeId: string; role: ManicurePolishRole }[] {
  return look.steps
    .filter((s) => s.source === "owned" && s.polish)
    .map((s) => ({ shadeId: s.polish!.id, role: maniRoleForStep(s.role) }));
}

/** The step's color is only a guess from its polish's name: show "Estimated color" with it. */
export function isEstimatedStep(step: Pick<LookStep, "polish">): boolean {
  return step.polish !== null && isEstimatedDisplayHex(step.polish);
}

export interface LookCatalogQueries {
  /**
   * Color families of the color steps no owned polish filled, or only one whose color is a guess
   * (unique, first-seen order).
   */
  families: ColorFamily[];
  /**
   * The target hexes of those steps per family (uppercase, unique, sorted), sent as `?nearHex=`
   * so each family query returns the catalog shades nearest the gaps, not just the newest ones.
   */
  targetsByFamily: Partial<Record<ColorFamily, string[]>>;
  /** Whether any topper step needs a catalog topper. */
  toppers: boolean;
}

/** What to fetch from the catalog to fill the looks' gaps (or, with `includeOwned`, to offer substitutes for every step). */
export function catalogQueriesForLooks(
  looks: readonly Pick<Look, "steps">[],
  options: { includeOwned?: boolean } = {}
): LookCatalogQueries {
  const families: ColorFamily[] = [];
  const targetsByFamily: Partial<Record<ColorFamily, string[]>> = {};
  let toppers = false;
  for (const step of looks.flatMap((l) => l.steps)) {
    if (step.source === "owned" && !options.includeOwned && !isEstimatedStep(step)) continue;
    if (step.role === "topper") {
      toppers = true;
      continue;
    }
    const family = classifyHexColorFamily(step.targetHex);
    if (!family) continue;
    if (!families.includes(family)) families.push(family);
    const targets = (targetsByFamily[family] ??= []);
    const hex = step.targetHex.toUpperCase();
    if (!targets.includes(hex)) targets.push(hex);
  }
  for (const targets of Object.values(targetsByFamily)) targets?.sort();
  return { families, targetsByFamily, toppers };
}

/**
 * "Swap": replace the polish of the step at `index` (a look can have two accents, so steps are
 * addressed by position, not role) with one of its alternatives. The previous polish becomes the
 * first alternative, also when it is one to buy, so every swap can be undone. Returns a new look.
 */
export function applyStepSwap(look: Look, index: number, polish: Polish): Look {
  const step = look.steps[index];
  if (!step) return look;
  const hex = resolveDisplayHex(polish);
  const previous = step.polish ? [step.polish] : [];
  const alternatives = [...previous, ...step.alternatives.filter((a) => a.id !== polish.id)].slice(0, MAX_STEP_ALTERNATIVES);
  const nextStep: LookStep = {
    ...step,
    polish,
    source: isOwnedPolish(polish) ? "owned" : "catalog",
    hex: hex && HEX_RE.test(hex) ? hex.toUpperCase() : step.targetHex,
    distance: hex && HEX_RE.test(hex) ? Math.round(colorDistance(hex, step.targetHex) * 10_000) / 10_000 : null,
    alternatives,
  };
  const steps = look.steps.map((s, i) => (i === index ? nextStep : s));
  const ownedSteps = steps.filter((s) => s.source === "owned").length;
  return { ...look, description: describeLook(steps), steps, ownedSteps, missingSteps: steps.length - ownedSteps };
}

/**
 * Catalog shades to buy for the step at `index` of a look, for the detail drawer's substitutions: up to
 * `MAX_STEP_ALTERNATIVES` non-owned polishes from `pool` nearest the step's target (scored like the
 * recommender: color distance plus finish penalty), within `CATALOG_MAX_DISTANCE`. Never a polish
 * the look already uses or the step already offers, one the user owns, or (for color steps) a topper/flakie. Separate from
 * `recommendLooks` on purpose: loading these never changes which looks are shown.
 */
export function shopCandidatesForStep(
  look: Pick<Look, "templateId" | "steps">,
  index: number,
  pool: readonly Polish[],
  vibe: Vibe,
  templates: readonly LookTemplate[] = LOOK_TEMPLATES
): Polish[] {
  const current = look.steps[index];
  if (!current) return [];
  const { role } = current;
  const template = templates.find((t) => t.id === look.templateId);
  // Role + label is unique within a template (a look may have dropped optional steps, so not the index).
  const templateStep = template
    ? templateSteps(template, vibe).find((s) => s.role === role && s.label === current.label)
    : undefined;
  if (!templateStep) return [];
  const used = new Set([...look.steps.flatMap((s) => (s.polish ? [s.polish.id] : [])), ...current.alternatives.map((a) => a.id)]);
  const colors = stepColors(template!, templateStep);
  const baseHex = look.steps.find((s) => s.role === "base")?.hex ?? templateStep.hex;
  const hasTopper = look.steps.some((s) => s.role === "topper");

  const scored: Scored[] = [];
  for (const row of pool) {
    if (isOwnedPolish(row) || used.has(row.id)) continue;
    const c = toCandidate(row);
    if (!c) continue;
    let s: Scored | null;
    // Same limit `buildLook` applies to catalog picks: the score (distance + finish penalty) for
    // bases, the plain distance for the other steps.
    let within: (scored: Scored) => boolean = (scored) => scored.distance <= CATALOG_MAX_DISTANCE;
    if (role === "topper") s = scoreTopper(c, templateStep);
    else if (isTopOnly(c)) s = null;
    else if (role === "base") {
      // No glitter-on-glitter: a look with a topper step never gets a glitter base.
      s = hasTopper && c.family === "glitter" ? null : scoreBase(c, templateStep, colors, vibe);
      within = (scored) => scored.score <= CATALOG_MAX_DISTANCE;
    } else {
      const otherAccents = look.steps.filter((st, i) => i !== index && st.role === "accent").map((st) => st.hex);
      s = scoreAccent(c, templateStep, colors, baseHex, otherAccents);
    }
    if (s && within(s) && (role === "topper" || closeEnough(template!)(s))) scored.push(s);
  }
  return sortScored(scored)
    .slice(0, MAX_STEP_ALTERNATIVES)
    .map((s) => s.candidate.polish);
}
