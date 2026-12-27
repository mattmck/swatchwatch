"use client";

import { useSelectedLayoutSegment } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { MsalProvider } from "@azure/msal-react";
import { PublicClientApplication, EventType } from "@azure/msal-browser";
import {
  buildApiTokenScopes,
  buildLoginRequestScopes,
  buildMsalConfig,
  buildPolicyQueryParameters,
  buildSilentRedirectUri,
} from "@/lib/msal-config";
import {
  getFreshAccessToken,
  hasUsableAccessToken,
  setAccessToken,
  setAccessTokenProvider,
  setAuthOffline,
} from "@/lib/auth-token";
import { clearApiCache, setApiCacheUser } from "@/lib/api-cache";
import { isOfflineRenewalFailure } from "@/lib/offline";
import { claimDeviceForAccount, DEVICE_ACCOUNT_KEY, readDeviceAccount } from "@/lib/device-account";
import { safeLocalStorage } from "@/lib/sticky-hints-store";
import { claimTokenRedirect, createAccessTokenProvider } from "@/lib/token-renewal";
import {
  AUTH_SIGN_IN_FAILED_EVENT,
  authFailureCopy,
  authFailureTelemetry,
  classifyAuthError,
  contactEmailFrom,
  type AuthFailure,
} from "@/lib/auth-errors";
import { signingOut } from "@/lib/signing-out";
import { trackEvent } from "@/lib/telemetry";
import { postSignInStartPage } from "@/hooks/use-auth";
import { SignInKnownContext } from "@/hooks/use-sign-in-known";
import { AuthErrorNotice } from "@/components/auth-error-notice";
import { AuthLoading } from "@/components/auth-loading";
import {
  FINISHING_SIGN_IN_ATTRIBUTE,
  FINISHING_SIGN_IN_SCRIPT,
  FINISHING_SIGN_IN_STYLE,
  isPublicPage,
  isSignInResponse,
  isSignInStartFailure,
} from "@/lib/auth-screen";

const OTHER_TAB_RELOAD_DELAY_MS = 1000;

// Read when the script loads: MSAL takes the answer out of the address as soon as it starts.
const CAME_BACK_FROM_SIGN_IN = typeof window !== "undefined" && isSignInResponse(window.location.hash);
const neverChanges = () => () => {};

// Optional build-time contact address for the invited-beta notice; the notice reads fine without it.
const CONTACT_EMAIL = contactEmailFrom(process.env.NEXT_PUBLIC_CONTACT_EMAIL);

export function AuthProvider({ children }: { children: ReactNode }) {
  const msalConfig = useMemo(() => buildMsalConfig(), []);

  // No B2C config -> dev bypass or unconfigured mode. Render children directly.
  if (!msalConfig) {
    return <>{children}</>;
  }

  return <MsalAuthProvider config={msalConfig}>{children}</MsalAuthProvider>;
}

/**
 * Inner component that is ONLY rendered when MSAL is configured.
 * MSAL hooks can only be used inside <MsalProvider>, so by splitting
 * this into a separate component we guarantee hooks are never called
 * without a provider ancestor.
 */
function MsalAuthProvider({
  config,
  children,
}: {
  config: NonNullable<ReturnType<typeof buildMsalConfig>>;
  children: ReactNode;
}) {
  const msalInstance = useMemo(
    () => new PublicClientApplication(config),
    [config],
  );

  const [isInitialized, setIsInitialized] = useState(false);
  const signingOutWords = useSyncExternalStore(signingOut.subscribe, signingOut.get, () => null);
  const isPublic = isPublicPage(useSelectedLayoutSegment());
  // Only the HTML needs the cover, so it is not added when the app later moves to a public page.
  const [inPublicHtml] = useState(isPublic);
  // False in the prerendered HTML, so the first render matches it; the script below covers that moment.
  const finishingSignIn = useSyncExternalStore(neverChanges, () => CAME_BACK_FROM_SIGN_IN, () => false);
  useLayoutEffect(() => {
    // Kept until <AuthLoading> covers the page instead, which is one render after the first.
    if (CAME_BACK_FROM_SIGN_IN && !finishingSignIn) return;
    document.documentElement.removeAttribute(FINISHING_SIGN_IN_ATTRIBUTE);
  }, [finishingSignIn]);
  // A sign-in redirect that came back with an error (#578). Shown as a full-page notice in place
  // of the app until dismissed; a cancel is recorded but shows nothing (authFailureCopy -> null).
  const [redirectFailure, setRedirectFailure] = useState<AuthFailure | null>(null);
  // One telemetry event per page load, even when the effect below runs twice (React strict mode).
  const failureReported = useRef(false);
  // True from the moment this page load's redirect response turned out to be an error. The person
  // has just been told no (or backed out), so a stale cached account must not bounce them straight
  // back to sign-in. Cleared when a token is obtained, and when the notice is dismissed or retried,
  // so automatic re-sign-in works again without a reload.
  const redirectFailed = useRef(false);
  // Whether the page on screen now is a public one, for a renewal that fails later (see claimRedirect).
  const onPublicPage = useRef(isPublic);
  useLayoutEffect(() => {
    onPublicPage.current = isPublic;
  }, [isPublic]);
  // The account this page was started for; undefined until startup has read it.
  const deviceAccountSeen = useRef<string | null | undefined>(undefined);

  // Signed out, or signed in as someone else, in another tab: this page may be showing the previous
  // account's screens, so start it again (#682). Checked again on return to the foreground, for an
  // installed app or a tab restored from memory, which get no storage event.
  useEffect(() => {
    let reload: number | undefined;
    const check = () => {
      const seen = deviceAccountSeen.current;
      if (seen === undefined || reload !== undefined) return;
      if (readDeviceAccount(safeLocalStorage()) === seen) return;
      // Sign-out records itself just before MSAL forgets the account: give it that moment.
      reload = window.setTimeout(() => window.location.reload(), OTHER_TAB_RELOAD_DELAY_MS);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === DEVICE_ACCOUNT_KEY || event.key === null) check();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", check);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", check);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearTimeout(reload);
    };
  }, []);

  useEffect(() => {
    let redirecting = false;
    // The classified failure of this page load's redirect, held until we know whether a usable
    // session exists anyway (see below).
    let pendingFailure: AuthFailure | null = null;

    // Every API call gets its token here (see getAuthHeaders in api.ts). acquireTokenSilent
    // returns the cached token, or renews it when it is within 5 minutes of expiry. A failed
    // renewal of any kind sends the user to sign-in rather than leaving the app on 401s.
    const getToken = createAccessTokenProvider({
      acquireSilent: async () => {
        const account = msalInstance.getActiveAccount();
        const scopes = buildApiTokenScopes();
        if (!account || scopes.length === 0) {
          return null;
        }
        const result = await msalInstance.acquireTokenSilent({
          scopes,
          account,
          // A bridge page, not the app root, so the hidden renewal iframe never mounts the app.
          redirectUri: buildSilentRedirectUri(),
          extraQueryParameters: buildPolicyQueryParameters(),
        });
        if (result.accessToken) {
          redirectFailed.current = false;
        }
        return result.accessToken || null;
      },
      acquireInteractive: async () => {
        redirecting = true;
        try {
          await msalInstance.acquireTokenRedirect({
            scopes: buildLoginRequestScopes(),
            extraQueryParameters: buildPolicyQueryParameters(),
          });
        } catch (error) {
          // No navigation happened (e.g. interaction_in_progress): let init finish rendering.
          redirecting = false;
          throw error;
        }
      },
      claimRedirect: () => {
        // Someone reading a public page is not taken away from it: the app asks for the sign-in.
        if (redirectFailed.current || onPublicPage.current) {
          return false;
        }
        try {
          return claimTokenRedirect(window.sessionStorage, Date.now());
        } catch {
          return true;
        }
      },
      onError: (error) => console.warn("[Auth] token acquisition failed", error),
      // A network failure is not a bad session: stay on the page (saved copies, read-only).
      isOfflineFailure: (error) => isOfflineRenewalFailure(error),
      onOffline: setAuthOffline,
    });

    // Back online: renew now so the app is usable again without a reload.
    const handleOnline = () => {
      void getToken();
    };
    window.addEventListener("online", handleOnline);

    const init = async () => {
      await msalInstance.initialize();

      // Handle redirect response if returning from B2C. A failed or cancelled sign-in (the user
      // backs out of sign-up, the identity provider returns an error, Entra refuses an account
      // that was never invited) rejects here; that must not abort init, or the token provider and
      // event callbacks are never registered and the user is left on a page that does nothing
      // (#525). Classify it, record one telemetry event (codes only: the error description can
      // hold the email address) and carry on signed out.
      let response: Awaited<ReturnType<typeof msalInstance.handleRedirectPromise>> = null;
      try {
        response = await msalInstance.handleRedirectPromise();
      } catch (error) {
        console.warn("[Auth] sign-in redirect failed", error);
        redirectFailed.current = true;
        if (window.self === window.top) {
          pendingFailure = classifyAuthError(error);
          if (!failureReported.current) {
            failureReported.current = true;
            trackEvent(AUTH_SIGN_IN_FAILED_EVENT, authFailureTelemetry(pendingFailure));
          }
        }
      }
      if (response?.accessToken) {
        setAccessToken(response.accessToken);
      }
      // The account that just signed in becomes the active one. The active account persists in
      // localStorage, so without this a stale cached account (expired refresh token) stays
      // active, every silent renewal fails for it, and the app keeps bouncing through sign-in.
      if (response?.account) {
        msalInstance.setActiveAccount(response.account);
      }

      // MSAL's silent renew loads its redirect URI in a hidden iframe. That is the bridge page
      // (buildSilentRedirectUri), but if the app root is ever loaded there, running the rest of
      // the app would call acquireTokenSilent while the response hash is present, which MSAL
      // rejects with block_iframe_reload, and would mount the dashboard, telemetry and API
      // calls inside the iframe. Stop here.
      if (window.self !== window.top) {
        setIsInitialized(true);
        return;
      }

      // Set active account if one exists
      const accounts = msalInstance.getAllAccounts();
      if (accounts.length > 0 && !msalInstance.getActiveAccount()) {
        msalInstance.setActiveAccount(accounts[0]);
      }
      // Saved copies of the collection belong to this account (opaque id, never the email).
      const activeAccount = msalInstance.getActiveAccount();
      if (activeAccount) {
        // One account at a time: another one left in the cache would be picked up again after
        // this one signs out (#682).
        for (const other of msalInstance.getAllAccounts()) {
          if (other.homeAccountId !== activeAccount.homeAccountId) {
            await msalInstance.clearCache({ account: other }).catch(() => {});
          }
        }
        claimDeviceForAccount(safeLocalStorage(), activeAccount.homeAccountId);
        setApiCacheUser(activeAccount.homeAccountId);
      }
      // What other tabs are compared against from here on.
      deviceAccountSeen.current = readDeviceAccount(safeLocalStorage());

      setAccessTokenProvider(getToken);
      // Store the token before the app renders: the auth guard reads it on its first render, and
      // the ACQUIRE_TOKEN_SUCCESS listener below is not registered yet to catch this call.
      const token = await getFreshAccessToken();
      // The redirect failed, but an account that was already signed in still has a usable token
      // (for example the code exchange failed offline): the app works, so do not replace it with a
      // failure notice. Without a token, show the notice in place of the page.
      if (pendingFailure && !token) {
        setRedirectFailure(pendingFailure);
      }
      if (redirecting) {
        return;
      }

      // Listen for future token events
      msalInstance.addEventCallback((event) => {
        if (
          event.eventType === EventType.LOGIN_SUCCESS ||
          event.eventType === EventType.ACQUIRE_TOKEN_SUCCESS
        ) {
          const payload = event.payload as {
            accessToken?: string;
            account?: unknown;
          } | null;
          if (payload?.accessToken) {
            setAccessToken(payload.accessToken);
          }
          if (payload?.account) {
            const signedIn = payload.account as Parameters<typeof msalInstance.setActiveAccount>[0];
            msalInstance.setActiveAccount(signedIn);
            if (signedIn?.homeAccountId) {
              setApiCacheUser(signedIn.homeAccountId);
            }
          }
        }
        if (event.eventType === EventType.LOGOUT_SUCCESS) {
          setAccessToken(null);
          clearApiCache();
        }
      });

      setIsInitialized(true);
    };

    init().catch((err) => {
      console.error("MSAL initialization failed:", err);
      if (pendingFailure) {
        setRedirectFailure(pendingFailure);
      }
      setIsInitialized(true); // Unblock rendering even on error
    });
    return () => window.removeEventListener("online", handleOnline);
  }, [msalInstance]);

  // From a public page into the app: a session that lapsed goes to sign-in now, as it would have on
  // a page of the app (see claimRedirect).
  const wasPublic = useRef(isPublic);
  useEffect(() => {
    if (!isInitialized) return;
    if (wasPublic.current && !isPublic && !hasUsableAccessToken()) void getFreshAccessToken();
    wasPublic.current = isPublic;
  }, [isInitialized, isPublic]);

  // Inside MSAL's silent-renew iframe, render nothing (see init above).
  const inSilentRenewFrame = typeof window !== "undefined" && window.self !== window.top;
  if (inSilentRenewFrame) {
    return null;
  }
  // Public pages show at once, also in the prerendered HTML, except to someone on the way back from
  // signing in: the dashboard comes next, not the landing page.
  if (!isInitialized && (!isPublic || finishingSignIn)) {
    return <AuthLoading />;
  }
  if (signingOutWords) {
    return <AuthLoading label={signingOutWords} canReload={false} />;
  }

  const failureCopy = redirectFailure ? authFailureCopy(redirectFailure.kind, CONTACT_EMAIL) : null;

  const dismissFailure = () => {
    redirectFailed.current = false;
    setRedirectFailure(null);
  };

  const retrySignIn = () => {
    redirectFailed.current = false;
    return msalInstance
      .loginRedirect({
        scopes: buildLoginRequestScopes(),
        extraQueryParameters: buildPolicyQueryParameters(),
        // From the landing page, land on the dashboard like its own Sign In button does (#525).
        ...(window.location.pathname === "/" ? { redirectStartPage: postSignInStartPage() } : {}),
      })
      .catch((error) => {
        console.warn("[Auth] sign-in retry failed", error);
        // The dashboard's sign-in card says when the sign-in page cannot be opened.
        if (isSignInStartFailure(error)) window.location.assign(postSignInStartPage());
      });
  };

  return (
    <MsalProvider instance={msalInstance}>
      {inPublicHtml && (
        <>
          <style>{FINISHING_SIGN_IN_STYLE}</style>
          <script dangerouslySetInnerHTML={{ __html: FINISHING_SIGN_IN_SCRIPT }} />
        </>
      )}
      <SignInKnownContext.Provider value={isInitialized}>
        {failureCopy ? (
          <AuthErrorNotice
            copy={failureCopy}
            onDismiss={dismissFailure}
            onRetry={retrySignIn}
          />
        ) : (
          children
        )}
      </SignInKnownContext.Provider>
    </MsalProvider>
  );
}
