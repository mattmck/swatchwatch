/**
 * What a signed-in account has to pass before the app is shown (#701): the account exists and is
 * usable, and it has a name. Pure; `components/account-gate.tsx` renders the answer.
 */
import { isNoAccountError, normalizeDisplayName, type AccountProfile } from "swatchwatch-shared";
import { API_CACHE_PREFIX, API_CACHE_VERSION } from "./api-cache";

export type AccountGate =
  /** `profile` is null when it could not be read and the app is opened anyway. */
  | { state: "ready"; profile: AccountProfile | null }
  | { state: "needs-name" }
  /** Nothing is created until the person asks. `deleted`: this browser had used the account. */
  | { state: "no-account"; deleted: boolean }
  | { state: "suspended" }
  | { state: "rejected" }
  | { state: "unreachable" };

export interface AccountCheck {
  load: () => Promise<AccountProfile>;
  save: (displayName: string) => Promise<AccountProfile>;
  /** The `name` claim of the sign-in. */
  tokenName: string | undefined;
  /** This account got past the check on this browser before, so an unreachable API does not stop it. */
  readyBefore: boolean;
}

function gateForFailure(error: unknown, readyBefore: boolean): AccountGate {
  if (isNoAccountError(error)) return { state: "no-account", deleted: readyBefore };
  const { status, body } = (error ?? {}) as { status?: unknown; body?: { code?: unknown } };
  if (status === 403 && body?.code === "account_suspended") return { state: "suspended" };
  if (status === 401 || status === 403) return { state: "rejected" };
  // 404 / 405: an API from before the profile route.
  if (readyBefore || status === 404 || status === 405) return { state: "ready", profile: null };
  return { state: "unreachable" };
}

export async function checkAccount({ load, save, tokenName, readyBefore }: AccountCheck): Promise<AccountGate> {
  let profile: AccountProfile;
  try {
    profile = await load();
  } catch (error) {
    return gateForFailure(error, readyBefore);
  }
  if (profile.displayName) return { state: "ready", profile };
  const claimed = normalizeDisplayName(tokenName);
  if (!claimed) return { state: "needs-name" };
  try {
    return { state: "ready", profile: await save(claimed) };
  } catch (error) {
    // The sign-in has a name to show meanwhile; it is stored on a later visit.
    return gateForFailure(error, true);
  }
}

export const ACCOUNT_READY_KEY = "swatchwatch:account-ready";

type MarkerStore = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** Saved API responses exist only for an account that has used the app here, marker or not. */
function hasSavedResponses(storage: MarkerStore, accountId: string): boolean {
  const prefix = `${API_CACHE_PREFIX}v${API_CACHE_VERSION}:${encodeURIComponent(accountId)}:`;
  for (let index = 0; index < storage.length; index += 1) {
    if (storage.key(index)?.startsWith(prefix)) return true;
  }
  return false;
}

export function readAccountReady(storage: MarkerStore | null | undefined, accountId: string): boolean {
  try {
    if (!storage) return false;
    return storage.getItem(`${ACCOUNT_READY_KEY}:${accountId}`) === "1" || hasSavedResponses(storage, accountId);
  } catch {
    return false;
  }
}

export function markAccountReady(storage: MarkerStore | null | undefined, accountId: string, ready: boolean): void {
  try {
    if (ready) storage?.setItem(`${ACCOUNT_READY_KEY}:${accountId}`, "1");
    else storage?.removeItem(`${ACCOUNT_READY_KEY}:${accountId}`);
  } catch {
    // Without storage the check just shows its spinner each time.
  }
}

const noAccountListeners = new Set<() => void>();

/** Called for every failed API answer: one that says "no account" sends an open page back to the check. */
export function noticeNoAccount(error: unknown): void {
  if (isNoAccountError(error)) for (const listener of [...noAccountListeners]) listener();
}

export function onNoAccount(listener: () => void): () => void {
  noAccountListeners.add(listener);
  return () => {
    noAccountListeners.delete(listener);
  };
}
