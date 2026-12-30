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

/** Folders of `src/app` whose pages anyone may read: landing, privacy and terms, a shared wishlist, a shared look, unsubscribe, an invitation. */
const PUBLIC_FOLDERS: ReadonlySet<string> = new Set(["(marketing)", "w", "l", "unsubscribe", "join"]);

/**
 * True for a page that needs no account, so it is shown without waiting for sign-in to start.
 * It goes by the page itself (`useSelectedLayoutSegment()` in the root layout), not by the address:
 * the host sends the landing page for an address that does not exist, and an app page for more
 * than one spelling of its address.
 */
export function isPublicPage(folder: string | null): boolean {
  return folder !== null && PUBLIC_FOLDERS.has(folder);
}

/** An address the sign-in page sends people back to: `#code=…&state=…` or `#error=…&state=…`. */
const SIGN_IN_RESPONSE = /[#&](code|error)=.*&state=/;

export function isSignInResponse(hash: string): boolean {
  return SIGN_IN_RESPONSE.test(hash);
}

/** The `<html>` attribute that covers the page while a sign-in that has just come back is finished. */
export const FINISHING_SIGN_IN_ATTRIBUTE = "data-finishing-sign-in";

/**
 * Runs in the page's HTML before it is drawn. Every sign-in comes back to the landing page, which is
 * drawn long before the scripts have loaded: without this it would show for a moment to someone who
 * has just signed in.
 */
export const FINISHING_SIGN_IN_SCRIPT = `if(${SIGN_IN_RESPONSE}.test(location.hash))document.documentElement.setAttribute("${FINISHING_SIGN_IN_ATTRIBUTE}","")`;

/** Looks like the words of `<AuthLoading>`, and stands where they will: that screen comes next. */
export const FINISHING_SIGN_IN_STYLE =
  `html[${FINISHING_SIGN_IN_ATTRIBUTE}] body{visibility:hidden}` +
  `html[${FINISHING_SIGN_IN_ATTRIBUTE}] body::before{content:"Signing you in…";visibility:visible;position:fixed;inset:0;display:grid;place-items:center;padding-top:55px;font-size:.875rem;font-weight:500;color:var(--muted-foreground)}`;
