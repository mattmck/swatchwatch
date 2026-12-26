"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { InteractionStatus } from "@azure/msal-browser";
import { useIsAuthenticated, useMsal } from "@azure/msal-react";
import { buildApiTokenScopes, buildMsalConfig } from "@/lib/msal-config";
import { hasUsableAccessToken, subscribeAccessToken } from "@/lib/auth-token";
import { guardScreen } from "@/lib/auth-screen";
import { AccountGate } from "@/components/account-gate";
import { AuthLoading } from "@/components/auth-loading";
import { SignInCard } from "@/components/sign-in-card";

const IS_DEV_BYPASS = process.env.NEXT_PUBLIC_AUTH_DEV_BYPASS === "true";

export function RequireAuth({ children }: { children: ReactNode }) {
  if (IS_DEV_BYPASS) {
    return <>{children}</>;
  }

  // If B2C is not configured, MsalProvider was never rendered, so we can't use MSAL hooks
  if (!buildMsalConfig()) {
    return <UnconfiguredNotice />;
  }

  return <B2CGuard>{children}</B2CGuard>;
}

/**
 * Shown when B2C is not configured (no env vars).
 * This allows the app to load and marketing pages to work,
 * but protected routes will show this notice.
 */
function UnconfiguredNotice() {
  console.warn(
    "[Auth] B2C is not configured. Protected routes require NEXT_PUBLIC_B2C_TENANT and NEXT_PUBLIC_B2C_CLIENT_ID."
  );
  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="space-y-4 text-center">
        <h1 className="text-2xl font-bold">Authentication Not Configured</h1>
        <p className="text-muted-foreground">
          This route requires authentication, but B2C is not configured.
        </p>
      </div>
    </div>
  );
}

/**
 * Only rendered when B2C is active — safe to call MSAL hooks.
 */
function B2CGuard({ children }: { children: ReactNode }) {
  const isAuthenticated = useIsAuthenticated();
  const { instance, accounts, inProgress } = useMsal();
  const account = instance.getActiveAccount() ?? accounts[0];

  // An account can exist while the silent API token failed (for example the
  // renew iframe timed out). Without a token every API call 401s, so ask the
  // user to sign in instead of rendering the app.
  const needsApiToken = buildApiTokenScopes().length > 0;
  // Offline with a cached account: no token can be renewed, but the session is fine. Open the
  // app so saved copies show read-only; renewal resumes on the next API call once online.
  // Subscribed, not read once: a token stored after this guard's last render must re-render it.
  const hasStoredToken = useSyncExternalStore(subscribeAccessToken, hasUsableAccessToken, () => false);

  const screen = guardScreen({
    starting: inProgress === InteractionStatus.Startup || inProgress === InteractionStatus.HandleRedirect,
    hasAccount: isAuthenticated,
    hasApiToken: !needsApiToken || hasStoredToken,
  });

  if (screen === "app" && account) {
    return (
      <AccountGate key={account.homeAccountId} accountId={account.homeAccountId} tokenName={account.name}>
        {children}
      </AccountGate>
    );
  }
  if (screen === "loading" || screen === "app") return <AuthLoading />;
  return <SignInCard expired={screen === "sign-in-again"} />;
}
