/** The account page (#701): the name field and the Emails card (#1081). The API is mocked in the browser. */
import { expect, test, type Page } from "@playwright/test";
import { EMAIL_WORDING_VERSION } from "swatchwatch-shared";
import { account, ADDRESS, BOTH_OFF, BOTH_ON, mockAccount } from "./mock-account";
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

for (const where of ["on the page", "before a delete"] as const) {
  test(`the polishes can be exported ${where}, and a failure is said in words (#1041)`, async ({ page }) => {
    const api = await mockRapidAddApi(page);
    let fails = true;
    const formats: (string | null)[] = [];
    await page.route("**/api/polishes/export?*", (route) => {
      formats.push(new URL(route.request().url()).searchParams.get("format"));
      return fails
        ? route.fulfill({ status: 500, json: { error: "Internal server error" } })
        : route.fulfill({ contentType: "text/csv", body: "Brand,Shade Name\nOPI,Big Apple Red\n" });
    });
    await page.goto("/account/");
    await expect(page.getByRole("heading", { level: 1, name: "Account" })).toBeVisible();
    const inDialog = where === "before a delete";
    if (inDialog) {
      await page.getByRole("button", { name: "Delete account" }).click();
      await expect(page.getByTestId("delete-account-dialog")).toContainText("Keep a copy first?");
    }
    const place = inDialog ? page.getByTestId("delete-account-dialog") : page.locator("main");
    await expect(place).toContainText("Photos, single manis and saved looks are not in it.");
    const button = place.getByRole("button", { name: "Spreadsheet (CSV)" });
    // Asked until the dialog has grown to its size.
    await expect.poll(async () => (await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.setViewportSize({ width: 320, height: 568 });
    const inside = await button.evaluate((el) => el.getBoundingClientRect().right <= el.parentElement!.getBoundingClientRect().right);
    expect(inside, "within its card on the smallest phone").toBe(true);
    await button.click();
    await expect(alerts(page)).toHaveText("Your polishes could not be exported. Try again.");
    fails = false;
    const download = page.waitForEvent("download");
    await button.click();
    expect((await download).suggestedFilename()).toMatch(/^swatchwatch.*\.csv$/);
    await expect(place.getByText(/Saved to your downloads as swatchwatch/)).toBeVisible();
    await expect(alerts(page)).toHaveCount(0);
    expect(formats).toEqual(["csv", "csv"]);
    expect(api.sent.filter(({ method }) => method === "DELETE"), "nothing was deleted").toEqual([]);
  });
}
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

  test("is off with no choice yet, and can be turned on", async ({ page }) => {
    const api = await mockAccount(page, account({ emailPreferences: null }));
    await page.goto("/account/");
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

  test("after email was switched off, turning on is not saved and says so, turning off is", async ({ page }) => {
    const emailOff = { emailPreferences: undefined };
    const api = await mockAccount(page, account({ emailPreferences: BOTH_OFF }));
    await page.goto("/account/");
    await expect(tipsSwitch(page)).not.toBeChecked();
    api.answerWith = emailOff;
    await tipsSwitch(page).click();
    await expect(alerts(page)).toHaveText("We couldn't save your choice. Your connection may be down. Wait a moment, then try again.");
    await expect(tipsSwitch(page)).not.toBeChecked();

    api.answerWith = {};
    api.stored = account({ emailPreferences: BOTH_ON });
    await page.reload();
    await expect(tipsSwitch(page)).toBeChecked();
    api.answerWith = emailOff;
    await tipsSwitch(page).click();
    await expect.poll(() => api.writes.length).toBe(2);
    await expect(tipsSwitch(page)).toBeEnabled();
    await expect(tipsSwitch(page)).not.toBeChecked();
    await expect(alerts(page)).toHaveCount(0);
  });

  test("is on while either kind is, and turns both off", async ({ page }) => {
    const api = await mockAccount(page, account({ emailPreferences: { welcome: true, newsletter: false } }));
    await page.goto("/account/");
    await expect(tipsSwitch(page)).toBeChecked();
    await tipsSwitch(page).click();
    await expect.poll(() => api.writes.map(({ body }) => body.emailPreferences)).toEqual([BOTH_OFF]);
    await expect(tipsSwitch(page)).not.toBeChecked();
  });

  test("an answer with another choice than the one made is not saved", async ({ page }) => {
    const api = await mockAccount(page, account({ emailPreferences: BOTH_OFF }));
    await page.goto("/account/");
    await expect(tipsSwitch(page)).not.toBeChecked();
    api.answerWith = { emailPreferences: BOTH_OFF };
    await tipsSwitch(page).click();
    await expect(alerts(page)).toHaveText(/We couldn't save your choice/);
    await expect(tipsSwitch(page)).not.toBeChecked();
  });
});
