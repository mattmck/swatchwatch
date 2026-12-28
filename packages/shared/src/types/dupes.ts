import type { ExtraColor } from "../color/extra-colors";
import type { DisplayHexSource } from "../color/hex-reconciliation";
import type { MatchConfidence } from "./color-match";

/**
 * Dupe finder (issue #265): "you own N close dupes of this shade".
 *
 * The grading rule (`dupeDistance` → HIGH/MEDIUM, then a finish adjustment) lives in `color/dupes.ts` and is documented there.
 */

/**
 * How the finishes of two shades relate. In the dupe rule (`dupeFinishes`) lists are sets, their
 * order never matters; Looks uses `finishCompatibility`, which starts from the primary finish.
 * - `same`: the same finishes (creme vs creme).
 * - `compatible`: the same effect (creme vs jelly, shimmer vs metallic), or some finish or effect in
 *   common (jelly+glitter vs glitter, holographic+shimmer vs shimmer).
 * - `different`: both finishes are known and nothing is in common (holographic vs creme).
 *   The dupe grade drops one step.
 * - `unknown`: one side has no finish data (or only `other` / a finish type with no family),
 *   so finish cannot confirm or rule out a dupe. Admin-created finish types grade
 *   `compatible`/`different` once an admin gives them a `family` (#320).
 */
export type FinishCompatibility = "same" | "compatible" | "different" | "unknown";

/**
 * `high` is a dupe and may stop an add (`isStoppingDupe`); `medium` is a similar color, only said on
 * the page. `low` matches are never returned.
 */
export type DupeGrade = Exclude<MatchConfidence, "low">;

/** One owned shade that is a dupe of the target shade, or similar to it. */
export interface PolishDupe {
  /** Shade id of the owned dupe (use it for `/polishes/detail?id=`). */
  shadeId: string;
  brand: string;
  name: string;
  /** Canonical finishes, primary first (legacy single `finish` when `finishes` is empty). */
  finishes: string[];
  /** Uppercase `#RRGGBB` the distance was computed from (`resolveDisplayHexDetailed`). */
  displayHex: string;
  /** Which hex column `displayHex` came from (vendor > detected > name). */
  displayHexSource: DisplayHexSource;
  /** The other color of a labeled thermal (`Polish.extraColors`), to draw it: dupes are compared by the first color only. */
  extraColors?: ExtraColor[] | null;
  /** `dupeDistance` between the two display hexes (OKLAB scale, #1041), rounded to 4 decimals. */
  distance: number;
  /** Grade from color distance alone (`dupeColorGrade`). */
  colorGrade: MatchConfidence;
  /** Final grade after the finish rule (another finish or effect is never `high`). */
  grade: DupeGrade;
  finishCompatibility: FinishCompatibility;
}

/** The shade the dupes were computed for. */
export interface PolishDupesTarget {
  shadeId: string;
  /** Null when the shade has no usable hex: no dupes can be computed. */
  displayHex: string | null;
  displayHexSource: DisplayHexSource;
  finishes: string[];
  extraColors?: ExtraColor[] | null;
}

/** Response of `GET /api/polishes/{id}/dupes`. */
export interface PolishDupesResponse {
  target: PolishDupesTarget;
  /** Best dupes first (grade, then finish compatibility, then distance), capped by `limit`. */
  dupes: PolishDupe[];
  /** All HIGH + MEDIUM dupes among the caller's owned shades (before `limit`). */
  dupeCount: number;
  /** HIGH dupes among `dupeCount`. */
  highCount: number;
  /** Owned shades with a usable display hex that were compared (excluding the target). */
  candidateCount: number;
}

/** Body of `POST /api/polishes/dupes`. */
export interface PolishDupesBatchRequest {
  /** Shade ids to check, at most `DUPE_LIMITS.batchMaxShadeIds`. Duplicates are ignored. */
  shadeIds: Array<string | number>;
}

/** Compact per-shade dupe hint for list rows. */
export interface PolishDupeHint {
  shadeId: string;
  /** The single best owned dupe, or null when nothing grades HIGH/MEDIUM. */
  best: PolishDupe | null;
  dupeCount: number;
  highCount: number;
}

/** Response of `POST /api/polishes/dupes`. */
export interface PolishDupesBatchResponse {
  /**
   * Keyed by shade id. Ids that do not exist or are not visible to the caller are omitted
   * (so existence never leaks); visible shades with no dupes have `best: null`.
   */
  results: Record<string, PolishDupeHint>;
  /** Owned shades with a usable display hex (the candidate pool). */
  candidateCount: number;
}
