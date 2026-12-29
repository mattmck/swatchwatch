/**
 * One mani per intention (#990, #991): every way to log a mani sends a `clientRequestId` that stays
 * the same across retries, so a second tap or a retry after a lost answer finds the first mani
 * instead of logging another. The one-tap rule is shared with the web (`packages/shared/src/manis/quick-log.ts`);
 * here the attempts are kept in memory only and forgotten on sign-out.
 */
import {
  hasPolishOfLook,
  maniMatchesRequest,
  type ManicureCreateRequest,
  type ManicureLook,
  type ManicureMutationResponse,
  type ManicureUpdateRequest,
} from "swatchwatch-shared";

export { createQuickLogAttempts, quickLog } from "swatchwatch-shared";

type CreateMani = (request: ManicureCreateRequest) => Promise<ManicureMutationResponse>;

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
    const worn = lookOfMani(look, request.polishes.map((polish) => String(polish.shadeId)));
    const logged = await api.create({ ...request, clientRequestId: requestId, ...(worn ? { look: worn } : {}) });
    const changedSince = attempted.size > 1;
    if (!logged.alreadyLogged || !changedSince || maniMatchesRequest(logged, request)) return logged;
    return api.update(logged.id, request);
  };
}
