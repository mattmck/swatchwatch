"use client";

import { useRef, type ReactNode } from "react";
import Link from "next/link";
import { BrandSpinner } from "@/components/brand-spinner";
import { SwatchWatchIcon } from "@/components/brand/swatchwatch-brand";
import { ErrorState } from "@/components/error-state";
import { Button } from "@/components/ui/button";
import type { PublicShareView, SharedThing } from "@/lib/public-share";
import { cn } from "@/lib/utils";

interface PublicSharePageProps<T> {
  thing: SharedThing;
  view: PublicShareView<T>;
  onRetry: () => void;
  /** Width of the page's column, e.g. `max-w-5xl`. */
  widthClassName: string;
  /** The page once loaded; it brings its own `h1`. */
  children: (data: T) => ReactNode;
}

/**
 * The frame of the public share pages (`/w`, `/l`): no sign-in and no app navigation. Whatever happened
 * to the link, a stranger is told what SwatchWatch is; the beta is by invitation, so nothing asks them to join.
 */
export function PublicSharePage<T>({ thing, view, onRetry, widthClassName, children }: PublicSharePageProps<T>) {
  const mainRef = useRef<HTMLElement>(null);
  const column = cn("mx-auto px-4", widthClassName);
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b pt-(--safe-top)">
        <div className={cn(column, "flex items-center justify-between gap-3 py-1")}>
          <Link href="/" className="flex min-h-11 items-center gap-2 font-semibold">
            <SwatchWatchIcon name="monogram" size={24} />
            SwatchWatch
          </Link>
          <span className="text-xs text-muted-foreground">Shared {thing} · view only</span>
        </div>
      </header>

      <main ref={mainRef} tabIndex={-1} className={cn(column, "py-8 outline-none")}>
        {view.kind !== "ready" && <h1 className="sr-only">Shared {thing}</h1>}
        {view.kind === "loading" && <BrandSpinner label={`Loading ${thing}…`} className="min-h-[320px]" />}
        {view.kind === "unavailable" && (
          <ErrorState
            title={view.title}
            message={view.message}
            onRetry={
              view.canRetry
                ? () => {
                    onRetry();
                    // The button goes away with the message.
                    mainRef.current?.focus();
                  }
                : undefined
            }
          />
        )}
        {view.kind === "ready" && children(view.data)}
      </main>

      <footer className={cn(column, "pb-[calc(2.5rem+var(--safe-bottom))]")}>
        <section aria-labelledby="about-swatchwatch" className="rounded-xl border bg-card p-5 text-center">
          <h2 id="about-swatchwatch" className="font-medium">
            What is SwatchWatch?
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            It keeps track of a nail polish collection: what you own, what you want, and which colors go together.
          </p>
          <Button asChild variant="outline" className="mt-4">
            <Link href="/">See how it works</Link>
          </Button>
        </section>
      </footer>
    </div>
  );
}
