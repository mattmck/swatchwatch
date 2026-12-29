/**
 * What the app says about owned dupes, and which of them may stop an add: the rules it shares with the web
 * (`packages/shared/src/color/dupe-words.ts`; `docs/agents/color.md`, Dupes), and the labels of its rows.
 */
import type { DupeGrade } from "swatchwatch-shared";

export { dupeCalloutText as dupesTitle, similarText, splitDupes } from "swatchwatch-shared";

export const DUPE_GRADE_LABELS: Record<DupeGrade, string> = { high: "Close dupe", medium: "Similar" };
