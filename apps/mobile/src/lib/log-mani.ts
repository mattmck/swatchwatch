/**
 * One mani per intention (#990, #991): every way to log a mani sends a `clientRequestId` that stays
 * the same across retries, so a second tap or a retry after a lost answer finds the first mani
 * instead of logging another. The one-tap rule is the web's `lib/quick-log-attempts.ts`; here the
 * attempts are kept in memory only and forgotten on sign-out.
 */
import { hasPolishOfLook, type Manicure, type ManicureCreateRequest, type ManicureLook, type ManicureMutationResponse, type ManicureUpdateRequest } from "swatchwatch-shared";

type CreateMani = (request: ManicureCreateRequest) => Promise<ManicureMutationResponse>;

const shadeIdsOf = (request: ManicureCreateRequest) => request.polishes.map((polish) => String(polish.shadeId));

interface QuickLogAttempt {
  wornOn: string;
  shadeIds: string[];
  requestId: string;
  /** The mani, once an answer has named it. */
  manicureId?: string;
  /** An answer has said that it is logged; until then a tap is a retry, not a repeat. */
  confirmed: boolean;
}

/** The manis logged with one tap today, shared by all one-tap buttons: each has to mean the same mani. */
export function createQuickLogAttempts(newId: () => string) {
  let attempts: QuickLogAttempt[] = [];
  return {
    /** The mani a tap for `request` means: one of that day that has all its polishes, else a new one. */
    find(request: ManicureCreateRequest): QuickLogAttempt {
      const wornOn = request.wornOn ?? "";
      const shadeIds = shadeIdsOf(request);
      const sameDay = attempts.filter((attempt) => attempt.wornOn === wornOn);
      const known = sameDay.find((attempt) => shadeIds.every((id) => attempt.shadeIds.includes(id)));
      if (known) return known;
      const attempt = { wornOn, shadeIds, requestId: newId(), confirmed: false };
      attempts = [...sameDay, attempt];
      return attempt;
    },
    /** Take over what the server answered: the mani may have been edited in the log, or moved to another day. */
    confirm(requestId: string, mani: Pick<Manicure, "id" | "wornOn" | "polishes">): void {
      const shadeIds = mani.polishes.map((polish) => polish.shadeId);
      attempts = attempts.flatMap((attempt) => {
        if (attempt.requestId !== requestId) return [attempt];
        return attempt.wornOn === mani.wornOn ? [{ ...attempt, shadeIds, manicureId: mani.id, confirmed: true }] : [];
      });
    },
    /** A deleted one-tap mani was put back as a new one with an id of its own: the buttons mean that one now. */
    replace(deletedId: string, requestId: string, manicureId: string): void {
      attempts = attempts.map((attempt) => (attempt.manicureId === deletedId ? { ...attempt, requestId, manicureId } : attempt));
    },
    clear(): void {
      attempts = [];
    },
  };
}

export type QuickLogAttempts = ReturnType<typeof createQuickLogAttempts>;

function stillHolds(mani: Pick<Manicure, "wornOn" | "polishes">, request: ManicureCreateRequest): boolean {
  return mani.wornOn === request.wornOn && shadeIdsOf(request).every((id) => mani.polishes.some((polish) => polish.shadeId === id));
}

/** Whether `mani` is only what `request` logs, with nothing added to it since: then an Undo loses nothing else. */
export function isBareQuickLog(mani: Pick<Manicure, "wornOn" | "notes" | "photoImageId" | "polishes">, request: ManicureCreateRequest): boolean {
  return !mani.photoImageId && !mani.notes && mani.polishes.length === request.polishes.length && stillHolds(mani, request);
}

/**
 * Log `request` with one tap: the mani an earlier tap logged, or a new one. An earlier one that no
 * longer has the polishes is passed over; `confirm` takes each such attempt out of the running, so
 * this ends. `isRepeat`: it was already in the log and the user had been told so. `undoable`: an Undo
 * would take away nothing but what the tap logs.
 */
export async function quickLog(
  request: ManicureCreateRequest,
  create: CreateMani,
  attempts: QuickLogAttempts,
): Promise<{ logged: ManicureMutationResponse; isRepeat: boolean; undoable: boolean }> {
  for (;;) {
    const { requestId, confirmed } = attempts.find(request);
    const logged = await create({ ...request, clientRequestId: requestId });
    attempts.confirm(requestId, logged);
    if (!logged.alreadyLogged) return { logged, isRepeat: false, undoable: true };
    if (stillHolds(logged, request)) return { logged, isRepeat: confirmed, undoable: isBareQuickLog(logged, request) };
  }
}

function sameContent(mani: Manicure, request: ManicureCreateRequest): boolean {
  return (
    mani.wornOn === request.wornOn &&
    (mani.notes ?? null) === (request.notes ?? null) &&
    mani.polishes.length === request.polishes.length &&
    mani.polishes.every((p, i) => p.shadeId === String(request.polishes[i].shadeId) && p.role === request.polishes[i].role)
  );
}

/** The look a mani of these polishes is logged with: none of the look's polishes, not that look (the API's rule too). */
export function lookOfMani(look: ManicureLook | null | undefined, shadeIds: readonly (string | number)[]): ManicureLook | null {
  return look && hasPolishOfLook(look.key, shadeIds) ? look : null;
}

/**
 * The form's "Log mani": one id for as long as the form is open. When an earlier try got through
 * although its answer was lost, the mani is changed to what the form says now, but only if the form
 * was changed since; otherwise a difference is an edit made elsewhere. `look` is the one it was opened
 * from; the API takes it only with a new mani, and drops it itself when an edit leaves none of its polishes.
 */
export function createFormLog(
  requestId: string,
  api: { create: CreateMani; update: (id: string, request: ManicureUpdateRequest) => Promise<ManicureMutationResponse> },
  look?: ManicureLook,
) {
  const attempted = new Set<string>();
  return async function logForm(request: ManicureCreateRequest): Promise<ManicureMutationResponse> {
    attempted.add(JSON.stringify(request));
    const worn = lookOfMani(look, shadeIdsOf(request));
    const logged = await api.create({ ...request, clientRequestId: requestId, ...(worn ? { look: worn } : {}) });
    const changedSince = attempted.size > 1;
    if (!logged.alreadyLogged || !changedSince || sameContent(logged, request)) return logged;
    return api.update(logged.id, request);
  };
}
