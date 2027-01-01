import { movedMessage, moveUndoneMessage, type Polish, type StoragePlaceAssignResponse, type StoragePlaceRef } from "swatchwatch-shared";
import { toast } from "sonner";
import { loadErrorMessage } from "./offline";
import { assignStoragePlace, isUnanswered, listStoragePlaces } from "./storage-places-api";
import { createStoragePlacesStore, notifyPlacesChanged } from "./storage-places-store";

/** The signed-in user's places; components use `useStoragePlaces`. */
export const storagePlaces = createStoragePlacesStore(listStoragePlaces);

/** Long enough to read and reach Undo. */
const UNDO_TOAST_MS = 8000;

/**
 * Puts polishes in a place (null: in none) and says what became of them, with Undo. The server decides from
 * the rows as they are, so nothing is read first: a polish that is not the user's any more is left alone and
 * counted, and the last choice of a place wins (`lib/storage-places.ts` of the API).
 * Rejects when nothing was written; the caller says so where the choice was made.
 */
export async function movePolishes(
  polishes: readonly Pick<Polish, "id" | "brand" | "name">[],
  to: StoragePlaceRef | null
): Promise<StoragePlaceAssignResponse> {
  return moveShades(
    polishes.map((polish) => polish.id),
    to,
    polishes.length === 1 ? `${polishes[0].brand} ${polishes[0].name}` : undefined
  );
}

/** The same for polishes that are known by id only. `label` names a single one. */
export async function moveShades(
  shadeIds: readonly string[],
  to: StoragePlaceRef | null,
  label?: string
): Promise<StoragePlaceAssignResponse> {
  let answer: StoragePlaceAssignResponse;
  try {
    answer = await assignStoragePlace({ shadeIds: [...shadeIds], storagePlaceId: to?.id ?? null });
  } finally {
    // After a lost answer too: it may have been written, and the pages then show it.
    told();
  }
  const { title, description } = movedMessage(answer, to, label);
  if (answer.moved === 0) {
    toast(title, { description });
    return answer;
  }
  toast.success(title, {
    description,
    duration: UNDO_TOAST_MS,
    action: { label: "Undo", onClick: () => void undoMove(answer, to) },
  });
  return answer;
}

/** Only what still lives where the move put it goes back, so the same Undo can be sent again. */
async function undoMove(answer: StoragePlaceAssignResponse, to: StoragePlaceRef | null): Promise<void> {
  try {
    const undone = await assignStoragePlace({ moves: answer.undo, onlyFrom: to?.id ?? null });
    const { title, description } = moveUndoneMessage(undone);
    toast(title, { description });
  } catch (error) {
    toast.error(isUnanswered(error) ? "That may not have been undone" : "Nothing was put back", {
      duration: UNDO_TOAST_MS,
      description: loadErrorMessage(error, "Undo didn’t work. Try again in a moment."),
      action: { label: "Try again", onClick: () => void undoMove(answer, to) },
    });
  } finally {
    told();
  }
}

function told(): void {
  void storagePlaces.refresh();
  notifyPlacesChanged();
}
