import { expect, test, type Page } from "@playwright/test";

/**
 * The offer on the page of a private polish the catalog has now (#1008). The API is answered here;
 * packages/functions/tests/private-matches.e2e.test.cjs runs the real one.
 */
const own = {
  id: "90", shadeId: "90", inventoryItemId: "7", brand: "OPI", name: "big apple red", color: "Red", vendorHex: "#E14F65", finishes: ["matte"],
  status: "owned", quantity: 2, ownSubmitted: true, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
};
const catalog = { ...own, id: "12", shadeId: "12", name: "Big Apple Red", vendorHex: "#C4113C", finishes: ["creme"], collection: "Iconic Shades", ownSubmitted: false };
const offer = { shadeId: "12", brand: "OPI", name: "Big Apple Red", finishes: ["creme"], collection: "Iconic Shades", colorName: "Red", displayHex: "#C4113C" };

async function openOwnPolish(page: Page, answer: (body: { answer: string }) => { status: number; json: unknown }) {
  const answers: unknown[] = [];
  let declined = false;
  await page.route(/\/api\/polishes\/(90|12)$/, (route) => route.fulfill({ json: route.request().url().endsWith("90") ? own : catalog }));
  await page.route("**/api/polishes/*/catalog-match", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { offer: declined ? null : offer } });
    const body = route.request().postDataJSON();
    answers.push(body);
    const response = answer(body);
    declined = response.status === 200 && body.answer === "decline";
    await route.fulfill(response);
  });
  await page.goto("/polishes/detail/?id=90");
  await expect(page.getByRole("heading", { name: "This polish is in the catalog now. Use it?" })).toBeVisible();
  return answers;
}

for (const [device, viewport] of [["375 px", { width: 375, height: 812 }], ["desktop", { width: 1280, height: 900 }]] as const) {
  test.describe(`catalog offer, ${device}`, () => {
    test.use(viewport.width > 375 ? { viewport, isMobile: false, hasTouch: false } : { viewport });

    test("accepting says what changes and opens the catalog's polish", async ({ page }) => {
      const answers = await openOwnPolish(page, () => ({ status: 200, json: { answer: "accept", shadeId: "12" } }));
      const banner = page.getByTestId("catalog-match");
      await expect(banner).toContainText("notes, tags, price, photo and manis stay as they are");
      await expect(banner).toContainText("Yours: OPI big apple red, pink");
      await expect(banner).toContainText("Catalog: OPI Big Apple Red, red");
      await expect(banner.getByRole("listitem")).toHaveText([
        "The name changes from big apple red to Big Apple Red.",
        "The finish changes from Matte to Creme.",
        "The collection becomes Iconic Shades.",
      ]);
      await banner.getByRole("button", { name: "Use the catalog’s polish" }).click();
      await expect(page).toHaveURL(/id=12/);
      await expect(page.getByRole("heading", { level: 1, name: "Big Apple Red" })).toBeVisible();
      await expect(banner).toHaveCount(0);
      expect(answers).toEqual([{ answer: "accept", catalogShadeId: "12" }]);
    });

    test("No thanks is not asked again", async ({ page }) => {
      const answers = await openOwnPolish(page, () => ({ status: 200, json: { answer: "decline", shadeId: "90" } }));
      await page.getByRole("button", { name: "No thanks" }).click();
      await expect(page.getByTestId("catalog-match")).toHaveCount(0);
      expect(answers).toEqual([{ answer: "decline", catalogShadeId: "12" }]);
      const asked = page.waitForResponse("**/api/polishes/90/catalog-match");
      await page.reload();
      await asked;
      await expect(page.getByRole("heading", { level: 1, name: "big apple red" })).toBeVisible();
      await expect(page.getByTestId("catalog-match")).toHaveCount(0);
    });
  });
}

test("a refusal is read out and the polish stays", async ({ page }) => {
  await openOwnPolish(page, () => ({
    status: 409,
    json: { error: "You already have the catalog’s polish on your list. Remove one of the two first.", code: "already_have_catalog_polish" },
  }));
  await page.getByRole("button", { name: "Use the catalog’s polish" }).click();
  await expect(page.getByTestId("catalog-match").getByRole("alert")).toContainText("Remove one of the two first");
  await expect(page.getByRole("button", { name: "Use the catalog’s polish" })).toBeEnabled();
  await expect(page).toHaveURL(/id=90/);
});

test("a catalog polish asks nothing", async ({ page }) => {
  let asked = false;
  await page.route("**/api/polishes/*/catalog-match", (route) => {
    asked = true;
    return route.fulfill({ json: { offer } });
  });
  await page.route("**/api/polishes/12", (route) => route.fulfill({ json: catalog }));
  await page.goto("/polishes/detail/?id=12");
  await expect(page.getByRole("heading", { level: 1, name: "Big Apple Red" })).toBeVisible();
  await expect(page.getByTestId("catalog-match")).toHaveCount(0);
  expect(asked).toBe(false);
});

test("an accept that finishes after the user has left does not take them back", async ({ page }) => {
  let finish = () => {};
  const held = new Promise<void>((resolve) => (finish = resolve));
  await openOwnPolish(page, () => ({ status: 200, json: { answer: "accept", shadeId: "12" } }));
  await page.route("**/api/polishes/90/catalog-match", async (route) => {
    if (route.request().method() === "POST") await held;
    await route.fulfill({ json: { answer: "accept", shadeId: "12" } });
  });
  await page.getByRole("button", { name: "Use the catalog’s polish" }).click();
  await page.getByRole("link", { name: "Dashboard" }).first().click();
  await expect(page).toHaveURL(/\/dashboard/);
  finish();
  await expect(page.getByText("Your polish is the catalog’s now")).toBeVisible();
  await expect(page).toHaveURL(/\/dashboard/);
});
