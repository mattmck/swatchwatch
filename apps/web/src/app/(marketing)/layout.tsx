import Link from "next/link";
import { SwatchWatchWordmark } from "@/components/brand/swatchwatch-brand";
import { MarketingThemeToggle } from "@/components/marketing-theme-toggle";
import { MarketingAuthButton } from "@/components/marketing-auth-button";

export default function MarketingLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-[calc(1rem+var(--safe-top))] focus:z-50 focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:shadow-lg focus:ring-2 focus:ring-ring"
      >
        Skip to main content
      </a>
      <header className="sticky top-0 z-50 border-b border-border/60 bg-background/80 pt-(--safe-top) backdrop-blur">
        <div className="relative mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:h-16 sm:px-6">
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-2 bottom-0 h-px bg-gradient-to-r from-brand-pink-soft/0 via-brand-lilac to-brand-purple/0"
          />
          <Link href="/" className="shrink-0">
            <SwatchWatchWordmark
              iconSize={24}
              className="gap-2"
              textClassName="text-sm sm:text-base"
            />
          </Link>

          <div className="flex items-center gap-2">
            <MarketingThemeToggle />
            <MarketingAuthButton />
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="flex-1">
        {children}
      </main>

      <footer className="border-t border-border/70 bg-muted/35 pt-8 pb-[calc(2rem+var(--safe-bottom))] text-center text-sm text-muted-foreground">
        <div className="flex flex-col items-center gap-2">
          <SwatchWatchWordmark iconSize={20} className="justify-center" />
          <p>Keep track of the nail polish you own</p>
          <nav aria-label="Legal" className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1">
            <Link
              href="/privacy"
              className="inline-flex min-h-11 items-center rounded-sm underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Privacy
            </Link>
            <Link
              href="/terms"
              className="inline-flex min-h-11 items-center rounded-sm underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Terms
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
