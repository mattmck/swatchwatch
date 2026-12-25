import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

// Entra reads this file from https://<site>/.well-known/microsoft-identity-association.json
// to verify the sign-in app's publisher domain. npm runs the tests from apps/web.
const file = JSON.parse(
  readFileSync(join(process.cwd(), "public", ".well-known", "microsoft-identity-association.json"), "utf8"),
) as { associatedApplications: { applicationId: string }[] };

// Client ids of the web sign-in app registrations (public values: the web bundle carries them).
const DEV_SIGN_IN_APP = "b4691a6d-03b1-42ef-8f16-abe20759d141";
const PROD_SIGN_IN_APP = "6573e3cf-9fbc-467f-9d37-b694c53f3243";

describe("publisher domain association file", () => {
  it("lists the dev and prod sign-in apps, so one file serves both sites", () => {
    const ids = file.associatedApplications.map((app) => app.applicationId);
    assert.deepEqual([...ids].sort(), [PROD_SIGN_IN_APP, DEV_SIGN_IN_APP].sort());
  });

  it("has only the shape Entra reads", () => {
    assert.deepEqual(Object.keys(file), ["associatedApplications"]);
    for (const app of file.associatedApplications) {
      assert.deepEqual(Object.keys(app), ["applicationId"]);
      assert.match(app.applicationId, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    }
  });
});
