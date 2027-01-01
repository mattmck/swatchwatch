import { expect, test } from "@playwright/test";

// Playwright switches Chromium's back/forward cache off; people's browsers have it on, and this test is about it.
test.use({ launchOptions: { ignoreDefaultArgs: ["--disable-back-forward-cache"] } });

// Both pages loaded by their address: Back from the form is another document, which the browser may restore as it was.
test("after a save on a form opened by its address, the polish page shows what was saved (#1154)", async ({ page }) => {
  let polish: Record<string, unknown> = {
    id: "7",
    shadeId: "7",
    brand: "OPI",
    name: "Big Apple Red",
    color: "Red",
    finishes: ["creme"],
    status: "owned",
    quantity: 1,
    notes: "Three coats",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
  await page.route("**/api/polishes/7", (route) => {
    if (route.request().method() === "PUT") {
      polish = { ...polish, ...route.request().postDataJSON(), expected: undefined, updatedAt: "2026-12-02T00:00:00.000Z" };
    }
    return route.fulfill({ json: polish });
  });
  await page.goto("/polishes/detail/?id=7");
  await expect(page.getByText("Three coats")).toBeVisible();
  await page.goto("/polishes/new/?id=7");
  await expect(page.getByLabel("Notes")).toHaveValue("Three coats");
  await page.getByLabel("Notes").fill("Four coats");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page).toHaveURL(/\/polishes\/detail\/?\?id=7/);
  await expect(page.getByText("Four coats")).toBeVisible();
});
