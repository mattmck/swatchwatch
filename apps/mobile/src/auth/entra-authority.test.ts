import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { entraDiscoveryBase, isLegacyB2CPolicy } from "./entra-authority";

const TENANT_ID = "00000000-1111-2222-3333-444444444444";

describe("entraDiscoveryBase", () => {
  it("signs in on the tenant-name host, with the tenant GUID only in the path", () => {
    const base = entraDiscoveryBase({ tenant: "devswatchwatch", tenantId: TENANT_ID, policy: "signupsignin" });
    assert.equal(base, `https://devswatchwatch.ciamlogin.com/${TENANT_ID}/v2.0`);
    assert.equal(new URL(base).hostname, "devswatchwatch.ciamlogin.com");
  });

  it("never puts the GUID in the host, with or without a user flow name", () => {
    const base = entraDiscoveryBase({ tenant: "prodswatchwatch", tenantId: TENANT_ID });
    assert.ok(!new URL(base).hostname.includes(TENANT_ID));
  });

  it("keeps the legacy B2C authority, policy in the path", () => {
    assert.equal(
      entraDiscoveryBase({ tenant: "contoso", policy: "B2C_1_signupsignin" }),
      "https://contoso.b2clogin.com/contoso.onmicrosoft.com/B2C_1_signupsignin/v2.0",
    );
  });
});

describe("isLegacyB2CPolicy", () => {
  it("is true only for B2C_1 policy names", () => {
    assert.equal(isLegacyB2CPolicy("B2C_1_signupsignin"), true);
    assert.equal(isLegacyB2CPolicy("b2c_1_x"), true);
    assert.equal(isLegacyB2CPolicy("signupsignin"), false);
    assert.equal(isLegacyB2CPolicy(undefined), false);
  });
});
