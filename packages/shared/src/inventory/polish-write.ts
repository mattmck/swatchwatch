/**
 * Changing a polish from a screen that may be out of date (#1016, #1043, #1051, #1088). The polish is read right
 * before the write, the change is made from what is there now, and what was read goes along as a condition
 * (`expected`): the API writes only while it still holds. When it does not, the API answers with the polish as it
 * is, and the change is decided again from that. When the answer to a write is lost, the app looks again before
 * it says anything.
 *
 * Both apps build their one write path on this: `apps/web/src/lib/fresh-row.ts` and
 * `apps/mobile/src/lib/polish-write.ts`. Each decides for itself what makes a change void, and what it says then.
 */
import { expectationOf, type PolishExpectation } from "../types/inventory";
import type { Polish, PolishChangedResponse, PolishUpdateRequest } from "../types/polish";

/** The request may have been carried out although no answer came: only a 4xx says that nothing was written. */
export function outcomeUnknown(error: unknown): boolean {
  const status = (error as { status?: unknown } | null | undefined)?.status;
  return typeof status !== "number" || status === 0 || status >= 500;
}

/** The body of a 409 with this `code`; null for any other failure. */
export function conflictBody<T extends { code: string }>(error: unknown, code: T["code"]): Partial<T> | null {
  const { status, body } = (error ?? {}) as { status?: unknown; body?: Partial<T> | null };
  return status === 409 && body?.code === code ? body : null;
}

/** The polish as it is now, when the API refused a write because it is not as it was read. */
export function changedPolish(error: unknown): Polish | null {
  return conflictBody<PolishChangedResponse>(error, "polish_changed")?.polish ?? null;
}

/**
 * Runs what belongs to one `key` one after another, whether the one before worked or not. Two quick taps on +
 * would else both read one bottle, and both write two.
 */
export function createTurns(): <T>(key: string, change: () => Promise<T>) => Promise<T> {
  /** The last change of each key that is still on its way. */
  const last = new Map<string, Promise<unknown>>();
  return function inTurn(key, change) {
    const run = (last.get(key) ?? Promise.resolve()).then(change, change);
    last.set(key, run);
    const done = () => {
      if (last.get(key) === run) last.delete(key);
    };
    run.then(done, done);
    return run;
  };
}

/** A polish that changes between the read and the write more than twice in a row is no accident. */
export const MAX_WRITE_TRIES = 3;

export interface PolishWriteSteps<Change> {
  /** What to send for the polish as it is; null when there is nothing to send. Throws when the change is void. Asked again on each try. */
  decide: (now: Polish) => Change | null | Promise<Change | null>;
  /** `expected` is the condition to send along. */
  send: (now: Polish, change: Change, expected: PolishExpectation) => Promise<Polish>;
  /** The write failed, and not because the polish had changed: resolves to the polish when the change is there all the same. */
  failed: (error: unknown, now: Polish, change: Change) => Promise<Polish>;
  /** What to throw when it changed under every try. Nothing was written. */
  keepsChanging: (now: Polish) => Error;
}

/**
 * `now` is the polish as it was just read. `wrote`: something was sent, and it went through. `before`: the polish
 * that the change was made from, which is what its Undo puts back (`status-undo.ts`); a screen may show an older one.
 */
export async function writeFromWhatIsThere<Change>(
  now: Polish,
  steps: PolishWriteSteps<Change>
): Promise<{ polish: Polish; wrote: boolean; before: Polish }> {
  let current = now;
  for (let tries = 1; ; tries += 1) {
    const change = await steps.decide(current);
    if (change === null) return { polish: current, wrote: false, before: current };
    try {
      return { polish: await steps.send(current, change, expectationOf(current)), wrote: true, before: current };
    } catch (error) {
      const changed = changedPolish(error);
      if (!changed) return { polish: await steps.failed(error, current, change), wrote: true, before: current };
      if (tries === MAX_WRITE_TRIES) throw steps.keepsChanging(changed);
      current = changed;
    }
  }
}

/** A count was sent, the answer was lost, and there is another count now. For an app that can show no more than a line. */
export const COUNT_CHANGED_MESSAGE = "This changed somewhere else. Check the count.";

/** What was sent about a polish. `off-wishlist`: only the ♡ goes; `remove`: the polish leaves every list. */
export type SentPolishChange = { kind: "update"; patch: PolishUpdateRequest } | { kind: "off-wishlist" } | { kind: "remove" };

/** Nothing was written to the polish between the two. */
export function isPolishUnchanged(before: Polish, after: Polish): boolean {
  return (
    after.updatedAt === before.updatedAt &&
    (after.status ?? null) === (before.status ?? null) &&
    (after.quantity ?? 0) === (before.quantity ?? 0)
  );
}

/** What `hasLanded` compares, and what only says how to write: no field of the polish shows it. */
const COMPARED = new Set<string>(["status", "quantity", "triedAt", "undoArchive"] satisfies (keyof PolishUpdateRequest)[]);
const HOW_TO_WRITE = new Set<string>(["expected", "captureId", "quantityTyped", "undoAdd", "archiveReason"] satisfies (keyof PolishUpdateRequest)[]);

/**
 * `after` is what the change makes of `before`: it went through, although no answer said so. False for a patch
 * with anything that is not compared here (notes, a rating, a price): that `after` was written to since says
 * nothing about those, and the user would lose what they typed.
 */
export function hasLanded(change: SentPolishChange, before: Polish, after: Polish): boolean {
  if (isPolishUnchanged(before, after)) return false;
  if (change.kind === "off-wishlist") return after.status !== "wishlist";
  if (change.kind === "remove") return !after.status;
  const sent = Object.entries(change.patch).filter(([key, value]) => value !== undefined && !HOW_TO_WRITE.has(key));
  if (!sent.every(([key]) => COMPARED.has(key))) return false;
  const { status, quantity, undoArchive, triedAt } = change.patch;
  // The API knows better than the request what the polish was before its archive.
  if (undoArchive) return after.status !== "archived";
  return (
    (status === undefined || after.status === status) &&
    (quantity === undefined || after.quantity === quantity) &&
    // A date is sent as a day and stored with a time.
    (triedAt === undefined || (after.triedAt ?? "").slice(0, 10) === (triedAt ?? "").slice(0, 10))
  );
}
