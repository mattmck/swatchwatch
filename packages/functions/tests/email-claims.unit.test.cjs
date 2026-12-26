/**
 * When a verified Entra token's email counts as proven (lib/email-claims).
 *
 * Only a proven address is stored on app_user, and only a stored address can link a second
 * sign-in method to an existing account, so each case here is a security decision.
 * Pure: no database, no network.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { isEmailVerifiedClaim, isTenantLocalAccount } = require("../dist/lib/email-claims");

const ISS = "https://2bff1c8d-f022-45ed-91bf-7485529ba989.ciamlogin.com/2bff1c8d-f022-45ed-91bf-7485529ba989/v2.0";

describe("isTenantLocalAccount", () => {
  it("is true when the token names no identity provider: the tenant signed the person in", () => {
    assert.equal(isTenantLocalAccount({ iss: ISS }), true);
    assert.equal(isTenantLocalAccount({ iss: ISS, idp: null }), true);
  });

  it("is true when idp is the token's own issuer", () => {
    assert.equal(isTenantLocalAccount({ iss: ISS, idp: ISS }), true);
  });

  it("is false for another identity provider", () => {
    for (const idp of ["google.com", "facebook.com", "live.com", "https://sts.windows.net/9188040d-6c67-4c5b-b112-36a304b66dad/"]) {
      assert.equal(isTenantLocalAccount({ iss: ISS, idp }), false, idp);
    }
  });

  it("is false for a legacy B2C token, where the provider claim is optional", () => {
    assert.equal(isTenantLocalAccount({ iss: ISS, tfp: "B2C_1_signupsignin" }), false);
    assert.equal(isTenantLocalAccount({ iss: ISS, acr: "b2c_1_signupsignin" }), false);
  });

  it("is false for an idp it cannot read, or one that only resembles the issuer", () => {
    assert.equal(isTenantLocalAccount({ iss: ISS, idp: "" }), false);
    assert.equal(isTenantLocalAccount({ iss: ISS, idp: 42 }), false);
    assert.equal(isTenantLocalAccount({ iss: ISS, idp: ["google.com"] }), false);
    assert.equal(isTenantLocalAccount({ iss: ISS, idp: `${ISS}/` }), false);
    assert.equal(isTenantLocalAccount({ idp: "google.com" }), false);
  });
});

describe("isEmailVerifiedClaim", () => {
  it("proves an email-and-password account, whose xms_edov is false (the token seen on dev)", () => {
    const token = { iss: ISS, email: "a@example.com", preferred_username: "A@Example.com", xms_edov: false };
    assert.equal(isEmailVerifiedClaim(token), true);
  });

  it("does not prove a local account's email that is not the address it signs in with", () => {
    const local = { iss: ISS, xms_edov: false };
    assert.equal(isEmailVerifiedClaim({ ...local, email: "victim@example.com", preferred_username: "a@example.com" }), false);
    assert.equal(isEmailVerifiedClaim({ ...local, email: "a@example.com" }), false, "no sign-in name");
    assert.equal(isEmailVerifiedClaim({ ...local, email: "", preferred_username: "" }), false);
    assert.equal(isEmailVerifiedClaim({ ...local, preferred_username: "a@example.com" }), false, "no email");
    assert.equal(isEmailVerifiedClaim(local), false);
    assert.equal(isEmailVerifiedClaim({}), false);
  });

  it("does not prove a legacy `emails` list or a legacy B2C token without a verified flag", () => {
    assert.equal(
      isEmailVerifiedClaim({ iss: ISS, emails: ["a@example.com"], email: "a@example.com", preferred_username: "a@example.com" }),
      false,
    );
    assert.equal(
      isEmailVerifiedClaim({ iss: ISS, tfp: "B2C_1_signupsignin", email: "a@example.com", preferred_username: "a@example.com" }),
      false,
    );
  });

  it("proves an account whose provider vouches for the address", () => {
    assert.equal(isEmailVerifiedClaim({ iss: ISS, idp: "google.com", email: "a@example.com", xms_edov: true }), true);
    assert.equal(isEmailVerifiedClaim({ iss: ISS, idp: "google.com", email: "a@example.com", xms_edov: "TRUE" }), true);
    assert.equal(isEmailVerifiedClaim({ iss: ISS, idp: "google.com", email: "a@example.com", email_verified: true }), true);
  });

  it("does not prove a federated address nobody vouched for (Facebook)", () => {
    assert.equal(isEmailVerifiedClaim({ iss: ISS, idp: "facebook.com", email: "a@example.com", xms_edov: false }), false);
    assert.equal(isEmailVerifiedClaim({ iss: ISS, idp: "facebook.com", email: "a@example.com" }), false);
    assert.equal(isEmailVerifiedClaim({ iss: ISS, idp: "facebook.com", email: "a@example.com", xms_edov: "false", email_verified: "no" }), false);
  });

  it("does not prove a federated address whatever else the token says about the provider", () => {
    assert.equal(isEmailVerifiedClaim({ iss: ISS, idp: "google.com", email: "a@example.com", xms_edov: false }), false);
  });
});
