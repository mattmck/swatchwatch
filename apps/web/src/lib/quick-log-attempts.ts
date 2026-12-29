import {
  createQuickLogAttempts as createAttempts,
  quickLog as logWithAttempts,
  type ManicureCreateRequest,
  type ManicureMutationResponse,
  type QuickLogAttempts,
} from "swatchwatch-shared";
import { newClientRequestId } from "./mani-log";

/**
 * The manis logged with one tap today (#990), by the rule shared with the Expo app
 * (`packages/shared/src/manis/quick-log.ts`). Here they are kept in `sessionStorage` too, so a reload does not
 * forget them; there they stay in memory.
 */
export { isBareQuickLog, isStillQuickLog, type QuickLogAttempt, type QuickLogAttempts } from "swatchwatch-shared";

const STORAGE_KEY = "swatchwatch:quick-log-attempts";

type AttemptStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function createQuickLogAttempts(storage: () => AttemptStorage | null): QuickLogAttempts {
  return createAttempts({
    newId: newClientRequestId,
    storage: {
      read: () => storage()?.getItem(STORAGE_KEY) ?? null,
      write: (value) => storage()?.setItem(STORAGE_KEY, value),
      remove: () => storage()?.removeItem(STORAGE_KEY),
    },
  });
}

function pageSessionStorage(): AttemptStorage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export const quickLogAttempts = createQuickLogAttempts(pageSessionStorage);

/** Log `request` with one tap: the mani an earlier tap on this page logged, or a new one. */
export const quickLog = (
  request: ManicureCreateRequest,
  create: (request: ManicureCreateRequest) => Promise<ManicureMutationResponse>,
  attempts: QuickLogAttempts = quickLogAttempts
) => logWithAttempts(request, create, attempts);
