import {
  DEFAULT_VIBE,
  LOOK_FINISHES,
  LOOK_MOODS,
  LOOK_OCCASIONS,
  SKIN_DEPTHS,
  SKIN_UNDERTONES,
  skinToneFrom,
  type LookFinish,
  type LookMood,
  type LookOccasion,
  type SkinDepth,
  type SkinUndertone,
  type Vibe,
} from "./looks";
import { parsePositiveInt, type ReadableParams } from "./polish-list-url";
import { DEFAULT_COLOR_SEARCH_STATE, MAX_PALETTE_ANCHORS, colorSearchHref, parseHexParam } from "./color-search-url";
import type { LookStep } from "./looks";
import { formatLookSwaps, parseLookSwaps, type LookSwap } from "./looks-swaps";

/**
 * URL state for `/polishes/looks`: `occasion`, `mood`, `finish` (omitted = any), `owned=1`,
 * `toppers=0` (Include toppers off, #386), `undertone` / `depth` (skin tone; either one sets the
 * other to its no-preference value, so `?undertone=warm` is warm + medium), `with` (a polish id: only looks
 * with that polish, #1015) and `seed` (Shuffle). Defaults are omitted so the bare
 * route is the default vibe and links made before a field existed keep their meaning; back/forward
 * and shared links reproduce the same looks because the recommender is seeded.
 */
export interface LooksState {
  vibe: Vibe;
  seed: number;
  /** Include toppers (default on). Kept out of `Vibe` because saved looks store the vibe. */
  toppers: boolean;
  /** Id of the polish every look must have ("Looks with this polish"); null for any. */
  withPolish: string | null;
}

export const DEFAULT_LOOKS_SEED = 1;

export const DEFAULT_LOOKS_STATE: LooksState = { vibe: DEFAULT_VIBE, seed: DEFAULT_LOOKS_SEED, toppers: true, withPolish: null };

function pick<T extends string>(values: readonly T[], raw: string | null): T | null {
  const value = raw?.trim().toLowerCase();
  return value && (values as readonly string[]).includes(value) ? (value as T) : null;
}

export function parseLooksState(params: ReadableParams): LooksState {
  const owned = params.get("owned")?.trim().toLowerCase();
  const toppers = params.get("toppers")?.trim().toLowerCase();
  const skinTone = skinToneFrom(
    pick<SkinUndertone>(SKIN_UNDERTONES, params.get("undertone")),
    pick<SkinDepth>(SKIN_DEPTHS, params.get("depth"))
  );
  const withPolish = params.get("with");
  return {
    vibe: {
      occasion: pick<LookOccasion>(LOOK_OCCASIONS, params.get("occasion")) ?? DEFAULT_VIBE.occasion,
      mood: pick<LookMood>(LOOK_MOODS, params.get("mood")) ?? DEFAULT_VIBE.mood,
      finish: pick<LookFinish>(LOOK_FINISHES, params.get("finish")),
      ownedOnly: owned === "1" || owned === "true",
      ...(skinTone ? { skinTone } : {}),
    },
    seed: parsePositiveInt(params.get("seed"), DEFAULT_LOOKS_SEED),
    toppers: !(toppers === "0" || toppers === "false"),
    withPolish: withPolish && /^[1-9]\d{0,17}$/.test(withPolish) ? withPolish : null,
  };
}

export type LooksView = "vibe" | "trending" | "saved";

/**
 * What is open on the page, beside the vibe: the swaps, the tab (`view=trending` / `view=saved`) and
 * what is open in it, a trend set (`set=<id>`) or a saved look (`look=<key>`). Kept in the URL so a
 * trip to a polish page and back finds it.
 */
export interface LooksPlace {
  swaps: readonly LookSwap[];
  view: LooksView;
  /** Id of the open trend set; null opens the first. */
  trendId: string | null;
  /** Key of the open saved look. */
  openLook: string | null;
}

const LOOK_KEY = /^[a-z0-9-]{1,40}:[\d,-]{1,120}$/;

export function parseLooksPlace(params: ReadableParams): LooksPlace {
  const view = pick<LooksView>(["trending", "saved"], params.get("view")) ?? "vibe";
  const key = params.get("look");
  const trendId = params.get("set");
  return {
    swaps: parseLookSwaps(params),
    view,
    trendId: view === "trending" && trendId && /^[a-z0-9-]{1,30}$/.test(trendId) ? trendId : null,
    openLook: view === "saved" && key && LOOK_KEY.test(key) ? key : null,
  };
}

/** The page's own query: the vibe (`buildLooksQueryString`) and what is open. */
export function buildLooksPageQuery(state: LooksState, place: LooksPlace): string {
  const params = new URLSearchParams(buildLooksQueryString(state));
  if (place.swaps.length > 0) params.set("swap", formatLookSwaps(place.swaps));
  if (place.view !== "vibe") params.set("view", place.view);
  if (place.view === "trending" && place.trendId) params.set("set", place.trendId);
  if (place.view === "saved" && place.openLook) params.set("look", place.openLook);
  return params.toString();
}

/** Canonical query string of the vibe (defaults omitted): what a shared link carries. */
export function buildLooksQueryString(state: LooksState): string {
  const params = new URLSearchParams();
  if (state.vibe.occasion !== DEFAULT_VIBE.occasion) params.set("occasion", state.vibe.occasion);
  if (state.vibe.mood !== DEFAULT_VIBE.mood) params.set("mood", state.vibe.mood);
  if (state.vibe.finish) params.set("finish", state.vibe.finish);
  if (state.vibe.ownedOnly) params.set("owned", "1");
  if (!state.toppers) params.set("toppers", "0");
  if (state.vibe.skinTone) {
    params.set("undertone", state.vibe.skinTone.undertone);
    params.set("depth", state.vibe.skinTone.depth);
  }
  if (state.withPolish) params.set("with", state.withPolish);
  if (state.seed !== DEFAULT_LOOKS_SEED) params.set("seed", String(state.seed));
  return params.toString();
}

/**
 * The shareable link for a vibe: the page URL with the vibe and seed (nothing personal). The
 * recipient sees the same vibe built from their own collection, not this person's polishes.
 */
export function lookShareUrl(origin: string, pathname: string, state: LooksState): string {
  // Skin tone is personal, and the polish may be the user's own: both stay out of the copied link.
  const qs = buildLooksQueryString({ ...state, withPolish: null, vibe: { ...state.vibe, skinTone: null } });
  return `${origin}${pathname}${qs ? `?${qs}` : ""}`;
}

/** "Looks with this polish", from the polish's page. */
export function looksWithPolishHref(polishId: string): string {
  return `/polishes/looks?${buildLooksQueryString({ ...DEFAULT_LOOKS_STATE, withPolish: polishId })}`;
}

/** The shareable link for a trend set: the recipient sees it built from their own collection. */
export function trendShareUrl(origin: string, pathname: string, trendId: string): string {
  return `${origin}${pathname}?${new URLSearchParams({ view: "trending", set: trendId })}`;
}

/**
 * "Open in Color Lab" (#386): `/polishes/search` seeded with a look's palette. The wheel starts on
 * the base color, every step's hex (base, accent, topper; deduplicated, in step order) becomes a
 * focused color, and `returnTo` (this page with its vibe + seed + toppers) gives the search page a
 * "Back to Looks" link.
 */
export function lookColorLabHref(steps: readonly Pick<LookStep, "role" | "hex">[], returnTo: string | null): string {
  const palette: string[] = [];
  for (const step of steps) {
    const hex = parseHexParam(step.hex);
    if (hex && !palette.includes(hex)) palette.push(hex);
  }
  const base = steps.find((s) => s.role === "base");
  return colorSearchHref({
    ...DEFAULT_COLOR_SEARCH_STATE,
    // A look is a palette: open on the harmonies, not on the base color's closest polishes.
    harmony: "all",
    color: parseHexParam(base?.hex) ?? palette[0] ?? null,
    paletteAnchors: palette.slice(0, MAX_PALETTE_ANCHORS),
    returnTo,
  });
}

/** Color search for one color of a look, with the way back to it. */
export function colorSearchHrefFor(hex: string, returnTo: string | null): string {
  return colorSearchHref({ ...DEFAULT_COLOR_SEARCH_STATE, color: parseHexParam(hex), returnTo });
}
