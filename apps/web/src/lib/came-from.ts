/** The part of the browser's Navigation API that is used here; Safari has it from 26.2, Firefox from 147. */
interface NavigationLike {
  currentEntry: { index: number } | null;
  entries: () => { url: string | null; sameDocument: boolean }[];
}

/**
 * Whether Back leads to this polish's own page, in this document. Back into another document (a page loaded by its
 * address) can restore it as it was before a save (#1154). False where the browser cannot say: what is done then has
 * to be right for any page.
 */
export function cameFromPolish(id: string, navigation = (globalThis as { navigation?: NavigationLike }).navigation): boolean {
  const index = navigation?.currentEntry?.index ?? 0;
  const entry = navigation?.entries()[index - 1];
  if (!entry?.url || !entry.sameDocument) return false;
  const { pathname, searchParams } = new URL(entry.url);
  return pathname.replace(/\/$/, "") === "/polishes/detail" && searchParams.get("id") === id;
}
