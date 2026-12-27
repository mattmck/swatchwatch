import type { Manicure, ManicureCreateRequest } from "swatchwatch-shared";
import { newClientRequestId } from "./mani-log";

/**
 * The manis logged with one tap today, kept outside the buttons (#990): a polish can have several
 * "Log today's mani" buttons, on one page or on others, and each has to mean the same mani. Kept in
 * `sessionStorage` too, so a reload does not forget them.
 */
export interface QuickLogAttempt {
  wornOn: string;
  shadeIds: string[];
  /** Sent as `clientRequestId` with every tap. */
  requestId: string;
  /** An answer has said that it is logged; until then a tap is a retry, not a repeat. */
  confirmed: boolean;
}

const STORAGE_KEY = "swatchwatch:quick-log-attempts";

type AttemptStorage = Pick<Storage, "getItem" | "setItem">;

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
    confirm(requestId: string) {
      save(all().map((attempt) => (attempt.requestId === requestId ? { ...attempt, confirmed: true } : attempt)));
    },
    /** After an undo: the next tap logs a mani again. */
    forget(requestId: string) {
      save(all().filter((attempt) => attempt.requestId !== requestId));
    },
  };
}

/** Whether `mani` is still what `request` asks for; it may have been edited in the log since. */
export function isStillQuickLog(mani: Pick<Manicure, "wornOn" | "polishes">, request: ManicureCreateRequest): boolean {
  return (
    mani.wornOn === request.wornOn &&
    shadeIdsOf(request).every((id) => mani.polishes.some((polish) => polish.shadeId === id))
  );
}

function pageSessionStorage(): AttemptStorage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export const quickLogAttempts = createQuickLogAttempts(pageSessionStorage);
