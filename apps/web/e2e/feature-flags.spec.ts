import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";
import { USER_FEATURE_NAMES, allUserFeatures, type AdminFeatureFlag } from "swatchwatch-shared";

/** User-facing features (#969): switched through the real API, then watched in the browser. */

const API = process.env.E2E_API_BASE ?? "http://localhost:7071/api";
const FEATURE_PAGES = [
  { name: "looks", link: "Looks", path: "/polishes/looks/" },
  { name: "photoMatch", link: "Photo Match", path: "/polishes/match/" },
  { name: "gapMap", link: "Gap Map", path: "/polishes/gaps/" },
  { name: "maniLog", link: "Mani Log", path: "/manis/" },
  { name: "manualAdd", link: "Add Polish", path: "/polishes/new/" },
] as const;
const NOT_AVAILABLE = "This isn't available yet";
/** The promise: a change reaches an open page within 30 seconds. */
const LIVE_WITHIN = { timeout: 30_000 };

let admin: APIRequestContext;
let original: AdminFeatureFlag[];

async function put(name: string, data: Record<string, unknown>) {
  const response = await admin.put(`${API}/feature-flags-admin/${name}`, { data });
  expect(response.status(), await response.text()).toBe(200);
}

async function setAll(enabled: boolean) {
  for (const name of USER_FEATURE_NAMES) await put(name, { enabled, audience: "everyone" });
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Main" }).filter({ visible: true });
const navNames = async (page: Page) => (await nav(page).getByRole("link").allInnerTexts()).map((text) => text.trim());

test.beforeAll(async () => {
  admin = await request.newContext({ extraHTTPHeaders: { Authorization: "Bearer dev:2" } });
  original = (await (await admin.get(`${API}/feature-flags-admin`)).json()).features;
});

test.afterAll(async () => {
  for (const { name, enabled, audience, users } of original) {
    await put(name, { enabled, audience, userIds: users.map((user) => user.userId) });
  }
  await admin.dispose();
});

for (const [size, use] of Object.entries({
  "375 px": { viewport: { width: 375, height: 812 } },
  desktop: { viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false },
})) {
  test.describe(size, () => {
    test.use(use);

    test("turning a feature off closes its open page and takes its link away, with no reload", async ({ page }) => {
      await setAll(true);
      await page.goto("/polishes/gaps/");
      const link = nav(page).getByRole("link", { name: "Gap Map", exact: true });
      await expect(link).toHaveCount(1);
      await expect(page.getByText(NOT_AVAILABLE)).toHaveCount(0);

      await put("gapMap", { enabled: false });
      await Promise.all([
        expect(link).toHaveCount(0, LIVE_WITHIN),
        expect(page.getByText(NOT_AVAILABLE)).toBeVisible(LIVE_WITHIN),
      ]);
      await expect(nav(page).getByRole("link", { name: "Looks", exact: true })).toHaveCount(1);

      await put("gapMap", { enabled: true });
      await Promise.all([
        expect(link).toHaveCount(1, LIVE_WITHIN),
        expect(page.getByText(NOT_AVAILABLE)).toHaveCount(0, LIVE_WITHIN),
      ]);
    });

    test("everything on: every link leads to its page, and the dashboard has the stats", async ({ page }) => {
      await setAll(true);
      await page.goto("/dashboard/");
      await expect(page.getByRole("heading", { name: "Collection stats" })).toBeVisible();
      await expect(nav(page).getByRole("link", { name: "Looks", exact: true })).toHaveCount(1);
      expect(await navNames(page)).toEqual(
        expect.arrayContaining(["Dashboard", "Polishes", "Rapid Add", "Color Search", ...FEATURE_PAGES.map(({ link }) => link)])
      );
      for (const { link, path } of FEATURE_PAGES) {
        await nav(page).getByRole("link", { name: link, exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`${path}?$`));
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(page.getByText(NOT_AVAILABLE)).toHaveCount(0);
      }
    });

    test("everything off: nothing links to a feature, and each page says so with a way back", async ({ page }) => {
      await setAll(false);
      for (const { path } of FEATURE_PAGES) {
        await page.goto(path);
        await expect(page.getByText(NOT_AVAILABLE), path).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(use.viewport.width);
      }
      await page.getByRole("link", { name: "Back to the dashboard" }).click();
      await expect(page).toHaveURL(/\/dashboard\/?$/);
      await expect(page.getByRole("button", { name: "+ Add Polish" }).first()).toBeVisible();
      expect((await navNames(page)).sort()).toEqual(["Admin", "Color Search", "Dashboard", "Polishes", "Rapid Add"]);
      await expect(page.getByRole("heading", { name: "Collection stats" })).toHaveCount(0);
      await page.getByRole("button", { name: "+ Add Polish" }).first().click();
      await expect(page.getByRole("menuitem")).toHaveCount(2);
      await page.keyboard.press("Escape");

      for (const path of ["/dashboard/", "/polishes/?status=owned", "/rapid-add/"]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await page.waitForLoadState("networkidle").catch(() => {});
        const hrefs = await page.locator("a[href]").evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
        expect(hrefs.filter((href) => /^\/(manis|polishes\/(looks|match|gaps|new))/.test(href)), path).toEqual([]);
      }
    });
  });
}

test("at 375 px with every feature on, no name in the navigation touches another", async ({ page }) => {
  await setAll(true);
  await page.goto("/dashboard/");
  await expect(nav(page).getByRole("link")).toHaveCount(10);
  const links = await nav(page).getByRole("link").evaluateAll((elements) =>
    elements.map((link) => {
      const text = document.createRange();
      text.selectNodeContents(link.lastChild!);
      const scroller = link.parentElement!.closest(".overflow-x-auto");
      const span = ({ left, right }: DOMRect) => ({ left, right });
      return {
        name: link.textContent!.trim(),
        box: span(link.getBoundingClientRect()),
        text: span(text.getBoundingClientRect()),
        scroller: scroller && span(scroller.getBoundingClientRect()),
      };
    })
  );
  for (const { name, box, text } of links) {
    expect(box.right - box.left, name).toBeGreaterThanOrEqual(44);
    expect(text.left, name).toBeGreaterThanOrEqual(box.left);
    expect(text.right, name).toBeLessThanOrEqual(box.right);
  }
  // The scrolling links, in a row; the pinned one stands beside the row, which is cut off there.
  const row = links.filter((link) => link.scroller).sort((a, b) => a.text.left - b.text.left);
  expect(row).toHaveLength(9);
  for (const [index, link] of row.slice(1).entries()) {
    expect(link.text.left - row[index].text.right, `${row[index].name} | ${link.name}`).toBeGreaterThanOrEqual(4);
  }
  expect(row[0].scroller!.right).toBeLessThanOrEqual(links.find((link) => !link.scroller)!.box.left);

  const last = nav(page).getByRole("link", { name: "Admin", exact: true });
  await last.scrollIntoViewIfNeeded();
  // The row clips at a fraction of a pixel.
  await expect(last).toBeInViewport({ ratio: 0.98 });
});

test.describe("what the page shows before it knows", () => {
  const flags = (features: Record<string, boolean>, over = {}) => ({
    json: { flags: { shareableWishlist: false, shareableLooks: false, bottleCapture: false }, features, ...over },
  });

  test("a first visit waits for the answer instead of saying not available", async ({ page }) => {
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route("**/api/config/flags", async (route) => {
      await held;
      await route.fulfill(flags(allUserFeatures(false)));
    });
    await page.goto("/polishes/looks/");
    await expect(page.locator("main").getByRole("status")).toBeVisible();
    await expect(page.getByText(NOT_AVAILABLE)).toHaveCount(0);
    await expect(nav(page).getByRole("link", { name: "Looks", exact: true })).toHaveCount(0);
    answer();
    await expect(page.getByText(NOT_AVAILABLE)).toBeVisible();
  });

  test("a first visit that fails says so and can be tried again", async ({ page }) => {
    await page.route("**/api/config/flags", (route) => route.fulfill(flags(allUserFeatures(false), { featuresUnavailable: true })));
    await page.goto("/polishes/looks/");
    await expect(page.getByText("This page could not be loaded")).toBeVisible();
    await expect(page.getByText(NOT_AVAILABLE)).toHaveCount(0);
    await page.route("**/api/config/flags", (route) => route.fulfill(flags(allUserFeatures(true))));
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("the next visit draws the last answer while the server has not answered", async ({ page }) => {
    await page.route("**/api/config/flags", (route) => route.fulfill(flags(allUserFeatures(true))));
    await page.goto("/polishes/looks/");
    await expect(nav(page).getByRole("link", { name: "Gap Map", exact: true })).toHaveCount(1);
    await page.route("**/api/config/flags", () => {});
    await page.reload();
    await expect(nav(page).getByRole("link", { name: "Gap Map", exact: true })).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("editing a polish and finishing a scan do not need the add-by-hand feature", async ({ page }) => {
    await page.route("**/api/config/flags", (route) => route.fulfill(flags(allUserFeatures(false))));
    await page.goto("/polishes/new/?brand=OPI&name=Red&returnTo=%2Frapid-add");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(NOT_AVAILABLE)).toHaveCount(0);
  });
});

test("an open tried-date dialog closes when the mani log is switched off", async ({ page }) => {
  await setAll(true);
  await page.goto("/polishes/?status=owned");
  await page.getByRole("button", { name: /^More actions for / }).first().click();
  await page.getByRole("menuitem", { name: "Mark tried on a date…" }).click();
  const dialog = page.getByRole("dialog", { name: "When did you first try it?" });
  await expect(dialog).toBeVisible();
  await put("maniLog", { enabled: false });
  await expect(dialog).toHaveCount(0, LIVE_WITHIN);
});

test.describe("the admin Features tab", () => {
  test("switches a feature, chooses who sees it, and fits a phone", async ({ page }) => {
    await setAll(true);
    await put("looks", { userIds: [] });
    await page.goto("/admin/?tab=features");
    const looks = page.getByTestId("feature-looks");
    const toggle = looks.getByRole("switch", { name: "Looks" });
    await expect(toggle).toBeChecked();
    const link = nav(page).getByRole("link", { name: "Looks", exact: true });
    await expect(link).toHaveCount(1);

    // The admin's own navigation follows at once. Pressed near the corner of its 44 px square,
    // well outside the switch that is drawn. All of it has to be on screen for that.
    await toggle.evaluate((element) => element.scrollIntoView({ block: "center" }));
    const target = (await toggle.locator("..").boundingBox())!;
    await page.touchscreen.tap(target.x + 2, target.y + 2);
    await expect(looks.getByText("Off for everyone.")).toBeVisible();
    await expect(link).toHaveCount(0);
    await page.touchscreen.tap(target.x + target.width - 2, target.y + target.height - 2);
    await expect(looks.getByText("On for everyone.")).toBeVisible();

    await looks.getByRole("combobox", { name: "Who sees Looks" }).click();
    await page.getByRole("option", { name: "People I choose" }).click();
    await expect(looks.getByText(/Nobody is on the list yet/)).toBeVisible();
    await expect(link).toHaveCount(0);
    await looks.getByRole("searchbox", { name: "Find people to add to Looks" }).fill("1");
    await looks.getByRole("button", { name: "Find" }).click();
    await looks.getByRole("button", { name: /^Add .* to Looks$/ }).first().click();
    await expect(looks.getByText("On for 1 person.")).toBeVisible();

    for (const control of [toggle.locator(".."), looks.getByRole("combobox"), looks.getByRole("button").first()]) {
      const box = await control.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

    await looks.getByRole("button", { name: /^Remove .* from Looks$/ }).click();
    await expect(looks.getByText(/Nobody is on the list yet/)).toBeVisible();
  });

  test("says when the features cannot be loaded or a change is not saved", async ({ page }) => {
    await page.route("**/api/feature-flags-admin", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
    await page.goto("/admin/?tab=features");
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await page.unroute("**/api/feature-flags-admin");
    await page.getByRole("button", { name: "Try again" }).click();
    const toggle = page.getByRole("switch", { name: "Gap Map" });
    await expect(toggle).toBeVisible();

    const before = await toggle.isChecked();
    await page.route("**/api/feature-flags-admin/gapMap", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
    await toggle.click();
    await expect(page.getByTestId("feature-gapMap").getByRole("alert")).toBeVisible();
    expect(await toggle.isChecked()).toBe(before);
  });
});
