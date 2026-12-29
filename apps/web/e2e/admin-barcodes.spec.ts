import { expect, test, type Page, type Route } from "@playwright/test";

/** The admin Barcodes tab (#1023) against a stand-in API that keeps one code's state. */

const RED = { shadeId: 7, brand: "OPI", name: "Big Apple Red", active: true };
const SHRIMP = { shadeId: 8, brand: "OPI", name: "Cajun Shrimp", active: true };
const GTIN = "0094100000015";

const BRANDS = [
  { brandId: 1, brand: "Mooncat", shadesWithCode: 0, shadesWithoutCode: 180, sharedCodes: 0, learnedCodes: 2, learnedShades: 1 },
  { brandId: 2, brand: "OPI", shadesWithCode: 537, shadesWithoutCode: 206, sharedCodes: 572, learnedCodes: 0, learnedShades: 0 },
];
const coverage = (brands = BRANDS, total = brands.length) => ({
  brands,
  totals: { brands: total, shadesWithCode: 537, shadesWithoutCode: 386, sharedCodes: 572, learnedCodes: 2, learnedShades: 1 },
  page: 1,
  pageSize: 25,
});
const lookupItem = (shared: Record<string, unknown> = {}) => ({
  gtin: GTIN,
  checkDigitValid: true,
  shared: {
    shade: RED, source: "ingestion", sourceName: "OPI", createdAt: "2026-12-01T12:00:00.000Z",
    retired: false, decidedAt: null, decidedBy: null, ...shared,
  },
  learned: [{ shade: SHRIMP, userCount: 3 }, { shade: null, userCount: 1 }],
});
const decided = { source: "admin", sourceName: null, decidedAt: "2026-12-27T12:00:00.000Z", decidedBy: "ada@example.com" };
const CANDIDATE = { gtin: "4006381333931", checkDigitValid: true, shade: { shadeId: 9, brand: "Mooncat", name: "The Reaper", active: true }, userCount: 3, retiredAt: null };

interface Api {
  writes: { action: string; body: Record<string, unknown> }[];
  minUsers: number | null;
  candidates: (typeof CANDIDATE)[];
  /** Answers instead of the default when it returns true. */
  intercept?: (action: string, route: Route) => Promise<boolean>;
}

async function openTab(page: Page, options: Partial<Api> = {}): Promise<Api> {
  const api: Api = { writes: [], minUsers: 3, candidates: [CANDIDATE], ...options };
  let item = lookupItem();
  await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  await page.route("**/api/catalog/search?**", (route) =>
    route.fulfill({
      json: {
        query: "", total: 2,
        results: [RED, SHRIMP].map((shade) => ({ shadeId: String(shade.shadeId), brand: shade.brand, name: shade.name, similarity: 1 })),
      },
    })
  );
  await page.route("**/api/barcodes-admin/**", async (route) => {
    const action = new URL(route.request().url()).pathname.split("/").filter(Boolean).at(-1) ?? "";
    if (route.request().method() === "POST") api.writes.push({ action, body: route.request().postDataJSON() });
    if (await api.intercept?.(action, route)) return;
    const paged = { minUsers: api.minUsers, page: 1, pageSize: 25 };
    switch (action) {
      case "coverage":
        return route.fulfill({ json: coverage() });
      case "candidates":
        return route.fulfill({ json: { ...paged, candidates: api.candidates, total: api.candidates.length } });
      case "conflicts":
        return route.fulfill({
          json: { ...paged, total: api.minUsers ? 1 : 0, conflicts: api.minUsers ? [{ gtin: GTIN, shared: RED, learned: lookupItem().learned }] : [] },
        });
      case "move":
        item = lookupItem({ ...decided, shade: SHRIMP });
        break;
      case "retire":
        item = lookupItem({ ...decided, retired: true });
        break;
      case "promote":
      case "dismiss":
        api.candidates = [];
        break;
    }
    return route.fulfill({ json: { codes: [item] } });
  });
  await page.goto("/admin/?tab=barcodes");
  return api;
}

async function find(page: Page, code: string) {
  await page.getByRole("searchbox", { name: "Find a code" }).fill(code);
  await page.getByRole("button", { name: "Find", exact: true }).click();
}

const SCREENS = [
  { name: "phone", use: { viewport: { width: 375, height: 812 } } },
  { name: "desktop", use: { viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false } },
];

for (const { name, use } of SCREENS) {
  test.describe(name, () => {
    test.use(use);

    test("shows coverage by brand, and corrects a code after naming both polishes", async ({ page }) => {
      const api = await openTab(page);
      const brands = page.getByRole("list", { name: "Brands" }).getByRole("listitem");
      await expect(brands).toHaveCount(2);
      await expect(brands.first()).toContainText("Mooncat");
      await expect(brands.last()).toContainText("72% found");

      await find(page, "94100000015");
      const card = page.getByRole("article", { name: `Code ${GTIN}` });
      await expect(card).toContainText("Everyone who scans it gets OPI Big Apple Red.");
      await expect(card).toContainText("Printed as 094100000015");
      await expect(card).toContainText("3 people: OPI Cajun Shrimp");
      await expect(card).toContainText("1 person: a private polish");

      await card.getByRole("button", { name: "Point at another polish" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("button", { name: "Pick a polish" })).toBeDisabled();
      await dialog.getByRole("searchbox", { name: "Find the right polish" }).fill("opi");
      await dialog.getByRole("button", { name: "Find" }).click();
      await expect(dialog.getByRole("button", { name: /Big Apple Red/ })).toBeDisabled();
      await dialog.getByRole("button", { name: /Cajun Shrimp/ }).click();
      await expect(dialog.getByTestId("barcode-change")).toContainText(`${GTIN} will answer OPI Cajun Shrimp instead of OPI Big Apple Red`);
      expect(api.writes).toEqual([]);
      await dialog.getByRole("button", { name: "Point it at Cajun Shrimp" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText(`${GTIN} now answers OPI Cajun Shrimp.`)).toBeVisible();
      await expect(card).toContainText("Corrected by ada@example.com on Dec 27, 2026.");
      expect(api.writes).toEqual([{ action: "move", body: { gtin: GTIN, expectedShadeId: 7, expectedRetired: false, shadeId: 8 } }]);

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBe(0);
      if (name === "phone") {
        const heights = await page.getByRole("tabpanel").getByRole("button").evaluateAll((all) => all.map((button) => button.getBoundingClientRect().height));
        expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
      }
    });
  });
}

test("a retired code says so and can come back; a code that changed meanwhile is refused and shown again", async ({ page }) => {
  let changed = true;
  const api = await openTab(page, {
    intercept: async (action, route) => {
      if (action !== "retire" || !changed) return false;
      changed = false;
      await route.fulfill({ status: 409, json: { error: "This code was changed in the meantime.", code: "barcode_changed" } });
      return true;
    },
  });
  await find(page, GTIN);
  const card = page.getByRole("article");
  const dialog = page.getByRole("dialog");
  await card.getByRole("button", { name: "Retire" }).click();
  await expect(dialog).toContainText("OPI Big Apple Red");
  await dialog.getByRole("button", { name: "Retire" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("This code was changed in the meantime.");
  const reloaded = page.waitForRequest("**/barcodes-admin/lookup?**");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await reloaded;

  await card.getByRole("button", { name: "Retire" }).click();
  await dialog.getByRole("button", { name: "Retire" }).click();
  await expect(card).toContainText("Retired: a scan finds nothing. It was on OPI Big Apple Red.");
  await card.getByRole("button", { name: "Put back in service" }).click();
  await dialog.getByRole("button", { name: "Point it at Big Apple Red" }).click();
  await expect(dialog).toBeHidden();
  expect(api.writes.at(-1)).toEqual({ action: "move", body: { gtin: GTIN, expectedShadeId: 7, expectedRetired: true, shadeId: 7 } });
});

test("shares and dismisses a code people agree on, only after asking, and opens a disagreement", async ({ page }) => {
  const api = await openTab(page);
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Share 4006381333931 for Mooncat The Reaper" }).click();
  await expect(dialog).toContainText("Only the code and the polish are shared, not who taught it.");
  expect(api.writes).toEqual([]);
  await dialog.getByRole("button", { name: "Share" }).click();
  await expect(page.getByText("4006381333931 now answers Mooncat The Reaper for everyone.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Share / })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Codes people agree on" })).toBeFocused();
  expect(api.writes).toEqual([{ action: "promote", body: { gtin: "4006381333931", shadeId: 9, userCount: 3 } }]);

  await page.getByRole("button", { name: `Open code ${GTIN}` }).click();
  await expect(page.getByRole("article", { name: `Code ${GTIN}` })).toBeVisible();
  await expect(page.getByRole("searchbox", { name: "Find a code" })).toHaveValue(GTIN);
});

test("while a decision is saved, Back twice leaves its dialog open (#1042)", async ({ page }) => {
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await openTab(page, {
    intercept: async (action) => {
      if (action === "promote") await held;
      return false;
    },
  });
  await page.getByRole("button", { name: "Share 4006381333931 for Mooncat The Reaper" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Share" }).click();
  for (let press = 0; press < 2; press += 1) {
    await page.evaluate(() => window.history.back());
    await page.waitForTimeout(150);
  }
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page).toHaveURL(/tab=barcodes/);
  answer();
  await expect(page.getByText("4006381333931 now answers Mooncat The Reaper for everyone.")).toBeVisible();
});

test("deciding the last row of the last page opens the page before it", async ({ page }) => {
  const rows = Array.from({ length: 26 }, (_, index) => ({ ...CANDIDATE, gtin: `40063813${String(index).padStart(5, "0")}` }));
  // The same for the disagreements: their second page empties at the same moment.
  const shown = { candidates: rows, conflicts: rows.map(({ gtin }) => ({ gtin, shared: RED, learned: [{ shade: SHRIMP, userCount: 2 }] })) };
  await openTab(page, {
    intercept: async (action, route) => {
      if (action === "promote") {
        shown.candidates = rows.slice(0, 25);
        shown.conflicts = shown.conflicts.slice(0, 25);
      }
      if (action !== "candidates" && action !== "conflicts") return false;
      const asked = Number(new URL(route.request().url()).searchParams.get("page"));
      const all: unknown[] = shown[action];
      await route.fulfill({ json: { minUsers: 3, page: asked, pageSize: 25, total: all.length, [action]: all.slice((asked - 1) * 25, asked * 25) } });
      return true;
    },
  });
  const agreed = page.getByRole("list", { name: "Codes people agree on" }).getByRole("listitem");
  const disagreed = page.getByRole("button", { name: /^Open code / });
  for (const label of ["learned codes", "disagreements"]) {
    await page.getByRole("navigation", { name: `Pages of ${label}` }).getByRole("button", { name: "Next" }).click();
  }
  await expect(agreed).toHaveCount(1);
  await expect(disagreed).toHaveCount(1);
  await agreed.getByRole("button", { name: /^Share/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Share" }).click();
  await expect(agreed).toHaveCount(25);
  await expect(disagreed).toHaveCount(25);
  await expect(page.getByText("None right now.")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: /^Pages of/ })).toHaveCount(0);
});

test("sharing switched off is said, and a part that fails to load can be tried again", async ({ page }) => {
  let failing = true;
  await openTab(page, {
    minUsers: null,
    candidates: [],
    intercept: async (action, route) => {
      if (action === "lookup") {
        await route.fulfill({ status: 400, json: { error: "That is not a barcode." } });
        return true;
      }
      if (action !== "coverage") return false;
      if (failing) await route.fulfill({ status: 500, json: { error: "Failed to load the barcodes" } });
      else await route.fulfill({ json: { ...coverage([], 0) } });
      return true;
    },
  });
  await expect(page.getByText("Switched off. A code that one person")).toBeVisible();
  await expect(page.getByRole("link", { name: "Settings tab" })).toHaveAttribute("href", /^\/admin\/?\?tab=settings$/);
  await expect(page.getByRole("heading", { name: "Codes for two polishes" })).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: "The list could not be loaded. Try again." })).toBeVisible();
  failing = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("The catalog has no polishes yet.")).toBeVisible();
  await find(page, "abc");
  await expect(page.getByRole("alert").filter({ hasText: "That is not a barcode." })).toBeVisible();
});

test("someone who is no admin sees no tab and asks the API for nothing", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("swatchwatch:dev-role", "user"));
  let asked = 0;
  await openTab(page, { intercept: async () => { asked += 1; return false; } });
  await expect(page.getByRole("heading", { level: 1, name: "Admin" })).toBeVisible();
  await expect(page.getByText("This page is for admins")).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to the dashboard" })).toHaveAttribute("href", /^\/dashboard/);
  await expect(page.getByRole("tab")).toHaveCount(0);
  expect(asked).toBe(0);
});
