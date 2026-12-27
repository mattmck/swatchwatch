import type { Manicure, ManicureCreateRequest, ManicureMutationResponse } from "swatchwatch-shared";
import { newClientRequestId } from "./mani-log";

/**
 * The manis logged with one tap today, kept outside the buttons (#990): a polish can have several
 * "Log today's mani" buttons, on one page or on others, and each has to mean the same mani. Kept in
 * `sessionStorage` too, so a reload does not forget them. They are one person's: `clear` when somebody
 * else signs in or the account is deleted.
 */
export interface QuickLogAttempt {
  wornOn: string;
  shadeIds: string[];
  /** Sent as `clientRequestId` with every tap. */
  requestId: string;
  /** The mani, once an answer has named it. */
  manicureId?: string;
  /** An answer has said that it is logged; until then a tap is a retry, not a repeat. */
  confirmed: boolean;
}

const STORAGE_KEY = "swatchwatch:quick-log-attempts";

type AttemptStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const shadeIdsOf = (request: ManicureCreateRequest) => request.polishes.map((polish) => String(polish.shadeId));

export function createQuickLogAttempts(storage: () => AttemptStorage | null) {
  let attempts: QuickLogAttempt[] | null = null;

  function all(): QuickLogAttempt[] {
    if (attempts) return attempts;
    try {
      const stored: unknown = JSON.parse(storage()?.getItem(STORAGE_KEY) ?? "[]");
      attempts = Array.isArray(stored) ? stored : [];
    } catch {
      attempts = [];
    }
    return attempts;
  }

  function save(next: QuickLogAttempt[]) {
    attempts = next;
    try {
      storage()?.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage is full or blocked: the copy in memory still covers this page.
    }
  }

  return {
    /** The mani a tap for `request` means: one of that day that has all its polishes, else a new one. */
    find(request: ManicureCreateRequest): QuickLogAttempt {
      const wornOn = request.wornOn ?? "";
      const shadeIds = shadeIdsOf(request);
      const sameDay = all().filter((attempt) => attempt.wornOn === wornOn);
      const known = sameDay.find((attempt) => shadeIds.every((id) => attempt.shadeIds.includes(id)));
      if (known) return known;
      const attempt = { wornOn, shadeIds, requestId: newClientRequestId(), confirmed: false };
      save([...sameDay, attempt]);
      return attempt;
    },
    /**
     * Take over what the server answered: the mani may have been edited in the log, so it now stands
     * for the polishes it holds, or for none when it was moved to another day.
     */
    confirm(requestId: string, mani: Pick<Manicure, "id" | "wornOn" | "polishes">) {
      const shadeIds = mani.polishes.map((polish) => polish.shadeId);
      save(
        all().flatMap((attempt) => {
          if (attempt.requestId !== requestId) return [attempt];
          return attempt.wornOn === mani.wornOn ? [{ ...attempt, shadeIds, manicureId: mani.id, confirmed: true }] : [];
        })
      );
    },
    /** A deleted one-tap mani was put back as a new one with an id of its own: the buttons mean that one now. */
    replace(deletedId: string, requestId: string, manicureId: string) {
      save(all().map((attempt) => (attempt.manicureId === deletedId ? { ...attempt, requestId, manicureId } : attempt)));
    },
    /** Forget them all, in this page and in the browser. */
    clear() {
      attempts = [];
      try {
        storage()?.removeItem(STORAGE_KEY);
      } catch {
        // Blocked storage holds nothing to clear.
      }
    },
  };
}

export type QuickLogAttempts = ReturnType<typeof createQuickLogAttempts>;

/**
 * Log `request` with one tap: finds the mani an earlier tap logged, or logs a new one. An earlier one
 * that no longer has the polishes is passed over; each such answer takes one attempt out of the
 * running (`confirm`), so this ends at one that has them or at a new mani.
 *
 * An undone mani needs nothing here: the server frees its id with it, so the next tap logs a new
 * mani under the same id, and a late repeat of the undo cannot touch that one.
 */
export async function quickLog(
  request: ManicureCreateRequest,
  create: (request: ManicureCreateRequest) => Promise<ManicureMutationResponse>,
  attempts: QuickLogAttempts = quickLogAttempts
): Promise<{ logged: ManicureMutationResponse; isRepeat: boolean }> {
  for (;;) {
    const { requestId, confirmed } = attempts.find(request);
    const logged = await create({ ...request, clientRequestId: requestId });
    attempts.confirm(requestId, logged);
    if (!logged.alreadyLogged) return { logged, isRepeat: false };
    if (isStillQuickLog(logged, request)) return { logged, isRepeat: confirmed };
  }
}

/** Whether `mani` is still what `request` asks for; it may have been edited in the log since. */
export function isStillQuickLog(mani: Pick<Manicure, "wornOn" | "polishes">, request: ManicureCreateRequest): boolean {
  return (
    mani.wornOn === request.wornOn &&
    shadeIdsOf(request).every((id) => mani.polishes.some((polish) => polish.shadeId === id))
  );
}

/** Whether `mani` still is only what `request` logs, with nothing added to it since: then Undo loses nothing else. */
export function isBareQuickLog(
  mani: Pick<Manicure, "wornOn" | "notes" | "photoImageId" | "polishes">,
  request: ManicureCreateRequest
): boolean {
  return !mani.photoImageId && !mani.notes && mani.polishes.length === request.polishes.length && isStillQuickLog(mani, request);
}

function pageSessionStorage(): AttemptStorage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export const quickLogAttempts = createQuickLogAttempts(pageSessionStorage);
