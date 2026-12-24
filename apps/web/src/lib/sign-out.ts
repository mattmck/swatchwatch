/**
 * Sign-out that cannot leave the page where it was (#539).
 *
 * The normal path is a redirect to the identity provider's sign-out page, which unloads this page.
 * That redirect can fail to start (another sign-in step is still in progress, the provider's
 * address cannot be built) or be cancelled, and the caller would then stay on a page that says
 * "Signing you out…". So when the redirect rejects, or this page is still running after
 * `SIGN_OUT_REDIRECT_GRACE_MS`, the account is forgotten in this browser and the landing page is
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

/** How long a started redirect may take to unload the page before the fallback runs. */
export const SIGN_OUT_REDIRECT_GRACE_MS = 10_000;

const defaultWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Never rejects. Resolves only when the fallback ran (after a redirect the page is gone). */
export async function signOutOrLeave(steps: SignOutSteps): Promise<void> {
  try {
    await steps.redirect();
    // A redirect that worked unloads the page before this resolves.
    await (steps.wait ?? defaultWait)(SIGN_OUT_REDIRECT_GRACE_MS);
  } catch {
    // Fall through to the local sign-out.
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
