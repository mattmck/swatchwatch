/**
 * Deleting a mani so that nothing is lost by surprise (web: `lib/fresh-mani.ts`, #1017, #1043). The log
 * on screen can be old, so the mani is read first and left alone when it holds something else by now.
 * One that Undo could not bring back as it was is asked about. When the answer to the delete is lost,
 * the app looks again before it says anything.
 */
import {
  isSameMani,
  outcomeUnknown,
  restoreRequest,
  whatIsLostForGood,
  type LostForGood,
  type Manicure,
  type ManicureCreateRequest,
  type ManicureWearStat,
  type Polish,
} from "swatchwatch-shared";
import { SIGNED_OUT } from "./polish-write";

/** Shared with the web (`packages/shared/src/manis/mani.ts`). */
export { findNotLoggable, type LostForGood } from "swatchwatch-shared";

export interface ManiDeleteApi {
  read: (id: string) => Promise<Manicure>;
  remove: (id: string) => Promise<{ wearStats: ManicureWearStat[] }>;
  readPolish: (id: string) => Promise<Polish>;
  /** Taken at the start; false once someone else may be signed in. */
  session: () => () => boolean;
}

export type ManiDelete =
  | { kind: "cancelled" }
  /** `restore` puts it back, null when nothing does. `wearStats` is null when no answer had them. */
  | { kind: "deleted"; restore: ManicureCreateRequest | null; wearStats: ManicureWearStat[] | null }
  /** Somebody else had deleted it already. */
  | { kind: "gone" }
  /** It holds something else than was shown; nothing was sent. */
  | { kind: "changed"; current: Manicure }
  /** It is still there. */
  | { kind: "kept"; error: unknown }
  /** The answer was lost, and looking again did not work either. */
  | { kind: "unclear"; error: unknown };

const isGone = (error: unknown) => (error as { status?: unknown } | null)?.status === 404;

export function createManiDelete(api: ManiDeleteApi) {
  /** Deletes sent without an answer, by mani, with what puts it back: one that is gone later was deleted by them. */
  const unanswered = new Map<string, ManicureCreateRequest | null>();

  /** Manis put back with an Undo, by the id they had before: a screen can still hold that one. */
  const restoredAs = new Map<string, string>();
  const idNow = (id: string): string => {
    const next = restoredAs.get(id);
    return next === undefined ? id : idNow(next);
  };

  const goneNow = (id: string): ManiDelete => {
    const restore = unanswered.get(id);
    unanswered.delete(id);
    return restore === undefined ? { kind: "gone" } : { kind: "deleted", restore, wearStats: null };
  };

  /** The mani while it is as `shown`; else what came of the delete, which is then not sent. */
  async function look(shown: Manicure, id = shown.id): Promise<{ kind: "same"; mani: Manicure } | ManiDelete> {
    try {
      const mani = await api.read(id);
      return isSameMani(mani, shown, { photo: true }) ? { kind: "same", mani } : { kind: "changed", current: mani };
    } catch (error) {
      if (isGone(error)) return goneNow(id);
      // After a delete that got no answer, nobody can say that it is still there.
      return { kind: unanswered.has(id) ? "unclear" : "kept", error };
    }
  }

  async function send(id: string, restore: ManicureCreateRequest | null, sameSession: () => boolean): Promise<ManiDelete> {
    if (!sameSession()) return { kind: "kept", error: new Error(SIGNED_OUT) };
    try {
      const { wearStats } = await api.remove(id);
      unanswered.delete(id);
      return { kind: "deleted", restore, wearStats };
    } catch (error) {
      if (isGone(error)) return goneNow(id);
      if (!outcomeUnknown(error)) return { kind: "kept", error };
      unanswered.set(id, restore);
      return api.read(id).then(
        (): ManiDelete => ({ kind: "kept", error }),
        (second: unknown): ManiDelete => (isGone(second) ? goneNow(id) : { kind: "unclear", error }),
      );
    }
  }

  return {
    /** Delete the mani that was `shown`; `ask` is called only when it could not come back as it was. */
    async deleteMani(shown: Manicure, ask: (why: LostForGood) => Promise<boolean>): Promise<ManiDelete> {
      const sameSession = api.session();
      const first = await look(shown);
      if (first.kind !== "same") return first;
      const why = await whatIsLostForGood(first.mani, api.readPolish);
      if (!why) return send(shown.id, restoreRequest(first.mani), sameSession);
      if (!(await ask(why))) return { kind: "cancelled" };
      // The question can have been open for a long time.
      const second = await look(shown);
      return second.kind === "same" ? send(shown.id, null, sameSession) : second;
    },
    /**
     * Undo of a one-tap log: the mani goes only while it is what that log answered, also when it was
     * deleted and put back in the meantime.
     */
    async undoLog(logged: Manicure): Promise<ManiDelete> {
      const sameSession = api.session();
      const id = idNow(logged.id);
      const now = await look(logged, id);
      return now.kind === "same" ? send(id, null, sameSession) : now;
    },
    /** The mani `deletedId` was put back as `restoredId`. */
    putBack: (deletedId: string, restoredId: string) => void restoredAs.set(deletedId, restoredId),
    /** Sign-out. */
    clear(): void {
      unanswered.clear();
      restoredAs.clear();
    },
  };
}
