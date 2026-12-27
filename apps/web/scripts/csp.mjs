/**
 * The site's Content-Security-Policy, for now sent as `Content-Security-Policy-Report-Only`: browsers
 * note in the console what it would block and block nothing. It names where scripts, connections, frames
 * and workers may come from; the hosts are the ones this build was given.
 *
 * Before enforcing it:
 * - `script-src` keeps 'unsafe-inline'. A static export has inline scripts on every page (156 different
 *   ones, 2026-12), so their hashes do not fit one header; they need a header per page.
 * - `heic-to/next` (lib/heic-convert.ts) builds functions from text, which this blocks. `heic-to/csp` does not.
 * - `img-src` allows any https address: catalog pictures can come from the stores.
 */

/** The origin of an absolute http(s) URL, or null. */
function originOf(value) {
  try {
    const url = new URL(value ?? "");
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

/** @param {Record<string, string | undefined>} env the `NEXT_PUBLIC_*` values the site is built with */
export function contentSecurityPolicy(env) {
  const tenant = env.NEXT_PUBLIC_B2C_TENANT?.trim();
  const tenantId = env.NEXT_PUBLIC_B2C_TENANT_ID?.trim();
  // As in src/lib/msal-config.ts: External ID by the tenant's name, and by its id in what the metadata
  // points to; a policy named B2C_… (or none) means the older Azure AD B2C host.
  const legacy = /^b2c_/i.test(env.NEXT_PUBLIC_B2C_SIGNUP_SIGNIN_POLICY?.trim() || "B2C_1_signupsignin");
  const signIn = !tenant
    ? []
    : legacy
      ? [`https://${tenant}.b2clogin.com`]
      : [tenant, tenantId].filter(Boolean).map((name) => `https://${name}.ciamlogin.com`);
  const telemetry = [];
  for (const part of (env.NEXT_PUBLIC_APPLICATIONINSIGHTS_CONNECTION_STRING ?? "").split(";")) {
    const [name, value] = part.split("=", 2);
    if (name === "IngestionEndpoint" && originOf(value)) telemetry.push(originOf(value));
  }
  // The telemetry library reads its settings from these two.
  if (telemetry.length > 0) telemetry.push("https://js.monitor.azure.com", "https://data.stats.monitor.azure.com");
  const api = originOf(env.NEXT_PUBLIC_API_URL);

  const directives = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'"],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https:", ...(api ? [api] : [])],
    "font-src": ["'self'"],
    "connect-src": ["'self'", "data:", "blob:", ...(api ? [api] : []), ...signIn, ...telemetry],
    "media-src": ["'self'", "blob:"],
    "worker-src": ["'self'", "blob:"],
    "frame-src": ["'self'", ...signIn],
    "form-action": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "frame-ancestors": ["'self'"],
  };
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${[...new Set(sources)].join(" ")}`)
    .join("; ");
}
