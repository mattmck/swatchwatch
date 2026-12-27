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
  await expect(page.getByText("Closest polishes", { exact: true })).toBeVisible();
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
  await expect(page.getByText("Polishes for this harmony", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to the closest polishes" }).click();
  await expect(page.getByText("Closest polishes", { exact: true })).toBeVisible();
});

test("a color can be picked without the wheel", async ({ page }) => {
  await mockShades(page);
  await page.goto("/polishes/search/");
  await page.getByLabel("Color", { exact: true }).fill("#c2185b");
  await expect(names(page).first()).toContainText("Hot Pink");
  await expect(page).toHaveURL(/color=/);
});

test("the Wishlist filter asks for the wishlist nearest the color (#926)", async ({ page }) => {
  const WISHED = shade(3, "Wished Teal", "#108080", "wishlist");
  await page.route("**/api/polishes?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    // Far from the picked pink, so it is not among the nearest catalog shades.
    const polishes = query.get("status") === "wishlist" ? [WISHED] : query.has("nearHex") ? [PINK] : [GREEN];
    return route.fulfill({ json: { polishes, total: polishes.length, page: 1, pageSize: 120 } });
  });
  await page.goto("/polishes/search/?color=c2185b");
  await expect(names(page).first()).toContainText("Hot Pink");
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "Wishlist" }).click();
  await expect(names(page)).toHaveCount(1);
  await expect(names(page)).toContainText("Wished Teal");
});

test("a color guessed from the name is not one the user has (#929)", async ({ page }) => {
  const guess = { ...shade(4, "Mirage", "", "owned"), vendorHex: undefined, nameHex: "#C2185B" };
  await page.route("**/api/polishes?*", (route) => route.fulfill({ json: { polishes: [guess], total: 1, page: 1, pageSize: 120 } }));
  await page.goto("/polishes/search/?color=c2185b");
  await expect(names(page).first()).toContainText("Estimated color");
  await page.getByRole("button", { name: "Expand harmonies panel" }).click();
  await expect(page.getByRole("button", { name: /^Complementary Have 0%/ })).toBeVisible();
});

test("a tone is ranked over the whole catalog, not over the rows of another tone", async ({ page }) => {
  const COOL = shade(5, "Cool Berry", "#7A2CC0", null);
  await page.route("**/api/polishes?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const polishes = query.get("tone") === "cool" ? [COOL] : query.has("nearHex") ? [shade(6, "Warm Red", "#C41E1E", null)] : [];
    return route.fulfill({ json: { polishes, total: polishes.length, page: 1, pageSize: 120 } });
  });
  await page.goto("/polishes/search/?color=c41e1e");
  await expect(names(page).first()).toContainText("Warm Red");
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByRole("combobox", { name: "Undertone" }).click();
  await page.getByRole("option", { name: "Cool" }).click();
  await expect(names(page)).toHaveCount(1);
  await expect(names(page)).toContainText("Cool Berry");
});

test("picking a color shows a result at once, before the collection is in, and leads to the list", async ({ page }) => {
  await page.route("**/api/polishes?*", (route) =>
    // The collection never answers.
    new URL(route.request().url()).searchParams.has("nearHex")
      ? route.fulfill({ json: { polishes: [PINK, GREEN], total: 2, page: 1, pageSize: 120 } })
      : undefined
  );
  await page.goto("/polishes/search/");
  await page.getByLabel("Color", { exact: true }).fill("#c2185b");
  const closest = page.getByRole("button", { name: /^Closest: Hot Pink/ });
  await expect(closest).toBeInViewport({ ratio: 1 });
  await closest.click();
  await expect(names(page).first()).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "My Collection" }).click();
  await expect(page.getByText("Loading your collection…")).toBeVisible();
  await expect(page.getByText("Nothing fits these filters.")).toHaveCount(0);
});

test("someone looking for a name is sent to the search box", async ({ page }) => {
  await mockShades(page);
  await page.goto("/polishes/search/");
  await page.getByRole("link", { name: "search by name" }).click();
  await expect(page.getByRole("textbox", { name: "Search polishes" })).toBeFocused();
});

test("an old Add does not reset the bottles of a polish added in another tab (#1016)", async ({ page }) => {
  await mockShades(page);
  const writes: string[] = [];
  await page.route(/\/api\/polishes\/1(\/dupes)?$/, (route) => {
    const request = route.request();
    if (request.url().endsWith("/dupes")) {
      return route.fulfill({ json: { target: {}, dupes: [], dupeCount: 0, highCount: 0, candidateCount: 0 } });
    }
    if (request.method() !== "GET") writes.push(request.method());
    return route.fulfill({ json: { ...PINK, status: "owned", quantity: 3 } });
  });
  await page.goto("/polishes/search/?color=c2185b");
  await expect(names(page).first()).toContainText("Hot Pink");
  await page.getByRole("button", { name: "Add to collection: OPI Hot Pink" }).click();
  await expect(page.getByText("OPI Hot Pink is already in your collection")).toBeVisible();
  await expect(names(page).first()).toContainText("Owned");
  await expect(page.getByRole("main").getByText("3 bottles")).toBeVisible();
  expect(writes).toEqual([]);
});

test("two quick taps on + are two bottles, and + waits while one is saved (#1016)", async ({ page }) => {
  await mockShades(page);
  let row = { ...GREEN };
  let hold: Promise<void> | null = null;
  await page.route(/\/api\/polishes\/2$/, async (route) => {
    if (route.request().method() === "PUT") {
      await hold;
      row = { ...row, ...route.request().postDataJSON() };
    }
    return route.fulfill({ json: row });
  });
  await page.goto("/polishes/search/?color=18c280");
  const plus = page.getByRole("button", { name: "Increase quantity" });
  // Both before the page can draw again.
  await plus.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(page.getByRole("main").getByText("3 bottles")).toBeVisible();
  await expect.poll(() => row.quantity).toBe(3);

  let save = () => {};
  hold = new Promise((resolve) => (save = resolve));
  await expect(plus).toBeEnabled();
  await plus.click();
  await expect(plus).toBeDisabled();
  save();
  await expect.poll(() => row.quantity).toBe(4);
  await expect(plus).toBeEnabled();
});

test("a wishlist choice is confirmed only once it is saved (#1016)", async ({ page }) => {
  await mockShades(page);
  const dupe = {
    shadeId: "2", brand: "OPI", name: "Deep Green", finishes: ["creme"], displayHex: "#C42060", displayHexSource: "vendor",
    distance: 0.01, colorGrade: "high", grade: "high", finishCompatibility: "same",
  };
  await page.route(/\/api\/polishes\/1(\/dupes)?$/, (route) =>
    route.fulfill({
      json: route.request().url().endsWith("/dupes")
        ? { target: { displayHex: "#C42060", finishes: [] }, dupes: [dupe], dupeCount: 1, highCount: 1, candidateCount: 1 }
        : { ...PINK, status: "owned", quantity: 1 },
    })
  );
  await page.goto("/polishes/search/?color=c2185b");
  await page.getByRole("button", { name: "Add to collection: OPI Hot Pink" }).click();
  await page.getByTestId("add-guard-dialog").getByRole("button", { name: /wishlist/i }).click();
  await expect(page.getByText("OPI Hot Pink is already in your collection")).toBeVisible();
  await expect(page.getByText("Added to wishlist")).toHaveCount(0);
});

test("owned polishes still loading are not called missing", async ({ page }) => {
  await page.route("**/api/polishes?*", (route) =>
    new URL(route.request().url()).searchParams.has("nearHex")
      ? route.fulfill({ json: { polishes: [PINK], total: 1, page: 1, pageSize: 120 } })
      : undefined
  );
  await page.goto("/polishes/search/?color=c2185b&avail=owned");
  await expect(page.getByText("Loading your collection…")).toBeVisible();
  await expect(page.getByText("Nothing fits these filters.")).toHaveCount(0);
});
