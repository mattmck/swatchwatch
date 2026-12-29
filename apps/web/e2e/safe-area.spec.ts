import { expect, test, type Locator, type Page } from "@playwright/test";
import { allUserFeatures } from "swatchwatch-shared";
import { mockRapidAddApi, uploadFrontPhoto } from "./rapid-add-mock-api";

/**
 * Nothing to read or press is under a notch or the home bar (#1014). Chromium has neither, so the sizes
 * an iPhone reports are put into the `--safe-*` variables of `globals.css`, which everything goes by;
 * that a real iPhone reports them is not tested here.
 */

const UPRIGHT = { width: 375, height: 812, top: 47, right: 0, bottom: 34, left: 0 };
const SIDEWAYS = { width: 812, height: 375, top: 0, right: 47, bottom: 21, left: 47 };
/** Narrow enough for the phone's layout. */
const SIDEWAYS_SMALL = { ...SIDEWAYS, width: 693, height: 320 };
type Screen = typeof UPRIGHT;

async function open(page: Page, path: string, screen: Screen) {
  await page.setViewportSize(screen);
  await page.goto(path);
  const { top, right, bottom, left } = screen;
  await page.addStyleTag({
    content: `:root { --safe-top: ${top}px !important; --safe-right: ${right}px !important; --safe-bottom: ${bottom}px !important; --safe-left: ${left}px !important; }`,
  });
}

/** The visible ones are between the insets; `checks` says which sides apply to them. */
async function expectClear(controls: Locator, screen: Screen, ...checks: ("top" | "bottom")[]) {
  const visible = await controls.filter({ visible: true }).all();
  expect(visible.length).toBeGreaterThan(0);
  for (const control of visible) {
    const box = (await control.boundingBox())!;
    const name = (await control.innerText()) || (await control.getAttribute("aria-label")) || "";
    expect(box.x, name).toBeGreaterThanOrEqual(screen.left);
    expect(box.x + box.width, name).toBeLessThanOrEqual(screen.width - screen.right);
    if (checks.includes("top")) expect(box.y, name).toBeGreaterThanOrEqual(screen.top);
    if (checks.includes("bottom")) expect(box.y + box.height, name).toBeLessThanOrEqual(screen.height - screen.bottom);
  }
}

const everyFeature = (page: Page) =>
  page.route("**/api/config/flags", (route) => route.fulfill({ json: { features: allUserFeatures(true) } }));
const toEnd = (page: Page) => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
const IN_PAGE = "header :is(a, button), main :is(h1, h2, p, a, button), :is(footer, aside) :is(p, a)";

test("every page asks for the whole screen, without which iOS reports no insets", async ({ page }) => {
  for (const path of ["/", "/w/", "/l/", "/unsubscribe/", "/dashboard/", "/polishes/looks/", "/rapid-add/", "/admin/"]) {
    await page.goto(path);
    const viewport = page.locator('meta[name="viewport"]');
    await expect(viewport, path).toHaveCount(1);
    await expect(viewport, path).toHaveAttribute("content", /width=device-width.*viewport-fit=cover/);
  }
  // Nothing goes by the browser's own value directly, or this spec would not see it.
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--safe-bottom"))).toBe("0px");
});

for (const [name, screen] of Object.entries({ upright: UPRIGHT, sideways: SIDEWAYS, "sideways, small": SIDEWAYS_SMALL })) {
  test.describe(name, () => {
    test("a signed-in page, its navigation and More", async ({ page }) => {
      await everyFeature(page);
      await open(page, "/dashboard/", screen);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expectClear(page.locator("header :is(a, button)"), screen, "top");
      await expectClear(page.locator(IN_PAGE), screen);
      const bar = page.locator("[data-phone-bar]");
      if (await bar.isVisible()) {
        const box = (await bar.boundingBox())!;
        expect(box.y + box.height).toBe(screen.height);
        await expectClear(bar.locator("a, button"), screen, "bottom");
        await bar.getByRole("button", { name: /^More/ }).tap();
        const sheet = page.getByRole("dialog", { name: "More" });
        await expect(sheet).toBeVisible();
        await sheet.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
        await expectClear(sheet.locator("button"), screen);
        await sheet.getByRole("link").last().scrollIntoViewIfNeeded();
        await expectClear(sheet.getByRole("link").last(), screen, "bottom");
        await page.keyboard.press("Escape");
        await expect(sheet).toHaveCount(0);
      } else {
        await expectClear(page.locator("aside :is(a, button)"), screen);
      }
      // The header stays, with its buttons below the notch; the end of the page is above what is at the bottom.
      await toEnd(page);
      if (await bar.isVisible()) await expectClear(page.locator("header :is(a, button)"), screen, "top");
      const end = (await bar.isVisible()) ? (await bar.boundingBox())!.y : screen.height - screen.bottom;
      expect(await page.locator("main > :last-child").evaluate((element) => element.getBoundingClientRect().bottom)).toBeLessThanOrEqual(end);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(screen.width);
    });

    for (const path of ["/", "/privacy/", "/w/", "/l/", "/unsubscribe/", "/unsubscribe/?token=test-token"]) {
      test(`${path} header, content and footer`, async ({ page }) => {
        await open(page, path, screen);
        await expect(page.getByRole("link", { name: /SwatchWatch|See what it does/ }).first()).toBeVisible();
        await expectClear(page.locator("header :is(a, button)"), screen, "top");
        await expectClear(page.locator(IN_PAGE), screen);
        await toEnd(page);
        // `/unsubscribe/` has no footer. With a token its last element is the Stop button; nothing is sent until a press.
        const last = path.startsWith("/unsubscribe/") ? "main :is(p, a, button)" : ":is(footer, aside) :is(p, a)";
        await expectClear(page.locator(last).last(), screen, "bottom");
      });
    }

    test("Rapid Add: header, camera and result", async ({ page }) => {
      await mockRapidAddApi(page);
      await open(page, "/rapid-add/", screen);
      await expect(page.getByRole("button", { name: "Upload photo" })).toBeEnabled();
      await expectClear(page.locator("header :is(a, button)"), screen, "top");
      await expectClear(page.locator("main :is(h1, button)"), screen);
      await uploadFrontPhoto(page);
      const add = page.getByRole("button", { name: "Add to collection" });
      await expect(add).toBeVisible();
      await expectClear(add.locator("xpath=ancestor::section[1]").locator(":is(h2, h3, p, a, button)"), screen);
    });
  });
}
