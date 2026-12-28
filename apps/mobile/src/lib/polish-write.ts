/**
 * The one way to change the status or the bottle count of a polish (#1013, #1043). What a screen shows can
 * be older than the collection, so the polish is read right before the write and the change is made from
 * what is there now. Changes of one polish run one after another: two quick taps on another bottle are two
 * bottles. When the answer to a write is lost, the polish is read again before anything is said.
 */
import type { Polish, PolishStatus, PolishUpdateRequest } from "swatchwatch-shared";
import { outcomeUnknown } from "./collection-writes";

export interface PolishWriteApi {
  read: (id: string) => Promise<Polish>;
  /** `now` is the polish the patch was made from. */
  write: (id: string, patch: PolishUpdateRequest, now: Polish) => Promise<Polish>;
  /** `confirmed`: the user was told what goes with it. */
  remove: (id: string, now: Polish, confirmed: boolean) => Promise<unknown>;
  /** Taken at the start; false once someone else may be signed in, whose collection this is not about. */
  session: () => () => boolean;
}

export type PolishPlan =
  | { kind: "write"; patch: PolishUpdateRequest }
  /** Off the wishlist, and the row with it; see `off-wishlist.ts` for when that is right. */
  | { kind: "remove"; confirmed: boolean }
  /** Nothing to send. */
  | { kind: "nothing" };

export interface PolishWrite {
  /** The polish as it is now. */
  polish: Polish;
  /** Something was sent, and it went through. */
  wrote: boolean;
}

export interface KnownHere {
  /** It is on the wishlist because this app moved it there from Archived, in this session. */
  wasArchived: boolean;
}

export type ChangePolish = (id: string, planFor: (now: Polish, known: KnownHere) => PolishPlan | Promise<PolishPlan>) => Promise<PolishWrite>;

export const SIGNED_OUT = "You were signed out, so nothing was changed.";

const statusOf = (polish: Pick<Polish, "status">): PolishStatus | null => polish.status ?? null;

/** The change is there although no answer said so: the status it was to have, else the count. */
function arrived(plan: Exclude<PolishPlan, { kind: "nothing" }>, before: Polish, after: Polish): boolean {
  if (plan.kind === "remove") return statusOf(after) !== "wishlist";
  const { status, quantity } = plan.patch;
  if (status !== undefined && status !== statusOf(before)) return status === statusOf(after);
  return quantity !== undefined && quantity !== before.quantity && quantity === after.quantity;
}

export function createPolishWrites(api: PolishWriteApi): ChangePolish {
  /** Polishes moved from Archived to the wishlist here; the API does not say where one was before. */
  const fromArchive = new Map<string, () => boolean>();
  /** The last change of each polish that is still on its way. */
  const last = new Map<string, Promise<unknown>>();

  function inTurn<T>(id: string, change: () => Promise<T>): Promise<T> {
    const run = (last.get(id) ?? Promise.resolve()).then(change, change);
    last.set(id, run);
    const done = () => {
      if (last.get(id) === run) last.delete(id);
    };
    run.then(done, done);
    return run;
  }

  /** Rejects when the polish could not be read (nothing was sent) or the write failed. */
  return function changePolish(id, planFor) {
    const sameSession = api.session();
    return inTurn(id, async () => {
      const now = await api.read(id);
      if (!sameSession()) throw new Error(SIGNED_OUT);
      const wasArchived = statusOf(now) === "wishlist" && (fromArchive.get(id)?.() ?? false);
      const plan = await planFor(now, { wasArchived });
      if (!sameSession()) throw new Error(SIGNED_OUT);
      if (plan.kind === "nothing") return { polish: now, wrote: false };
      if (plan.kind === "write" && plan.patch.status === "wishlist" && statusOf(now) === "archived") fromArchive.set(id, sameSession);
      else if (!wasArchived) fromArchive.delete(id);
      try {
        if (plan.kind === "write") return { polish: await api.write(id, plan.patch, now), wrote: true };
        await api.remove(id, now, plan.confirmed);
        return { polish: await api.read(id).catch(() => ({ ...now, status: null })), wrote: true };
      } catch (error) {
        // No answer: it may have worked, and then saying that it failed would be wrong.
        const after = outcomeUnknown(error) ? await api.read(id).catch(() => null) : null;
        if (after && arrived(plan, now, after)) return { polish: after, wrote: true };
        throw error;
      }
    });
  };
}
