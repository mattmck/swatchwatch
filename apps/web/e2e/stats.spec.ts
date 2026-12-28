import { createRequire } from "node:module";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { allUserFeatures, type CollectionStatsResponse, type CurrencySpend, type UserFeatures } from "swatchwatch-shared";

/**
 * The dashboard's collection stats (#1003) at phone and desktop size. What the numbers are, and how
 * they follow a mani, goes through the real API as a user made for this run; the amounts of the charts
 * and the failures are answered here. Needs the host's Postgres, like `manis.spec.ts`.
 */

interface Db {
  connect(): Promise<void>;
  end(): Promise<void>;
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, string>[] }>;
}
const functionsRequire = createRequire(path.join(__dirname, "../../../packages/functions/package.json"));
const { pgConfig, createTestShade, deleteTestShades } = functionsRequire("./tests/helpers/catalog-barcode.cjs") as {
  pgConfig: () => object;
  createTestShade: (db: Db, shade: { brand: string; name: string }) => Promise<number>;
  deleteTestShades: (db: Db, ids: number[]) => Promise<void>;
};
const { Client } = functionsRequire("pg") as { Client: new (config: object) => Db };

const BRAND = "__TEST__The Very Independent Lacquer Company";
const API = process.env.E2E_API_BASE ?? "http://localhost:7071/api";
const MIN_TOUCH = 44;
const STATS_ROUTE = "**/api/stats/collection";

let db: Db;
let userId: string;
const shades: Record<string, number> = {};

/** What the user of this run owns: five polishes to wear, and three things that cannot be untried. */
const OWNED = [
  { name: "Red", category: "color", price: 12, currency: "USD" },
  { name: "Blue", category: "color", price: 20, currency: "EUR" },
  { name: "Green", category: "color" },
  { name: "Plum", category: "color" },
  { name: "Flakes", category: "topper" },
  { name: "Base", category: "base_coat", price: 9, currency: "USD" },
  { name: "Top", category: "top_coat" },
  { name: "Serum", category: "treatment" },
];

async function flags(page: Page, features: Partial<UserFeatures> = {}) {
  await page.route("**/api/config/flags", (route) =>
    route.fulfill({ json: { features: { ...allUserFeatures(true), ...features } } })
  );
}

test.beforeAll(async () => {
  db = new Client(pgConfig());
  await db.connect();
  const handle = `e2e-stats-web-${Date.now()}`;
  const created = await db.query(
    `INSERT INTO app_user (external_id, handle, role, display_name) VALUES ($1, $1, 'user', 'Stats Tester')
     RETURNING user_id::text AS id`,
    [handle]
  );
  userId = created.rows[0].id;
  await db.query(`INSERT INTO user_external_identities (user_id, external_id) VALUES ($1, $2)`, [userId, handle]);
  for (const { name, category } of OWNED) {
    shades[name] = await createTestShade(db, { brand: BRAND, name: `Stats ${name}` });
    await db.query(`UPDATE shade SET product_category = $2 WHERE shade_id = $1`, [shades[name], category]);
  }
});

test.beforeEach(async ({ context, page }) => {
  await db.query(`DELETE FROM manicure WHERE user_id = $1`, [userId]);
  await db.query(`DELETE FROM user_inventory_item WHERE user_id = $1`, [userId]);
  for (const { name, price, currency } of OWNED) {
    await db.query(
      `INSERT INTO user_inventory_item (user_id, shade_id, quantity, status, purchase_price, purchase_currency, purchase_date)
       VALUES ($1, $2, 2, 'owned', $3, $4, CASE WHEN $3::numeric IS NULL THEN NULL ELSE now()::date END)`,
      [userId, shades[name], price ?? null, currency ?? null]
    );
  }
  // The page signs in as the dev user; its requests are sent as the user of this run instead.
  await context.setExtraHTTPHeaders({ Authorization: `Bearer dev:${userId}` });
  await flags(page);
});

test.afterAll(async () => {
  if (userId) await db.query(`DELETE FROM app_user WHERE user_id = $1`, [userId]);
  await deleteTestShades(db, Object.values(shades));
  await db.query(`DELETE FROM brand WHERE name_canonical = $1`, [BRAND]);
  await db.end();
});

const section = (page: Page) => page.getByRole("region", { name: "Collection stats" });
/** One panel, by its title. */
const panel = (page: Page, title: string) =>
  section(page)
    .locator('[data-slot="card"]')
    .filter({ has: page.locator('[data-slot="card-title"]', { hasText: new RegExp(`^${title}$`) }) });
/** The next steps of the card that stands in for the panels with nothing to show. */
const steps = (page: Page) => panel(page, "See more here").getByRole("listitem");
const untriedTile = (page: Page) => page.getByRole("link", { name: /^Untried/ });

async function openDashboard(page: Page) {
  await page.goto("/dashboard/");
  await expect(page.getByRole("heading", { name: "Your polishes" })).toBeVisible();
}

async function expectTouchable(control: Locator) {
  const box = await control.boundingBox();
  expect(Math.min(box?.width ?? 0, box?.height ?? 0), await control.innerText()).toBeGreaterThanOrEqual(MIN_TOUCH);
}

const expectNoSidewaysScroll = async (page: Page, width: number) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

const MONTHS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);
/** Months next to the largest one that a label must not shrink, a tiny one and empty ones. */
const USD_MONTHS = [0, 25, 0, 0, 95, 100, 98, 0, 0.5, 0, 0, 40];

function spendIn(currency: string, totals: number[], byBrand: [string, number][]): CurrencySpend {
  return {
    currency,
    total: totals.reduce((sum, total) => sum + total, 0),
    itemCount: byBrand.length,
    byBrand: byBrand.map(([brand, total]) => ({ brand, total, itemCount: 1, isOther: false, brandCount: 0 })),
    byMonth: totals.map((total, i) => ({ month: MONTHS[i], total, itemCount: total > 0 ? 1 : 0, estimatedDateCount: 0 })),
  };
}

const USD = spendIn("USD", USD_MONTHS, [[BRAND, 200], ["OPI", 100], ["Zoya", 58.5]]);
const EUR = spendIn("EUR", [...Array(11).fill(0), 77], [["Essie", 77]]);

const statsWith = (currencies: CurrencySpend[], over: Partial<CollectionStatsResponse> = {}): CollectionStatsResponse => ({
  generatedAt: "2026-12-27T00:00:00.000Z",
  totals: { byStatus: { owned: 8, wishlist: 0, destash: 0, archived: 0 }, total: 8 },
  untried: { owned: 5, untried: 5, percent: 100 },
  wornVsWaiting: { worn: 0, waiting: 5 },
  spend: { currencies, months: MONTHS, pricedCount: 4, unpricedCount: currencies.length === 0 ? 8 : 4 },
  mostWorn: [],
  costPerWear: { currencies: [], pricedUnwornCount: 0 },
  wishlist: { count: 0, listPrices: { byCurrency: [], unpricedCount: 0, latestSeenAt: null } },
  ...over,
});
const answerStats = (page: Page, stats: CollectionStatsResponse) =>
  page.route(STATS_ROUTE, (route) => route.fulfill({ json: stats }));

for (const [size, use] of Object.entries({
  "375 px": { viewport: { width: 375, height: 812 } },
  desktop: { viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false },
})) {
  test.describe(size, () => {
    test.use(use);
    const isPhone = use.viewport.width === 375;

    test("the tile, the panel and the list behind the link say the same number", async ({ page }) => {
      await openDashboard(page);
      await expect(page.getByRole("link", { name: "Polishes 8 In your collection View your collection" })).toBeVisible();
      await expect(untriedTile(page)).toHaveAccessibleName(/5 of 5 color polishes never tried/);
      await expect(panel(page, "Worn vs waiting").getByText("5 of 5 color polishes never tried")).toBeVisible();

      const listed = page.waitForResponse((response) => /\/api\/polishes\?.*untried=true/.test(response.url()));
      await untriedTile(page).click();
      const { polishes, total } = await (await listed).json();
      expect(total).toBe(5);
      const names = polishes.map((polish: { name: string }) => polish.name).sort();
      expect(names).toEqual(["Stats Blue", "Stats Flakes", "Stats Green", "Stats Plum", "Stats Red"]);
    });

    test("an admin who marks a row as an accessory sees its Untried badge go", async ({ page }) => {
      await page.route("**/api/shades-admin/*/product-category", (route) =>
        route.fulfill({ json: { shadeId: String(shades.Red), productCategory: "accessory", productCategorySource: "admin" } })
      );
      await page.goto(`/polishes/?status=owned&q=Stats+Red`);
      const badge = page.getByText("Untried", { exact: true }).locator("visible=true").and(page.locator('[data-slot="badge"]'));
      await expect(badge).toHaveCount(1);
      await page.getByTitle("Mark as accessory (not a polish)").locator("visible=true").click();
      await page.getByRole("dialog").getByRole("button", { name: "Mark as accessory" }).click();
      await expect(page.getByText("Marked as an accessory.")).toBeVisible();
      await expect(badge).toHaveCount(0);
    });

    test("a mani logged and undone here changes the numbers, with one request each and no reload", async ({ page }) => {
      await openDashboard(page);
      await expect(steps(page)).toHaveText([/^Log a mani/]);
      let requests = 0;
      page.on("request", (request) => (requests += Number(request.url().endsWith("/api/stats/collection"))));
      // Gone after a reload.
      await page.evaluate(() => ((window as { sameVisit?: boolean }).sameVisit = true));

      await page.getByRole("button", { name: "Pick a polish" }).click();
      await page.getByRole("button", { name: /^Log today's mani with/ }).click();
      await expect(untriedTile(page)).toHaveAccessibleName(/80% 4 of 5 color polishes never tried/);
      await expect(panel(page, "Worn vs waiting").getByRole("img", { name: /^1 of 5 color polishes worn/ })).toBeVisible();
      await expect(panel(page, "Most worn").getByRole("listitem")).toHaveText(/1 wear$/);
      expect(requests).toBe(1);

      await page.getByRole("button", { name: "Undo" }).click();
      await expect(panel(page, "Most worn")).toHaveCount(0);
      await expect(steps(page)).toHaveText([/^Log a mani/]);
      // Two different numbers now, so the card says why (#1017).
      await expect(panel(page, "Worn vs waiting")).toContainText("Waiting (never worn)5");
      await expect(panel(page, "Worn vs waiting")).toContainText("4 of 5 color polishes never tried");
      await expect(panel(page, "Worn vs waiting")).toContainText("undoing a mani leaves its polishes tried");
      await expect(panel(page, "Worn vs waiting").getByRole("img", { name: /^0 of 5 color polishes worn/ })).toBeVisible();
      expect(requests).toBe(2);
      expect(await page.evaluate(() => (window as { sameVisit?: boolean }).sameVisit)).toBe(true);
    });

    test("a refresh that fails keeps the numbers and says so", async ({ page }) => {
      await openDashboard(page);
      await expect(untriedTile(page)).toHaveAccessibleName(/5 of 5/);
      await page.route(STATS_ROUTE, (route) => route.fulfill({ status: 500, json: { error: "none" } }));
      await page.getByRole("button", { name: "Pick a polish" }).click();
      await page.getByRole("button", { name: /^Log today's mani with/ }).click();
      await expect(section(page).getByRole("alert")).toContainText("may be out of date");
      await expect(untriedTile(page)).toHaveAccessibleName(/5 of 5/);

      await page.unroute(STATS_ROUTE);
      await section(page).getByRole("button", { name: "Try again" }).click();
      await expect(untriedTile(page)).toHaveAccessibleName(/4 of 5/);
      await expect(section(page).getByRole("alert")).toHaveCount(0);
    });

    test("one currency: bars in proportion, names under them, every amount readable", async ({ page }) => {
      await answerStats(page, statsWith([USD]));
      await openDashboard(page);
      await expect(section(page).getByRole("group", { name: "Currency" })).toHaveCount(0);

      const months = page.getByRole("list", { name: "Spend by month, USD" }).getByRole("listitem");
      await expect(months).toHaveCount(12);
      await expect(months.nth(5)).toContainText("June 2026: $100.00, 1 polish");
      await expect(months.nth(0)).toContainText("January 2026: $0.00, 0 polishes");
      const columns = await months.evaluateAll((items) =>
        items.map((item) => {
          const middle = (box: DOMRect) => box.left + box.width / 2;
          const bar = item.querySelector('[data-testid="bar"]')!.getBoundingClientRect();
          const name = item.querySelector('[data-testid="month-name"]')!;
          const text = document.createRange();
          text.selectNodeContents(name);
          return {
            height: bar.height,
            offset: Math.abs(middle(bar) - middle(text.getBoundingClientRect())),
            below: name.getBoundingClientRect().top >= bar.bottom,
            named: getComputedStyle(name).visibility === "visible",
          };
        })
      );
      const tallest = columns[5].height;
      expect(tallest).toBeGreaterThan(100);
      columns.forEach((column, i) => {
        // Half a percent is under two pixels; it is drawn as two, so that it can be seen.
        const expected = USD_MONTHS[i] === 0.5 ? 2 : (tallest * USD_MONTHS[i]) / 100;
        expect(Math.abs(column.height - expected), MONTHS[i]).toBeLessThan(0.6);
        expect(column.offset, MONTHS[i]).toBeLessThan(1);
        expect(column.below, MONTHS[i]).toBe(true);
      });
      expect(columns.filter((column) => column.named)).toHaveLength(isPhone ? 6 : 12);
      expect(columns[11].named).toBe(true);

      const brands = page.getByRole("list", { name: "Spend by brand, USD" }).getByRole("listitem");
      await expect(brands).toHaveText([`${BRAND} 1 polish$200.00`, "OPI 1 polish$100.00", "Zoya 1 polish$58.50"]);
      // The whole name is drawn, not cut off with dots.
      expect(await brands.locator("span").evaluateAll((spans) => spans.every((s) => s.scrollWidth <= s.clientWidth + 1 || getComputedStyle(s).overflow === "visible"))).toBe(true);
      await expect(panel(page, "Spend by brand")).toContainText("at the price you saved for it, however many bottles you have");
      await expect(panel(page, "Spend by brand")).toContainText("4 polishes have no price and aren't counted.");
      await expectNoSidewaysScroll(page, use.viewport.width);
      if (isPhone) await expectTouchable(panel(page, "Spend by month").getByText("View as table"));
    });

    test("a printed amount never lies on a bar", async ({ page }) => {
      const shapes: Record<string, { totals: number[]; printed: string[] }> = {
        "a taller month right before the latest": { totals: [0, 0, 100, 0, 0, 0, 0, 0, 0, 0, 80, 10], printed: ["$100.00"] },
        "a taller month two before the latest": { totals: [0, 0, 100, 0, 0, 0, 0, 0, 0, 80, 0, 10], printed: ["$100.00"] },
        "a smaller month right before the latest": { totals: [0, 0, 100, 0, 0, 0, 0, 0, 0, 0, 10, 80], printed: ["$100.00", "$80.00"] },
        "large amounts": { totals: [9000, 0, 0, 0, 0, 0, 0, 0, 5000, 4000, 4000, 8000], printed: ["$9,000.00", "$8,000.00"] },
      };
      for (const [shape, { totals, printed }] of Object.entries(shapes)) {
        await answerStats(page, statsWith([spendIn("USD", totals, [["OPI", 1]])]));
        await openDashboard(page);
        const chart = page.getByRole("list", { name: "Spend by month, USD" });
        await expect(chart.getByTestId("amount"), shape).toHaveText(printed);
        const overlaps = await chart.evaluate((list) => {
          const boxes = (id: string) =>
            [...list.querySelectorAll(`[data-testid="${id}"]`)].map((element) => element.getBoundingClientRect());
          const [amounts, bars] = [boxes("amount"), boxes("bar")];
          const touch = (a: DOMRect, b: DOMRect) =>
            b.height > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
          return amounts.flatMap((amount, i) =>
            [...bars, ...amounts.slice(i + 1)].filter((other) => touch(amount, other)).map(() => i)
          );
        });
        expect(overlaps, shape).toEqual([]);
      }
    });

    test("two currencies are shown one at a time, never added together", async ({ page }) => {
      await answerStats(page, statsWith([USD, EUR]));
      await openDashboard(page);
      const picker = section(page).getByRole("group", { name: "Currency" });
      await expect(picker.getByRole("button")).toHaveText(["USD", "EUR"]);
      await expect(panel(page, "Spend by brand")).toContainText("$358.50 for 3 polishes");
      await expect(section(page)).not.toContainText("€");
      if (isPhone) for (const button of await picker.getByRole("button").all()) await expectTouchable(button);

      await picker.getByRole("button", { name: "EUR" }).click();
      await expect(picker.getByRole("button", { name: "EUR" })).toHaveAttribute("aria-pressed", "true");
      await expect(panel(page, "Spend by brand")).toContainText("€77.00 for 1 polish");
      await expect(page.getByRole("list", { name: "Spend by month, EUR" }).getByRole("listitem").last()).toContainText("€77.00");
      await expect(section(page)).not.toContainText("$");
      // 358.50 + 77.00
      await expect(page.getByText("435.50")).toHaveCount(0);
      await expectNoSidewaysScroll(page, use.viewport.width);
    });

    test("stats that did not load say so, and Try again brings them", async ({ page }) => {
      await page.route(STATS_ROUTE, (route) => route.fulfill({ status: 500, json: { error: "none" } }));
      await openDashboard(page);
      await expect(section(page).getByRole("alert")).toContainText("Your collection stats didn't load.");
      await expect(untriedTile(page)).toHaveAccessibleName("Untried Could not be loaded View untried polishes");
      await expect(section(page).locator('[data-slot="card"]')).toHaveCount(0);
      const retry = section(page).getByRole("button", { name: "Try again" });
      if (isPhone) await expectTouchable(retry);

      await page.unroute(STATS_ROUTE);
      await retry.click();
      await expect(untriedTile(page)).toHaveAccessibleName(/5 of 5/);
      await expect(panel(page, "Spend by brand")).toContainText("$21.00 for 2 polishes");
    });

    test("a new user sees one card with the next steps, not five empty panels (#1017)", async ({ page }) => {
      await answerStats(page, statsWith([]));
      await openDashboard(page);
      await expect(section(page).locator('[data-slot="card-title"]')).toHaveText(["Worn vs waiting", "See more here"]);
      await expect(steps(page)).toHaveText([/^Add what you paid/, /^Log a mani/]);
      const link = section(page).getByRole("link", { name: "Open your collection" });
      await expect(link).toHaveCount(1);
      await expect(link).toHaveAttribute("href", /\/polishes\/?\?status=owned$/);
      if (isPhone) for (const control of await steps(page).getByRole("link").all()) await expectTouchable(control);
      await expectNoSidewaysScroll(page, use.viewport.width);
    });

    test("the stats ask only for what the edit form takes, and say which month counts (#1017)", async ({ page }) => {
      // As the audit had it: prices typed in Edit, on polishes added long ago, and no purchase date.
      await db.query(
        `UPDATE user_inventory_item SET purchase_date = NULL, created_at = now() - interval '3 years' WHERE user_id = $1`,
        [userId]
      );
      await openDashboard(page);
      const month = panel(page, "Spend by month");
      await expect(month).toContainText("Nothing with a price was bought or added in the last 12 months.");
      await expect(month.getByRole("link")).toHaveCount(0);
      await expect(section(page)).not.toContainText(/purchase date|when you bought/i);

      await answerStats(
        page,
        statsWith([{ ...USD, byMonth: USD.byMonth.map((m) => ({ ...m, estimatedDateCount: m.itemCount })) }])
      );
      await page.reload();
      await expect(month).toContainText("Each polish counts in the month you added it to SwatchWatch, whenever you bought it.");
      await answerStats(
        page,
        statsWith([{ ...USD, byMonth: USD.byMonth.map((m, i) => ({ ...m, estimatedDateCount: i === 1 ? 1 : 0 })) }])
      );
      await page.reload();
      await expect(month).toContainText("1 polish counts in the month you added it to SwatchWatch");
    });

    test("numbers follow a price edit and a change of currency, with no reload (#1017)", async ({ page }) => {
      test.skip(!isPhone, "the same on every screen; one run is enough");
      await openDashboard(page);
      const brand = panel(page, "Spend by brand");
      await expect(brand).toContainText("$21.00 for 2 polishes");
      await page.evaluate(() => ((window as { sameVisit?: boolean }).sameVisit = true));
      await section(page).getByRole("button", { name: "EUR" }).click();
      await expect(brand).toContainText("€20.00 for 1 polish");

      await page.getByRole("link", { name: "View my collection" }).click();
      await page.getByRole("link", { name: "Stats Green" }).locator("visible=true").first().click();
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      await page.getByLabel("Purchase price").fill("4.50");
      await page.getByLabel("Currency").fill("USD");
      await page.getByRole("button", { name: "Save Changes" }).click();
      await expect(page.getByRole("heading", { name: "Stats Green" })).toBeVisible();
      await page.getByRole("link", { name: "Dashboard" }).first().click();
      await expect(brand).toContainText("$25.50 for 3 polishes");
      await section(page).getByRole("button", { name: "EUR" }).click();
      await expect(brand).toContainText("€20.00 for 1 polish");
      expect(await page.evaluate(() => (window as { sameVisit?: boolean }).sameVisit)).toBe(true);
    });

    test("a pick that was archived in another tab is not logged, and the page catches up (#1017)", async ({ page }) => {
      test.skip(!isPhone, "the same on every screen; one run is enough");
      await openDashboard(page);
      await expect(page.getByRole("link", { name: /^Polishes 8/ })).toBeVisible();
      await page.getByRole("button", { name: "Pick a polish" }).click();
      const log = page.getByRole("button", { name: /^Log today's mani with/ });
      const label = (await log.getAttribute("aria-label"))!;
      const picked = label.split(" ").at(-1)!;
      const headers = { Authorization: `Bearer dev:${userId}` };
      const put = await page.request.put(`${API}/polishes/${shades[picked]}`, { headers, data: { status: "archived" } });
      expect(put.status()).toBe(200);

      await log.click();
      await expect(page.getByText(new RegExp(`Stats ${picked} is archived, so it can't be logged as worn\\. Nothing was logged`))).toBeVisible();
      await expect(log).not.toHaveAccessibleName(label);
      await expect(page.getByRole("link", { name: /^Polishes 7/ })).toBeVisible();
      await expect(untriedTile(page)).toHaveAccessibleName(/of 4 color polishes/);
      const { total } = await (await page.request.get(`${API}/manicures`, { headers })).json();
      expect(total).toBe(0);
    });

    test("each part of the dashboard is asked for once (#1017)", async ({ page }) => {
      test.skip(!isPhone, "the same on every screen; one run is enough");
      const asked: string[] = [];
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.pathname.startsWith("/api/") && request.method() === "GET") asked.push(url.pathname + url.search);
      });
      await openDashboard(page);
      await expect(untriedTile(page)).toHaveAccessibleName(/5 of 5/);
      await page.waitForLoadState("networkidle");
      expect(asked.filter((url) => url === "/api/stats/collection")).toHaveLength(1);
      expect(asked.filter((url) => url.startsWith("/api/polishes?"))).toHaveLength(1);
      // The dev server mounts everything twice (React Strict Mode); the export that ships does not.
      if (!process.env.NEXT_DEV) expect([...new Set(asked)]).toEqual(asked);
    });

    test("no manis yet: the link opens the form with a polish that fits", async ({ page }) => {
      await openDashboard(page);
      const link = steps(page).getByRole("link", { name: "Log a mani with Stats Red" });
      await expect(link).toHaveAttribute("href", new RegExp(`log=${shades.Red}$`));
      if (isPhone) await expectTouchable(link);
      await link.click();
      const form = page.getByRole("dialog", { name: /Log a mani/ });
      await expect(form).toBeVisible();
      await expect(form).toContainText("Stats Red");
    });

    test("with the mani log off, only what does not depend on manis is there", async ({ page }) => {
      await flags(page, { maniLog: false });
      await openDashboard(page);
      await expect(panel(page, "Spend by brand")).toContainText("$21.00");
      await expect(section(page).locator('[data-slot="card"]')).toHaveCount(2);
      await expect(untriedTile(page)).toHaveCount(0);
      await expect(page.getByRole("main").getByText(/\b(mani|wear|worn|untried|tried)\b/i)).toHaveCount(0);
      await expect(page.getByRole("main").locator('a[href*="/manis"], a[href*="untried"]')).toHaveCount(0);
      // Side by side on a wide screen, so neither leaves a gap.
      const boxes = await Promise.all(["Spend by brand", "Spend by month"].map((title) => panel(page, title).boundingBox()));
      if (!isPhone) expect(boxes[0]!.y).toBe(boxes[1]!.y);
    });

    test("Show all in Most worn hands the focus to the fourth row, also one without a page of its own (#1042)", async ({ page }) => {
      const mostWorn = ["Red", "Blue", "Green", "No Page", "Plum"].map((name, i) => ({
        inventoryItemId: String(i + 1), shadeId: name === "No Page" ? null : String(shades[name]), brand: BRAND, name,
        vendorHex: "#C4113C", detectedHex: null, nameHex: null, status: "owned" as const, wearCount: 9 - i, lastWornAt: "2026-12-20",
      }));
      await answerStats(page, statsWith([], { mostWorn }));
      await openDashboard(page);
      const rows = panel(page, "Most worn").getByRole("listitem");
      await expect(rows).toHaveCount(3);
      await panel(page, "Most worn").getByRole("button", { name: /^Show all/ }).press("Enter");
      await expect(rows).toHaveCount(5);
      await expect(rows.nth(3)).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(rows.nth(4).getByRole("link")).toBeFocused();
    });

    test("with the stats off, nothing of them is there", async ({ page }) => {
      await flags(page, { stats: false });
      await openDashboard(page);
      await expect(page.getByRole("link", { name: /^Wishlist 0/ })).toBeVisible();
      await expect(section(page)).toHaveCount(0);
      await expect(untriedTile(page)).toHaveCount(0);
      await expect(page.getByRole("main").getByText(/Spend by|Cost per wear|Most worn/)).toHaveCount(0);
    });
  });
}
