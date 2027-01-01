/** `/api/account` in the browser, for the tests of the Account page and of the screens before the app. */
import type { Page } from "@playwright/test";
import type { AccountProfile } from "swatchwatch-shared";
import { mockRapidAddApi } from "./rapid-add-mock-api";

export const ADDRESS = "angela@example.com";
export const BOTH_ON = { welcome: true, newsletter: true };
export const BOTH_OFF = { welcome: false, newsletter: false };
export const account = (more: Partial<AccountProfile> = {}): AccountProfile => ({
  userId: 1,
  email: ADDRESS,
  displayName: "Angela",
  ...more,
});

/**
 * `/api/account` with one stored account (null: none yet), over the rest of the mocked API.
 * `answerWith` goes over the stored account in every answer. `invited: false` is a sign-in that is not on the invite list.
 */
export async function mockAccount(page: Page, stored: AccountProfile | null, emailChoiceFor?: string) {
  await mockRapidAddApi(page);
  const state = { stored, down: false, silent: false, invited: true, unanswered: 0, hold: null as Promise<void> | null, answerWith: {} as Partial<AccountProfile> };
  const writes: { method: string; body: Record<string, unknown> }[] = [];
  await page.route("**/api/account", async (route) => {
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
    const method = route.request().method();
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (method === "GET" && state.silent) {
      state.unanswered += 1;
      return;
    }
    if (method !== "GET") {
      const body = route.request().postDataJSON();
      writes.push({ method, body });
      await state.hold;
      if (state.down) return route.fulfill({ status: 503, headers, json: { error: "down" } });
      const { displayName, emailPreferences } = body;
      state.stored = {
        ...(state.stored ?? account({ emailPreferences: emailChoiceFor ? null : undefined })),
        ...(displayName ? { displayName } : {}),
        ...(emailPreferences ? { emailPreferences } : {}),
      };
    } else if (state.down) {
      return route.fulfill({ status: 503, headers, json: { error: "down" } });
    }
    return state.stored
      ? route.fulfill({ headers, json: { ...state.stored, ...state.answerWith } })
      : route.fulfill({ status: 401, headers, json: { error: "No account", code: "no_account", emailChoiceFor, ...(state.invited ? {} : { invited: false }) } });
  });
  return Object.assign(state, { writes });
}
