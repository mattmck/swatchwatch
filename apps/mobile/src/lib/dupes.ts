/**
 * What the app says about owned dupes, and which of them may stop an add (web: `lib/dupes.ts`; the rule:
 * `docs/agents/color.md`, Dupes). Only `isStoppingDupe` (shared) decides that a question is asked; a merely
 * similar color is said on the page.
 */
import { DUPE_STOP_GRADE, isStoppingDupe, type DupeGrade, type PolishDupe, type PolishDupesResponse } from "swatchwatch-shared";

export const DUPE_GRADE_LABELS: Record<DupeGrade, string> = { high: "Close dupe", medium: "Similar" };

type Counts = Pick<PolishDupesResponse, "dupeCount" | "highCount">;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The dupes that may stop an add, best first (as many as the answer listed; any there is means that it
 * stops), and how many there are of each kind.
 */
export function splitDupes(response: (Counts & Pick<PolishDupesResponse, "dupes">) | null | undefined): {
  stopping: PolishDupe[];
  stoppingCount: number;
  similarCount: number;
} {
  if (!response) return { stopping: [], stoppingCount: 0, similarCount: 0 };
  const stoppingCount = DUPE_STOP_GRADE === "high" ? response.highCount : response.dupeCount;
  return { stopping: response.dupes.filter(isStoppingDupe), stoppingCount, similarCount: response.dupeCount - stoppingCount };
}

/** "Similar to 3 you own"; null for none. */
export const similarText = (similarCount: number | null | undefined): string | null => (similarCount ? `Similar to ${similarCount} you own` : null);

/** "You own 1 close dupe and 2 similar colors", or only "Similar to 3 you own"; null when there is nothing like it. */
export function dupesTitle(response: Counts | null | undefined): string | null {
  if (!response || response.dupeCount <= 0) return null;
  const similar = response.dupeCount - response.highCount;
  if (response.highCount === 0) return similarText(similar);
  const close = `You own ${count(response.highCount, "close dupe", "close dupes")}`;
  return similar > 0 ? `${close} and ${count(similar, "similar color", "similar colors")}` : close;
}
