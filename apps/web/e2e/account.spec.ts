/** The account page (#701): the name field, which the first sign-in screen shares. The API is mocked in the browser. */
import { expect, test } from "@playwright/test";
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
