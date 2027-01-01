/**
 * Acting on a mani that is on screen (#1017, #1043, #1088): the log can be old, so each app reads the mani before
 * it changes or deletes it. What counts as the same mani, and what could not be put back, is decided here; the
 * order of the questions is each app's own (`lib/fresh-mani.ts` in both).
 */
import { isUntriedInventory } from "../types/inventory";
import { canLogAsWorn, type Manicure, type ManicureCreateRequest, type ManicureWearStat } from "../types/manicure";
import type { Polish } from "../types/polish";

const polishesOf = (mani: Pick<Manicure, "polishes">) =>
  [...mani.polishes].sort((a, b) => a.position - b.position).map(({ shadeId, role }) => ({ shadeId, role }));

/** True when `manicure` already is what `request` asks for, so there is nothing to send. */
export function maniMatchesRequest(manicure: Pick<Manicure, "wornOn" | "notes" | "polishes">, request: ManicureCreateRequest): boolean {
  const polishes = polishesOf(manicure);
  return (
    manicure.wornOn === request.wornOn &&
    (manicure.notes ?? null) === (request.notes ?? null) &&
    polishes.length === request.polishes.length &&
    polishes.every((polish, i) => polish.shadeId === String(request.polishes[i].shadeId) && polish.role === request.polishes[i].role)
  );
}

/** Same date, notes and polishes. The photo is left out: `photo: true` compares that too. */
export function isSameMani(a: Manicure, b: Manicure, { photo = false } = {}): boolean {
  return maniMatchesRequest(a, restoreRequest(b)) && (!photo || (a.photoImageId ?? null) === (b.photoImageId ?? null));
}

/** What logs the mani again as it was, its look included. The photo cannot be part of it: it is deleted with the mani. */
export function restoreRequest(mani: Manicure): ManicureCreateRequest {
  return { wornOn: mani.wornOn, notes: mani.notes ?? null, polishes: polishesOf(mani), ...(mani.look ? { look: mani.look } : {}) };
}

/** Of these polishes, the first that can't be logged as worn now; null when all can. Rejects when that can't be read. */
export async function findNotLoggable(shadeIds: readonly string[], read: (id: string) => Promise<Polish>): Promise<Polish | null> {
  const now = await Promise.all([...new Set(shadeIds)].map((id) => read(id)));
  return now.find((polish) => !canLogAsWorn(polish)) ?? null;
}

/**
 * Why a deleted mani could not come back as it was: its photo goes with it, or a polish can't be logged now.
 * `unknown`: that could not be checked, so nobody may promise an Undo.
 */
export type LostForGood = { kind: "photo" } | { kind: "polish"; polish: Polish } | { kind: "unknown" };

/** Null when an Undo can put the mani back; else what to ask about before it is deleted. */
export async function whatIsLostForGood(mani: Manicure, read: (id: string) => Promise<Polish>): Promise<LostForGood | null> {
  if (mani.photoImageId) return { kind: "photo" };
  try {
    const polish = await findNotLoggable(mani.polishes.map((p) => p.shadeId), read);
    return polish && { kind: "polish", polish };
  } catch {
    return { kind: "unknown" };
  }
}

/** The polish with the wear stats a mani write answered, "untried" worked out again; without one for it, as it was. */
export function withWearStat<P extends Polish>(polish: P, stats: readonly ManicureWearStat[]): P {
  const stat = stats.find((s) => s.shadeId === polish.id);
  if (!stat) return polish;
  const next = { ...polish, wearCount: stat.wearCount, lastWornAt: stat.lastWornAt, triedAt: stat.triedAt };
  return { ...next, isUntried: isUntriedInventory(next) };
}
