import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BrowserAuthError,
  BrowserAuthErrorCodes,
  InteractionRequiredAuthError,
  ServerError,
} from "@azure/msal-browser";
import {
  AUTH_SIGN_IN_FAILED_EVENT,
  NOT_INVITED_AADSTS,
  aadstsNumberOf,
  authFailureCopy,
  authFailureTelemetry,
  classifyAuthError,
  contactEmailFrom,
} from "./auth-errors";

/** A redirect error the way MSAL builds it: `error`, `error_description`, `error_uri` code. */
function serverError(error: string, description: string, errorNo?: string, subError = "") {
  return new ServerError(error, "correlation-id", description, subError, errorNo);
}

const NOT_IN_TENANT =
  "AADSTS50020: User account 'someone@example.com' from identity provider 'google.com' does not exist in tenant 'SwatchWatch' and cannot access the application.";

describe("aadstsNumberOf", () => {
  it("prefers the number MSAL parsed from error_uri", () => {
    assert.equal(aadstsNumberOf(serverError("access_denied", "AADSTS50105: nope", "50020")), "50020");
  });

  it("falls back to the AADSTS prefix of the description", () => {
    assert.equal(aadstsNumberOf(serverError("access_denied", NOT_IN_TENANT)), "50020");
  });

  it("is null when there is no number, or the value is not an error object", () => {
    assert.equal(aadstsNumberOf(serverError("access_denied", "the user canceled the authentication")), null);
    assert.equal(aadstsNumberOf(new Error("boom")), null);
    assert.equal(aadstsNumberOf("AADSTS50020"), null);
    assert.equal(aadstsNumberOf(null), null);
    assert.equal(aadstsNumberOf(undefined), null);
  });

  it("ignores an errorNo that is not a number", () => {
    assert.equal(aadstsNumberOf({ errorNo: "50020&x=someone@example.com" }), null);
  });
});

describe("classifyAuthError: refused accounts", () => {
  it("treats every documented 'may not come in' number as not invited, whatever the OAuth error", () => {
    for (const aadsts of NOT_INVITED_AADSTS) {
      for (const error of ["access_denied", "invalid_grant", "unauthorized_client", "server_error"]) {
        const failure = classifyAuthError(serverError(error, `AADSTS${aadsts}: refused`, aadsts));
        assert.equal(failure.kind, "not_invited", `${error} AADSTS${aadsts}`);
        assert.equal(failure.aadsts, aadsts);
      }
    }
  });

  it("covers a federated account with no user once sign-up is off (AADSTS50020)", () => {
    const failure = classifyAuthError(serverError("access_denied", NOT_IN_TENANT, "50020"));
    assert.deepEqual(failure, {
      kind: "not_invited",
      errorCode: "access_denied",
      subError: "",
      aadsts: "50020",
      errorName: "ServerError",
    });
  });

  it("reads the number from the description when error_uri is missing", () => {
    assert.equal(classifyAuthError(serverError("invalid_grant", NOT_IN_TENANT)).kind, "not_invited");
  });

  it("covers the interaction-required form of the same refusal (AADSTS16000)", () => {
    const error = new InteractionRequiredAuthError(
      "interaction_required",
      "correlation-id",
      "AADSTS16000: User account from identity provider does not exist in tenant.",
      "",
      "",
      "",
      "",
      "16000",
    );
    assert.equal(classifyAuthError(error).kind, "not_invited");
  });

  it("covers an account that is not assigned to the app (AADSTS50105)", () => {
    const error = serverError("access_denied", "AADSTS50105: not assigned to a role", "50105");
    assert.equal(classifyAuthError(error).kind, "not_invited");
  });

  it("does not tell someone they were not invited for an unlisted AADSTS number", () => {
    // Conditional access (53003) or an external security challenge (50158) can stop an invited
    // person. Only the listed numbers mean "not invited"; these get the generic message.
    for (const [number, text] of [
      ["53003", "AADSTS53003: blocked by policy"],
      ["50158", "AADSTS50158: External security challenge not satisfied"],
    ]) {
      assert.equal(classifyAuthError(serverError("access_denied", text, number)).kind, "failed", number);
      assert.equal(classifyAuthError(serverError("access_denied", text)).kind, "failed", number);
    }
  });
});

describe("classifyAuthError: cancels", () => {
  it("shows nothing for the documented 'user canceled' response (access_denied, no AADSTS number)", () => {
    const failure = classifyAuthError(serverError("access_denied", "the user canceled the authentication"));
    assert.equal(failure.kind, "cancelled");
    assert.equal(failure.aadsts, null);
  });

  it("shows nothing for a bare access_denied", () => {
    assert.equal(classifyAuthError(serverError("access_denied", "")).kind, "cancelled");
  });

  it("shows nothing when the person declined consent (AADSTS65004)", () => {
    const error = serverError("access_denied", "AADSTS65004: User declined to consent", "65004");
    assert.equal(classifyAuthError(error).kind, "cancelled");
  });

  it("shows nothing for MSAL's own user_cancelled", () => {
    const error = new BrowserAuthError(BrowserAuthErrorCodes.userCancelled, "correlation-id");
    assert.equal(classifyAuthError(error).kind, "cancelled");
  });

  it("a cancel wins over a refusal number in the same error", () => {
    const error = Object.assign(new Error("x"), { errorCode: "user_cancelled", errorNo: "50020" });
    assert.equal(classifyAuthError(error).kind, "cancelled");
  });
});

describe("classifyAuthError: everything else is a generic failure", () => {
  it("server and protocol errors", () => {
    for (const [error, description, errorNo] of [
      ["server_error", "AADSTS90033: A transient error has occurred.", "90033"],
      ["temporarily_unavailable", "", undefined],
      ["invalid_request", "AADSTS900144: The request body must contain the following parameter", "900144"],
      ["login_required", "AADSTS50058: A silent sign-in request was sent but no user is signed in.", "50058"],
      ["invalid_grant", "AADSTS50126: Error validating credentials", "50126"],
    ] as const) {
      assert.equal(classifyAuthError(serverError(error, description, errorNo)).kind, "failed", error);
    }
  });

  it("MSAL client errors", () => {
    for (const errorCode of ["state_mismatch", "no_network_connectivity", "hash_empty_error", "timed_out"]) {
      const error = Object.assign(new Error("msal"), { errorCode, name: "BrowserAuthError" });
      assert.equal(classifyAuthError(error).kind, "failed", errorCode);
    }
  });

  it("values that are not MSAL errors", () => {
    for (const value of [new Error("boom"), "access_denied", 42, null, undefined, {}]) {
      const failure = classifyAuthError(value);
      assert.equal(failure.kind, "failed");
      assert.equal(failure.aadsts, null);
    }
  });
});

describe("authFailureTelemetry", () => {
  it("names one event", () => {
    assert.equal(AUTH_SIGN_IN_FAILED_EVENT, "auth.sign_in_failed");
  });

  it("sends codes only, never the description with the email address", () => {
    const properties = authFailureTelemetry(
      classifyAuthError(serverError("access_denied", NOT_IN_TENANT, "50020", "message_only")),
    );
    assert.deepEqual(properties, {
      kind: "not_invited",
      error_code: "access_denied",
      sub_error: "message_only",
      aadsts: "50020",
      error_name: "ServerError",
    });
    assert.equal(JSON.stringify(properties).includes("@"), false);
    assert.equal(JSON.stringify(properties).includes("someone"), false);
  });

  it("replaces a code that is not code-shaped, so free text cannot leak through it", () => {
    const failure = classifyAuthError({
      errorCode: "user someone@example.com was refused",
      subError: "see someone@example.com",
      name: "Some Error <someone@example.com>",
    });
    assert.deepEqual(authFailureTelemetry(failure), {
      kind: "failed",
      error_code: "other",
      sub_error: "other",
      aadsts: "none",
      error_name: "other",
    });
  });

  it("fills missing values with 'none'", () => {
    assert.deepEqual(authFailureTelemetry(classifyAuthError(null)), {
      kind: "failed",
      error_code: "none",
      sub_error: "none",
      aadsts: "none",
      error_name: "none",
    });
  });
});

describe("contactEmailFrom", () => {
  // Same cases as parseContactEmail in lib/legal.test.ts (#539): the two parsers must agree.
  it("accepts a plain address and trims it", () => {
    assert.equal(contactEmailFrom("hello@example.com"), "hello@example.com");
    assert.equal(contactEmailFrom("  first.last+beta@mail.example.co.uk \n"), "first.last+beta@mail.example.co.uk");
  });

  it("keeps hyphens inside a domain label", () => {
    assert.equal(contactEmailFrom("hello@my-example.com"), "hello@my-example.com");
    assert.equal(contactEmailFrom("hello@a.b2-c.example"), "hello@a.b2-c.example");
  });

  it("rejects a domain label that starts or ends with a hyphen", () => {
    for (const value of ["hello@-example.com", "hello@example-.com", "hello@example.-com", "hello@example.com-"]) {
      assert.equal(contactEmailFrom(value), null, value);
    }
  });

  it("drops a mailto: prefix, so the link never reads mailto:mailto:", () => {
    assert.equal(contactEmailFrom("mailto:hello@example.com"), "hello@example.com");
    assert.equal(contactEmailFrom("MAILTO: hello@example.com"), "hello@example.com");
  });

  it("is null when the variable is unset or blank", () => {
    assert.equal(contactEmailFrom(undefined), null);
    assert.equal(contactEmailFrom(null), null);
    assert.equal(contactEmailFrom(""), null);
    assert.equal(contactEmailFrom("   "), null);
  });

  it("is null for anything that is not one plain address", () => {
    for (const value of [
      "not-an-email",
      "hello@",
      "@example.com",
      "hello@example",
      "hello@@example.com",
      "a@example.com, b@example.com",
      "a@example.com b@example.com",
      "Name <hello@example.com>",
      "<a@example.com>",
      "hello@example.com?subject=hi",
      "a@b.c?subject=x",
      "hello@example.com&bcc=x@example.com",
      "hello%40example.com",
      "hello..there@example.com",
      "hello@.example.com",
      "hello@example..com",
      ".hello@example.com",
      "hello.@example.com",
      "https://example.com/contact",
      "to-be-added",
    ]) {
      assert.equal(contactEmailFrom(value), null, value);
    }
  });

  it("is null for an address longer than 254 characters", () => {
    assert.equal(contactEmailFrom(`${"a".repeat(250)}@example.com`), null);
  });
});

describe("authFailureCopy", () => {
  it("shows nothing for a cancel", () => {
    assert.equal(authFailureCopy("cancelled", "hello@example.com"), null);
    assert.equal(authFailureCopy("cancelled", null), null);
  });

  it("says invited beta, with the contact address and a way back to sign-in", () => {
    const copy = authFailureCopy("not_invited", "hello@example.com");
    assert.ok(copy);
    assert.match(copy.title, /invited beta/);
    assert.match(copy.body, /limited to people who have been invited/);
    assert.match(copy.hint ?? "", /email address your invitation was sent to, and your password/);
    // Sign-in is email and password only: no other button exists to warn about.
    assert.doesNotMatch(JSON.stringify(copy), /Google|Facebook/);
    assert.ok(copy.contactLead);
    assert.equal(copy.contactEmail, "hello@example.com");
    assert.equal(copy.contactFallback, null);
    assert.equal(copy.primaryAction, "dismiss");
    assert.equal(copy.primaryLabel, "Back to sign-in");
    assert.equal(copy.secondaryLabel, null);
  });

  it("still gives a contact line when no address is configured", () => {
    const copy = authFailureCopy("not_invited", null);
    assert.ok(copy);
    assert.equal(copy.contactEmail, null);
    assert.equal(copy.contactLead, null);
    assert.match(copy.contactFallback ?? "", /Reply to your invitation/);
  });

  it("says a turned-off account is turned off, with someone to ask", () => {
    const failure = classifyAuthError({ errorCode: "access_denied", errorNo: "50057" });
    assert.equal(failure.kind, "disabled");
    const copy = authFailureCopy(failure.kind, null);
    assert.ok(copy);
    assert.equal(copy.title, "This account is turned off");
    assert.equal(copy.primaryAction, "dismiss");
    assert.match(copy.contactFallback ?? "", /person who invited you/);
    assert.equal(authFailureCopy("disabled", "hello@example.com")?.contactEmail, "hello@example.com");
  });

  it("keeps other failures generic, with a retry and a way out", () => {
    const copy = authFailureCopy("failed", null);
    assert.ok(copy);
    assert.equal(copy.title, "We couldn't sign you in");
    assert.equal(copy.primaryAction, "retry");
    assert.equal(copy.primaryLabel, "Try again");
    assert.equal(copy.secondaryLabel, "Not now");
    assert.equal(copy.contactLead, null);
    assert.equal(copy.contactFallback, null);
    assert.equal(authFailureCopy("failed", "hello@example.com")?.contactEmail, "hello@example.com");
  });

  it("never puts an error code or provider wording on screen", () => {
    for (const kind of ["not_invited", "disabled", "failed"] as const) {
      for (const email of ["hello@example.com", null]) {
        const copy = authFailureCopy(kind, email);
        const text = JSON.stringify({ ...copy, contactEmail: null });
        assert.equal(/AADSTS|access_denied|error|MSAL|Entra|Microsoft|\d{4,}/i.test(text), false, text);
      }
    }
  });
});
