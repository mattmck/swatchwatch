/** The part of the browser's Navigation API that is used here; Safari has it from 26.2, Firefox from 147. */
interface NavigationLike {
  currentEntry: { index: number } | null;
  entries: () => { url: string | null }[];
}

/**
 * Whether Back leads to this polish's own page. False where the browser cannot say: what is done then has to be right
 * for any page.
 */
export function cameFromPolish(id: string, navigation = (globalThis as { navigation?: NavigationLike }).navigation): boolean {
  const index = navigation?.currentEntry?.index ?? 0;
  const url = navigation?.entries()[index - 1]?.url;
  if (!url) return false;
  const { pathname, searchParams } = new URL(url);
  return pathname.replace(/\/$/, "") === "/polishes/detail" && searchParams.get("id") === id;
}
