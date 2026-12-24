/**
 * The signed-in shell's navigation, as data: which links there are, in what order, and which one
 * stays put on a phone. Pure, so it is unit-tested in Node; `components/app-shell.tsx` adds the
 * icons and renders it (sidebar on desktop, icon row in the header on phones).
 */

export type AppNavId =
  | "dashboard"
  | "polishes"
  | "rapid-add"
  | "looks"
  | "search"
  | "match"
  | "gaps"
  | "manis"
  | "new"
  | "admin";

export interface AppNavItem {
  id: AppNavId;
  href: string;
  label: string;
  /**
   * Kept outside the phone header's sideways-scrolling icon row, so it is one tap away on every
   * page however far the row is scrolled.
   */
  pinnedOnPhone?: boolean;
}

export const RAPID_ADD_HREF = "/rapid-add";

/** Every signed-in user's links, in display order. Rapid Add is the main way to add polishes. */
export const APP_NAV_ITEMS: readonly AppNavItem[] = [
  { id: "dashboard", href: "/dashboard", label: "Dashboard" },
  { id: "polishes", href: "/polishes", label: "Polishes" },
  { id: "rapid-add", href: RAPID_ADD_HREF, label: "Rapid Add", pinnedOnPhone: true },
  { id: "looks", href: "/polishes/looks", label: "Looks" },
  { id: "search", href: "/polishes/search", label: "Search" },
  { id: "match", href: "/polishes/match", label: "Photo Match" },
  { id: "gaps", href: "/polishes/gaps", label: "Gap Map" },
  { id: "manis", href: "/manis", label: "Mani Log" },
  { id: "new", href: "/polishes/new", label: "Add Polish" },
];

export const ADMIN_NAV_ITEMS: readonly AppNavItem[] = [{ id: "admin", href: "/admin", label: "Admin" }];

/** The links a user sees: admins get the Admin link at the end. */
export function appNavItems(isAdmin: boolean): AppNavItem[] {
  return isAdmin ? [...APP_NAV_ITEMS, ...ADMIN_NAV_ITEMS] : [...APP_NAV_ITEMS];
}

/**
 * The one link to mark active for a path: the longest `href` that is the path or a parent of it
 * (`/polishes/looks` wins over `/polishes`). Null when no link matches.
 */
export function activeNavHref(items: readonly AppNavItem[], pathname: string): string | null {
  return (
    items
      .filter((item) => pathname === item.href || pathname.startsWith(`${item.href}/`))
      .sort((a, b) => b.href.length - a.href.length)[0]?.href ?? null
  );
}

/**
 * The phone header's two groups: the icons that scroll sideways and the pinned ones beside them.
 * Each group keeps the display order.
 */
export function splitPhoneNav(items: readonly AppNavItem[]): { scrolling: AppNavItem[]; pinned: AppNavItem[] } {
  return {
    scrolling: items.filter((item) => !item.pinnedOnPhone),
    pinned: items.filter((item) => item.pinnedOnPhone),
  };
}
