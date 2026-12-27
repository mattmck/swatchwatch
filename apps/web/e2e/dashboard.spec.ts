import { expect, test, type Page } from "@playwright/test";
import { allUserFeatures } from "swatchwatch-shared";

/** The dashboard at phone width, with the collection answered here and every feature off (#969). */
async function mockCollection(page: Page, polishes: Record<string, unknown>[]) {
  await page.route("**/api/config/flags", (route) => route.fulfill({ json: { features: allUserFeatures(false) } }));
  await page.route("**/api/polishes?*", (route) =>
    route.fulfill({ json: { polishes, total: polishes.length, page: 1, pageSize: 100 } })
  );
  await page.route("**/api/stats/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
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
  await expect(page.getByText("4.5 star average, 2 rated")).toBeVisible();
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
  await expect(page.getByRole("heading", { name: "Your polishes" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("the page shows as soon as the collection is in, whatever the stats and the user id do (#878)", async ({ page }) => {
  await mockCollection(page, [1, 2, 3, 4, 5].map((id) => polish(id)));
  let answerStats = () => {};
  const statsHeld = new Promise<void>((resolve) => (answerStats = resolve));
  await page.route("**/api/stats/**", async (route) => {
    await statsHeld;
    await route.fulfill({ json: { wishlist: { count: 3, listPrices: { byCurrency: [], unpricedCount: 3, latestSeenAt: null } } } });
  });
  // Never answered.
  await page.route("**/api/auth/validate", () => {});
  await page.route("**/api/account", () => {});

  await page.goto("/dashboard/");
  await expect(page.getByRole("heading", { name: "Your polishes" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Wishlist: Loading. View wishlist" })).toBeVisible();

  answerStats();
  await expect(page.getByRole("link", { name: "Wishlist: 3, Polishes you want next. View wishlist" })).toBeVisible();
});

test("a wishlist that cannot be counted leaves the rest of the page up (#878)", async ({ page }) => {
  await mockCollection(page, [1, 2, 3, 4, 5].map((id) => polish(id)));
  await page.route("**/api/polishes?*status=wishlist*", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  await page.goto("/dashboard/");
  await expect(page.getByRole("link", { name: "Wishlist: Could not be loaded. View wishlist" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your polishes" })).toBeVisible();
});

test("a new user's page waits until it knows the wishlist is empty too (#878)", async ({ page }) => {
  await mockCollection(page, []);
  let answerStats = () => {};
  const statsHeld = new Promise<void>((resolve) => (answerStats = resolve));
  await page.route("**/api/stats/**", async (route) => {
    await statsHeld;
    await route.fulfill({ json: { wishlist: { count: 0, listPrices: { byCurrency: [], unpricedCount: 0, latestSeenAt: null } } } });
  });
  const collection = page.waitForResponse("**/api/polishes?*");
  await page.goto("/dashboard/");
  await collection;
  await expect(page.getByText("Loading your collection…")).toBeVisible();
  answerStats();
  await expect(page.getByRole("heading", { name: "Build your collection" })).toBeVisible();
  await expect(page.getByText("In your collection")).toHaveCount(0);
});

test("the wishlist tile says what the wishlist adds up to, and nothing else", async ({ page }) => {
  await mockCollection(page, [1, 2, 3, 4, 5].map((id) => polish(id)));
  const byCurrency = [{ currency: "USD", total: 547.68, count: 46 }, { currency: "EUR", total: 20, count: 2 }];
  await page.route("**/api/stats/**", (route) =>
    route.fulfill({ json: { wishlist: { count: 50, listPrices: { byCurrency, unpricedCount: 2, latestSeenAt: null } } } })
  );
  await page.goto("/dashboard/");
  await expect(page.getByText("$547.68 + €20.00", { exact: true })).toBeVisible();
});

test("a tile's name for a screen reader has everything it shows, and where it leads (#1017)", async ({ page }) => {
  await mockCollection(page, [polish(1, 5), polish(2, 4), polish(3), polish(4), polish(5)]);
  await page.route("**/api/config/flags", (route) => route.fulfill({ json: { features: allUserFeatures(true) } }));
  await page.route("**/api/stats/**", (route) =>
    route.fulfill({
      json: {
        totals: { byStatus: { owned: 5, wishlist: 2, destash: 0, archived: 0 }, total: 7 },
        untried: { owned: 5, untried: 4, percent: 80 },
        wornVsWaiting: { worn: 1, waiting: 4 },
        spend: { currencies: [], months: [], pricedCount: 0, unpricedCount: 5 },
        mostWorn: [],
        costPerWear: { currencies: [], pricedUnwornCount: 0 },
        wishlist: { count: 2, listPrices: { byCurrency: [{ currency: "USD", total: 21.5, count: 2 }], unpricedCount: 0, latestSeenAt: null } },
      },
    })
  );
  await page.goto("/dashboard/");
  const tiles = page.getByRole("main").locator("a[aria-label]");
  await expect(page.getByRole("link", { name: "Wishlist: 2, $21.50. View wishlist" })).toBeVisible();
  const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const named = await tiles.evaluateAll((links) =>
    links.map((link) => ({ name: link.getAttribute("aria-label") ?? "", shown: (link as HTMLElement).innerText }))
  );
  expect(named.map(({ name }) => name)).toEqual([
    "Polishes: 5, 4.5 star average, 2 rated. View your collection",
    "Wishlist: 2, $21.50. View wishlist",
    "Untried: 80%, 4 of 5 color polishes never tried. View untried polishes",
  ]);
  for (const { name, shown } of named) expect(words(name)).toContain(words(shown));
});

test("a large collection is shown from the stats, without loading every polish", async ({ page }) => {
  const asked: URLSearchParams[] = [];
  await page.route("**/api/polishes?*", (route) => {
    asked.push(new URL(route.request().url()).searchParams);
    return route.fulfill({ json: { polishes: Array.from({ length: 20 }, (_, i) => polish((i % 9) + 1)), total: 700, page: 1, pageSize: 20 } });
  });
  const owned = {
    count: 700,
    brands: 41,
    rating: { average: 4.25, count: 80 },
    finishes: [{ finish: "holographic", count: 300 }, { finish: "creme", count: 200 }],
    families: [{ family: "red", count: 400 }, { family: "blue", count: 300 }],
    colors: [{ hex: "#C2185B", finishes: ["creme"], family: "red" }, { hex: "#1E3A9F", finishes: ["holographic"], family: "blue" }],
  };
  const stats = {
    generatedAt: "2026-12-27T00:00:00.000Z",
    totals: { byStatus: { owned: 700, wishlist: 0, destash: 0, archived: 0 }, total: 700 },
    untried: { owned: 700, untried: 700, percent: 100 },
    wornVsWaiting: { worn: 0, waiting: 700 },
    spend: { currencies: [], months: [], pricedCount: 0, unpricedCount: 700 },
    mostWorn: [],
    costPerWear: { currencies: [], pricedUnwornCount: 0 },
    wishlist: { count: 0, listPrices: { byCurrency: [], unpricedCount: 0, latestSeenAt: null } },
    owned,
  };
  await page.route("**/api/stats/**", (route) => route.fulfill({ json: stats }));
  await page.goto("/dashboard/");
  await expect(page.getByRole("link", { name: "Polishes: 700, 4.3 star average, 80 rated. View your collection" })).toBeVisible();
  await expect(page.getByText("4.3 star average, 80 rated")).toBeVisible();
  await expect(page.getByText("41", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /Red\s*400/ })).toHaveAttribute("href", /status=owned&family=red/);
  expect(asked.map((query) => query.get("pageSize"))).toEqual(["20"]);

  await expect(page.getByRole("img", { name: /^2 polishes by color: 1 red, 1 blue$/ })).toBeVisible();
  // What to do next is on the first screen, and a pick, which needs them all, loads them when asked.
  await expect(page.getByRole("button", { name: "Pick a polish" })).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Pick a polish" }).click();
  await expect.poll(() => asked.length).toBeGreaterThan(1);
});

test("without the stats the newest polishes still show, and the rest says so", async ({ page }) => {
  await page.route("**/api/polishes?*", (route) =>
    route.fulfill({ json: { polishes: Array.from({ length: 20 }, (_, i) => polish((i % 9) + 1)), total: 700, page: 1, pageSize: 20 } })
  );
  await page.route("**/api/stats/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  await page.goto("/dashboard/");
  await expect(page.getByRole("heading", { name: "Recently added" })).toBeVisible();
  await expect(page.getByText("Could not be loaded").first()).toBeVisible();
});

test("a small collection is shown by name, and every size has its next step on the first screen", async ({ page }) => {
  for (const count of [1, 5, 10]) {
    await page.unrouteAll();
    await mockCollection(page, Array.from({ length: count }, (_, i) => ({ ...polish((i % 9) + 1), id: String(i + 1) })));
    await page.goto("/dashboard/");
    await expect(page.getByRole("heading", { name: "Your polishes" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Recently added" })).toHaveCount(0);
    // The checklist, once started, stays until 20.
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    const next = count < 5 ? page.getByRole("link", { name: /Scan a bottle/ }) : page.getByRole("button", { name: "Pick a polish" });
    await expect(next, `${count} polishes`).toBeInViewport({ ratio: 1 });
  }
});

test("a pick that cannot load says so, tries again, and takes the focus", async ({ page }) => {
  let failing = false;
  await page.route("**/api/polishes?*", (route) =>
    failing
      ? route.fulfill({ status: 500, json: { error: "none" } })
      : route.fulfill({ json: { polishes: [1, 2, 3, 4, 5].map((id) => polish(id)), total: 5, page: 1, pageSize: 100 } })
  );
  await page.route("**/api/stats/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  await page.goto("/dashboard/");
  await expect(page.getByRole("button", { name: "Pick a polish" })).toBeVisible();

  failing = true;
  await page.getByRole("button", { name: "Pick a polish" }).click();
  const pick = page.getByRole("group", { name: "Your pick" });
  await expect(pick).toBeFocused();
  await expect(pick.getByRole("alert")).toBeVisible();

  failing = false;
  await pick.getByRole("button", { name: "Try again" }).click();
  await expect(pick).toBeFocused();
  await expect(pick.getByRole("alert")).toHaveCount(0);
  await expect(pick.getByRole("link", { name: /Shade \d/ }).first()).toBeVisible();
});

test("a new user's page shows even when the stats and the wishlist both fail", async ({ page }) => {
  await mockCollection(page, [polish(1), polish(2)]);
  await page.route("**/api/polishes?*status=wishlist*", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  await page.goto("/dashboard/");
  await expect(page.getByRole("heading", { name: "Your polishes" })).toBeVisible();
  // The name comes first for a screen reader, then the color.
  await expect(page.getByRole("link", { name: /^Shade 1\s*OPI\s*, (Pink|Red)$/ })).toBeVisible();
});
