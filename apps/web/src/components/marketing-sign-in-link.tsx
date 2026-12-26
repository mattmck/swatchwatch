"use client";

import type { MouseEvent } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { postSignInStartPage, useAuth } from "@/hooks/use-auth";
import { useSignInKnown } from "@/hooks/use-sign-in-known";
import { useSignInStart } from "@/hooks/use-sign-in-start";
import { isSignInStartFailure } from "@/lib/auth-screen";
import { buildMsalConfig } from "@/lib/msal-config";
import { cn } from "@/lib/utils";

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
  const known = useSignInKnown();
  const { opening, open } = useSignInStart(() =>
    login({ redirectStartPage: postSignInStartPage() }).catch((error) => {
      if (isSignInStartFailure(error)) window.location.assign(postSignInStartPage());
    }),
  );
  // Same size, no words yet: which are right is not known. The link already works.
  if (!known) return <AppLink label={"\u00a0"} name="Open SwatchWatch" className={className} />;
  if (isAuthenticated) return <AppLink label="Open App" className={className} />;

  const signIn = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    open();
  };
  return <AppLink label={opening ? "Opening sign-in…" : "Sign In"} className={className} onClick={signIn} />;
}

function AppLink({
  label,
  name,
  className,
  onClick,
}: {
  label: string;
  /** What a screen reader says when the label is blank. */
  name?: string;
  className?: string;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <Button asChild variant="brand" size="lg" className={cn("min-w-40", className)}>
      <Link href="/dashboard" aria-label={name} onClick={onClick}>
        {label}
      </Link>
    </Button>
  );
}
