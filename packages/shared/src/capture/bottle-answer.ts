/**
 * What the bottle sequence's read-only check comes to (#1088): a match, a list to pick from, a new shade to add, or
 * nothing. Each app builds its card from it.
 */
import type { CaptureBrandConflict, CaptureCheckCandidate, CaptureCheckResponse } from "../types/capture";
import { deriveCreateCard, type CreateCardModel } from "./create-card";

/** The most candidates the pick card lists. */
export const PICK_CANDIDATE_MAX = 5;

export type BottleAnswer =
  | { kind: "match"; match: CaptureCheckCandidate }
  /** Each has a `shadeId`: one without cannot be added exactly. */
  | { kind: "pick"; candidates: CaptureCheckCandidate[] }
  | { kind: "create"; card: CreateCardModel }
  /** Nothing in the catalog, and nothing to prefill a new shade with. */
  | { kind: "none" };

/** `afterNoneOfThese`: the user said that none of the listed candidates is the bottle. */
export function bottleAnswer(check: CaptureCheckResponse, { afterNoneOfThese }: { afterNoneOfThese: boolean }): BottleAnswer {
  if (check.outcome === "matched" && check.match) return { kind: "match", match: check.match };
  // Only the candidate question is a pick list: a brand + shade question can carry weak
  // global candidates that are not worth choosing from.
  const listed = check.questionKey === "candidate_select";
  if (check.outcome === "needs_question" && listed && !afterNoneOfThese) {
    const candidates = pickable(check);
    if (candidates.length > 0) return { kind: "pick", candidates };
  }
  // Candidates that are not shown do not keep the card away.
  const card = deriveCreateCard(check, { afterNoneOfThese: afterNoneOfThese || !listed });
  return card ? { kind: "create", card } : { kind: "none" };
}

/** The candidates that can be offered, best first. */
export function pickable(check: Pick<CaptureCheckResponse, "candidates">): CaptureCheckCandidate[] {
  return check.candidates.filter((candidate) => candidate.shadeId).slice(0, PICK_CANDIDATE_MAX);
}

/**
 * Which brand a candidate came from when the typed brand and the brand read off the bottle disagree: `typed` /
 * `bottle` with that brand's name, or null for any other candidate.
 */
export function candidateBrand(
  candidate: Pick<CaptureCheckCandidate, "brandId">,
  conflict: CaptureBrandConflict | null | undefined
): { source: "typed" | "bottle"; name: string } | null {
  if (!conflict || !candidate.brandId) return null;
  if (candidate.brandId === conflict.read.brandId) return { source: "bottle", name: conflict.read.name };
  if (candidate.brandId === conflict.hinted.brandId) return { source: "typed", name: conflict.hinted.name };
  return null;
}
