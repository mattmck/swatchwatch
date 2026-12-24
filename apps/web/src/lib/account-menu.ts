/**
 * The account menu's items as data (#592): what is in it, in what order, and what is left out.
 * Pure, so it is unit-tested in Node; `components/account-menu.tsx` adds the icons and renders it.
 */

export type AccountMenuItemId = "feedback" | "privacy" | "terms" | "delete-account" | "sign-out";
export type AccountMenuAction = "send-feedback" | "sign-out";

interface AccountMenuItemBase {
  id: AccountMenuItemId;
  label: string;
  /** `false`: not rendered. */
  available: boolean;
}

export type AccountMenuItem = AccountMenuItemBase &
  ({ href: string; action?: never } | { action: AccountMenuAction; href?: never });

interface AccountRoute {
  href: string;
  available: boolean;
}

/** Set `available: true` once PR #579 (privacy and terms pages) is on this branch; until then it 404s. */
export const PRIVACY_ROUTE: AccountRoute = { href: "/privacy", available: false };
/** Set `available: true` once PR #579 (privacy and terms pages) is on this branch; until then it 404s. */
export const TERMS_ROUTE: AccountRoute = { href: "/terms", available: false };
/** Set `available: true` once PR #576 (delete account page) is on this branch; until then it 404s. */
export const DELETE_ACCOUNT_ROUTE: AccountRoute = { href: "/account", available: false };

export interface AccountMenuContext {
  /** A valid contact address was configured at build time. */
  canSendFeedback: boolean;
  /** There is a session to end (false in dev bypass, where sign-out does nothing). */
  canSignOut: boolean;
}

/** Every item, available or not, in display order. Sign out is always last. */
export function allAccountMenuItems({ canSendFeedback, canSignOut }: AccountMenuContext): AccountMenuItem[] {
  return [
    { id: "feedback", label: "Send feedback", action: "send-feedback", available: canSendFeedback },
    { id: "privacy", label: "Privacy", ...PRIVACY_ROUTE },
    { id: "terms", label: "Terms", ...TERMS_ROUTE },
    { id: "delete-account", label: "Delete account", ...DELETE_ACCOUNT_ROUTE },
    { id: "sign-out", label: "Sign out", action: "sign-out", available: canSignOut },
  ];
}

/** The items to render: the available ones, order kept. */
export function availableItems(items: readonly AccountMenuItem[]): AccountMenuItem[] {
  return items.filter((item) => item.available);
}

/**
 * Up to two initials for the account badge ("Ada Lovelace" → "AL"). Takes whole code points, so a
 * character outside the basic plane ("𠮷") is never cut in half.
 */
export function accountInitials(name: string): string {
  const initials = name
    .trim()
    .split(/\s+/)
    .map((word) => Array.from(word)[0] ?? "")
    .join("")
    .toUpperCase();
  return Array.from(initials).slice(0, 2).join("");
}
