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

const STATUS_ORDER = ["owned", "wishlist", "destash", "archived"];

/** A collection the mock keeps, sorted by status and paged like the API. */
async function mockCollection(page: Page, count: number) {
  const rows = Array.from({ length: count }, (_, index) => polish(index + 1));
  await page.route("**/api/polishes?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const status = query.get("status");
    const matching = rows.filter((row) => (!status || status.split(",").includes(row.status)) && (!query.get("search") || row.name.includes("Shade")));
    if (query.get("sortBy") === "status") matching.sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
    const size = Number(query.get("pageSize"));
    const from = (Number(query.get("page")) - 1) * size;
    return route.fulfill({ json: { polishes: matching.slice(from, from + size), total: matching.length, page: 1, pageSize: size } });
  });
  await page.route(/\/api\/polishes\/\d+$/, (route) => {
    const row = rows.find(({ id }) => route.request().url().endsWith(`/${id}`))!;
    Object.assign(row, route.request().postDataJSON());
    return route.fulfill({ json: row });
  });
}

test("a polish that leaves the list makes room, so the next page skips none (#927)", async ({ page }) => {
  await mockCollection(page, 12);
  await page.goto("/polishes/?status=owned&pageSize=10");
  const cards = page.getByTestId("polish-card");
  await expect(cards).toHaveCount(10);
  await page.getByRole("button", { name: "More actions for OPI Shade 1", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "Archived" }).click();
  await expect(page.getByText("11 polishes", { exact: true }).first()).toBeVisible();
  await expect(cards.filter({ hasText: "Shade 11" })).toHaveCount(1);
  await expect(cards.getByRole("link", { name: "Shade 1", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText("Shade 12");
});

test("a new status moves a polish to its place in a list sorted by status (#927)", async ({ page }) => {
  await mockCollection(page, 12);
  await page.goto("/polishes/?sort=status&dir=asc&pageSize=10");
  const cards = page.getByTestId("polish-card");
  await expect(cards).toHaveCount(10);
  await page.getByRole("button", { name: "More actions for OPI Shade 1", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "Archived" }).click();
  await expect(cards.filter({ hasText: "Shade 11" })).toHaveCount(1);
  await expect(cards.getByRole("link", { name: "Shade 1", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText("Shade 12");
  await expect(cards.nth(1).getByRole("link", { name: "Shade 1", exact: true })).toBeVisible();
});

test("a search starts on its first page after the Polishes link was used on a later one (#928)", async ({ page }) => {
  await mockCollection(page, 45);
  await page.goto("/polishes/?status=owned&page=3&pageSize=10");
  await expect(page.getByTestId("polish-card").first()).toContainText("Shade 21");
  await page.getByRole("navigation", { name: "Main" }).filter({ visible: true }).getByRole("link", { name: "Polishes" }).click();
  await expect(page.getByTestId("polish-card").first()).toContainText("Shade 1");
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page).toHaveURL(/page=2/);
  await page.getByRole("textbox", { name: "Search polishes" }).fill("shade");
  await expect(page).toHaveURL(/q=shade/);
  await expect(page).not.toHaveURL(/page=/);
});

// Each as the page itself writes it: it would put another order right on load, and that is an address too.
for (const from of ["status=wishlist", "", "q=shade&status=owned", "status=owned&page=2"]) {
  test(`the Polishes link leaves "${from || "all polishes"}" for the collection, once`, async ({ page }) => {
    await mockCollection(page, 45);
    await page.goto(`/polishes/?${from}`);
    await expect(page.getByRole("button", { name: "Export" })).toBeVisible();
    let addresses = 0;
    page.on("framenavigated", () => (addresses += 1));
    await page.getByRole("navigation", { name: "Main" }).filter({ visible: true }).getByRole("link", { name: "Polishes" }).click();
    await expect(page).toHaveURL(/\/polishes\/?\?status=owned$/);
    await expect(page.getByRole("link", { name: "Shade 1", exact: true }).filter({ visible: true })).toBeVisible();
    // Long enough for the page to change its mind.
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(/\/polishes\/?\?status=owned$/);
    expect(addresses).toBeLessThanOrEqual(2);
  });
}

test("Back returns to the view before the Polishes link", async ({ page }) => {
  await mockCollection(page, 45);
  await page.goto("/polishes/?status=owned&page=2&pageSize=10");
  await expect(page.getByTestId("polish-card").first()).toContainText("Shade 11");
  await page.getByRole("navigation", { name: "Main" }).filter({ visible: true }).getByRole("link", { name: "Polishes" }).click();
  await expect(page.getByTestId("polish-card").getByRole("link", { name: "Shade 1", exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByTestId("polish-card").first()).toContainText("Shade 11");
});

test("tapping a polish's picture opens the polish, not the picture", async ({ page }) => {
  await mockList(page, () => [{ ...polish(1), swatchImageUrl: "http://localhost:1/swatch.jpg" }]);
  await page.goto("/polishes/?status=owned");
  const card = page.getByTestId("polish-card");
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  await page.touchscreen.tap(box.x + 40, box.y + 36);
  await expect(page).toHaveURL(/\/polishes\/detail\/?\?id=1&/);
  expect(page.context().pages()).toHaveLength(1);
});

test("a search that cannot be loaded keeps its words, and Try again asks again", async ({ page }) => {
  let down = false;
  await page.route("**/api/polishes?*", (route) =>
    down
      ? route.fulfill({ status: 500, json: { error: "Failed to fetch polishes" } })
      : route.fulfill({ json: { polishes: [polish(1)], total: 1, page: 1, pageSize: 25 } })
  );
  await page.goto("/polishes/?status=owned");
  await expect(page.getByTestId("polish-card")).toHaveCount(1);
  down = true;
  const search = page.getByRole("textbox", { name: "Search polishes" });
  await search.fill("shade");
  await expect(page.getByRole("alert").filter({ hasText: "Something went wrong" })).toContainText("Your polishes could not be loaded. Try again.");
  await expect(search).toHaveValue("shade");
  await expect(page.getByTestId("polish-card")).toBeHidden();
  down = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("polish-card")).toBeVisible();
  await expect(search).toHaveValue("shade");
});

test("the undertone filter is the API's: one page is asked for, not the whole catalog", async ({ page }) => {
  const queries: URLSearchParams[] = [];
  await page.route("**/api/polishes?*", (route) => {
    queries.push(new URL(route.request().url()).searchParams);
    return route.fulfill({ json: { polishes: [polish(1)], total: 7000, page: 1, pageSize: 25 } });
  });
  await page.goto("/polishes/?tone=cool");
  await expect(page.getByTestId("polish-card")).toHaveCount(1);
  expect(queries.length).toBeGreaterThan(0);
  for (const query of queries) {
    expect(query.get("tone")).toBe("cool");
    expect(query.get("pageSize")).toBe("25");
    expect(query.get("page")).toBe("1");
  }
});

test("a search typed right before a dialog opens is still there when it closes (#1017)", async ({ page }) => {
  await mockList(page, () => [polish(1)]);
  await page.goto("/polishes/?status=owned");
  const search = page.getByRole("textbox", { name: "Search polishes" });
  for (const [words, close] of [
    ["first", () => page.goBack()],
    ["second", () => page.keyboard.press("Escape")],
  ] as const) {
    await search.fill(words);
    await page.getByRole("button", { name: /^More: / }).click();
    await page.getByRole("menuitem", { name: "Pick for me" }).click();
    const dialog = page.getByRole("dialog", { name: "Pick for me" });
    await expect(dialog).toBeVisible();
    // The page writes the search to its address a moment after the last key, here under the dialog.
    await expect(page).toHaveURL(new RegExp(`q=${words}`));
    await close();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`status=owned&?.*q=${words}|q=${words}.*status=owned`));
    await expect(search).toHaveValue(words);
  }
});

test("adding is worded the same everywhere: Add to collection, Add where there is no room", async ({ page }) => {
  await mockList(page, () => [{ ...polish(1), status: "wishlist", quantity: 0 }]);
  await page.goto("/polishes/?status=wishlist");
  const add = page.getByRole("button", { name: "Add to collection: OPI Shade 1" });
  await expect(add.getByText("Add", { exact: true })).toBeVisible();
  await expect(add.getByText("Add to collection")).toBeHidden();
  await page.setViewportSize({ width: 768, height: 900 });
  await expect(add.getByText("Add to collection")).toBeVisible();
});

test.describe("on a computer", () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test("the menu stays in view on a long list, and no column is cut off, admin columns included", async ({ page }) => {
    await mockList(page, () => Array.from({ length: 25 }, (_, i) => ({ ...polish(i + 1), name: `A Shade With A Fairly Long Name ${i + 1}` })));
    await page.goto("/polishes/?status=owned");
    await expect(page.getByRole("columnheader", { name: "Admin" })).toBeVisible();
    const cut = await page.getByRole("table").evaluate((table) => table.scrollWidth - (table.parentElement?.clientWidth ?? 0));
    expect(cut).toBeLessThanOrEqual(0);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Dashboard" })).toBeInViewport({ ratio: 1 });
  });
});

test("an empty wishlist offers no link to share; with a polish, or a link already made, it does", async ({ page }) => {
  let rows: ReturnType<typeof polish>[] = [];
  let enabled = false;
  await mockList(page, () => rows);
  await page.route("**/api/config/flags", (route) => route.fulfill({ json: { flags: { shareableWishlist: true } } }));
  await page.route("**/api/wishlist-share", (route) =>
    route.fulfill({
      json: { enabled, token: null, path: null, displayName: null, wishlistCount: rows.length, hiddenCount: 0, createdAt: null, rotatedAt: null },
    })
  );
  const share = page.getByRole("button", { name: /your wishlist$/ });

  const answered = page.waitForResponse("**/api/wishlist-share");
  await page.goto("/polishes/?status=wishlist");
  await answered;
  await expect(page.getByText("Nothing on your wishlist yet")).toBeVisible();
  await expect(share).toHaveCount(0);
  // Nor when a filter hides why the list is empty.
  const again = page.waitForResponse("**/api/wishlist-share");
  await page.goto("/polishes/?status=wishlist&q=zzz");
  await again;
  await expect(page.getByText("No matches")).toBeVisible();
  await expect(share).toHaveCount(0);

  await page.goto("/polishes/?status=wishlist");
  enabled = true;
  await page.reload();
  await expect(share).toHaveText(/^Link is on/);

  enabled = false;
  rows = [{ ...polish(1), status: "wishlist", quantity: 0 }];
  await page.reload();
  await expect(share).toHaveText(/^Share/);
});

for (const width of [375, 1280]) {
  test(`a polish without a color says so, and one's own leads to adding one, at ${width} px (#1042)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await mockList(page, () => [
      { ...polish(1), vendorHex: null as never, color: "Teal", ownSubmitted: true } as never,
      { ...polish(2), vendorHex: null as never } as never,
      polish(3),
    ]);
    await page.goto("/polishes/?status=owned");
    await expect(page.getByTestId("no-color")).toHaveText(["No color yet. Add one", "No color yet."]);
    await page.getByRole("link", { name: /^Add one/ }).click();
    await expect(page).toHaveURL(/\/polishes\/new\/?\?id=1&returnTo=[^#]*#swatch$/);
  });
}

test("the Collection column shows no list of a shop's own, and what a user typed as they typed it (#1132)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await mockList(page, () => [
    { ...polish(1), collection: "all-products" },
    { ...polish(2), collection: "danse-macabre" },
    { ...polish(3), collection: "everything", ownSubmitted: true },
    polish(4),
  ]);
  await page.goto("/polishes/?status=owned");
  const headers = page.getByRole("columnheader");
  await expect(page.getByRole("columnheader", { name: "Collection" })).toBeVisible();
  const column = (await headers.allInnerTexts()).findIndex((text) => text.includes("Collection"));
  const cells = page.locator(`tbody tr > :nth-child(${column + 1})`);
  await expect(cells).toHaveText(["—", "danse-macabre", "everything", "—"]);
});
