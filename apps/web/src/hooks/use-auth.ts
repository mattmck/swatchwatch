"use client";

import { useSyncExternalStore } from "react";
import { useMsal, useIsAuthenticated } from "@azure/msal-react";
import {
  buildLoginRequestScopes,
  buildPolicyQueryParameters,
} from "@/lib/msal-config";
import { accountDisplayName } from "@/lib/account-menu";
import { accountProfileStore } from "@/lib/account-profile-store";
import { useSignInKnown } from "@/hooks/use-sign-in-known";
import { forgetDeviceAccount } from "@/lib/device-account";
import { clearPhotoMatchSession } from "@/lib/photo-match-session";
import { safeLocalStorage } from "@/lib/sticky-hints-store";
import { signOutOrLeave } from "@/lib/sign-out";
import { signingOut } from "@/lib/signing-out";

export interface AuthUser {
  name: string;
  email?: string;
}

export interface UseAuthReturn {
  isAuthenticated: boolean;
  user: AuthUser | null;
  role: "admin" | "user" | null;
  isAdmin: boolean;
  /** Leaves for the sign-in page. Rejects when that cannot start, so callers must say so. */
  login: (options?: LoginOptions) => Promise<void>;
  logout: () => void;
}

export interface LoginOptions {
  /**
   * Absolute URL MSAL returns to after sign-in (MSAL `redirectStartPage`). Defaults to the page
   * that started the sign-in. The registered redirect URI (the app root) is unchanged: MSAL lands
   * there first and `handleRedirectPromise` then navigates here.
   */
  redirectStartPage?: string;
  /** `create` asks Entra to open on "Create account". Entra may show its sign-in page anyway. */
  prompt?: "create";
}

/** Where a sign-in started from the marketing pages lands (#525). */
export function postSignInStartPage(): string {
  return `${window.location.origin}/dashboard/`;
}

/**
 * Auth hook for B2C mode.
 * Only call this from components that are guaranteed to be rendered
 * within <MsalProvider> (i.e., when B2C is configured).
 */
export function useAuth(): UseAuthReturn {
  const { instance, accounts } = useMsal();
  const known = useSignInKnown();
  const isAuthenticated = useIsAuthenticated() && known;
  // The stored name wins over the sign-in's (#701).
  const profile = useSyncExternalStore(accountProfileStore.subscribe, accountProfileStore.get, () => null);

  // MSAL throws when asked before it has started, which a public page does not wait for.
  const account = known ? (instance.getActiveAccount() ?? accounts[0] ?? null) : null;
  const roleClaimsRaw = (account?.idTokenClaims as { roles?: string[] | string } | undefined)?.roles;
  const roleClaims = Array.isArray(roleClaimsRaw)
    ? roleClaimsRaw
    : typeof roleClaimsRaw === "string"
      ? [roleClaimsRaw]
      : [];
  const isAdmin = roleClaims.some((role) => role.toLowerCase() === "admin");
  const role: "admin" | "user" = isAdmin ? "admin" : "user";

  const user: AuthUser | null = account
    ? {
        name: profile?.displayName ?? accountDisplayName(account.name, account.username),
        email: account.username || undefined,
      }
    : null;

  const login = async (options?: LoginOptions) => {
    // A public page can be tapped before the sign-in library has started. Does nothing once it has.
    await instance.initialize();
    await instance.loginRedirect({
      scopes: buildLoginRequestScopes(),
      extraQueryParameters: buildPolicyQueryParameters(),
      ...(options?.redirectStartPage ? { redirectStartPage: options.redirectStartPage } : {}),
      ...(options?.prompt ? { prompt: options.prompt } : {}),
    });
  };

  // The one sign-out: the account menu and the sidebar's user card both call it.
  const logout = () => {
    // Shown by AuthProvider in place of the page until the browser has left.
    signingOut.start();
    // Nothing of this account stays for the next person on a shared phone or browser.
    forgetDeviceAccount(safeLocalStorage());
    clearPhotoMatchSession();
    // Target the active SwatchWatch account explicitly so sign-out is
    // deterministic in multi-account browser sessions, and redirect back to
    // the app root. `logoutHint` (sourced from the `login_hint` optional
    // claim, when configured) lets the IdP skip the account picker entirely.
    // Works for both ciamlogin.com (External ID) and b2clogin.com authorities.
    const activeAccount = instance.getActiveAccount() ?? accounts[0];
    const logoutHint =
      (
        activeAccount?.idTokenClaims as { login_hint?: string } | undefined
      )?.login_hint ?? activeAccount?.username;

    const home = window.location.origin + "/";
    // A redirect that fails to start or is cancelled must not leave the caller where it was (the
    // account page shows "Signing you out…"): forget the account here and load the landing page.
    void signOutOrLeave({
      redirect: () =>
        instance.logoutRedirect({
          ...(activeAccount ? { account: activeAccount } : {}),
          postLogoutRedirectUri: home,
          ...(logoutHint ? { logoutHint } : {}),
        }),
      forgetLocally: () => instance.clearCache(activeAccount ? { account: activeAccount } : undefined),
      goHome: () => window.location.assign(home),
    });
  };

  return { isAuthenticated, user, role, isAdmin, login, logout };
}

/**
 * Stub auth state for unconfigured B2C mode (B2C vars not set).
 * No MSAL hooks — safe to call anywhere.
 */
export function useUnconfiguredAuth(): UseAuthReturn {
  return {
    isAuthenticated: false,
    user: null,
    role: null,
    isAdmin: false,
    login: async () => {
      console.warn("[Auth] Cannot login: B2C is not configured");
    },
    logout: () => {},
  };
}

/** Dev bypass only: set to `user` in localStorage to see the app as someone who is not an admin. */
const DEV_ROLE_STORAGE_KEY = "swatchwatch:dev-role";

/**
 * Stub auth state for dev bypass mode: an admin, unless `DEV_ROLE_STORAGE_KEY` says otherwise.
 * No MSAL hooks — safe to call anywhere.
 */
export function useDevAuth(): UseAuthReturn {
  const isAdmin = useSyncExternalStore(
    () => () => {},
    () => safeLocalStorage()?.getItem(DEV_ROLE_STORAGE_KEY) !== "user",
    () => true
  );
  return {
    isAuthenticated: true,
    user: { name: "Dev User", email: "dev@swatchwatch.app" },
    role: isAdmin ? "admin" : "user",
    isAdmin,
    login: async () => {},
    logout: () => {},
  };
}
