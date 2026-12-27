"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { useSignInStart } from "@/hooks/use-sign-in-start";
import type { AuthFailureCopy } from "@/lib/auth-errors";

/**
 * Full-page notice for a sign-in redirect that failed (#578): the invited-beta message when Entra
 * refused the account, or a generic "couldn't sign you in" with a retry. Shown by `AuthProvider`
 * in place of the page until it is dismissed; the page behind it has the sign-in button.
 * The words come from `authFailureCopy`, so no error code reaches the screen.
 */
export function AuthErrorNotice({
  copy,
  onDismiss,
  onRetry,
}: {
  copy: AuthFailureCopy;
  onDismiss: () => void;
  /** Leaves for the sign-in page. */
  onRetry: () => Promise<void>;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);

  // The notice replaces the page after a redirect, so move focus to it for screen readers.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const { opening, open } = useSignInStart(onRetry);
  const onPrimary = copy.primaryAction === "retry" ? open : onDismiss;

  return (
    <main
      aria-labelledby="auth-error-title"
      className="flex min-h-screen items-center justify-center px-4 py-10"
    >
      <div className="w-full max-w-md space-y-4 text-center">
        <h1
          id="auth-error-title"
          ref={headingRef}
          tabIndex={-1}
          className="heading-page text-balance outline-none"
        >
          {copy.title}
        </h1>
        <p className="text-balance text-muted-foreground">{copy.body}</p>
        {copy.hint && <p className="text-balance text-muted-foreground">{copy.hint}</p>}
        {copy.contactEmail && copy.contactLead ? (
          <p className="text-sm text-balance text-muted-foreground">
            {copy.contactLead}{" "}
            <a
              href={`mailto:${copy.contactEmail}`}
              className="font-medium text-foreground underline underline-offset-4 break-all"
            >
              {copy.contactEmail}
            </a>
            .
          </p>
        ) : (
          copy.contactFallback && (
            <p className="text-sm text-balance text-muted-foreground">{copy.contactFallback}</p>
          )
        )}
        <div className="flex flex-col items-stretch justify-center gap-2 pt-2 sm:flex-row sm:items-center">
          <Button size="lg" onClick={onPrimary} aria-busy={opening}>
            {opening ? "Opening sign-in…" : copy.primaryLabel}
          </Button>
          {copy.secondaryLabel && (
            <Button variant="outline" size="lg" onClick={onDismiss}>
              {copy.secondaryLabel}
            </Button>
          )}
        </div>
      </div>
    </main>
  );
}
