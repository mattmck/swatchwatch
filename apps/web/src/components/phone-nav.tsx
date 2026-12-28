"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { NavIcon } from "@/components/nav-icon";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useKeyboardOpen } from "@/hooks/use-keyboard-open";
import { RAPID_ADD_HREF, activeNavHref, pendingPhoneNav, splitPhoneNav, type AppNavItem } from "@/lib/app-nav";
import { cn } from "@/lib/utils";

/**
 * Where phones have the navigation: "bottom", a bar at the bottom of the screen, or "header", the
 * same places in the header. Rapid Add always has them in the header.
 */
export const PHONE_NAV_PLACE: "bottom" | "header" = "bottom";

const isRapidAdd = (pathname: string) => pathname.startsWith(RAPID_ADD_HREF);

/** Rapid Add puts the shutter and the result at the bottom of the screen, so nothing else goes there. */
export function phoneNavPlace(pathname: string): "bottom" | "header" {
  return isRapidAdd(pathname) ? "header" : PHONE_NAV_PLACE;
}

const PLACE_CLASS =
  "flex h-12 min-w-11 grow basis-0 flex-col items-center justify-center gap-1 rounded-lg px-1 text-[11px] font-medium leading-none tracking-tight whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const activeClass = (active: boolean) =>
  active ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:text-foreground";

/**
 * The phone's navigation: up to five places (`splitPhoneNav`), the current one marked, and a "More"
 * sheet with the rest when they do not all fit. `More` is marked while a page behind it is open.
 * While the features are not known yet (`pending`, a first visit), the place that depends on them stays
 * empty, so that it does not turn into another one under a finger; the others are there (`pendingPhoneNav`).
 */
export function PhoneNav({ items, pending: unknown = false }: { items: readonly AppNavItem[]; pending?: boolean }) {
  const pathname = usePathname();
  /** The page the sheet was opened on: going anywhere else, also with Back, closes it. */
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  if (openedOn !== null && openedOn !== pathname) setOpenedOn(null);
  // An answer that comes while the sheet is open waits until it closes: the sheet might have to go.
  const [pending, setPending] = useState(unknown);
  if (pending !== unknown && openedOn === null) setPending(unknown);
  const { bar, more } = pending ? pendingPhoneNav(items) : splitPhoneNav(items);
  const activeHref = activeNavHref([...bar, ...more], pathname);
  const activeBehindMore = more.find((item) => item.href === activeHref);
  const keyboardOpen = useKeyboardOpen();
  const onRapidAdd = isRapidAdd(pathname);
  const atBottom = phoneNavPlace(pathname) === "bottom";

  const places = (
    <>
      {bar.map((item) => (
        <PhoneNavLink key={item.id} item={item} active={item.href === activeHref} />
      ))}
      {pending && (
        <span aria-hidden className={cn(PLACE_CLASS, "pointer-events-none")}>
          <span className="h-8 w-10 animate-pulse rounded-lg bg-muted" />
        </span>
      )}
      {more.length > 0 && (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={openedOn === pathname}
          onClick={() => setOpenedOn(pathname)}
          className={cn(PLACE_CLASS, activeClass(activeBehindMore !== undefined))}
        >
          <Menu className="size-5" aria-hidden="true" />
          More
          {activeBehindMore && <span className="sr-only">({activeBehindMore.label} is open)</span>}
        </button>
      )}
    </>
  );

  return (
    <>
      {atBottom ? (
        <nav
          aria-label="Main"
          data-phone-bar
          className={cn(
            "fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background pr-(--safe-right) pb-(--safe-bottom) pl-(--safe-left) md:hidden",
            keyboardOpen && "hidden"
          )}
        >
          <div className="mx-auto flex h-14 max-w-lg items-center gap-1 px-2">{places}</div>
        </nav>
      ) : (
        <nav
          aria-label="Main"
          data-toasts-on-top={onRapidAdd ? "" : undefined}
          // Beside the account button there is just room for five names at 360 px.
          className="flex min-w-0 flex-1 items-center max-[359px]:overflow-x-auto md:hidden [&>*]:px-0.5"
        >
          {places}
        </nav>
      )}
      <Dialog
        open={openedOn === pathname && more.length > 0}
        onOpenChange={(open) => setOpenedOn(open ? pathname : null)}
      >
        <DialogContent
          data-toasts-on-top
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            // The places, not the close button, which Radix would choose.
            event.preventDefault();
            (event.currentTarget as HTMLElement).querySelector("a")?.focus();
          }}
          className="top-auto bottom-0 left-(--safe-left) w-[calc(100%-var(--safe-left)-var(--safe-right))] max-w-none translate-x-0 translate-y-0 rounded-b-none rounded-t-2xl border-x-0 border-b-0 scroll-pb-[calc(1rem+var(--safe-bottom))] p-4 pb-[calc(1rem+var(--safe-bottom))] data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom data-[state=closed]:zoom-out-100 data-[state=open]:zoom-in-100 sm:max-w-none"
        >
          <DialogHeader className="text-left">
            <DialogTitle className="py-1">More</DialogTitle>
          </DialogHeader>
          <nav aria-label="More">
            <ul className="mx-auto grid max-w-lg grid-cols-3 gap-2">
              {more.map((item) => {
                const active = item.href === activeHref;
                return (
                  <li key={item.id}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setOpenedOn(null)}
                      className={cn(
                        "flex h-20 flex-col items-center justify-center gap-2 rounded-xl border text-center text-sm font-medium leading-none outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                        active
                          ? "border-transparent bg-accent text-accent-foreground"
                          : "bg-card hover:bg-muted"
                      )}
                    >
                      <NavIcon id={item.id} className="size-5" />
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * One place: the icon with its name under it, a full 44 px tap target, never narrower than its name.
 * Rapid Add is filled, so it reads as the main action; on its own page it gets a ring, since the
 * fill cannot show "you are here".
 */
function PhoneNavLink({ item, active }: { item: AppNavItem; active: boolean }) {
  const isMainAction = item.id === "rapid-add";
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        PLACE_CLASS,
        "min-w-fit",
        isMainAction
          ? "bg-primary text-primary-foreground focus-visible:ring-primary-foreground"
          : activeClass(active),
        isMainAction && active && "ring-2 ring-ring ring-offset-2 ring-offset-background"
      )}
    >
      <NavIcon id={item.id} className="size-5" />
      {item.label}
    </Link>
  );
}
