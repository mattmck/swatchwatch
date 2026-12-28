import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1280, height: 1000 }, isMobile: false, hasTouch: false });

let nextId = 1;
const source = (name: string, displayName: string, o: Record<string, unknown> = {}) => ({
  dataSourceId: nextId++, name, displayName, brandName: null, baseUrl: `https://${name.toLowerCase()}.example`,
  kind: "brand", connector: "Shopify", fetchable: true, needsStoreOk: true, enabled: true,
  permission: { status: "granted" }, permissionStored: true, onWithoutOk: false, imagesPermitted: true,
  currency: "USD", termsScrapingClause: null, termsCheckedAt: null, lastJob: null, liveListings: 10, shades: 648, ...o,
});
const SOURCES = [
  source("BeyondPolishShopify", "Beyond Polish", { kind: "retailer" }),
  source("CndShopify", "Cnd", { brandName: "CND" }),
  source("HoloTacoShopify", "Holo Taco", { brandName: "Holo Taco" }),
  source("MakeupAPI", "Makeup API", { connector: "MakeupAPI", needsStoreOk: false }),
  source("OrlyShopify", "Orly", { brandName: "Orly" }),
  source("PotionPolishBigCartel", "Potion Polish", { brandName: "Potion Polish", connector: "BigCartel" }),
  source("PotionPolishShopify", "Potion Polish", { brandName: "Potion Polish" }),
];

async function openAdmin(page: Page, tab: string) {
  await page.addInitScript(() => {
    window.confirm = () => false;
  });
  await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  await page.route("**/api/sources-admin", (route) => route.fulfill({ json: { sources: SOURCES } }));
  await page.route("**/api/brands-admin", (route) => route.fulfill({ json: { brands: [] } }));
  await page.route("**/api/ingestion/sources", (route) =>
    route.fulfill({
      json: {
        sources: SOURCES.map(({ dataSourceId, name, baseUrl, connector }) => ({
          dataSourceId, name, baseUrl, protocol: connector, queueable: true,
        })),
      },
    })
  );
  await page.route("**/api/ingestion/jobs?**", (route) =>
    route.fulfill({
      json: {
        jobs: [{ jobId: "353", source: "HoloTacoShopify", jobType: "connector_verify", status: "succeeded", startedAt: "2026-12-26T18:36:21Z", finishedAt: "2026-12-26T18:52:01Z", metrics: {} }],
        total: 1,
      },
    })
  );
  await page.goto(`/admin/?tab=${tab}`);
}

test("the Sources tab lists brand stores by brand, apart from the other sources", async ({ page }) => {
  await openAdmin(page, "sources");
  const brands = page.getByRole("region", { name: "Brand stores" });
  const others = page.getByRole("region", { name: "Other sources" });
  await expect(brands.getByRole("row")).toHaveCount(6); // the header and five stores
  await expect(brands.getByRole("row", { name: /Holo Taco/ })).toContainText("Shopify");
  await expect(brands.getByText("CND", { exact: true })).toBeVisible();
  // Two stores, one brand name on screen.
  await expect(brands.getByRole("row", { name: /Potion Polish/ })).toHaveCount(2);
  await expect(brands.getByRole("row", { name: /Potion Polish.*Shopify/ })).toContainText("↳");
  await expect(others.getByRole("row", { name: /Beyond Polish/ })).toContainText("Retailer");
  await expect(others.getByRole("row", { name: /Makeup API/ })).toContainText("Reference");
});

test("Admin Jobs picks by brand and sends the stored source names", async ({ page }) => {
  await openAdmin(page, "admin-jobs");
  let body: { sources?: string[] } = {};
  await page.route("**/api/ingestion/bulk", (route) => {
    body = route.request().postDataJSON();
    return route.fulfill({ json: { enqueued: 2, jobs: [] } });
  });

  const brands = page.getByRole("region", { name: "Brand stores" });
  await expect(brands.getByRole("checkbox")).toHaveCount(5);
  await expect(page.getByRole("region", { name: "Other sources" }).getByRole("checkbox")).toHaveCount(2);
  await brands.getByRole("checkbox", { name: "Orly (Shopify)" }).check();
  await brands.getByRole("cell", { name: "Big Cartel", exact: true }).click(); // anywhere on the row
  await page.getByRole("button", { name: "Run Bulk (2 sources)" }).click();
  // Asked in the page: an embedded browser pane blocks window.confirm without showing it.
  await expect(page.getByRole("dialog")).toContainText("the full catalog of 2 sources");
  expect(body.sources).toBeUndefined();
  await page.getByRole("dialog").getByRole("button", { name: "Start bulk run" }).click();
  await expect.poll(() => body.sources).toEqual(["OrlyShopify", "PotionPolishBigCartel"]);

  await expect(page.getByRole("cell", { name: "Holo Taco · Shopify" })).toBeVisible(); // the job list
  await page.getByRole("combobox", { name: "Filter source" }).click();
  await expect(page.getByRole("group", { name: "Brand stores" }).getByRole("option")).toHaveCount(5);
  await expect(page.getByRole("group", { name: "Other sources" }).getByRole("option")).toHaveCount(2);
});

test("a tab asks for the sources once, and another tab only when it needs them (#1042)", async ({ page }) => {
  for (const [tab, times] of [["sources", 1], ["job-runs", 1], ["admin-jobs", 1], ["features", 0]] as const) {
    let asked = 0;
    const count = (request: { url: () => string }) => void (asked += Number(/\/api\/sources-admin$/.test(request.url())));
    page.on("request", count);
    await openAdmin(page, tab);
    await expect(page.getByRole("tab", { selected: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(asked, tab).toBe(times);
    page.off("request", count);
  }
});

test.describe("by touch", () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });

  test("the tabs and the source filters are at least 44 px (#1042)", async ({ page }) => {
    await openAdmin(page, "sources");
    const filters = page.getByRole("group", { name: "Permission" }).getByRole("button");
    await expect(filters.first()).toBeVisible();
    for (const control of [...(await page.getByRole("tab").all()), ...(await filters.all())]) {
      const box = (await control.boundingBox())!;
      expect(Math.min(box.width, box.height), await control.innerText()).toBeGreaterThanOrEqual(44);
    }
  });
});
