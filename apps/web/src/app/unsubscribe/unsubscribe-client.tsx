"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { SwatchWatchIcon } from "@/components/brand/swatchwatch-brand";
import { Button } from "@/components/ui/button";
import { ApiError, unsubscribeFromEmail } from "@/lib/api";

type State = "asking" | "sending" | "done" | "gone" | "failed";

export function UnsubscribeClient() {
  const searchParams = useSearchParams();
  const [token] = useState(() => searchParams.get("token")?.trim() ?? "");
  const [state, setState] = useState<State>(token ? "asking" : "gone");

  // Only ever on a press: mail scanners open links.
  const unsubscribe = async () => {
    setState("sending");
    try {
      await unsubscribeFromEmail(token);
      setState("done");
    } catch (error) {
      // Any other 404 comes from something else, such as an API without this route yet.
      const unknownToken =
        error instanceof ApiError && error.status === 404 && (error.body as { code?: unknown } | undefined)?.code === "unknown_token";
      setState(unknownToken ? "gone" : "failed");
    }
  };

  const asking = state !== "done" && state !== "gone";

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b pt-(--safe-top)">
        <div className="mx-auto flex max-w-5xl items-center px-4 py-3">
          <Link href="/" className="flex items-center gap-2 font-semibold">
            <SwatchWatchIcon name="monogram" size={24} title="SwatchWatch" />
            SwatchWatch
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-md px-4 pt-10 pb-14">
        {asking && (
          <>
            <h1 className="heading-page">Stop tips and news?</h1>
            <p className="mt-3 text-muted-foreground">You will still get important emails about your account.</p>
          </>
        )}
        {/* Always in the page, so that what appears in it is announced. */}
        <div role="status">
          {state === "done" && (
            <>
              <h1 className="heading-page">Tips and news are off.</h1>
              <p className="mt-3 text-muted-foreground">You will still get important emails about your account.</p>
            </>
          )}
          {state === "gone" && (
            <>
              <h1 className="heading-page">This link no longer works</h1>
              <p className="mt-3 text-muted-foreground">
                To change which emails you get, open your{" "}
                <Link href="/account/" className="font-medium text-foreground underline underline-offset-4">
                  Account page
                </Link>
                .
              </p>
            </>
          )}
          {state === "failed" && (
            <p className="mt-4 text-sm text-destructive">That did not work. Please try again in a moment.</p>
          )}
        </div>
        {asking && (
          <Button size="lg" className="mt-6 max-sm:w-full" disabled={state === "sending"} onClick={unsubscribe}>
            {state === "sending" ? "Stopping…" : state === "failed" ? "Try again" : "Stop tips and news"}
          </Button>
        )}
      </main>
    </div>
  );
}
