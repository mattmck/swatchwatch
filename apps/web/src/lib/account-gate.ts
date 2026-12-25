/**
 * What a signed-in account has to pass before the app is shown (#701): the account exists and is
 * usable, and it has a name. Pure; `components/account-gate.tsx` renders the answer.
 */
import { normalizeDisplayName, type AccountProfile } from "swatchwatch-shared";

export type AccountGate =
  /** `profile` is null when it could not be read and the app is opened anyway. */
  | { state: "ready"; profile: AccountProfile | null }
  | { state: "needs-name" }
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

type MarkerStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function readAccountReady(storage: MarkerStore | null | undefined, accountId: string): boolean {
  try {
    return storage?.getItem(`${ACCOUNT_READY_KEY}:${accountId}`) === "1";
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
