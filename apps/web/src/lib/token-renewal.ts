/**
 * API access-token renewal, kept free of MSAL imports so it can be unit-tested.
 *
 * `auth-provider.tsx` wires it to MSAL: every API call asks for a token through the provider,
 * MSAL's `acquireTokenSilent` returns the cached token or renews it once it is within
 * `tokenRenewalOffsetSeconds` (300 s) of expiry, and any silent failure (interaction required,
 * expired refresh token, hidden-iframe errors such as `block_iframe_reload`, timeouts) sends the
 * user to an interactive sign-in instead of letting the app call the API without a token.
 */

export const TOKEN_REDIRECT_GUARD_KEY = "swatchwatch:token-redirect-at";
export const TOKEN_REDIRECT_GUARD_WINDOW_MS = 30_000;

/**
 * Records an interactive token redirect in `storage` and returns true, or returns false when one
 * already started within the guard window, so a sign-in that keeps failing cannot loop.
 */
export function claimTokenRedirect(
  storage: Pick<Storage, "getItem" | "setItem">,
  now: number,
): boolean {
  const raw = storage.getItem(TOKEN_REDIRECT_GUARD_KEY);
  const lastAttempt = raw === null ? Number.NaN : Number(raw);
  if (Number.isFinite(lastAttempt) && now - lastAttempt < TOKEN_REDIRECT_GUARD_WINDOW_MS) {
    return false;
  }
  storage.setItem(TOKEN_REDIRECT_GUARD_KEY, String(now));
  return true;
}

export interface AccessTokenProviderDeps {
  /** Silent acquisition: a valid token, or null when nobody is signed in. Throws when renewal fails. */
  acquireSilent: () => Promise<string | null>;
  /** Interactive sign-in (navigates away from the page). */
  acquireInteractive: () => Promise<void>;
  /** Redirect loop guard, see `claimTokenRedirect`. */
  claimRedirect: () => boolean;
  onError?: (error: unknown) => void;
  /**
   * True when a renewal failure is a network problem (offline, flaky signal) rather than a bad
   * session: no sign-in redirect then, the provider resolves null and `onOffline` runs, so the
   * app keeps showing saved copies read-only. The next call after the connection returns renews
   * normally. Default: every failure redirects.
   */
  isOfflineFailure?: (error: unknown) => boolean;
  onOffline?: (offline: boolean) => void;
}

export interface AccessTokenOptions {
  /**
   * False for a request nobody asked for (a timer): a renewal that fails then never leaves the page
   * for the sign-in, which would lose what the user is typing. Default true.
   */
  interactive?: boolean;
}

export type AccessTokenProvider = (options?: AccessTokenOptions) => Promise<string | null>;

/**
 * Returns a function that resolves to a fresh access token, or null when there is none (signed out,
 * or renewal failed and the user is being sent to sign-in). Concurrent calls share one renewal and
 * one redirect; a background call never starts the redirect, nor keeps another call from it.
 */
export function createAccessTokenProvider(deps: AccessTokenProviderDeps): AccessTokenProvider {
  let renewal: Promise<{ token: string | null; needsSignIn: boolean }> | null = null;
  let signIn: Promise<void> | null = null;

  const renew = async () => {
    try {
      const token = await deps.acquireSilent();
      deps.onOffline?.(false);
      return { token, needsSignIn: false };
    } catch (error) {
      deps.onError?.(error);
      const offline = deps.isOfflineFailure?.(error) ?? false;
      // When the host answered: still "offline", the app would blame the connection when a sign-in is needed.
      deps.onOffline?.(offline);
      return { token: null, needsSignIn: !offline };
    }
  };

  const goToSignIn = async () => {
    if (!deps.claimRedirect()) return;
    try {
      await deps.acquireInteractive();
    } catch (redirectError) {
      deps.onError?.(redirectError);
    }
  };

  return async ({ interactive = true } = {}) => {
    if (!signIn) {
      renewal ??= renew().finally(() => {
        renewal = null;
      });
      const { token, needsSignIn } = await renewal;
      if (!needsSignIn || !interactive) return token;
    }
    // The page is on its way to the sign-in: there is no token until it is back.
    if (interactive) {
      signIn ??= goToSignIn().finally(() => {
        signIn = null;
      });
      await signIn;
    }
    return null;
  };
}
