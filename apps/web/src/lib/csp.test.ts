import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { contentSecurityPolicy } from "../../scripts/csp.mjs";

const SITE = {
  NEXT_PUBLIC_API_URL: "https://api.example.net/api",
  NEXT_PUBLIC_B2C_TENANT: "tenant",
  NEXT_PUBLIC_B2C_TENANT_ID: "1111-2222",
  NEXT_PUBLIC_B2C_SIGNUP_SIGNIN_POLICY: "signupsignin",
  NEXT_PUBLIC_APPLICATIONINSIGHTS_CONNECTION_STRING:
    "InstrumentationKey=k;IngestionEndpoint=https://eastus-8.in.applicationinsights.azure.com/;LiveEndpoint=https://live.example/",
};
const directive = (env: Record<string, string | undefined>, name: string) =>
  contentSecurityPolicy(env).split("; ").find((part) => part.startsWith(`${name} `))?.split(" ").slice(1);

describe("contentSecurityPolicy", () => {
  it("allows connections to the hosts this build uses, by origin, and no others", () => {
    assert.deepEqual(directive(SITE, "connect-src"), [
      "'self'", "data:", "blob:",
      "https://api.example.net",
      "https://tenant.ciamlogin.com", "https://1111-2222.ciamlogin.com",
      "https://eastus-8.in.applicationinsights.azure.com", "https://js.monitor.azure.com", "https://data.stats.monitor.azure.com",
    ]);
    assert.deepEqual(directive(SITE, "frame-src"), ["'self'", "https://tenant.ciamlogin.com", "https://1111-2222.ciamlogin.com"]);
  });

  it("follows msal-config.ts to the older sign-in host when the policy is a B2C one or missing", () => {
    for (const policy of ["B2C_1_signupsignin", undefined, ""]) {
      assert.deepEqual(directive({ ...SITE, NEXT_PUBLIC_B2C_SIGNUP_SIGNIN_POLICY: policy }, "frame-src"), ["'self'", "https://tenant.b2clogin.com"]);
    }
  });

  it("names nothing it was not given, and keeps scripts to the site", () => {
    assert.deepEqual(directive({}, "connect-src"), ["'self'", "data:", "blob:"]);
    assert.deepEqual(directive(SITE, "script-src"), ["'self'", "'unsafe-inline'"]);
    assert.doesNotMatch(contentSecurityPolicy({}), /undefined|null/);
  });
});
