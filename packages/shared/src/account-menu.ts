/** The account menu's entries (#592, #618, #1088): the same words in the same order on the web and in the Expo app. */
export const ACCOUNT_MENU_ENTRIES = [
  { id: "feedback", label: "Send feedback" },
  { id: "privacy", label: "Privacy" },
  { id: "terms", label: "Terms" },
  { id: "delete-account", label: "Delete account" },
  /** Always last. */
  { id: "sign-out", label: "Sign out" },
] as const;

export type AccountMenuItemId = (typeof ACCOUNT_MENU_ENTRIES)[number]["id"];
