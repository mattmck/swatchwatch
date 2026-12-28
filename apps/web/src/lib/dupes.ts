import {
  DUPE_LIMITS,
  DUPE_STOP_GRADE,
  type DupeGrade,
  type FinishCompatibility,
  type Polish,
  type PolishDupe,
  type PolishDupeHint,
  type PolishDupesBatchResponse,
  type PolishDupesResponse,
  isStoppingDupe,
  resolveProductCategory,
} from "swatchwatch-shared";
import { detailHref } from "./detail-href";

/**
 * Client helpers for the dupe finder (#265). Pure (the API calls are injected), so the
 * add-guard (#266) and the Rapid Add verdict card (#21) can reuse them.
 *
 * API: `getPolishDupes(id)` / `getPolishDupeHints(ids)` in `./api`. Hook: `useDupeHints` in
 * `@/hooks/use-dupe-hints`.
 */

/** Without a color of its own, which would stand beside the polish's: the closer grade is the stronger one. */
export const DUPE_GRADE_META: Record<DupeGrade, { label: string; badgeClassName: string; description: string }> = {
  high: {
    label: "Close dupe",
    badgeClassName: "border border-foreground/70 bg-card font-semibold text-foreground",
    description: "Reads as the same color",
  },
  medium: {
    label: "Similar",
    badgeClassName: "border border-border bg-card font-medium text-muted-foreground",
    description: "A similar color, or the same color in another finish",
  },
};

export const FINISH_COMPATIBILITY_LABELS: Record<FinishCompatibility, string> = {
  same: "Same finish",
  compatible: "Similar finish",
  different: "Different finish",
  unknown: "Finish unknown",
};

/**
 * Ids of the rows that should show a dupe hint: anything the user does not own yet that can have
 * dupes at all (color polishes and toppers; coats, treatments and accessories never do, #349).
 */
export function dupeHintShadeIds(
  polishes: readonly (Pick<Polish, "id" | "status"> & Partial<Pick<Polish, "productCategory">>)[]
): string[] {
  const ids: string[] = [];
  for (const polish of polishes) {
    if (polish.status === "owned") continue;
    const category = resolveProductCategory(polish.productCategory);
    if (category !== "color" && category !== "topper") continue;
    if (!ids.includes(polish.id)) ids.push(polish.id);
  }
  return ids;
}

/** Split ids into request-sized chunks (default `DUPE_LIMITS.batchMaxShadeIds`). */
export function chunkShadeIds(ids: readonly string[], size: number = DUPE_LIMITS.batchMaxShadeIds): string[][] {
  const chunkSize = Math.max(1, Math.floor(size));
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += chunkSize) {
    chunks.push(ids.slice(i, i + chunkSize));
  }
  return chunks;
}

/**
 * Fetch dupe hints for any number of shade ids: chunks to the batch cap, runs the chunks in
 * parallel and merges the results (keyed by shade id; ids the API omitted stay absent).
 */
export async function fetchDupeHints(
  shadeIds: readonly string[],
  fetchBatch: (ids: string[]) => Promise<PolishDupesBatchResponse>
): Promise<Record<string, PolishDupeHint>> {
  const unique = Array.from(new Set(shadeIds));
  if (unique.length === 0) return {};
  const responses = await Promise.all(chunkShadeIds(unique).map((chunk) => fetchBatch(chunk)));
  return Object.assign({}, ...responses.map((response) => response.results)) as Record<string, PolishDupeHint>;
}

/**
 * Hints from an earlier fetch that are still worth showing while a refetch for `shadeIds` is in
 * flight (#330): only entries for ids still in the list, so the badges of rows that stay put do
 * not blink out when another row changes, while hints for rows that left the page are dropped.
 * Returns `previous` itself when nothing needs dropping (keeps the reference stable).
 */
export function keepDupeHints(
  previous: Readonly<Record<string, PolishDupeHint>>,
  shadeIds: readonly string[]
): Record<string, PolishDupeHint> {
  const wanted = new Set(shadeIds);
  const keys = Object.keys(previous);
  if (keys.every((id) => wanted.has(id))) return previous as Record<string, PolishDupeHint>;
  const kept: Record<string, PolishDupeHint> = {};
  for (const id of keys) {
    if (wanted.has(id)) kept[id] = previous[id];
  }
  return kept;
}

/** Short row hint ("Dupe owned" / "Similar to 3 you own"), or null when there is nothing like it. */
export function dupeHintLabel(hint: PolishDupeHint | null | undefined): string | null {
  if (!hint?.best) return null;
  return hint.best.grade === "high" ? "Dupe owned" : similarText(hint.dupeCount);
}

/**
 * The row hint in full, naming the closest owned polish: its tooltip and spoken name, which begins
 * with the words on screen so that voice control finds it.
 */
export function dupeHintTitle(hint: PolishDupeHint | null | undefined): string | null {
  const label = dupeHintLabel(hint);
  if (!hint?.best || !label) return null;
  const { best } = hint;
  const others = hint.dupeCount - 1;
  const more = others > 0 ? `, and ${others} more` : "";
  return `${label}: ${best.brand} ${best.name}, ${FINISH_COMPATIBILITY_LABELS[best.finishCompatibility].toLowerCase()}${more}`;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Similar to 3 you own", for a count of similar colors; null for none. */
export function similarText(similarCount: number | null | undefined): string | null {
  return similarCount ? `Similar to ${similarCount} you own` : null;
}

/** Detail-page callout headline, e.g. "You own 2 close dupes"; null when there is nothing like it. */
export function dupeCalloutText(response: Pick<PolishDupesResponse, "dupeCount" | "highCount"> | null | undefined): string | null {
  if (!response || response.dupeCount <= 0) return null;
  const { dupeCount, highCount } = response;
  if (highCount === 0) return similarText(dupeCount);
  const close = `You own ${count(highCount, "close dupe", "close dupes")}`;
  const similar = dupeCount - highCount;
  return similar > 0 ? `${close} and ${count(similar, "similar color", "similar colors")}` : close;
}

/**
 * The part of an answer that may stop an add (`DUPE_STOP_GRADE`) and the part that is only worth a
 * line on the page. `stopping` and `similar` hold what the answer listed, the counts are for all.
 */
export function splitDupes(response: Pick<PolishDupesResponse, "dupes" | "dupeCount" | "highCount">): {
  stopping: PolishDupe[];
  stoppingCount: number;
  similar: PolishDupe[];
  similarCount: number;
} {
  const stoppingCount = DUPE_STOP_GRADE === "high" ? response.highCount : response.dupeCount;
  return {
    stopping: response.dupes.filter(isStoppingDupe),
    stoppingCount,
    similar: response.dupes.filter((dupe) => !isStoppingDupe(dupe)),
    similarCount: response.dupeCount - stoppingCount,
  };
}

/**
 * Verdict shared by the add-guard and the Rapid Add card: `dupe-owned` when the best owned
 * dupe is HIGH, `near-dupe-owned` for MEDIUM, `none` otherwise.
 */
export type DupeVerdictKind = "dupe-owned" | "near-dupe-owned" | "none";

export function dupeVerdict(
  source: { best: PolishDupe | null } | { dupes: PolishDupe[] } | null | undefined
): { kind: DupeVerdictKind; best: PolishDupe | null } {
  if (!source) return { kind: "none", best: null };
  const best = "best" in source ? source.best : (source.dupes[0] ?? null);
  if (!best) return { kind: "none", best: null };
  return { kind: best.grade === "high" ? "dupe-owned" : "near-dupe-owned", best };
}

/** Detail-page link for a dupe; `returnTo` defaults to the current page (see `detailHref`, #348). */
export function dupeHref(dupe: Pick<PolishDupe, "shadeId">, returnTo?: string | null): string {
  return detailHref(dupe.shadeId, returnTo);
}

/**
 * Why the dupe check had nothing to compare, for the polish page; null when it ran, or for a coat,
 * treatment or accessory, which never has dupes. A color guessed from the shade's name is never
 * compared (#832), so an empty list then does not mean "no dupes".
 */
export function dupesUncheckedText(
  response: Pick<PolishDupesResponse, "target"> | null | undefined,
  productCategory: unknown
): string | null {
  const category = resolveProductCategory(productCategory);
  if (!response || (category !== "color" && category !== "topper")) return null;
  switch (response.target.displayHexSource) {
    case "none":
      return "This polish has no known color yet, so it can't be compared with the ones you own.";
    case "name":
      return "This polish's color is only a guess from its name, so it isn't compared with the ones you own.";
    default:
      return null;
  }
}
