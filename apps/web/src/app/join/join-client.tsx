"use client";

import { useState } from "react";
import Link from "next/link";
import { SwatchWatchIcon } from "@/components/brand/swatchwatch-brand";
import { Button } from "@/components/ui/button";
import { postSignInStartPage, useAuth } from "@/hooks/use-auth";
import { useSignInKnown } from "@/hooks/use-sign-in-known";
import { useSignInStart } from "@/hooks/use-sign-in-start";
import { isSignInStartFailure } from "@/lib/auth-screen";
import { buildMsalConfig, signUpPrompt } from "@/lib/msal-config";

const HAS_SIGN_IN = process.env.NEXT_PUBLIC_AUTH_DEV_BYPASS !== "true" && buildMsalConfig() !== null;

export function JoinClient() {
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b">
        <div className="mx-auto flex max-w-5xl items-center px-4 py-3">
          <Link href="/" className="flex items-center gap-2 font-semibold">
            <SwatchWatchIcon name="monogram" size={24} title="SwatchWatch" />
            SwatchWatch
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-md px-4 pt-10 pb-14">
        <h1 className="heading-page text-balance">You&apos;re invited to SwatchWatch</h1>
        {HAS_SIGN_IN ? <Join /> : <OpenApp />}
      </main>
    </div>
  );
}

function OpenApp() {
  return (
    <Button asChild size="lg" className="mt-6 max-sm:w-full">
      <Link href="/dashboard/">Open SwatchWatch</Link>
    </Button>
  );
}

function Join() {
  const { isAuthenticated, login } = useAuth();
  const known = useSignInKnown();
  const [failed, setFailed] = useState(false);
  const leaveFor = (prompt?: "create") => () =>
    login({ redirectStartPage: postSignInStartPage(), prompt }).catch((error) => {
      if (!isSignInStartFailure(error)) return;
      console.warn("[Auth] sign-in could not start", error);
      setFailed(true);
    });
  const create = useSignInStart(leaveFor(signUpPrompt()));
  const signIn = useSignInStart(leaveFor());

  if (known && isAuthenticated) {
    return (
      <>
        <p className="mt-3 text-muted-foreground">You are signed in on this device.</p>
        <OpenApp />
      </>
    );
  }
  return (
    <>
      <p className="mt-3 text-muted-foreground">
        Use the email address your invitation was sent to. We email you a code to check it is yours, then you choose a
        password.
      </p>
      {failed ? (
        <>
          <p role="alert" className="mt-4 text-sm text-destructive">
            We couldn&apos;t open the sign-up page. Check your connection, then reload.
          </p>
          <Button size="lg" className="mt-6 max-sm:w-full" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </>
      ) : (
        <div className="mt-6 flex flex-col gap-2 sm:flex-row">
          <Button size="lg" onClick={create.open} aria-busy={create.opening}>
            {create.opening ? "Opening sign-up…" : "Create my account"}
          </Button>
          <Button size="lg" variant="outline" onClick={signIn.open} aria-busy={signIn.opening}>
            {signIn.opening ? "Opening sign-in…" : "I already have one"}
          </Button>
        </div>
      )}
      {/* Entra does not promise to honor `prompt=create`; its sign-in page then has this link. */}
      <p className="mt-6 text-sm text-muted-foreground">
        If the next page says &ldquo;Sign in&rdquo;, choose &ldquo;No account? Create one&rdquo; there.
      </p>
    </>
  );
}
