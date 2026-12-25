/**
 * The Profile screen's account entries as data: the same items, wording and order as the web's
 * account menu (`apps/web/src/lib/account-menu.ts`, #592). Pure, so it is unit-tested in Node.
 */

export type AccountMenuItemId = "feedback" | "privacy" | "terms" | "delete-account" | "sign-out";

export interface AccountMenuItem {
  id: AccountMenuItemId;
  label: string;
}

export interface AccountMenuContext {
  /** Contact address this build was made with, or null. */
  contactEmail: string | null;
  /** Web site this build links to, or null. */
  webOrigin: string | null;
}

/** The entries to show, in display order. Sign out is always last. */
export function accountMenuItems({ contactEmail, webOrigin }: AccountMenuContext): AccountMenuItem[] {
  const items: (AccountMenuItem & { available: boolean })[] = [
    { id: "feedback", label: "Send feedback", available: contactEmail !== null },
    { id: "privacy", label: "Privacy", available: webOrigin !== null },
    { id: "terms", label: "Terms", available: webOrigin !== null },
    { id: "delete-account", label: "Delete account", available: true },
    { id: "sign-out", label: "Sign out", available: true },
  ];
  return items.filter((item) => item.available).map(({ id, label }) => ({ id, label }));
}
