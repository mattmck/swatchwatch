/**
 * The signed-in shell's navigation, as data: which links there are, in what order, and which one
 * stays put on a phone. Pure, so it is unit-tested in Node; `components/app-shell.tsx` adds the
 * icons and renders it (sidebar on desktop, icon row in the header on phones).
 */

/**
 * The beta switch (docs/mvp-launch-plan.md, B7). `false`: the navigation shows only the beta's
 * happy path, and the dashboard, `/polishes` and the polish page hide their links and panels for
 * Looks, Photo Match, Gap Map, Mani Log and wear / spend stats. `true` brings all of it back.
 * Routes are never affected: every hidden page still loads by URL.
 */
export const SHOW_NON_BETA_FEATURES: boolean = false;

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
  /** `false`: not part of the beta, so shown only while `SHOW_NON_BETA_FEATURES` is on. */
  beta?: false;
}

export const RAPID_ADD_HREF = "/rapid-add";
/** `/polishes` showing the user's own polishes; without the filter it lists the whole catalog. */
export const COLLECTION_HREF = "/polishes?status=owned";

/** Every signed-in user's links (hidden ones too), in display order. Rapid Add is the main way to add polishes. */
export const APP_NAV_ITEMS: readonly AppNavItem[] = [
  { id: "dashboard", href: "/dashboard", label: "Dashboard" },
  { id: "polishes", href: COLLECTION_HREF, label: "Polishes" },
  { id: "rapid-add", href: RAPID_ADD_HREF, label: "Rapid Add", pinnedOnPhone: true },
  { id: "looks", href: "/polishes/looks", label: "Looks", beta: false },
  { id: "search", href: "/polishes/search", label: "Color Search" },
  { id: "match", href: "/polishes/match", label: "Photo Match", beta: false },
  { id: "gaps", href: "/polishes/gaps", label: "Gap Map", beta: false },
  { id: "manis", href: "/manis", label: "Mani Log", beta: false },
  { id: "new", href: "/polishes/new", label: "Add Polish", beta: false },
];

export const ADMIN_NAV_ITEMS: readonly AppNavItem[] = [{ id: "admin", href: "/admin", label: "Admin" }];

/**
 * The links a user sees: admins get the Admin link at the end, and items outside the beta are left
 * out unless `showNonBeta` is on.
 */
export function appNavItems(isAdmin: boolean, showNonBeta: boolean = SHOW_NON_BETA_FEATURES): AppNavItem[] {
  const items = isAdmin ? [...APP_NAV_ITEMS, ...ADMIN_NAV_ITEMS] : [...APP_NAV_ITEMS];
  return items.filter((item) => showNonBeta || item.beta !== false);
}

/**
 * The one link to mark active for a path: the longest `href` that is the path or a parent of it
 * (`/polishes/looks` wins over `/polishes`); a query in the `href` is ignored. Null when no link matches.
 */
export function activeNavHref(items: readonly AppNavItem[], pathname: string): string | null {
  const pathOf = (item: AppNavItem) => item.href.split("?", 1)[0];
  return (
    items
      .filter((item) => pathname === pathOf(item) || pathname.startsWith(`${pathOf(item)}/`))
      .sort((a, b) => pathOf(b).length - pathOf(a).length)[0]?.href ?? null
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
