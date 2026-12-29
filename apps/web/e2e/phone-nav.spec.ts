import { expect, test, type Locator, type Page } from "@playwright/test";
import { allUserFeatures, type UserFeatures } from "swatchwatch-shared";

/**
 * The phone's navigation (#1014): a bar at the bottom of the screen with up to five places, the rest
 * behind "More". On Rapid Add, which needs the bottom for the camera, the same places are in the
 * header. The features are answered here, everything else is the real API.
 */

const PATHS: Record<string, string> = {
  Dashboard: "/dashboard/",
  Polishes: "/polishes/?status=owned",
  "Rapid Add": "/rapid-add/",
  Looks: "/polishes/looks/",
  "Color Search": "/polishes/search/",
  "Photo Match": "/polishes/match/",
  "Gap Map": "/polishes/gaps/",
  Places: "/polishes/places/",
  "Mani Log": "/manis/",
  "Add Polish": "/polishes/new/",
  Admin: "/admin/",
  Account: "/account/",
};

const SETS: { name: string; features: UserFeatures; admin: boolean; bar: string[]; more: string[] }[] = [
  {
    name: "every feature, admin",
    features: allUserFeatures(true),
    admin: true,
    bar: ["Dashboard", "Polishes", "Rapid Add", "Looks"],
    more: ["Color Search", "Photo Match", "Gap Map", "Places", "Mani Log", "Add Polish", "Admin", "Account"],
  },
  {
    name: "every feature, not an admin",
    features: allUserFeatures(true),
    admin: false,
    bar: ["Dashboard", "Polishes", "Rapid Add", "Looks"],
    more: ["Color Search", "Photo Match", "Gap Map", "Places", "Mani Log", "Add Polish", "Account"],
  },
  {
    name: "the beta's set, admin",
    features: allUserFeatures(false),
    admin: true,
    bar: ["Dashboard", "Polishes", "Rapid Add", "Color Search", "Admin"],
    more: [],
  },
  {
    name: "the beta's set, not an admin",
    features: allUserFeatures(false),
    admin: false,
    bar: ["Dashboard", "Polishes", "Rapid Add", "Color Search"],
    more: [],
  },
];

const nav = (page: Page) => page.getByRole("navigation", { name: "Main" }).filter({ visible: true });
const moreButton = (page: Page) => nav(page).getByRole("button", { name: /^More/ });
const sheet = (page: Page) => page.getByRole("dialog", { name: "More" });

async function setUp(page: Page, { features, admin }: { features: UserFeatures; admin: boolean }) {
  await page.addInitScript((role) => localStorage.setItem("swatchwatch:dev-role", role), admin ? "admin" : "user");
  await page.route("**/api/config/flags", (route) =>
    route.fulfill({ json: { flags: { shareableWishlist: false, shareableLooks: false, bottleCapture: true }, features } })
  );
}

/** What is on top at the middle of the element is the element itself, or in it. */
const isOnTop = (element: Locator) =>
  element.evaluate((node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });

for (const set of SETS) {
  test.describe(set.name, () => {
    test.beforeEach(({ page }) => setUp(page, set));

    test("every place is there, readable, 44 px, and one or two taps away with its page marked", async ({ page }) => {
      await page.goto("/dashboard/");
      await expect(nav(page).getByRole("link")).toHaveText(set.bar);
      await expect(moreButton(page)).toHaveCount(set.more.length > 0 ? 1 : 0);

      for (const name of [...set.bar, ...set.more]) {
        const behindMore = set.more.includes(name);
        if (behindMore) {
          await moreButton(page).tap();
          await expect(sheet(page).getByRole("link")).toHaveText(set.more);
        }
        const link = (behindMore ? sheet(page) : nav(page)).getByRole("link", { name, exact: true });
        await expect(link, name).toBeInViewport({ ratio: 1 });
        const box = (await link.boundingBox())!;
        expect(Math.min(box.width, box.height), name).toBeGreaterThanOrEqual(44);
        await link.tap();
        await expect(page).toHaveURL((url) => url.pathname === PATHS[name].split("?")[0]);
        await expect(sheet(page)).toHaveCount(0);
        await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();

        // Where you are: one mark in the bar, and in the sheet the page itself.
        const marked = nav(page).locator('[aria-current="page"]');
        if (behindMore) {
          await expect(marked).toHaveCount(0);
          await expect(moreButton(page)).toHaveAccessibleName(`More (${name} is open)`);
          await moreButton(page).tap();
          await expect(sheet(page).locator('[aria-current="page"]')).toHaveText([name]);
          await page.keyboard.press("Escape");
          await expect(sheet(page)).toHaveCount(0);
        } else {
          await expect(marked).toHaveText([name]);
          if (set.more.length > 0) await expect(moreButton(page)).toHaveAccessibleName("More");
        }
      }
    });

    for (const width of [320, 360, 375]) {
      test(`at ${width} px no name touches another, and nothing scrolls sideways`, async ({ page }) => {
        await page.setViewportSize({ width, height: 640 });
        for (const path of ["/dashboard/", "/rapid-add/"]) {
          await page.goto(path);
          await expect(nav(page).getByRole("link")).toHaveText(set.bar);
          const places = await nav(page).locator("a, button").evaluateAll((elements) =>
            elements.map((element) => {
              const text = document.createRange();
              text.selectNodeContents([...element.childNodes].find((node) => node.nodeType === Node.TEXT_NODE)!);
              const { left, right } = text.getBoundingClientRect();
              return { name: element.textContent, left, right };
            })
          );
          for (const [index, place] of places.slice(1).entries()) {
            expect(place.left - places[index].right, `${path}: ${places[index].name} | ${place.name}`).toBeGreaterThanOrEqual(3);
          }
          // Below 360 px the row in Rapid Add's header scrolls; the bar always fits.
          if (path !== "/rapid-add/" || width >= 360) {
            const end = path === "/rapid-add/" ? (await page.getByRole("button", { name: /^Account menu/ }).boundingBox())!.x : width;
            expect(places.at(-1)!.right, path).toBeLessThanOrEqual(end);
          }
          expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(width);
        }
      });
    }
  });
}

test.describe("the bar and the page", () => {
  test.beforeEach(({ page }) => setUp(page, SETS[0]));

  test("stays in place on a long page and covers none of its end", async ({ page }) => {
    for (const path of ["/polishes/", "/dashboard/", "/polishes/looks/", "/polishes/search/"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.waitForLoadState("networkidle").catch(() => {});
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect(nav(page).getByRole("link", { name: "Rapid Add", exact: true })).toBeInViewport({ ratio: 1 });
      const bar = (await nav(page).boundingBox())!;
      expect(bar.y + bar.height, path).toBe(812);
      const end = await page.locator("main > :last-child").evaluate((element) => element.getBoundingClientRect().bottom);
      expect(end, path).toBeLessThanOrEqual(bar.y);
    }
  });

  test("a control reached with the keyboard is never under the bar", async ({ page }) => {
    await page.goto("/polishes/?status=owned");
    await expect(page.getByTestId("polish-card").first()).toBeVisible();
    const bar = (await nav(page).boundingBox())!;
    await page.locator("main").focus();
    for (let step = 0; step < 40; step += 1) {
      await page.keyboard.press("Tab");
      const focused = await page.evaluate(() => {
        const element = document.activeElement!;
        const { top, bottom } = element.getBoundingClientRect();
        return { inMain: element.closest("main") !== null, top, bottom, name: element.textContent };
      });
      if (!focused.inMain) break;
      expect(focused.bottom, focused.name ?? "").toBeLessThanOrEqual(bar.y);
      expect(focused.top, focused.name ?? "").toBeGreaterThanOrEqual(56);
    }
  });

  test("goes while the on-screen keyboard is up", async ({ page }) => {
    await page.goto("/polishes/");
    await expect(nav(page)).toBeVisible();
    const keyboard = (height: number) =>
      page.evaluate((covered) => {
        const { visualViewport, innerHeight } = window;
        Object.defineProperty(visualViewport, "height", { configurable: true, get: () => innerHeight - covered });
        visualViewport!.dispatchEvent(new Event("resize"));
      }, height);
    // The browser's own toolbar is not a keyboard.
    await keyboard(80);
    await expect(nav(page)).toBeVisible();
    await keyboard(320);
    await expect(page.locator("[data-phone-bar]")).toBeHidden();
    await keyboard(0);
    await expect(nav(page)).toBeVisible();
  });

  test("Back closes the More sheet and stays on the page, and it opens on its first place", async ({ page }) => {
    await page.goto("/dashboard/");
    await nav(page).getByRole("link", { name: "Looks", exact: true }).tap();
    await expect(page).toHaveURL(/looks/);
    await moreButton(page).tap();
    await expect(sheet(page).getByRole("link", { name: "Color Search" })).toBeFocused();
    await page.goBack();
    await expect(sheet(page)).toHaveCount(0);
    await expect(page).toHaveURL(/looks/);
    await page.goBack();
    await expect(page).toHaveURL(/dashboard/);
    // And it stays closed on the way back to the page it was opened on.
    await page.goForward();
    await expect(page).toHaveURL(/looks/);
    await expect(page).toHaveTitle(/^Looks/);
    await page.waitForTimeout(500);
    await expect(sheet(page)).toHaveCount(0);
  });

  test("a feature switched off leaves the open sheet", async ({ page }) => {
    let features = allUserFeatures(true);
    await page.route("**/api/config/flags", (route) => route.fulfill({ json: { features } }));
    await page.goto("/dashboard/");
    await moreButton(page).tap();
    await expect(sheet(page).getByRole("link", { name: "Gap Map" })).toBeVisible();
    features = { ...features, gapMap: false };
    await expect(sheet(page).getByRole("link", { name: "Gap Map" })).toHaveCount(0, { timeout: 30_000 });
    await expect(sheet(page).getByRole("link", { name: "Photo Match" })).toBeVisible();
  });

  test("is not on Rapid Add, whose shutter keeps the bottom of a small phone", async ({ page, context }) => {
    await context.grantPermissions(["camera"]);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/rapid-add/");
    await expect(page.locator("[data-phone-bar]")).toHaveCount(0);
    await expect(nav(page).locator('[aria-current="page"]')).toHaveText(["Rapid Add"]);
    const capture = page.getByRole("button", { name: "Capture", exact: true });
    await expect(capture).toBeInViewport({ ratio: 1 });
    expect(await isOnTop(capture)).toBe(true);
  });

  test("the account page is marked on the account button where there is no More", async ({ page }) => {
    await setUp(page, SETS[3]);
    await page.goto("/account/");
    await expect(page.getByRole("button", { name: /^Account menu/ })).toHaveAttribute("aria-current", "page");
  });
});

test("the desktop has the sidebar and no bar", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
  const page = await context.newPage();
  await setUp(page, SETS[0]);
  await page.goto("/polishes/gaps/");
  await expect(nav(page)).toHaveCount(1);
  await expect(nav(page).getByRole("link")).toHaveText([...SETS[0].bar, ...SETS[0].more.slice(0, -1)]);
  await expect(nav(page).locator('[aria-current="page"]')).toHaveText(["Gap Map"]);
  await expect(page.getByRole("button", { name: /^More/ })).toHaveCount(0);
  await context.close();
});

test("no place turns into another one while the features are not known yet (#1042)", async ({ page }) => {
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/config/flags", async (route) => {
    await held;
    await route.fulfill({ json: { features: allUserFeatures(true) } });
  });
  await page.goto("/dashboard/");
  const links = nav(page).getByRole("link");
  await expect(links).toHaveText(["Dashboard", "Polishes", "Rapid Add"]);
  // What needs no feature can be reached meanwhile (#1042).
  await moreButton(page).tap();
  const sheet = page.getByRole("dialog", { name: "More" });
  await expect(sheet.getByRole("link")).toContainText(["Color Search", "Account"]);
  const before = await links.evaluateAll((all) => all.map((link) => Math.round(link.getBoundingClientRect().x)));
  answer();
  // The sheet stays as it is under the finger; the answer shows once it is closed.
  await page.waitForTimeout(300);
  await expect(sheet.getByRole("link", { name: "Photo Match" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(links).toHaveText(["Dashboard", "Polishes", "Rapid Add", "Looks"]);
  const after = await links.evaluateAll((all) => all.map((link) => Math.round(link.getBoundingClientRect().x)));
  for (const [index, x] of before.entries()) expect(Math.abs(after[index] - x)).toBeLessThanOrEqual(6);
  // Known from now on: another visit shows them at once.
  await page.reload();
  await expect(links).toHaveText(["Dashboard", "Polishes", "Rapid Add", "Looks"]);
});
