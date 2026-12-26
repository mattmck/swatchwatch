"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useSignInStart } from "@/hooks/use-sign-in-start";
import { isSignInStartFailure } from "@/lib/auth-screen";

const LINK_CLASS =
  "rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The page a signed-out visitor, or someone whose session lapsed (`expired`), gets in place of an
 * app screen. A sign-in that cannot start says so instead of doing nothing.
 */
export function SignInCard({ expired }: { expired: boolean }) {
  const { login, logout } = useAuth();
  const [failed, setFailed] = useState(false);

  const { opening, open: signIn } = useSignInStart(() =>
    login().catch((error) => {
      if (!isSignInStartFailure(error)) return;
      console.warn("[Auth] sign-in could not start", error);
      setFailed(true);
    }),
  );

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm space-y-4 text-center">
        <h1 className="text-2xl font-bold text-balance">
          {expired ? "Sign in again" : "Sign in to SwatchWatch"}
        </h1>
        <p className="text-muted-foreground">
          {expired
            ? "Your sign-in has expired. Sign in again to get back to your collection."
            : "SwatchWatch is in an invited beta. Use the email address your invitation was sent to."}
        </p>
        {failed && (
          <p role="alert" className="text-sm text-destructive">
            We couldn&apos;t open the sign-in page. Check your connection, then reload.
          </p>
        )}
        <div className="flex flex-col items-stretch gap-2 pt-2">
          {failed ? (
            // A reload also clears a sign-in step left half-finished by the back button.
            <Button variant="brand" size="lg" onClick={() => window.location.reload()}>
              Reload
            </Button>
          ) : (
            <Button variant="brand" size="lg" onClick={signIn} aria-busy={opening}>
              {opening ? "Opening sign-in…" : "Sign In"}
            </Button>
          )}
          {expired && (
            <Button variant="outline" size="lg" onClick={logout}>
              Sign out
            </Button>
          )}
        </div>
        <nav aria-label="Legal" className="flex justify-center gap-5 pt-2 text-sm text-muted-foreground">
          <Link href="/privacy" className={LINK_CLASS}>
            Privacy
          </Link>
          <Link href="/terms" className={LINK_CLASS}>
            Terms
          </Link>
        </nav>
      </div>
    </main>
  );
}
