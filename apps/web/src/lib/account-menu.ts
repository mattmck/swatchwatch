/**
 * The account menu's items as data (#592): what is in it, in what order, and what is left out.
 * Pure, so it is unit-tested in Node; `components/account-menu.tsx` adds the icons and renders it.
 */

import { ACCOUNT_MENU_ENTRIES, type AccountMenuItemId } from "swatchwatch-shared";

export type { AccountMenuItemId } from "swatchwatch-shared";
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

/** The public privacy policy (#539). */
export const PRIVACY_ROUTE: AccountRoute = { href: "/privacy", available: true };
/** The public terms of use (#539). */
export const TERMS_ROUTE: AccountRoute = { href: "/terms", available: true };
/** The account page, where a user deletes their account (#539). */
export const DELETE_ACCOUNT_ROUTE: AccountRoute = { href: "/account", available: true };

export interface AccountMenuContext {
  /** A valid contact address was configured at build time. */
  canSendFeedback: boolean;
  /** There is a session to end (false in dev bypass, where sign-out does nothing). */
  canSignOut: boolean;
}

/** Every item, available or not, in display order. Sign out is always last. */
export function allAccountMenuItems({ canSendFeedback, canSignOut }: AccountMenuContext): AccountMenuItem[] {
  const does: Record<AccountMenuItemId, { available: boolean } & ({ href: string } | { action: AccountMenuAction })> = {
    feedback: { action: "send-feedback", available: canSendFeedback },
    privacy: PRIVACY_ROUTE,
    terms: TERMS_ROUTE,
    "delete-account": DELETE_ACCOUNT_ROUTE,
    "sign-out": { action: "sign-out", available: canSignOut },
  };
  return ACCOUNT_MENU_ENTRIES.map((entry) => ({ ...entry, ...does[entry.id] }));
}

/** The items to render: the available ones, order kept. */
export function availableItems(items: readonly AccountMenuItem[]): AccountMenuItem[] {
  return items.filter((item) => item.available);
}

/**
 * The name to show for the signed-in account: the token's `name` claim, else the sign-in address,
 * else "User". Entra External ID stores the literal display name "unknown" for anyone who signed
 * up through a user flow that does not ask for a name (ours ask only for the email address), and
 * puts it in the `name` claim, so "unknown" counts as no name.
 */
export function accountDisplayName(name: string | undefined, username: string | undefined): string {
  const real = name?.trim();
  if (real && real.toLowerCase() !== "unknown") return real;
  return username?.trim() || "User";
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
