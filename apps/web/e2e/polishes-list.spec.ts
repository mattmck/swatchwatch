import { expect, test, type Page } from "@playwright/test";

/** `/polishes` at phone width, with the list answered here. */
const polish = (id: number) => ({
  id: String(id),
  shadeId: String(id),
  brand: "OPI",
  name: `Shade ${id}`,
  color: "Red",
  vendorHex: "#C2185B",
  finishes: ["creme"],
  status: "owned",
  quantity: 1,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
});

async function mockList(page: Page, answer: (query: URLSearchParams) => ReturnType<typeof polish>[]) {
  await page.route("**/api/polishes?*", (route) => {
    const polishes = answer(new URL(route.request().url()).searchParams);
    return route.fulfill({ json: { polishes, total: polishes.length, page: 1, pageSize: 10 } });
  });
}

test.use({ viewport: { width: 375, height: 667 } });

test("the first polish is on the first screen, with the filters folded away", async ({ page }) => {
  await mockList(page, () => [1, 2, 3].map(polish));
  await page.goto("/polishes/?status=owned");
  await expect(page.getByRole("heading", { level: 1, name: "My Collection" })).toBeVisible();
  await expect(page.getByTestId("polish-card").first()).toBeInViewport({ ratio: 1 });

  // Search is the main action here, so it never folds away with the filters.
  await expect(page.getByRole("textbox", { name: "Search polishes" })).toBeInViewport({ ratio: 1 });

  const chips = page.getByRole("group", { name: "Filter by color family" });
  await expect(chips).toBeHidden();
  await page.getByRole("button", { name: "Filters" }).click();
  await chips.getByRole("button", { name: "Red" }).click();
  await expect(page.getByRole("button", { name: "Filters (1)" })).toBeVisible();
  await expect(page).toHaveURL(/family=red/);

  // Clearing the filters keeps the list that was chosen.
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page).not.toHaveURL(/family=/);
  await expect(page).toHaveURL(/status=owned/);
});

test("the Polishes link opens the user's own collection", async ({ page }) => {
  await mockList(page, () => [polish(1)]);
  await page.goto("/polishes/import/");
  await page.getByRole("navigation", { name: "Main" }).filter({ visible: true }).getByRole("link", { name: "Polishes" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "My Collection" })).toBeVisible();
});

test("a search with no match in the collection can go on in the whole catalog", async ({ page }) => {
  await mockList(page, (query) => (query.get("status") ? [] : [polish(7)]));
  await page.goto("/polishes/?status=owned&q=shade");
  await page.getByRole("button", { name: "Search the whole catalog" }).click();
  await expect(page.getByTestId("polish-card")).toHaveCount(1);
  await expect(page.getByRole("textbox", { name: "Search polishes" })).toHaveValue("shade");
});
