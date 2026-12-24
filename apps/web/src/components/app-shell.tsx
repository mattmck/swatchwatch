"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, Sparkles, Search, PlusCircle, ShieldCheck, Grid2x2, ImageUp, CalendarHeart, ScanBarcode, WandSparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { SwatchWatchWordmark } from "@/components/brand/swatchwatch-brand";
import { ThemeToggle } from "@/components/marketing-theme-toggle";
import { AccountMenu } from "@/components/account-menu";
import { UserCard } from "@/components/user-card";
import { useAuth, useDevAuth, useUnconfiguredAuth, type AuthUser } from "@/hooks/use-auth";
import { activeNavHref, appNavItems, splitPhoneNav, type AppNavId, type AppNavItem } from "@/lib/app-nav";
import { buildMsalConfig } from "@/lib/msal-config";
import type { LucideIcon } from "lucide-react";

const NAV_ICONS: Record<AppNavId, LucideIcon> = {
  dashboard: LayoutDashboard,
  polishes: Sparkles,
  "rapid-add": ScanBarcode,
  looks: WandSparkles,
  search: Search,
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
  const navItems = appNavItems(isAdmin);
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
        <nav className="flex flex-col gap-1 p-3">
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
              <Link href={item.href}>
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
        <header className="flex h-14 items-center gap-2 border-b border-border bg-background px-4 md:px-6">
          <div className="flex shrink-0 items-center gap-2 md:hidden">
            {/* Logo only below 640 px (the name stays for screen readers), so every icon fits at 375 px. */}
            <Link href="/dashboard">
              <SwatchWatchWordmark iconSize={22} textClassName="text-sm max-sm:sr-only" />
            </Link>
          </div>
          <nav className="flex min-w-0 flex-1 items-center gap-1 md:hidden" aria-label="Mobile navigation">
            <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
              {phoneNav.scrolling.map((item) => (
                <PhoneNavLink key={item.href} item={item} active={isActive(item.href)} />
              ))}
            </div>
            {/* Outside the scroller: always one tap away, whatever the row is scrolled to. */}
            {phoneNav.pinned.map((item) => (
              <PhoneNavLink key={item.href} item={item} active={isActive(item.href)} pinned />
            ))}
          </nav>
          <ThemeToggle
            className="shrink-0 border-brand-purple/25 text-brand-purple-deep dark:text-brand-lilac md:hidden"
          />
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
 * One icon link in the phone header. A pinned link is filled and a full 44 px tap target, so it
 * reads as the main action; on its own page it gets a ring, since the fill cannot show "you are
 * here".
 */
function PhoneNavLink({ item, active, pinned = false }: { item: AppNavItem; active: boolean; pinned?: boolean }) {
  return (
    <Button
      variant={pinned ? "default" : active ? "secondary" : "ghost"}
      size="sm"
      className={cn(
        "shrink-0",
        pinned && "h-11 w-11 px-0",
        pinned && active && "ring-2 ring-ring ring-offset-2 ring-offset-background"
      )}
      asChild
    >
      <Link href={item.href} aria-label={item.label} aria-current={active ? "page" : undefined}>
        <NavIcon id={item.id} className={pinned ? "size-5" : "size-4"} />
        <span className="sr-only">{item.label}</span>
      </Link>
    </Button>
  );
}
