/**
 * The Profile screen's account entries as data: the same items, wording and order as the web's
 * account menu (`apps/web/src/lib/account-menu.ts`, #592). Pure, so it is unit-tested in Node.
 */

import { ACCOUNT_MENU_ENTRIES, type AccountMenuItemId } from "swatchwatch-shared";

export type { AccountMenuItemId } from "swatchwatch-shared";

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
  const isShown: Record<AccountMenuItemId, boolean> = {
    feedback: contactEmail !== null,
    privacy: webOrigin !== null,
    terms: webOrigin !== null,
    "delete-account": true,
    "sign-out": true,
  };
  return ACCOUNT_MENU_ENTRIES.filter(({ id }) => isShown[id]);
}
