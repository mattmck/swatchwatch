/**
 * The account page (#701), and the screens in front of the app that ask for a name and about email
 * (#1081). The API is mocked in the browser, and so is the sign-in for those screens.
 */
import { expect, test, type Page } from "@playwright/test";
import { EMAIL_WORDING_VERSION, type AccountProfile } from "swatchwatch-shared";
import { signIn, SIGN_IN_URL } from "./mock-sign-in";
import { alerts, mockRapidAddApi } from "./rapid-add-mock-api";

test.use({ viewport: { width: 375, height: 667 } });

test("a name that is refused says what to change, and a good one is saved (#934)", async ({ page }) => {
  const api = await mockRapidAddApi(page);
  await page.goto("/account/");
  const name = page.getByRole("textbox", { name: "Your name" });
  await expect(name).toHaveValue("E2E");
  for (const { typed, says } of [
    { typed: "  ", says: "Enter your name." },
    { typed: "ada@example.com", says: "Enter a name, not an email address." },
    { typed: "!!!", says: "That can't be used as a name. Use at least one letter or number." },
    { typed: "unknown", says: "That can't be used as a name. Try another one." },
  ]) {
    await name.fill(typed);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(alerts(page)).toHaveText(says);
    await expect(name).toBeFocused();
  }
  expect(api.sent.filter(({ method }) => method === "PATCH")).toEqual([]);

  await name.fill("  Ada   Lovelace ");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Name saved")).toBeVisible();
  await expect(alerts(page)).toHaveCount(0);
  expect(api.sent.filter(({ method }) => method === "PATCH").map(({ body }) => body)).toEqual([{ displayName: "Ada Lovelace" }]);
});

const ADDRESS = "angela@example.com";
const BOTH_ON = { welcome: true, newsletter: true };
const BOTH_OFF = { welcome: false, newsletter: false };
const account = (more: Partial<AccountProfile> = {}): AccountProfile => ({
  userId: 1,
  email: ADDRESS,
  displayName: "Angela",
  ...more,
});

/** `/api/account` with one stored account (null: none yet), over the rest of the mocked API. */
async function mockAccount(page: Page, stored: AccountProfile | null, emailChoiceFor?: string) {
  await mockRapidAddApi(page);
  const state = { stored, down: false, hold: null as Promise<void> | null };
  const writes: { method: string; body: Record<string, unknown> }[] = [];
  await page.route("**/api/account", async (route) => {
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
    const method = route.request().method();
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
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
      ? route.fulfill({ headers, json: state.stored })
      : route.fulfill({ status: 401, headers, json: { error: "No account", code: "no_account", emailChoiceFor } });
  });
  return Object.assign(state, { writes });
}

const tips = (page: Page) => page.getByRole("checkbox", { name: "Send me tips and news" });
const theApp = (page: Page) => page.getByRole("heading", { level: 1, name: "Account", exact: true });

test.describe("before the app (#1081)", () => {
  test.use({ baseURL: SIGN_IN_URL });

  test("a new person starts with a name and a choice about email, in one request", async ({ page }) => {
    const api = await mockAccount(page, null, ADDRESS);
    await signIn(page, "/account/", "Angela");
    await expect(page.getByRole("heading", { name: "Set up your account" })).toBeVisible();
    await expect(page.getByText(`Emails go to ${ADDRESS}`)).toBeVisible();
    await expect(page.getByText("About your account, security, or changes to the service. Always on.")).toBeVisible();
    await expect(tips(page)).toBeChecked();
    await expect(tips(page)).toHaveAccessibleDescription("A welcome email, then occasional updates. Unsubscribe any time.");
    const row = await page.locator("label", { hasText: "Send me tips and news" }).boundingBox();
    expect(row?.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    expect(api.writes).toEqual([]);

    await page.getByRole("button", { name: "Start my account" }).click();
    await expect(theApp(page)).toBeVisible();
    expect(api.writes).toEqual([
      { method: "POST", body: { displayName: "Angela", emailPreferences: BOTH_ON, emailWordingVersion: EMAIL_WORDING_VERSION } },
    ]);
    // Nothing kept in this browser or in the address says where the email goes.
    const kept = await page.evaluate(() =>
      JSON.stringify([
        location.href,
        ...[localStorage, sessionStorage].flatMap((store) =>
          Object.entries(store).filter(([key]) => key.startsWith("swatchwatch")),
        ),
      ]),
    );
    expect(kept).not.toContain(ADDRESS);
  });

  test("an unticked box stays unticked when starting fails, and there is no way past", async ({ page }) => {
    const api = await mockAccount(page, null, ADDRESS);
    await signIn(page, "/account/", "Angela");
    await page.getByText("Send me tips and news").click();
    await expect(tips(page)).not.toBeChecked();
    api.down = true;
    await page.getByRole("button", { name: "Start my account" }).click();
    await expect(alerts(page)).toContainText("We couldn't start your account.");
    await expect(tips(page)).not.toBeChecked();
    await expect(page.getByRole("button", { name: "Not now" })).toHaveCount(0);

    api.down = false;
    await page.getByRole("button", { name: "Start my account" }).click();
    await expect(theApp(page)).toBeVisible();
    expect(api.writes.map(({ body }) => body.emailPreferences)).toEqual([BOTH_OFF, BOTH_OFF]);
  });

  test("a deleted account is asked again when a new one is started", async ({ page }) => {
    const api = await mockAccount(page, account({ emailPreferences: BOTH_OFF }), ADDRESS);
    await signIn(page, "/account/");
    await expect(theApp(page)).toBeVisible();
    api.stored = null;
    await page.reload();
    await expect(page.getByRole("heading", { name: "Your account was deleted" })).toBeVisible();
    await expect(tips(page)).toBeChecked();
    await page.getByRole("textbox", { name: "Your name" }).fill("Angela");
    await page.getByRole("button", { name: "Start a new account" }).click();
    await expect(page).toHaveURL(/\/dashboard\/$/);
    expect(api.writes.map(({ method, body }) => [method, body.emailPreferences])).toEqual([["POST", BOTH_ON]]);
  });

  test("while email is off, only the name is asked", async ({ page }) => {
    const api = await mockAccount(page, null);
    await signIn(page, "/account/", "Angela");
    const start = page.getByRole("button", { name: "Start my account" });
    await expect(start).toBeVisible();
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    await expect(page.getByText("Emails go to")).toHaveCount(0);
    await start.click();
    await expect(theApp(page)).toBeVisible();
    expect(api.writes).toEqual([{ method: "POST", body: { displayName: "Angela" } }]);
  });

  test("an account that was never asked is, with its name filled in", async ({ page }) => {
    const api = await mockAccount(page, account({ emailPreferences: null }));
    await signIn(page, "/account/");
    await expect(page.getByRole("heading", { name: "Your emails" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Your name" })).toHaveValue("Angela");
    await expect(page.getByRole("button", { name: "Not now" })).toHaveCount(0);
    expect(api.writes).toEqual([]);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(theApp(page)).toBeVisible();
    expect(api.writes).toEqual([
      {
        method: "PATCH",
        body: {
          displayName: "Angela",
          emailPreferences: BOTH_ON,
          emailChoiceSource: "first_sign_in",
          emailWordingVersion: EMAIL_WORDING_VERSION,
        },
      },
    ]);
  });

  test("a failed save offers 'Not now', which opens the app and asks again next time", async ({ page }) => {
    const api = await mockAccount(page, account({ emailPreferences: null }));
    await signIn(page, "/account/");
    await expect(page.getByRole("heading", { name: "Your emails" })).toBeVisible();
    api.down = true;
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(alerts(page)).toHaveText("We couldn't save this. Your connection may be down. Wait a moment, then try again.");
    await page.getByRole("button", { name: "Not now" }).click();
    await expect(theApp(page)).toBeVisible();

    api.down = false;
    await page.reload();
    await expect(page.getByRole("heading", { name: "Your emails" })).toBeVisible();
  });

  test("an account without a name has no 'Not now'", async ({ page }) => {
    const api = await mockAccount(page, account({ displayName: null, emailPreferences: null }));
    await signIn(page, "/account/");
    await expect(page.getByRole("heading", { name: "What should we call you?" })).toBeVisible();
    await page.getByRole("textbox", { name: "Your name" }).fill("Angela");
    api.down = true;
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(alerts(page)).toContainText("We couldn't save this.");
    await expect(page.getByRole("button", { name: "Not now" })).toHaveCount(0);
  });

  test("someone using the app is asked the next time it opens, unless they chose elsewhere or it is down", async ({ page }) => {
    const api = await mockAccount(page, account());
    await signIn(page, "/account/");
    await expect(theApp(page)).toBeVisible();

    // Email is switched on: this visit is left alone.
    api.stored = account({ emailPreferences: null });
    await page.reload();
    await expect(theApp(page)).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Your name" })).toHaveValue("Angela");
    await expect(theApp(page)).toBeVisible();

    api.down = true;
    await page.reload();
    await expect(theApp(page)).toBeVisible();

    api.down = false;
    await page.reload();
    await expect(page.getByRole("heading", { name: "Your emails" })).toBeVisible();

    api.stored = account({ emailPreferences: BOTH_OFF });
    await page.reload();
    await expect(theApp(page)).toBeVisible();
    expect(api.writes).toEqual([]);
  });
});

test.describe("the Emails card (#1081)", () => {
  const tipsSwitch = (page: Page) => page.getByRole("switch", { name: "Tips and news" });
  const card = (page: Page) => page.locator("[data-slot=card]", { hasText: "Tips and news" });

  test("is not there while email is off", async ({ page }) => {
    await mockAccount(page, account());
    await page.goto("/account/");
    await expect(page.getByRole("textbox", { name: "Your name" })).toHaveValue("Angela");
    await expect(card(page)).toHaveCount(0);
  });

  test("turns both choices on or off", async ({ page }) => {
    const api = await mockAccount(page, account({ emailPreferences: BOTH_ON }));
    await page.goto("/account/");
    await expect(card(page)).toContainText(`Emails go to ${ADDRESS}`);
    await expect(card(page)).toContainText("About your account, security, or changes to the service. Always on.");
    await expect(tipsSwitch(page)).toBeChecked();
    let answer = () => {};
    api.hold = new Promise((resolve) => (answer = resolve));
    await tipsSwitch(page).click();
    await expect(tipsSwitch(page)).toBeDisabled();
    await expect(tipsSwitch(page)).not.toBeChecked();
    answer();
    await expect(tipsSwitch(page)).toBeEnabled();
    await expect(tipsSwitch(page)).not.toBeChecked();
    expect(api.writes).toEqual([
      {
        method: "PATCH",
        body: { emailPreferences: BOTH_OFF, emailChoiceSource: "account_page", emailWordingVersion: EMAIL_WORDING_VERSION },
      },
    ]);
  });

  test("is off for half a yes or no choice yet, and can be turned on", async ({ page }) => {
    const api = await mockAccount(page, account({ emailPreferences: { welcome: true, newsletter: false } }));
    await page.goto("/account/");
    await expect(tipsSwitch(page)).not.toBeChecked();
    api.stored = account({ emailPreferences: null });
    await page.reload();
    await expect(tipsSwitch(page)).not.toBeChecked();
    await page.getByText("Tips and news", { exact: true }).click();
    await expect(tipsSwitch(page)).toBeChecked();
    await expect(tipsSwitch(page)).toBeEnabled();
    expect(api.writes.map(({ body }) => body.emailPreferences)).toEqual([BOTH_ON]);
  });

  test("goes back and says so when the change is not saved", async ({ page }) => {
    const api = await mockAccount(page, account({ emailPreferences: BOTH_ON }));
    await page.goto("/account/");
    await expect(tipsSwitch(page)).toBeChecked();
    api.down = true;
    await tipsSwitch(page).click();
    await expect(alerts(page)).toHaveText("We couldn't save your choice. Your connection may be down. Wait a moment, then try again.");
    await expect(tipsSwitch(page)).toBeChecked();
    api.down = false;
    await tipsSwitch(page).click();
    await expect(tipsSwitch(page)).not.toBeChecked();
    await expect(alerts(page)).toHaveCount(0);
  });
});
