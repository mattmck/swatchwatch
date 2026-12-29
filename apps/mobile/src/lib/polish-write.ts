/**
 * The one way to change the status or the bottle count of a polish (#1013, #1043, #1051; the web's
 * `lib/fresh-row.ts`). What a screen shows can be older than the collection, so the polish is read right
 * before the write and the change is made from what is there now. What was read goes along as a condition
 * (`expected`): the API writes only while it still holds. When it does not, the API answers with the polish
 * as it is, and the change is decided again from that. Changes of one polish run one after another: two
 * quick taps on another bottle are two bottles. When the answer to a write is lost, the polish is read
 * again before anything is said. That loop is shared with the web (`packages/shared/src/inventory/polish-write.ts`);
 * who may still write is decided here.
 */
import {
  COUNT_CHANGED_MESSAGE,
  createTurns,
  hasLanded,
  isPolishUnchanged,
  outcomeUnknown,
  writeFromWhatIsThere,
  type Polish,
  type PolishDeleteRequest,
  type PolishDeleteResponse,
  type PolishExpectation,
  type PolishUpdateRequest,
} from "swatchwatch-shared";

export interface PolishWriteApi {
  read: (id: string) => Promise<Polish>;
  write: (id: string, request: PolishUpdateRequest) => Promise<Polish>;
  remove: (id: string, request: PolishDeleteRequest) => Promise<PolishDeleteResponse>;
  /** Taken at the start; false once someone else may be signed in, whose collection this is not about. */
  session: () => () => boolean;
}

export type PolishPlan =
  /** `landed`: the polish has what was sent. For a patch with more than `hasLanded` compares, which an edit is. */
  | { kind: "write"; patch: PolishUpdateRequest; landed?: (now: Polish) => boolean }
  /** The ♡ off; what becomes of the polish is the API's to say. `confirmed`: the user was told what goes with it. */
  | { kind: "off-wishlist"; confirmed: boolean }
  /** Off every list, for the Undo of an add. The API refuses it (`polish_has_details`) when something of the user's own is on it. */
  | { kind: "remove" }
  /** Nothing to send. */
  | { kind: "nothing" };

type SentPlan = Exclude<PolishPlan, { kind: "nothing" }>;

export interface PolishWrite {
  /** The polish as it is now. */
  polish: Polish;
  /** The polish as it was read, right before the write that went through: what an Undo puts back. */
  before: Polish;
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

/** The bottles are not those that were there, nor those that were sent without an answer. `status`: a retry must not add to them. */
export class CountChangedError extends Error {
  readonly status = 409;
  constructor(readonly current: Polish) {
    super(COUNT_CHANGED_MESSAGE);
    this.name = "CountChangedError";
  }
}

/** The plan went through, although no answer said so. */
function wasWritten(plan: SentPlan, before: Polish, after: Polish): boolean {
  if (plan.kind !== "write") return hasLanded(plan, before, after);
  if (plan.landed) return !isPolishUnchanged(before, after) && plan.landed(after);
  return hasLanded({ kind: "update", patch: plan.patch }, before, after);
}

/** A polish that was taken off every list: the row is gone, and what it held with it. */
const onNoList = (polish: Polish): Polish => ({
  ...polish,
  status: null,
  quantity: 0,
  triedAt: null,
  isUntried: false,
  inventoryItemId: undefined,
  storagePlace: null,
});

export function createPolishWrites(api: PolishWriteApi): ChangePolish {
  const inTurn = createTurns();

  async function send(id: string, plan: SentPlan, now: Polish, expected: PolishExpectation): Promise<Polish> {
    if (plan.kind === "write") return api.write(id, { ...plan.patch, expected });
    if (plan.kind === "remove") {
      await api.remove(id, { expected });
      return onNoList(now);
    }
    const answer = await api.remove(id, { offWishlist: true, ...(plan.confirmed ? { confirmed: true } : {}), expected });
    return answer.polish ?? onNoList(now);
  }

  /** Rejects when the polish could not be read (nothing was sent) or the write failed. */
  return function changePolish(id, planFor) {
    const sameSession = api.session();
    return inTurn(id, async () =>
      writeFromWhatIsThere<SentPlan>(await api.read(id), {
        decide(now) {
          if (!sameSession()) throw new Error(SIGNED_OUT);
          const plan = planFor(now);
          return plan.kind === "nothing" ? null : plan;
        },
        send: (now, plan, expected) => send(id, plan, now, expected),
        async failed(error, before, plan) {
          // No answer: it may have worked, and then saying that it failed would be wrong.
          const after = outcomeUnknown(error) ? await api.read(id).catch(() => null) : null;
          if (after && wasWritten(plan, before, after)) return after;
          const isCount = plan.kind === "write" && !plan.landed && plan.patch.quantity !== undefined;
          if (after && isCount && !isPolishUnchanged(before, after)) throw new CountChangedError(after);
          throw error;
        },
        keepsChanging: (now) => new PolishKeepsChangingError(now),
      }),
    );
  };
}
