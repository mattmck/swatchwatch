/**
 * Sign-out that cannot leave the page where it was (#539).
 *
 * The normal path is a redirect to the identity provider's sign-out page, which unloads this page.
 * That redirect can fail to start (another sign-in step is still in progress, the provider's
 * address cannot be built), never get going (the provider does not answer) or be cancelled, and the
 * caller would then stay on a page that says "Signing you out…". So when the redirect rejects, or this
 * page is still running `SIGN_OUT_REDIRECT_GRACE_MS` after it was asked for, the account is forgotten in this browser and the landing page is
 * loaded instead. The identity provider may then still hold a session; the app no longer does.
 */

export interface SignOutSteps {
  /** Starts the redirect to the identity provider's sign-out page. */
  redirect: () => Promise<void>;
  /** Forgets the signed-in account in this browser, without the identity provider. */
  forgetLocally: () => Promise<void>;
  /** Loads the landing page. */
  goHome: () => void;
  /** Resolves after `ms`. Only tests pass it. */
  wait?: (ms: number) => Promise<void>;
}

/**
 * How long the redirect may take to unload the page before the fallback runs. Long enough for a slow
 * phone connection: the fallback leaves the identity provider's own session open.
 */
export const SIGN_OUT_REDIRECT_GRACE_MS = 20_000;

/** Never rejects. Resolves only when the fallback ran (after a redirect the page is gone). */
export async function signOutOrLeave(steps: SignOutSteps): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const defaultWait = (ms: number) =>
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    });
  try {
    // A redirect that worked unloads the page before the wait ends.
    const redirected = steps.redirect().then(() => new Promise<never>(() => {}));
    await Promise.race([redirected, (steps.wait ?? defaultWait)(SIGN_OUT_REDIRECT_GRACE_MS)]);
  } catch {
    // Fall through to the local sign-out.
  } finally {
    clearTimeout(timer);
  }
  try {
    await steps.forgetLocally();
  } catch {
    // The landing page is still the right place to be.
  }
  try {
    steps.goHome();
  } catch {
    // Nothing more can be done from here.
  }
}
