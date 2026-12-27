import type { PolishFilters } from "../types/polish";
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

/**
 * One request per color family with a gap (`category=color`, so coats, treatments and toppers cannot
 * use up the rows) and one for toppers (`category=topper`). With `includeOwned`, one for every step's
 * color, to offer substitutes.
 */
export function lookFillQueries(
  looks: readonly Pick<Look, "steps">[],
  options: { includeOwned?: boolean } = {}
): LookFillQuery[] {
  const { families, targetsByFamily } = catalogQueriesForLooks(looks, options);
  const queries: LookFillQuery[] = families.slice(0, MAX_FAMILY_QUERIES).map((family) => {
    const nearHex = (targetsByFamily[family] ?? []).slice(0, MAX_NEAR_HEX_TARGETS);
    return {
      key: `${family}|${nearHex.join(",")}`,
      filters: { families: [family], categories: ["color"], nearHex, pageSize: LOOK_FILL_PAGE_SIZE },
    };
  });
  const toppers = new Set(
    looks
      .flatMap((look) => look.steps)
      .filter((step) => step.role === "topper" && (options.includeOwned || step.source !== "owned" || isEstimatedStep(step)))
      .map((step) => step.targetHex.toUpperCase())
  );
  if (toppers.size > 0) {
    const nearHex = [...toppers].sort().slice(0, MAX_NEAR_HEX_TARGETS);
    queries.push({
      key: `toppers|${nearHex.join(",")}`,
      filters: { categories: ["topper"], nearHex, pageSize: LOOK_FILL_PAGE_SIZE },
    });
  }
  return queries;
}
