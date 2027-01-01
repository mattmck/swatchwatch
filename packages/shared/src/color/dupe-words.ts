/**
 * What the apps say about owned dupes, and which of them may stop an add (#1041, #1051, #1088). Only
 * `isStoppingDupe` decides that a question is asked; a merely similar color is said on the page and never
 * called a dupe (`docs/agents/color.md`, Dupes).
 */
import type { PolishDupe, PolishDupesResponse } from "../types/dupes";
import { DUPE_STOP_GRADE, isStoppingDupe } from "./dupes";

type Counts = Pick<PolishDupesResponse, "dupeCount" | "highCount">;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Similar to 3 you own", for a count of similar colors; null for none. */
export function similarText(similarCount: number | null | undefined): string | null {
  return similarCount ? `Similar to ${similarCount} you own` : null;
}

/** "You own 1 close dupe and 2 similar colors", or only "Similar to 3 you own"; null when there is nothing like it. */
export function dupeCalloutText(response: Counts | null | undefined): string | null {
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
export function splitDupes(response: (Counts & Pick<PolishDupesResponse, "dupes">) | null | undefined): {
  stopping: PolishDupe[];
  stoppingCount: number;
  similar: PolishDupe[];
  similarCount: number;
} {
  if (!response) return { stopping: [], stoppingCount: 0, similar: [], similarCount: 0 };
  const stoppingCount = DUPE_STOP_GRADE === "high" ? response.highCount : response.dupeCount;
  return {
    stopping: response.dupes.filter(isStoppingDupe),
    stoppingCount,
    similar: response.dupes.filter((dupe) => !isStoppingDupe(dupe)),
    similarCount: response.dupeCount - stoppingCount,
  };
}

/** An add goes on without the dupe check after this long: a slow answer never blocks it. */
export const ADD_GUARD_TIMEOUT_MS = 2000;
