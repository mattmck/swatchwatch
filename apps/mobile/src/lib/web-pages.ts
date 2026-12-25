/** The web site's public pages the app links to. Pure, so it is unit-tested in Node. */

export type WebPage = "privacy" | "terms";

/**
 * The web origin (`https://example.com`) from `EXPO_PUBLIC_WEB_URL`, or null when it is unset or is
 * anything but a plain http(s) origin. A trailing slash is dropped.
 */
export function parseWebOrigin(raw: string | null | undefined): string | null {
  const origin = raw?.trim().replace(/\/+$/, "") ?? "";
  return /^https?:\/\/[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?::\d{1,5})?$/i.test(origin) ? origin : null;
}

/** The page's address, with the trailing slash the static export serves it under. */
export function webPageUrl(origin: string, page: WebPage): string {
  return `${origin}/${page}/`;
}
