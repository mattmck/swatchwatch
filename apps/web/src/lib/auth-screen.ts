/**
 * A rejected sign-in attempt that is not a failure: the person pressed Back on the sign-in page
 * (`user_cancelled`), or tapped again while the first redirect was still being prepared.
 */
const NOT_A_FAILURE: ReadonlySet<string> = new Set(["user_cancelled", "interaction_in_progress"]);

/** True when the sign-in page really could not be opened, so the person has to be told. */
export function isSignInStartFailure(error: unknown): boolean {
  const code = (error as { errorCode?: unknown } | null)?.errorCode;
  return typeof code !== "string" || !NOT_A_FAILURE.has(code);
}

/** What the signed-in-only guard shows (`components/require-auth.tsx`), kept pure for tests. */
export type GuardScreen = "loading" | "app" | "sign-in" | "sign-in-again";

export function guardScreen({
  starting,
  hasAccount,
  hasApiToken,
}: {
  /** The sign-in library is still starting or reading a redirect back from the provider. */
  starting: boolean;
  hasAccount: boolean;
  /** A token the API accepts is stored (or the browser is offline with a cached session). */
  hasApiToken: boolean;
}): GuardScreen {
  if (hasAccount && hasApiToken) return "app";
  // Accounts are not listed until startup finishes: a sign-in card now would flash at signed-in people.
  if (starting) return "loading";
  return hasAccount ? "sign-in-again" : "sign-in";
}
