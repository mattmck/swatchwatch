"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, Droplets, Palette, PlusCircle, ShieldCheck, Grid2x2, ImageUp, CalendarHeart, ScanBarcode, WandSparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { SwatchWatchWordmark } from "@/components/brand/swatchwatch-brand";
import { ThemeToggle } from "@/components/marketing-theme-toggle";
import { AccountMenu } from "@/components/account-menu";
import { UserCard } from "@/components/user-card";
import { useAuth, useDevAuth, useUnconfiguredAuth, type AuthUser } from "@/hooks/use-auth";
import { RAPID_ADD_HREF, activeNavHref, appNavItems, splitPhoneNav, type AppNavId, type AppNavItem } from "@/lib/app-nav";
import { buildMsalConfig } from "@/lib/msal-config";
import { useUserFeatures } from "@/lib/use-user-features";
import type { LucideIcon } from "lucide-react";

const NAV_ICONS: Record<AppNavId, LucideIcon> = {
  dashboard: LayoutDashboard,
  polishes: Droplets,
  "rapid-add": ScanBarcode,
  looks: WandSparkles,
  search: Palette,
  match: ImageUp,
  gaps: Grid2x2,
  manis: CalendarHeart,
  new: PlusCircle,
  admin: ShieldCheck,
};
const IS_DEV_BYPASS = process.env.NEXT_PUBLIC_AUTH_DEV_BYPASS === "true";
const HAS_B2C_CONFIG = buildMsalConfig() !== null;

export function AppShell({ children }: { children: React.ReactNode }) {
  if (IS_DEV_BYPASS) {
    return <DevAppShell>{children}</DevAppShell>;
  }

  if (!HAS_B2C_CONFIG) {
    return <UnconfiguredAppShell>{children}</UnconfiguredAppShell>;
  }

  return <B2CAppShell>{children}</B2CAppShell>;
}

function DevAppShell({ children }: { children: React.ReactNode }) {
  // No `onSignOut`: there is no session to end in dev bypass.
  const { isAdmin, user } = useDevAuth();
  return <AppShellLayout isAdmin={isAdmin} user={user}>{children}</AppShellLayout>;
}

function B2CAppShell({ children }: { children: React.ReactNode }) {
  const { isAdmin, user, logout } = useAuth();
  return (
    <AppShellLayout isAdmin={isAdmin} user={user} onSignOut={logout}>
      {children}
    </AppShellLayout>
  );
}

function UnconfiguredAppShell({ children }: { children: React.ReactNode }) {
  const { isAdmin, user } = useUnconfiguredAuth();
  return <AppShellLayout isAdmin={isAdmin} user={user}>{children}</AppShellLayout>;
}

function AppShellLayout({
  children,
  isAdmin,
  user,
  onSignOut,
}: {
  children: React.ReactNode;
  isAdmin: boolean;
  /** Null when nobody is signed in: no account button and no user card. */
  user: AuthUser | null;
  /** The one sign-out, shared by the account menu and the sidebar's user card. */
  onSignOut?: () => void;
}) {
  const pathname = usePathname();
  const navItems = appNavItems(isAdmin, useUserFeatures());
  const phoneNav = splitPhoneNav(navItems);
  const activeHref = activeNavHref(navItems, pathname);

  function isActive(href: string) {
    return activeHref === href;
  }

  return (
    <div className="flex min-h-screen">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:shadow-lg focus:ring-2 focus:ring-ring"
      >
        Skip to main content
      </a>
      {/* Sidebar */}
      <aside className="hidden w-56 shrink-0 border-r border-border bg-sidebar md:flex md:flex-col">
        <div className="relative flex h-14 items-center justify-between border-b border-border/60 px-4">
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-4 bottom-0 h-px bg-gradient-to-r from-brand-pink-soft via-brand-lilac to-brand-purple"
          />
          <Link href="/dashboard">
            <SwatchWatchWordmark iconSize={26} />
          </Link>
          <ThemeToggle className="border-brand-purple/25 text-brand-purple-deep dark:text-brand-lilac" />
        </div>
        <nav className="flex flex-col gap-1 p-3" aria-label="Main">
          {navItems.map((item) => (
            <Button
              key={item.href}
              variant="ghost"
              data-active={isActive(item.href) ? "true" : "false"}
              className={cn(
                "nav-underline justify-start gap-2 rounded-xl border border-transparent px-3.5",
                isActive(item.href)
                  ? "font-medium border-brand-purple/25 bg-brand-pink-light/65 text-brand-purple-deep shadow-[0_12px_26px_rgba(66,16,126,0.14)] dark:bg-brand-purple/30 dark:text-brand-lilac"
                  : "hover:border-brand-purple/15 hover:bg-brand-pink-light/30 dark:hover:bg-brand-purple/20",
              )}
              asChild
            >
              <Link href={item.href} aria-current={isActive(item.href) ? "page" : undefined}>
                <NavIcon id={item.id} className="size-4" />
                {item.label}
              </Link>
            </Button>
          ))}
        </nav>

        {user && (
          <div className="mt-auto border-t border-border/70 p-3">
            <UserCard name={user.name} email={user.email} onSignOut={onSignOut} />
          </div>
        )}
      </aside>

      {/* Mobile header + page content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* On phones the header stays in view, so a long list never strands anyone. Not on Rapid Add,
            which places the camera and the result against the top of the screen itself. */}
        <header
          className={cn(
            "flex h-14 items-center gap-1 border-b border-border bg-background px-2 md:gap-2 md:px-6",
            !pathname.startsWith(RAPID_ADD_HREF) && "max-md:sticky max-md:top-0 max-md:z-30"
          )}
        >
          <div className="hidden shrink-0 items-center gap-2 pl-2 sm:flex md:hidden">
            <Link href="/dashboard">
              <SwatchWatchWordmark iconSize={22} textClassName="text-sm" />
            </Link>
          </div>
          <nav className="flex min-w-0 flex-1 items-center gap-1 md:hidden" aria-label="Main">
            <div className="flex min-w-0 flex-1 items-center overflow-x-auto">
              {phoneNav.scrolling.map((item) => (
                <PhoneNavLink key={item.href} item={item} active={isActive(item.href)} />
              ))}
            </div>
            {/* Outside the scroller: always one tap away, whatever the row is scrolled to. */}
            {phoneNav.pinned.map((item) => (
              <PhoneNavLink key={item.href} item={item} active={isActive(item.href)} pinned />
            ))}
          </nav>
          {user && <AccountMenu name={user.name} onSignOut={onSignOut} className="ml-auto" />}
        </header>

        <main id="main-content" tabIndex={-1} className="flex-1 p-4 md:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}

function NavIcon({ id, className }: { id: AppNavId; className?: string }) {
  const Icon = NAV_ICONS[id];
  return <Icon className={className} aria-hidden="true" />;
}

/**
 * One link in the phone header: the icon with its name under it, a full 44 px tap target. It is
 * never narrower than its name; what does not fit is reached by scrolling the row sideways. The
 * pinned one is filled, so it reads as the main action; on its own page it gets a ring, since the
 * fill cannot show "you are here".
 */
function PhoneNavLink({ item, active, pinned = false }: { item: AppNavItem; active: boolean; pinned?: boolean }) {
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-12 min-w-11 shrink-0 flex-col items-center justify-center gap-1 rounded-lg px-1 text-[11px] font-medium leading-none tracking-tight whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        pinned
          ? "bg-primary px-2 text-primary-foreground focus-visible:ring-primary-foreground"
          : active
            ? "grow bg-accent text-accent-foreground"
            : "grow text-muted-foreground hover:text-foreground",
        pinned && active && "ring-2 ring-ring ring-offset-2 ring-offset-background"
      )}
    >
      <NavIcon id={item.id} className="size-5" />
      {item.label}
    </Link>
  );
}
