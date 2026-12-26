import { expect, test, type Page } from "@playwright/test";

/** The manual add form. The save is answered here, so nothing is written to the local database. */
async function captureSave(page: Page) {
  const bodies: Record<string, unknown>[] = [];
  // An empty collection, so the duplicate check has nothing to ask about.
  await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [], total: 0, page: 1, pageSize: 100 } }));
  await page.route("**/api/polishes", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ status: 400, json: { error: "Stopped by the test" } });
  });
  return bodies;
}

async function fillRequired(page: Page) {
  await page.getByLabel(/^Brand/).fill("E2E Form");
  await page.getByLabel(/^Name/).fill("No Swatch");
  await page.getByPlaceholder("e.g. Red, Teal, Lavender").fill("Red");
}

test("a polish saved without picking a color is not saved as black", async ({ page }) => {
  const bodies = await captureSave(page);
  await page.goto("/polishes/new/");
  await fillRequired(page);
  await page.getByRole("button", { name: "Save Polish" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Stopped by the test" })).toBeVisible();
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).toMatchObject({ brand: "E2E Form", name: "No Swatch", color: "Red" });
  expect(bodies[0]).not.toHaveProperty("vendorHex");
});

test("a picked color is saved, and a broken color code is refused with the reason", async ({ page }) => {
  const bodies = await captureSave(page);
  await page.goto("/polishes/new/");
  await fillRequired(page);
  await page.getByLabel("Color code").fill("reddish");
  await page.getByRole("button", { name: "Save Polish" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "#C2185B" })).toBeVisible();
  expect(bodies).toHaveLength(0);

  await page.getByRole("button", { name: "Use color #E14F65" }).click();
  await page.getByRole("button", { name: "Save Polish" }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toMatchObject({ vendorHex: "#E14F65" });
});

test("a price the browser rejects opens the folded details that hold it", async ({ page }) => {
  await page.goto("/polishes/new/");
  await fillRequired(page);
  const price = page.getByLabel("Purchase price");
  await expect(price).toBeHidden();
  await page.getByText("More details").click();
  await price.fill("-3");
  await page.getByText("More details").click();
  await expect(price).toBeHidden();
  await page.getByRole("button", { name: "Save Polish" }).click();
  await expect(price).toBeVisible();
});
