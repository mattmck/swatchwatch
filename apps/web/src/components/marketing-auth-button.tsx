"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { postSignInStartPage, useAuth, useDevAuth, useUnconfiguredAuth } from "@/hooks/use-auth";
import { useSignInKnown } from "@/hooks/use-sign-in-known";
import { useSignInStart } from "@/hooks/use-sign-in-start";
import { buildMsalConfig } from "@/lib/msal-config";
import { isSignInStartFailure } from "@/lib/auth-screen";

const IS_DEV_BYPASS = process.env.NEXT_PUBLIC_AUTH_DEV_BYPASS === "true";
const HAS_B2C_CONFIG = buildMsalConfig() !== null;

export function MarketingAuthButton() {
  if (IS_DEV_BYPASS) {
    return <DevButton />;
  }

  if (!HAS_B2C_CONFIG) {
    return <UnconfiguredButton />;
  }

  return <B2CButton />;
}

function DevButton() {
  useDevAuth(); // consistent hook call
  return (
    <Button asChild variant="outline">
      <Link href="/dashboard">Open App</Link>
    </Button>
  );
}

function UnconfiguredButton() {
  useUnconfiguredAuth(); // consistent hook call
  return (
    <Button asChild variant="outline">
      <Link href="/dashboard">Open App</Link>
    </Button>
  );
}

function B2CButton() {
  const { isAuthenticated, login } = useAuth();
  const known = useSignInKnown();
  // Land on the dashboard after sign-in instead of back on the landing page (#525). If the sign-in
  // page cannot be opened, the dashboard's sign-in card says so (#681).
  const { opening, open } = useSignInStart(() =>
    login({ redirectStartPage: postSignInStartPage() }).catch((error) => {
      if (isSignInStartFailure(error)) window.location.assign(postSignInStartPage());
    }),
  );

  if (!known) {
    // The size of either button, so nothing moves when the right one replaces it.
    return (
      <span
        aria-hidden="true"
        data-testid="auth-button-placeholder"
        className="inline-block h-9 w-26 rounded-lg bg-muted pointer-coarse:min-h-11"
      />
    );
  }

  if (isAuthenticated) {
    return (
      <Button asChild variant="outline" className="min-w-26">
        <Link href="/dashboard">Open App</Link>
      </Button>
    );
  }

  return (
    <Button variant="outline" className="min-w-26" onClick={open} aria-busy={opening}>
      {opening ? "Opening sign-in…" : "Sign In"}
    </Button>
  );
}
