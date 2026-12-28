/**
 * The one way to change the status or the bottle count of a polish (#1013, #1043, #1051; the web's
 * `lib/fresh-row.ts`). What a screen shows can be older than the collection, so the polish is read right
 * before the write and the change is made from what is there now. What was read goes along as a condition
 * (`expected`): the API writes only while it still holds. When it does not, the API answers with the polish
 * as it is, and the change is decided again from that. Changes of one polish run one after another: two
 * quick taps on another bottle are two bottles. When the answer to a write is lost, the polish is read
 * again before anything is said.
 */
import {
  expectationOf,
  type Polish,
  type PolishDeleteRequest,
  type PolishDeleteResponse,
  type PolishStatus,
  type PolishUpdateRequest,
} from "swatchwatch-shared";
import { changedPolish, outcomeUnknown } from "./collection-writes";

export interface PolishWriteApi {
  read: (id: string) => Promise<Polish>;
  write: (id: string, request: PolishUpdateRequest) => Promise<Polish>;
  remove: (id: string, request: PolishDeleteRequest) => Promise<PolishDeleteResponse>;
  /** Taken at the start; false once someone else may be signed in, whose collection this is not about. */
  session: () => () => boolean;
}

export type PolishPlan =
  | { kind: "write"; patch: PolishUpdateRequest }
  /** The ♡ off; what becomes of the polish is the API's to say. `confirmed`: the user was told what goes with it. */
  | { kind: "off-wishlist"; confirmed: boolean }
  /** Nothing to send. */
  | { kind: "nothing" };

export interface PolishWrite {
  /** The polish as it is now. */
  polish: Polish;
  /** Something was sent, and it went through. */
  wrote: boolean;
}

/** `planFor` is asked again when the polish was changed between the read and the write. */
export type ChangePolish = (id: string, planFor: (now: Polish) => PolishPlan) => Promise<PolishWrite>;

export const SIGNED_OUT = "You were signed out, so nothing was changed.";

/** The polish changed under every try. Nothing was written, which `status` says to `outcomeUnknown`. */
export class PolishKeepsChangingError extends Error {
  readonly status = 409;
  constructor(readonly current: Polish) {
    super(`${current.name} is being changed somewhere else, so nothing was changed here. Try again.`);
    this.name = "PolishKeepsChangingError";
  }
}

/** More than two changes in a row between a read and its write are no accident. */
const MAX_TRIES = 3;

const statusOf = (polish: Pick<Polish, "status">): PolishStatus | null => polish.status ?? null;

/** The change is there although no answer said so: the status it was to have, else the count. */
function arrived(plan: Exclude<PolishPlan, { kind: "nothing" }>, before: Polish, after: Polish): boolean {
  if (plan.kind === "off-wishlist") return statusOf(after) !== "wishlist";
  const { status, quantity } = plan.patch;
  if (status !== undefined && status !== statusOf(before)) return status === statusOf(after);
  return quantity !== undefined && quantity !== before.quantity && quantity === after.quantity;
}

export function createPolishWrites(api: PolishWriteApi): ChangePolish {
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

  async function send(id: string, plan: Exclude<PolishPlan, { kind: "nothing" }>, now: Polish): Promise<Polish> {
    const expected = expectationOf(now);
    if (plan.kind === "write") return api.write(id, { ...plan.patch, expected });
    const answer = await api.remove(id, { offWishlist: true, ...(plan.confirmed ? { confirmed: true } : {}), expected });
    return answer.polish ?? { ...now, status: null };
  }

  /** Rejects when the polish could not be read (nothing was sent) or the write failed. */
  return function changePolish(id, planFor) {
    const sameSession = api.session();
    return inTurn(id, async () => {
      let now = await api.read(id);
      for (let tries = 1; ; tries += 1) {
        if (!sameSession()) throw new Error(SIGNED_OUT);
        const plan = planFor(now);
        if (plan.kind === "nothing") return { polish: now, wrote: false };
        try {
          return { polish: await send(id, plan, now), wrote: true };
        } catch (error) {
          const changed = changedPolish(error);
          if (changed) {
            if (tries === MAX_TRIES) throw new PolishKeepsChangingError(changed);
            now = changed;
            continue;
          }
          // No answer: it may have worked, and then saying that it failed would be wrong.
          const after = outcomeUnknown(error) ? await api.read(id).catch(() => null) : null;
          if (after && arrived(plan, now, after)) return { polish: after, wrote: true };
          throw error;
        }
      }
    });
  };
}
