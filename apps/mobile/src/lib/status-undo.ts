/**
 * Undo of a change of status made with a button (#1142). What it sends, and what it says, is the rule both apps share
 * (`packages/shared/src/inventory/status-undo.ts`): the status, the bottles and the place as they were, and only while
 * nothing about the polish was changed since, here or on another device. It goes through the one write path.
 */
import {
  hasLanded,
  isPolishUnchanged,
  outcomeUnknown,
  statusNotUndoneText,
  statusUndoneText,
  undoOfStatusChange,
  type Polish,
  type SentPolishChange,
  type StatusChangeKind,
} from "swatchwatch-shared";
import { CountChangedError, type ChangePolish, type PolishPlan } from "./polish-write";
import { outdatedMessage } from "./status-change";

/** A change of status that went through. */
export interface StatusMove extends StatusChangeKind {
  /** The polish as it was read right before the write. */
  before: Polish;
  /** The polish as the change left it. */
  now: Polish;
}

export type StatusUndo =
  | { kind: "undone"; polish: Polish; message: string }
  /** The polish was changed since, so nothing was sent. */
  | { kind: "refused"; polish: Polish; message: string };

const planOf = (undo: SentPolishChange): PolishPlan =>
  undo.kind === "update" ? { kind: "write", patch: undo.patch } : undo.kind === "off-wishlist" ? { ...undo, confirmed: false } : undo;

/** Whether the move can still be undone, as far as the screen that shows `polish` knows. */
export const isUndoable = (move: StatusMove, polish: Polish): boolean =>
  polish.id === move.now.id && isPolishUnchanged(move.now, polish) && undoOfStatusChange(move.before, move.now, move) !== null;

export function createStatusUndo(changePolish: ChangePolish) {
  /** Undos that got no answer, and could not be looked up: they may have been carried out. */
  const unanswered = new WeakSet<StatusMove>();

  /** Rejects when the polish could not be read (nothing was sent) or the write failed; it can be tried again. */
  return async function undoStatus(move: StatusMove): Promise<StatusUndo> {
    const undo = undoOfStatusChange(move.before, move.now, move);
    let isRefused = false;
    try {
      const { polish } = await changePolish(move.now.id, (now) => {
        // Tried again after one that had gone through: this tap is that one.
        const isDone = unanswered.has(move) && undo !== null && hasLanded(undo, move.now, now);
        isRefused = !isDone && !isPolishUnchanged(move.now, now);
        return undo === null || isDone || isRefused ? { kind: "nothing" } : planOf(undo);
      });
      unanswered.delete(move);
      if (!isRefused) return { kind: "undone", polish, message: `${statusUndoneText(polish).title}.` };
      const { title, description } = statusNotUndoneText(polish);
      const isStillThere = (polish.status ?? null) === (move.now.status ?? null);
      return { kind: "refused", polish, message: isStillThere ? `${title}. ${description}` : outdatedMessage(polish) };
    } catch (error) {
      // No answer, and by now another count than was there or was sent.
      if (error instanceof CountChangedError) return { kind: "refused", polish: error.current, message: error.message };
      if (outcomeUnknown(error)) unanswered.add(move);
      throw error;
    }
  };
}
