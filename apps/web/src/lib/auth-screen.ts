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
