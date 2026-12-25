/**
 * Where the app finds the tenant's sign-in endpoints. Pure (no Expo imports), so it is
 * unit-tested in Node; `entra-config.ts` and `config/env.ts` re-export from here.
 */

export interface EntraAuthoritySettings {
  /** Tenant subdomain, e.g. `devswatchwatch`. */
  tenant: string;
  /** Tenant GUID (External ID only). */
  tenantId?: string;
  policy?: string;
}

/** Legacy B2C user flows are named `B2C_1_…` and live in the authority path. */
export function isLegacyB2CPolicy(policy: string | undefined): boolean {
  return Boolean(policy && /^B2C_1/i.test(policy));
}

/**
 * Base URL for OIDC discovery (`<base>/.well-known/openid-configuration`).
 *
 * External ID: the host is the tenant's NAME (`<tenant>.ciamlogin.com`) and only the path is the
 * tenant GUID, the same authority the web's MSAL config uses. The host decides where the person
 * signs in: discovery on `<tenant-guid>.ciamlogin.com` returns endpoints on that GUID host, so
 * the sign-in page, and the entry a password manager saves, would be a bare GUID and would not
 * match the one saved on the web. Both hosts issue the same tokens (the `iss` claim is keyed on
 * the GUID either way, which is what the API checks), so this changes only what people see.
 */
export function entraDiscoveryBase(settings: EntraAuthoritySettings): string {
  if (isLegacyB2CPolicy(settings.policy)) {
    return `https://${settings.tenant}.b2clogin.com/${settings.tenant}.onmicrosoft.com/${settings.policy}/v2.0`;
  }
  return `https://${settings.tenant}.ciamlogin.com/${settings.tenantId}/v2.0`;
}
