import { expect, test, type Page } from "@playwright/test";

/** The dashboard at phone width, with the collection answered here. */
async function mockCollection(page: Page, polishes: Record<string, unknown>[]) {
  await page.route("**/api/polishes?*", (route) =>
    route.fulfill({ json: { polishes, total: polishes.length, page: 1, pageSize: 100 } })
  );
  await page.route("**/api/stats*", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
}

const polish = (id: number, rating?: number) => ({
  id: String(id),
  shadeId: String(id),
  brand: "OPI",
  name: `Shade ${id}`,
  color: "Red",
  vendorHex: "#C2185B",
  finishes: ["creme"],
  status: "owned",
  quantity: 1,
  rating,
  createdAt: `2026-12-0${id}T00:00:00.000Z`,
  updatedAt: `2026-12-0${id}T00:00:00.000Z`,
});

test("the average rating leaves out polishes with no rating", async ({ page }) => {
  await mockCollection(page, [polish(1, 5), polish(2, 4), polish(3), polish(4)]);
  await page.goto("/dashboard/");
  await expect(page.getByText("4.5★ average, 2 rated")).toBeVisible();
});

test("the collection tile and button open the collection, not the whole catalog", async ({ page }) => {
  await mockCollection(page, [polish(1)]);
  await page.goto("/dashboard/");
  await expect(page.getByRole("link", { name: /View your collection/ })).toHaveAttribute("href", /status=owned/);
  await expect(page.getByRole("link", { name: "View my collection" })).toHaveAttribute("href", /status=owned/);
});

test("a server that cannot be reached is explained, not shown as a browser error", async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());
  await page.goto("/dashboard/");
  await expect(page.getByText(/SwatchWatch can't be reached right now/)).toBeVisible();
  await expect(page.getByText("Failed to fetch")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("a long brand and shade name do not widen the page", async ({ page }) => {
  const long = {
    ...polish(1),
    brand: "The Very Independent Lacquer Company of Somewhere",
    name: "I Will Go Insane and I Will Take You With Me",
    finishes: ["holographic"],
  };
  await mockCollection(page, [long]);
  await page.goto("/dashboard/");
  await expect(page.getByRole("heading", { name: "Recently added" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
