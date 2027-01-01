/**
 * The screens between signing in and the app that ask for a name and about email (#701, #1081). The
 * API and the sign-in host are mocked in the browser. Playwright project `gate`.
 */
import { expect, test, type Page } from "@playwright/test";
import { EMAIL_WORDING_VERSION } from "swatchwatch-shared";
import { account, ADDRESS, BOTH_OFF, BOTH_ON, mockAccount } from "./mock-account";
import { mockSignInHost, signIn } from "./mock-sign-in";
import { alerts } from "./rapid-add-mock-api";

test.use({ viewport: { width: 375, height: 667 } });

const DUE_KEY = "swatchwatch:email-choice-due";
/** The browser's saved keys that start with `prefix`. */
const kept = (page: Page, prefix: string) =>
  page.evaluate((start) => Object.keys(localStorage).filter((key) => key.startsWith(start)), prefix);
const tips = (page: Page) => page.getByRole("checkbox", { name: "Send me tips and news" });
const theApp = (page: Page) => page.getByRole("heading", { level: 1, name: "Account", exact: true });

test.describe("before the app (#1081)", () => {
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
    const leftAlone = async () => {
      await page.reload();
      await expect.poll(() => kept(page, DUE_KEY)).toHaveLength(1);
      await expect(theApp(page)).toBeVisible();
    };
    await leftAlone();

    // The visit that would ask cannot reach the API: it opens, and the question comes up again later.
    api.down = true;
    await page.reload();
    await expect(theApp(page)).toBeVisible();
    api.down = false;
    await leftAlone();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Your emails" })).toBeVisible();

    api.stored = account({ emailPreferences: BOTH_OFF });
    await page.reload();
    await expect(theApp(page)).toBeVisible();
    expect(api.writes).toEqual([]);
  });

  test("someone named only by the sign-in is not held when saving fails", async ({ page }) => {
    const api = await mockAccount(page, account({ emailPreferences: BOTH_ON }));
    await signIn(page, "/account/", "Angela");
    await expect(theApp(page)).toBeVisible();
    // Their question comes up on a later visit, with no name stored.
    await page.evaluate((key) => {
      const ready = Object.keys(localStorage).find((name) => name.startsWith("swatchwatch:account-ready:"));
      localStorage.setItem(`${key}:${ready?.split(":").slice(2).join(":")}`, "1");
    }, DUE_KEY);
    api.stored = account({ displayName: null, emailPreferences: null });
    await page.reload();
    await expect(page.getByRole("heading", { name: "What should we call you?" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Your name" })).toHaveValue("Angela");
    api.down = true;
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Not now" }).click();
    await expect(theApp(page)).toBeVisible();
    expect(await kept(page, "swatchwatch:account-ready")).toHaveLength(1);
  });

  test("a due question waits for a silent API once, not on every load", async ({ page }) => {
    // The account check gives up after 30 s; here after 3.
    await page.addInitScript(() => {
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      AbortSignal.timeout = (ms) => timeout(Math.min(ms, 3_000));
    });
    const api = await mockAccount(page, account());
    await signIn(page, "/account/");
    await expect(theApp(page)).toBeVisible();
    api.stored = account({ emailPreferences: null });
    await page.reload();
    await expect.poll(() => kept(page, DUE_KEY)).toHaveLength(1);

    api.silent = true;
    await page.reload();
    await expect(page.getByText("Loading SwatchWatch…")).toBeVisible();
    await expect(theApp(page)).toBeVisible();
    const opened = Date.now();
    const unanswered = api.unanswered;
    await page.reload();
    await expect(theApp(page)).toBeVisible();
    expect(Date.now() - opened).toBeLessThan(2_900);
    // The app opens before this visit has asked: answered late, it would note the question a visit early.
    await expect.poll(() => api.unanswered).toBeGreaterThan(unanswered);

    // Back again: noted in the background, asked on the visit after.
    api.silent = false;
    await page.reload();
    await expect.poll(() => kept(page, DUE_KEY)).toHaveLength(1);
    await expect(theApp(page)).toBeVisible();
    api.silent = true;
    await page.reload();
    await expect(page.getByText("Loading SwatchWatch…")).toBeVisible();
    // Reloading instead of waiting opens the app too.
    await page.reload();
    await expect(theApp(page)).toBeVisible({ timeout: 2_900 });
  });

  test("the box cannot change while the save is running, and an unticked one survives a reload", async ({ page }) => {
    const api = await mockAccount(page, null, ADDRESS);
    await signIn(page, "/account/", "Angela");
    await tips(page).click();
    await page.reload();
    await expect(tips(page)).not.toBeChecked();
    await expect(page.getByRole("textbox", { name: "Your name" })).toHaveValue("Angela");
    let answer = () => {};
    api.hold = new Promise((resolve) => (answer = resolve));
    await page.getByRole("button", { name: "Start my account" }).click();
    await expect(tips(page)).toBeDisabled();
    await tips(page).click({ force: true });
    await expect(tips(page)).not.toBeChecked();
    answer();
    await expect(theApp(page)).toBeVisible();
    expect(api.writes.map(({ body }) => body.emailPreferences)).toEqual([BOTH_OFF]);
    expect(await page.evaluate(() => sessionStorage.getItem("swatchwatch:name-draft"))).toBeFalsy();
  });

  test("a choice made on the Account page is not asked for again", async ({ page }) => {
    const api = await mockAccount(page, account());
    await signIn(page, "/account/");
    await expect(theApp(page)).toBeVisible();
    api.stored = account({ emailPreferences: null });
    await page.reload();
    await expect.poll(() => kept(page, DUE_KEY)).toHaveLength(1);
    await page.getByRole("switch", { name: "Tips and news" }).click();
    await expect.poll(() => kept(page, DUE_KEY)).toEqual([]);
  });
});

test.describe("the invited beta (#1177)", () => {
  test("someone who is not invited is told so, with their address, and is never asked for a name", async ({ page }) => {
    const api = await mockAccount(page, null, ADDRESS);
    api.invited = false;
    await signIn(page, "/account/", "Angela");
    await expect(page.getByRole("heading", { name: "SwatchWatch is in an invited beta" })).toBeVisible();
    await expect(page.getByText(`${ADDRESS} is not on the invite list.`)).toBeVisible();
    await expect(page.getByRole("textbox")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

    api.invited = true;
    await page.getByRole("button", { name: "Check again" }).click();
    await expect(page.getByRole("heading", { name: "Set up your account" })).toBeVisible();
    expect(api.writes).toEqual([]);
  });

  test("the invitation page leads to sign-up, then to the start of an account", async ({ page }) => {
    await mockAccount(page, null, ADDRESS);
    await mockSignInHost(page, "Angela");
    const prompts: (string | null)[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname.endsWith("/authorize")) prompts.push(url.searchParams.get("prompt"));
    });
    await page.goto("/join/");
    await expect(page.getByRole("heading", { name: "You're invited to SwatchWatch" })).toBeVisible();
    await page.getByRole("button", { name: "Create my account" }).click();
    await expect(page).toHaveURL(/\/dashboard\/$/);
    await expect(page.getByRole("heading", { name: "Set up your account" })).toBeVisible();
    expect(prompts[0]).toBe("create");
  });
});
