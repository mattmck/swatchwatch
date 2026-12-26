/** The web site's public pages the app links to. Pure, so it is unit-tested in Node. */

export type WebPage = "privacy" | "terms";

/** Scheme and authority, then at most one slash: no credentials, path, query or fragment. */
const ORIGIN_ONLY = /^https?:\/\/[^\s/\\?#@]+\/?$/i;

/**
 * The web origin (`https://example.com`) from `EXPO_PUBLIC_WEB_URL`, or null when it is unset or is
 * anything but a plain http(s) origin. One trailing slash is dropped.
 *
 * The shape is checked on the raw value, because `URL` normalizes `/app/..`, `?` and `#` away; `URL`
 * then checks the host and port. On a device it is the spec-compliant one Expo installs
 * (`expo/src/winter`), not React Native's partial shim.
 */
export function parseWebOrigin(raw: string | null | undefined): string | null {
  const value = raw?.trim() ?? "";
  if (!ORIGIN_ONLY.test(value)) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/** The page's address, with the trailing slash the static export serves it under. */
export function webPageUrl(origin: string, page: WebPage): string {
  return `${origin}/${page}/`;
}
