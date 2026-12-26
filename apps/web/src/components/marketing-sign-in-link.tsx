"use client";

import type { MouseEvent } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { postSignInStartPage, useAuth } from "@/hooks/use-auth";
import { isSignInStartFailure } from "@/lib/auth-screen";
import { buildMsalConfig } from "@/lib/msal-config";

const USES_MSAL = process.env.NEXT_PUBLIC_AUTH_DEV_BYPASS !== "true" && buildMsalConfig() !== null;

/**
 * The landing page's large button. Signed out it opens the sign-in page in one tap, like the header
 * button. It is a link to the dashboard, whose sign-in card is the way in before the scripts have
 * loaded, when sign-in cannot start, and in a new tab.
 */
export function MarketingSignInLink({ className }: { className?: string }) {
  return USES_MSAL ? <MsalSignInLink className={className} /> : <AppLink label="Open App" className={className} />;
}

function MsalSignInLink({ className }: { className?: string }) {
  const { isAuthenticated, login } = useAuth();
  if (isAuthenticated) return <AppLink label="Open App" className={className} />;

  const signIn = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    login({ redirectStartPage: postSignInStartPage() }).catch((error) => {
      if (isSignInStartFailure(error)) window.location.assign(postSignInStartPage());
    });
  };
  return <AppLink label="Sign In" className={className} onClick={signIn} />;
}

function AppLink({
  label,
  className,
  onClick,
}: {
  label: string;
  className?: string;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <Button asChild variant="brand" size="lg" className={className}>
      <Link href="/dashboard" onClick={onClick}>
        {label}
      </Link>
    </Button>
  );
}
