import { expect, test, type Locator, type Page } from "@playwright/test";
import { allUserFeatures } from "swatchwatch-shared";

/** Where toasts are (#1014): never over the navigation, a dialog's title and close button, or Rapid Add's shutter. */

const POLISH = {
  id: "1",
  shadeId: "1",
  brand: "OPI",
  name: "Big Apple Red",
  color: "Red",
  vendorHex: "#C4113C",
  finishes: ["creme"],
  productCategory: "color",
  status: "owned",
  quantity: 1,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const OTHER = { ...POLISH, id: "2", shadeId: "2", name: "Cajun Shrimp" };

const toast = (page: Page) => page.locator("[data-sonner-toast]").filter({ hasText: "Logged today's mani" });
const undo = (page: Page) => toast(page).getByRole("button", { name: "Undo" });
const isOnTop = (element: Locator) =>
  element.evaluate((node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });

/** Every visible link and button of the navigation and the header can be pressed. */
async function expectNavigationFree(page: Page) {
  const places = page.locator('nav[aria-label="Main"] a, nav[aria-label="Main"] button, header button').filter({ visible: true });
  expect(await places.count()).toBeGreaterThanOrEqual(5);
  for (const place of await places.all()) expect(await isOnTop(place), await place.innerText()).toBe(true);
}

async function openDialog(page: Page) {
  await page.getByRole("button", { name: /^More actions for / }).first().click();
  await page.getByRole("menuitem", { name: "Mark tried on a date…" }).click();
}

/** Logs a mani with one tap, which answers with a toast, and counts the undo requests. */
async function logMani(page: Page) {
  const calls = { undone: 0 };
  let logged = 0;
  await page.route("**/api/config/flags", (route) =>
    route.fulfill({
      json: { flags: { shareableWishlist: false, shareableLooks: false, bottleCapture: true }, features: allUserFeatures(true) },
    })
  );
  // The fake camera shows a barcode: its result, which would scroll the page, never comes.
  await page.route("**/api/capture/**", () => {});
  await page.route("**/api/polishes?*", (route) =>
    route.fulfill({ json: { polishes: [POLISH, OTHER], total: 2, page: 1, pageSize: 25 } })
  );
  await page.route(/\/api\/manicures(\/.*|\?.*)?$/, (route) => {
    const method = route.request().method();
    const wearStats = [{ shadeId: "1", wearCount: method === "DELETE" ? 0 : 1, lastWornAt: null }];
    const mani = { id: String(logged), wornOn: "2026-12-27", notes: null, photoImageId: null, polishes: [], wearStats };
    // Undo looks at the mani before it deletes it (#1017).
    if (method === "GET" && /\/\d+$/.test(route.request().url())) return route.fulfill({ json: mani });
    if (method === "GET") return route.fulfill({ json: { manicures: [], total: 0, page: 1, pageSize: 5 } });
    if (method === "DELETE") {
      calls.undone += 1;
      return route.fulfill({ json: { wearStats } });
    }
    return route.fulfill({ status: 201, json: { ...mani, id: String((logged += 1)) } });
  });
  await page.goto("/polishes/?status=owned");
  await page.getByRole("button", { name: /^Log today's mani/ }).first().click();
  await expect(undo(page)).toBeVisible();
  // It slides in.
  await expect.poll(() => isOnTop(undo(page))).toBe(true);
  return calls;
}

test.describe("on a phone", () => {
  test("above the bar: the navigation can be used while it shows, and Undo for its whole time", async ({ page }) => {
    await page.clock.install();
    const calls = await logMani(page);
    await expectNavigationFree(page);
    await page.clock.runFor(7_000);
    await expectNavigationFree(page);
    const box = (await undo(page).boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    await undo(page).tap();
    await expect.poll(() => calls.undone).toBe(1);
  });

  test("the More sheet and Rapid Add: at the top, below the header, still with its Undo", async ({ page, context }) => {
    await context.grantPermissions(["camera"]);
    const calls = await logMani(page);
    await page.getByRole("button", { name: /^More$/ }).tap();
    const sheet = page.getByRole("dialog", { name: "More" });
    await expect(sheet).toBeVisible();
    for (const control of await sheet.locator("a, button").all()) {
      await expect.poll(() => isOnTop(control)).toBe(true);
    }
    expect(await isOnTop(undo(page))).toBe(true);

    await page.keyboard.press("Escape");
    await page.getByRole("link", { name: "Rapid Add", exact: true }).tap();
    const capture = page.getByRole("button", { name: "Capture", exact: true });
    await expect(capture).toBeVisible();
    await expect(toast(page)).toBeVisible();
    await expectNavigationFree(page);
    expect(await isOnTop(capture)).toBe(true);
    await undo(page).tap();
    await expect.poll(() => calls.undone).toBe(1);
  });
});

test.describe("two toasts", () => {
  /** The "Update available" toast stays until it is answered, so a second one is common. */
  async function logBoth(page: Page) {
    await logMani(page);
    await page.getByRole("button", { name: /^Log today's mani with OPI Cajun Shrimp/ }).click();
    await expect(toast(page)).toHaveCount(2);
    await expect(toast(page).filter({ hasText: "Cajun Shrimp" })).toHaveAttribute("data-mounted", "true");
  }
  const spread = (page: Page) => page.locator("[data-sonner-toaster]").dispatchEvent("mouseover");
  /** How far from the top of the screen the toasts, and what catches the pointer around them, reach up. */
  const topOf = (page: Page) =>
    toast(page).evaluateAll((toasts) => Math.min(...toasts.map((element) => element.getBoundingClientRect().top)));

  test("above the bar they stack upwards", async ({ page }) => {
    await logBoth(page);
    await expectNavigationFree(page);
    await spread(page);
    await expect(toast(page).first()).toHaveAttribute("data-expanded", "true");
    await expectNavigationFree(page);
  });

  for (const viewport of [{ width: 375, height: 812 }, { width: 1280, height: 800 }]) {
    test(`on Rapid Add at ${viewport.width} px they stack downwards, away from the header`, async ({ page, context }) => {
      await context.grantPermissions(["camera"]);
      await page.setViewportSize(viewport);
      await logBoth(page);
      await page.locator('nav[aria-label="Main"]').getByRole("link", { name: "Rapid Add", exact: true }).filter({ visible: true }).click();
      await expect(page.getByRole("button", { name: "Capture", exact: true })).toBeVisible();
      for (const expanded of ["false", "true"]) {
        if (expanded === "true") await spread(page);
        await expect(toast(page).first()).toHaveAttribute("data-expanded", expanded);
        // While they move, too.
        for (let look = 0; look < 6; look += 1) {
          expect(await topOf(page), `expanded ${expanded}`).toBeGreaterThanOrEqual(56);
          await expectNavigationFree(page);
          await page.waitForTimeout(80);
        }
      }
      const [first, second] = await toast(page).evaluateAll((toasts) =>
        toasts.map((element) => element.getBoundingClientRect()).map(({ top, bottom }) => ({ top, bottom }))
      );
      expect(second.top).toBeGreaterThanOrEqual(first.bottom);
    });
  }
});

for (const [size, use] of Object.entries({
  "375 px": { viewport: { width: 375, height: 812 } },
  desktop: { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false },
})) {
  test.describe(size, () => {
    test.use(use);

    test("a dialog opened next keeps its title and close button, and Undo works without closing it", async ({ page }) => {
      const calls = await logMani(page);
      await expectNavigationFree(page);
      await openDialog(page);
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect.poll(() => isOnTop(dialog.getByRole("heading").first())).toBe(true);
      expect(await isOnTop(dialog.getByRole("button", { name: "Close", exact: true }).last())).toBe(true);
      await undo(page).click();
      await expect.poll(() => calls.undone).toBe(1);
      await expect(dialog).toBeVisible();
    });

    test("a form makes room for it: no control lies under it, and none moves when it goes (#1042)", async ({ page }) => {
      await page.clock.install();
      const calls = await logMani(page);
      // The mani log in the same visit, so the toast is still there; its form is as tall as the screen.
      if (use.viewport.width < 768) await page.getByRole("button", { name: "More", exact: true }).tap();
      await page.getByRole("link", { name: "Mani Log", exact: true }).filter({ visible: true }).click();
      await page.getByRole("button", { name: "Log a mani" }).first().click();
      const form = page.getByRole("dialog", { name: "Log a mani" });
      await expect(form).toBeVisible();
      await page.clock.runFor(1_000);
      expect(await isOnTop(undo(page))).toBe(true);
      for (const control of await form.locator("button, input:not([type=file]), textarea").filter({ visible: true }).all()) {
        await control.scrollIntoViewIfNeeded();
        await expect.poll(() => isOnTop(control), (await control.getAttribute("aria-label")) ?? (await control.innerText())).toBe(true);
      }
      const save = form.getByRole("button", { name: "Log mani" });
      const before = await save.boundingBox();
      await undo(page).click();
      await expect.poll(() => calls.undone).toBe(1);
      await page.clock.runFor(20_000);
      await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
      expect(await save.boundingBox()).toEqual(before);
      // Its own close button is small to see and large to tap.
      await expect(form).toBeVisible();
    });

    test("an open menu lies above it", async ({ page }) => {
      await page.setViewportSize({ width: use.viewport.width, height: 700 });
      await logMani(page);
      await page.getByRole("button", { name: /^More actions for / }).first().click();
      const items = page.getByRole("menu").locator('[role^="menuitem"]');
      await expect(items.first()).toBeVisible();
      for (const item of await items.all()) await expect.poll(() => isOnTop(item), await item.innerText()).toBe(true);
    });

    test("is read out once", async ({ page }) => {
      await logMani(page);
      const regions = await page
        .locator('[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"]')
        .filter({ hasText: "Logged today's mani" })
        .count();
      expect(regions).toBe(1);
      // An open dialog hides the page from a screen reader, but not the toasts.
      await openDialog(page);
      await expect(page.getByRole("dialog")).toBeVisible();
      expect(await toast(page).evaluate((element) => element.closest("[aria-hidden=true]") === null)).toBe(true);
    });
  });
}
