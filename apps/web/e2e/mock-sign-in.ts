/**
 * A sign-in host that lives in the browser (`page.route`), for the screens between signing in and
 * the app. The dev-bypass build skips those, so project `gate` in `playwright.config.ts` runs the app
 * with these made-up settings on `SIGN_IN_URL`; the sign-in library runs as it does for a real person.
 */
import { expect, type Page } from "@playwright/test";

export const SIGN_IN_URL = "http://localhost:47311";

const TENANT_ID = "22222222-2222-4222-8222-222222222222";
const CLIENT_ID = "33333333-3333-4333-8333-333333333333";
const API_SCOPE = `api://${CLIENT_ID}/access_as_user`;
const HOST = "https://swatchwatch-e2e.ciamlogin.com";

export const SIGN_IN_ENV = {
  // Its own build folder (`next.config.ts`), so it runs beside a `npm run dev` in the same checkout.
  SWATCHWATCH_GATE_SERVER: "true",
  NEXT_PUBLIC_AUTH_DEV_BYPASS: "false",
  NEXT_PUBLIC_B2C_TENANT: "swatchwatch-e2e",
  NEXT_PUBLIC_B2C_TENANT_ID: TENANT_ID,
  NEXT_PUBLIC_B2C_CLIENT_ID: CLIENT_ID,
  NEXT_PUBLIC_B2C_SIGNUP_SIGNIN_POLICY: "e2e",
  NEXT_PUBLIC_B2C_API_SCOPE: API_SCOPE,
};

const base64url = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** The sign-in host, which signs anyone in at once as a person whose sign-in carries `name`. */
export async function mockSignInHost(page: Page, name = "unknown") {
  const issuer = `https://${TENANT_ID}.ciamlogin.com/${TENANT_ID}/v2.0`;
  let nonce = "";
  await page.route(/^https:\/\/[^/]+\.ciamlogin\.com\//, async (route) => {
    const url = new URL(route.request().url());
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
    if (url.pathname.endsWith("/openid-configuration")) {
      return route.fulfill({
        headers,
        json: {
          issuer,
          authorization_endpoint: `${HOST}/${TENANT_ID}/oauth2/v2.0/authorize`,
          token_endpoint: `${HOST}/${TENANT_ID}/oauth2/v2.0/token`,
          jwks_uri: `${HOST}/${TENANT_ID}/discovery/v2.0/keys`,
        },
      });
    }
    if (url.pathname.endsWith("/authorize")) {
      nonce = url.searchParams.get("nonce") ?? "";
      const answer = new URLSearchParams({ code: "e2e", state: url.searchParams.get("state") ?? "" });
      const back = JSON.stringify(`${url.searchParams.get("redirect_uri")}#${answer}`);
      return route.fulfill({ contentType: "text/html", body: `<script>location.replace(${back})</script>` });
    }
    if (url.pathname.endsWith("/token")) {
      const now = Math.floor(Date.now() / 1000);
      const claims = {
        iss: issuer,
        aud: CLIENT_ID,
        tid: TENANT_ID,
        oid: "e2e-person",
        sub: "e2e-person",
        ver: "2.0",
        iat: now,
        nbf: now,
        exp: now + 3600,
        nonce,
        name,
        preferred_username: "angela@example.com",
      };
      const token = `${base64url({ alg: "none", typ: "JWT" })}.${base64url(claims)}.e2e`;
      return route.fulfill({
        headers,
        json: {
          token_type: "Bearer",
          scope: `openid profile offline_access ${API_SCOPE}`,
          expires_in: 3600,
          ext_expires_in: 3600,
          access_token: token,
          refresh_token: "e2e",
          id_token: token,
          client_info: base64url({ uid: "e2e-person", utid: TENANT_ID }),
        },
      });
    }
    return route.fulfill({ status: 404, headers, json: {} });
  });
}

/** Opens `path` as a signed-in person whose sign-in carries `name`. */
export async function signIn(page: Page, path: string, name = "unknown") {
  await mockSignInHost(page, name);
  await page.goto(path);
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(new RegExp(`${path}$`));
}
