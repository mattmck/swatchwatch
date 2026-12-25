import Link from "next/link";
import { SwatchWatchWordmark } from "@/components/brand/swatchwatch-brand";
import { Button } from "@/components/ui/button";
import { MarketingThemeToggle } from "@/components/marketing-theme-toggle";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Menu } from "lucide-react";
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
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:shadow-lg focus:ring-2 focus:ring-ring"
      >
        Skip to main content
      </a>
      <header className="sticky top-0 z-50 border-b border-border/60 bg-background/80 backdrop-blur">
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

          <div className="hidden items-center gap-2 sm:flex">
            <MarketingThemeToggle />
            <Button
              asChild
              variant="outline"
              size="sm"
              className="border-brand-purple/25 text-brand-purple-deep hover:bg-brand-pink-light/25 dark:text-brand-lilac"
            >
              <Link href="/polishes">View Collection</Link>
            </Button>
            <MarketingAuthButton />
          </div>

          <div className="flex items-center gap-2 sm:hidden">
            <MarketingThemeToggle />
            <MarketingAuthButton />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="icon-sm"
                  className="border-brand-purple/25 text-brand-purple-deep dark:text-brand-lilac"
                  aria-label="Open navigation menu"
                >
                  <Menu className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuLabel>Navigate</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/polishes">View Collection</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/dashboard">Open App</Link>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="flex-1">
        {children}
      </main>

      <footer className="border-t border-border/70 bg-muted/35 py-8 text-center text-sm text-muted-foreground">
        <div className="flex flex-col items-center gap-2">
          <SwatchWatchWordmark iconSize={20} className="justify-center" />
          <p>Your smart nail polish collection manager</p>
          <nav aria-label="Legal" className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1">
            <Link
              href="/privacy"
              className="rounded-sm underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Privacy
            </Link>
            <Link
              href="/terms"
              className="rounded-sm underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Terms
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
