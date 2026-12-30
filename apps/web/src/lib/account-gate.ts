/**
 * What a signed-in account has to pass before the app is shown (#701): the account exists and is
 * usable, it has a name, and it was asked about email (#1081). Pure; `components/account-gate.tsx`
 * renders the answer.
 */
import { isNoAccountError, normalizeDisplayName, type AccountProfile } from "swatchwatch-shared";
import { API_CACHE_PREFIX, API_CACHE_VERSION } from "./api-cache";

export type AccountGate =
  /** `profile` is null when it could not be read and the app is opened anyway. */
  | { state: "ready"; profile: AccountProfile | null }
  /** `name`, stored or from the sign-in, fills the field in; "" when there is none. `email`: where emails go; null asks only for the name. */
  | { state: "needs-setup"; name: string; email: string | null; profile: AccountProfile }
  /**
   * Nothing is created until the person asks. `deleted`: this browser had used the account.
   * `emailChoiceFor`: where emails would go; null does not ask about email.
   */
  | { state: "no-account"; deleted: boolean; emailChoiceFor: string | null }
  /** No account, and the address is not on the invite list (#1177). `deleted` as above. */
  | { state: "not-invited"; deleted: boolean }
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
  /** False while the app is on screen: the question about email then waits for the next visit. */
  askEmailNow: boolean;
}

/** Email is on (the field is there), there is an address, and no choice was made. */
export function emailChoiceIsDue(profile: AccountProfile): boolean {
  return profile.emailPreferences === null && Boolean(profile.email);
}

function gateForFailure(error: unknown, readyBefore: boolean): AccountGate {
  const { status, body } = (error ?? {}) as { status?: unknown; body?: { code?: unknown; invited?: unknown } };
  if (isNoAccountError(error)) {
    if (body?.invited === false) return { state: "not-invited", deleted: readyBefore };
    return { state: "no-account", deleted: readyBefore, emailChoiceFor: null };
  }
  if (status === 403 && body?.code === "account_suspended") return { state: "suspended" };
  if (status === 401 || status === 403) return { state: "rejected" };
  // 404 / 405: an API from before the profile route.
  if (readyBefore || status === 404 || status === 405) return { state: "ready", profile: null };
  return { state: "unreachable" };
}

export async function checkAccount({
  load,
  save,
  tokenName,
  readyBefore,
  askEmailNow,
}: AccountCheck): Promise<AccountGate> {
  let profile: AccountProfile;
  try {
    profile = await load();
  } catch (error) {
    const gate = gateForFailure(error, readyBefore);
    if (gate.state !== "no-account") return gate;
    const address = (error as { body?: { emailChoiceFor?: unknown } }).body?.emailChoiceFor;
    return { ...gate, emailChoiceFor: typeof address === "string" && address ? address : null };
  }
  const claimed = normalizeDisplayName(tokenName);
  const name = profile.displayName ?? claimed ?? "";
  const emailDue = emailChoiceIsDue(profile);
  // Without a name the person is stopped anyway, so the question about email goes with it.
  if (!name || (emailDue && askEmailNow)) {
    return { state: "needs-setup", name, email: emailDue ? profile.email : null, profile };
  }
  if (profile.displayName) return { state: "ready", profile };
  try {
    return { state: "ready", profile: await save(name) };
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

/**
 * Set for a person who was using the app when the question about email came up: ask on the next visit.
 * Taken away when that visit starts to wait, and set again by an answer, so that an API that does not
 * answer delays one visit and not each of them.
 */
export const EMAIL_CHOICE_DUE_KEY = "swatchwatch:email-choice-due";

export function readEmailChoiceDue(storage: MarkerStore | null | undefined, accountId: string): boolean {
  try {
    return storage?.getItem(`${EMAIL_CHOICE_DUE_KEY}:${accountId}`) === "1";
  } catch {
    return false;
  }
}

export function markEmailChoiceDue(storage: MarkerStore | null | undefined, accountId: string, due: boolean): void {
  try {
    if (due) storage?.setItem(`${EMAIL_CHOICE_DUE_KEY}:${accountId}`, "1");
    else storage?.removeItem(`${EMAIL_CHOICE_DUE_KEY}:${accountId}`);
  } catch {
    // Without storage every visit counts as a first one, which asks anyway.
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
