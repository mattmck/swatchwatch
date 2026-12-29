import { useCallback, useState } from "react";
import type { Polish, PolishStatus } from "swatchwatch-shared";
import { deletePolish, errorMessage, getPolish, updatePolish } from "@/api/client";
import { confirmAddWithDupes } from "./add-guard";
import { currentSession } from "./api-cache";
import { createOffWishlist } from "./off-wishlist";
import { createPolishWrites, type PolishWriteApi } from "./polish-write";
import { createStatusChange } from "./status-change";
import { createStatusUndo } from "./status-undo";

const api: PolishWriteApi = { read: getPolish, write: updatePolish, remove: deletePolish, session: currentSession };

/** Every status or bottle count this app writes goes through here; see `polish-write.ts` for the rule. */
export const changePolish = createPolishWrites(api);

/** Move a polish to another status; see `status-change.ts` for the rule it follows. */
export const changeStatus = createStatusChange(changePolish, currentSession);

/** Undo of either of the two; see `status-undo.ts`. */
export const undoStatus = createStatusUndo(changePolish);

/** "Remove from wishlist"; see `off-wishlist.ts` for where the polish goes and when it asks. */
const offWishlist = createOffWishlist({ changePolish, session: currentSession });
export const { takeOffWishlist } = offWishlist;

/** Sign-out: forget which removals got no answer. */
export const clearPolishWrites = offWishlist.clear;

/**
 * Add / ♡ Wishlist on a row, behind the add guard (#266). `replace` puts what the polish is now into
 * the caller's list, also when the row was out of date and nothing was sent; `onError` gets the
 * sentence to show. Resolves to the polish once it is where the user wanted it, else null.
 */
export function useSetPolishStatus(
  replace: (id: string, next: Polish) => void,
  onError: (message: string, polish: Polish) => void,
) {
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const setStatus = useCallback(
    async (polish: Polish, status: PolishStatus): Promise<Polish | null> => {
      setPending((p) => ({ ...p, [polish.id]: true }));
      try {
        const change = await changeStatus(polish, status, confirmAddWithDupes);
        if (change.kind === "cancelled") return null;
        replace(polish.id, change.polish);
        if (change.kind === "done") return change.polish;
        onError(change.message, change.polish);
      } catch (err) {
        onError(errorMessage(err, "Couldn't update that polish."), polish);
      } finally {
        setPending((p) => ({ ...p, [polish.id]: false }));
      }
      return null;
    },
    [replace, onError],
  );
  return { pending, setStatus };
}
