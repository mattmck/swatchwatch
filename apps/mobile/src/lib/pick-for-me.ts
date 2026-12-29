/** "Pick for me" (#272): the draw is shared with the web (`packages/shared/src/pick/pick-for-me.ts`); what its card logs is here. */
import { quickLogRequest, type ManicureCreateRequest, type PairSuggestion, type Polish } from "swatchwatch-shared";

export {
  createSeededRandom,
  MAX_PAIRINGS,
  PICK_HISTORY_SIZE,
  pickForMe,
  pushPickHistory,
  suggestPairings,
  visiblePickReasons,
  type PairSuggestion,
  type PickReason,
  type PickResult,
  type RandomSource,
} from "swatchwatch-shared";

/** The `POST /api/manicures` body for "Log today's mani" on the pick card: the pick, then the selected pairings. */
export function buildPickManicure(
  pick: Polish,
  pairings: readonly PairSuggestion<Polish>[],
  selectedIds: ReadonlySet<string>,
  wornOn: string,
): ManicureCreateRequest {
  const companions = pairings.filter((p) => selectedIds.has(p.polish.id) && p.polish.id !== pick.id);
  return quickLogRequest(pick, wornOn, companions.map((p) => ({ id: p.polish.id, role: p.role })));
}
