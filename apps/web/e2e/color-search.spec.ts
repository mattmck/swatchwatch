import { expect, test, type Page } from "@playwright/test";

/** Color Search at phone width: a pink and a green, so the ranking shows which color the list follows. */
const shade = (id: number, name: string, vendorHex: string, status: string | null) => ({
  id: String(id),
  shadeId: String(id),
  brand: "OPI",
  name,
  color: name,
  vendorHex,
  finishes: ["creme"],
  productCategory: "color",
  status,
  quantity: status ? 1 : null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
});
const PINK = shade(1, "Hot Pink", "#C42060", null);
const GREEN = shade(2, "Deep Green", "#18C280", "owned");

async function mockShades(page: Page) {
  await page.route("**/api/polishes?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const polishes = query.has("nearHex") ? [PINK, GREEN] : [GREEN];
    return route.fulfill({ json: { polishes, total: polishes.length, page: 1, pageSize: 120 } });
  });
}

const names = (page: Page) => page.getByRole("main").getByRole("link").filter({ hasText: "OPI" });

test("a picked color lists its closest polishes, near the wheel and not under a harmony", async ({ page }) => {
  await mockShades(page);
  await page.goto("/polishes/search/?color=c2185b");
  await expect(page.getByRole("heading", { name: "Closest polishes" })).toBeVisible();
  await expect(names(page).first()).toContainText("Hot Pink");
  // Both are far apart in color; only a harmony ranking would call the green a match.
  await expect(names(page).nth(1)).not.toContainText(/9\d%/);
  await expect(page.getByRole("button", { name: "Expand harmonies panel" })).toBeVisible();
});

test("a recommended palette is used from the keyboard, and the closest list is one tap back", async ({ page }) => {
  await mockShades(page);
  await page.goto("/polishes/search/?color=c2185b");
  await page.getByRole("button", { name: "Expand harmonies panel" }).click();
  const palette = page.getByRole("button", { name: /^Complementary Have/ });
  await palette.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Polishes for this harmony" })).toBeVisible();
  await page.getByRole("button", { name: "Back to the closest polishes" }).click();
  await expect(page.getByRole("heading", { name: "Closest polishes" })).toBeVisible();
});

test("a color can be picked without the wheel", async ({ page }) => {
  await mockShades(page);
  await page.goto("/polishes/search/");
  await page.getByLabel("Color", { exact: true }).fill("#c2185b");
  await expect(names(page).first()).toContainText("Hot Pink");
  await expect(page).toHaveURL(/color=/);
});
