/** The web site's public pages the app links to. Pure, so it is unit-tested in Node. */

export type WebPage = "privacy" | "terms";

/**
 * The web origin (`https://example.com`) from `EXPO_PUBLIC_WEB_URL`, or null when it is unset or is
 * anything but a plain http(s) origin. A trailing slash is dropped. On a device `URL` is the
 * spec-compliant one Expo installs (`expo/src/winter`), not React Native's partial shim.
 */
export function parseWebOrigin(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** The page's address, with the trailing slash the static export serves it under. */
export function webPageUrl(origin: string, page: WebPage): string {
  return `${origin}/${page}/`;
}
