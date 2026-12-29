/**
 * The signed-in shell's navigation, as data: which links there are, in what order, and which of
 * them a phone's bar has room for. Pure, so it is unit-tested in Node; `components/app-shell.tsx`
 * renders the sidebar on desktop and `components/phone-nav.tsx` the bar on phones.
 */

import type { UserFeatureName, UserFeatures } from "swatchwatch-shared";

export type AppNavId =
  | "dashboard"
  | "polishes"
  | "rapid-add"
  | "looks"
  | "search"
  | "match"
  | "gaps"
  | "places"
  | "manis"
  | "new"
  | "admin"
  | "account";

export interface AppNavItem {
  id: AppNavId;
  href: string;
  label: string;
  /** Shown only while this feature is on for the user (#969); left out for the links everyone has. */
  feature?: UserFeatureName;
}

export const RAPID_ADD_HREF = "/rapid-add";
/** `/polishes` showing the user's own polishes; without the filter it lists the whole catalog. */
export const COLLECTION_HREF = "/polishes?status=owned";

/** The user's own bins and boxes (#1117). */
export const PLACES_HREF = "/polishes/places";

/**
 * Every signed-in user's links (hidden ones too), in display order. Rapid Add is the main way to add
 * polishes; third, it is in the middle of a phone's bar of five and never behind "More".
 */
export const APP_NAV_ITEMS: readonly AppNavItem[] = [
  { id: "dashboard", href: "/dashboard", label: "Dashboard" },
  { id: "polishes", href: COLLECTION_HREF, label: "Polishes" },
  { id: "rapid-add", href: RAPID_ADD_HREF, label: "Rapid Add" },
  { id: "looks", href: "/polishes/looks", label: "Looks", feature: "looks" },
  { id: "search", href: "/polishes/search", label: "Color Search" },
  { id: "match", href: "/polishes/match", label: "Photo Match", feature: "photoMatch" },
  { id: "gaps", href: "/polishes/gaps", label: "Gap Map", feature: "gapMap" },
  { id: "places", href: PLACES_HREF, label: "Places", feature: "storagePlaces" },
  { id: "manis", href: "/manis", label: "Mani Log", feature: "maniLog" },
  { id: "new", href: "/polishes/new", label: "Add Polish", feature: "manualAdd" },
];

export const ADMIN_NAV_ITEMS: readonly AppNavItem[] = [{ id: "admin", href: "/admin", label: "Admin" }];

/** Listed behind "More" on a phone; the account button in the header leads there at every width. */
export const ACCOUNT_NAV_ITEM: AppNavItem = { id: "account", href: "/account", label: "Account" };

/** The links a user sees: those of the features that are on, and for admins the Admin link at the end. */
export function appNavItems(isAdmin: boolean, features: UserFeatures): AppNavItem[] {
  const items = isAdmin ? [...APP_NAV_ITEMS, ...ADMIN_NAV_ITEMS] : [...APP_NAV_ITEMS];
  return items.filter((item) => !item.feature || features[item.feature]);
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

/** How many places a phone's bar has, "More" included. */
export const PHONE_BAR_PLACES = 5;

/**
 * What a phone shows while the features are not known yet (a first visit): the places that depend on none
 * are all there, Color Search and Account behind "More", and only the fourth, which will be another one
 * with Looks on, waits.
 */
export function pendingPhoneNav(items: readonly AppNavItem[]): { bar: AppNavItem[]; more: AppNavItem[] } {
  const certain = items.filter((item) => !item.feature);
  return { bar: certain.slice(0, PHONE_BAR_PLACES - 2), more: [...certain.slice(PHONE_BAR_PLACES - 2), ACCOUNT_NAV_ITEM] };
}

/**
 * What a phone shows: the places in the bar, and those behind "More". When everything fits there is
 * no "More" (`more` is empty); else it takes the last place, and the account page is listed there too.
 */
export function splitPhoneNav(items: readonly AppNavItem[]): { bar: AppNavItem[]; more: AppNavItem[] } {
  if (items.length <= PHONE_BAR_PLACES) return { bar: [...items], more: [] };
  return {
    bar: items.slice(0, PHONE_BAR_PLACES - 1),
    more: [...items.slice(PHONE_BAR_PLACES - 1), ACCOUNT_NAV_ITEM],
  };
}
