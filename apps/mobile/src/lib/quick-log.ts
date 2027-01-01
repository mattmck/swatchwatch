import type { ManicureCreateRequest } from "swatchwatch-shared";
import { createManicure, deleteManicure, getManicure, getPolish } from "@/api/client";
import { currentSession } from "./api-cache";
import { newClientRequestId } from "./client-request-id";
import { createManiDelete } from "./fresh-mani";
import { createQuickLogAttempts, quickLog } from "./log-mani";

const attempts = createQuickLogAttempts({ newId: newClientRequestId });
const deletes = createManiDelete({ read: getManicure, remove: deleteManicure, readPolish: getPolish, session: currentSession });

/** "Log today's mani" from any one-tap button. */
export const logWithOneTap = (request: ManicureCreateRequest) => quickLog(request, createManicure, attempts);

/** Undo of that, and deleting a mani from the log; see `fresh-mani.ts` for the rules. */
export const { undoLog, deleteMani } = deletes;

/** Put the deleted mani `deletedId` back. The request's own id makes a second try log nothing twice. */
export async function restoreMani(deletedId: string, request: ManicureCreateRequest & { clientRequestId: string }): Promise<void> {
  const restored = await createManicure(request);
  // A one-tap button that logged it has to find it again, not log it twice, and its Undo has to mean this one.
  attempts.replace(deletedId, request.clientRequestId, restored.id);
  deletes.putBack(deletedId, restored.id);
}

/** Sign-out: forget which manis were logged and deleted. */
export function clearQuickLogs(): void {
  attempts.clear();
  deletes.clear();
}
