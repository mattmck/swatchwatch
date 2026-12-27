import type { PolishFilters } from "../types/polish";
import { colorsCountedAs } from "./counts-as";
import { catalogQueriesForLooks, isEstimatedStep, type Look } from "./recommend";

/**
 * The `GET /api/polishes` requests that fill the gaps of a set of looks. The API ranks each of them
 * by color (`nearHex`) over the whole catalog, so a client never ranks an arbitrary page by color
 * (`docs/agents/color.md`): the recommender only chooses among the shades nearest the gaps.
 */

/** Catalog rows per request. */
export const LOOK_FILL_PAGE_SIZE = 60;
/** The API's `?nearHex=` cap: more gap colors than this in one request only rank on the first ones. */
const MAX_NEAR_HEX_TARGETS = 24;
/** Most color families asked for at once, so an empty collection doesn't fan out too far. */
const MAX_FAMILY_QUERIES = 6;

export interface LookFillQuery {
  /** Stable for the same request: a cache key. */
  key: string;
  filters: PolishFilters;
}

export interface LookFillOptions {
  /** Ask for every step's color, also the owned ones, to offer substitutes. */
  includeOwned?: boolean;
  /**
   * How far a base or accent may be from its target, for looks that promise their colors
   * (`LookTemplate.maxDistance`). Each color is then asked for by itself (a black with its darker
   * ones, `colorsCountedAs`), whatever family its nearest shades are in, and nothing further away comes back.
   */
  maxDistance?: number;
}

/**
 * One request per color family with a gap (`category=color`, so coats, treatments and toppers cannot
 * use up the rows), or per color with `maxDistance`, and one for toppers (`category=topper`).
 */
export function lookFillQueries(looks: readonly Pick<Look, "steps">[], options: LookFillOptions = {}): LookFillQuery[] {
  const { includeOwned, maxDistance } = options;
  const colorsOf = (toppers: boolean) => {
    const steps = looks
      .flatMap((look) => look.steps)
      .filter((step) => (step.role === "topper") === toppers && (includeOwned || step.source !== "owned" || isEstimatedStep(step)));
    return [...new Set(steps.map((step) => step.targetHex.toUpperCase()))].sort().slice(0, MAX_NEAR_HEX_TARGETS);
  };

  const queries: LookFillQuery[] =
    maxDistance === undefined
      ? familyQueries(looks, includeOwned)
      : colorsOf(false).map((hex) => ({
          key: `${hex}|${maxDistance}`,
          filters: { categories: ["color"], nearHex: colorsCountedAs(hex), within: maxDistance, pageSize: LOOK_FILL_PAGE_SIZE },
        }));
  const toppers = colorsOf(true);
  if (toppers.length > 0) {
    queries.push({
      key: `toppers|${toppers.join(",")}`,
      filters: { categories: ["topper"], nearHex: toppers, pageSize: LOOK_FILL_PAGE_SIZE },
    });
  }
  return queries;
}

function familyQueries(looks: readonly Pick<Look, "steps">[], includeOwned?: boolean): LookFillQuery[] {
  const { families, targetsByFamily } = catalogQueriesForLooks(looks, { includeOwned });
  return families.slice(0, MAX_FAMILY_QUERIES).map((family) => {
    const nearHex = (targetsByFamily[family] ?? []).slice(0, MAX_NEAR_HEX_TARGETS);
    return {
      key: `${family}|${nearHex.join(",")}`,
      filters: { families: [family], categories: ["color"], nearHex, pageSize: LOOK_FILL_PAGE_SIZE },
    };
  });
}
