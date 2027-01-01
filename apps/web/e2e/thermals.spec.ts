import { expect, test, type Page } from "@playwright/test";
import { THERMAL_WORDS, allUserFeatures, nearestDistance, type ExtraColor } from "swatchwatch-shared";

/** Thermals in two colors, wherever a user meets them (#1070), and nothing of it while `multiColor` is off. */
const PLUM = "#4B1F47";
const PINK = "#F4C2C2";
const shade = (id: number, name: string, vendorHex: string, finishes: string[], status: string | null, extraColors: ExtraColor[] | null = null) => ({
  id: String(id), shadeId: String(id), inventoryItemId: status ? String(id) : undefined, brand: "Mooncat", name, color: "", vendorHex, finishes,
  productCategory: "color", status, quantity: status ? 1 : null, extraColors,
  createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
});
const THERMAL = shade(1, "Broken Promises", PLUM, ["thermal", "holographic"], "owned", [{ hex: PINK, role: "warm" }]);
const UNLABELED = shade(2, "Never Found It", "#2A6FB0", ["thermal"], "owned");
const CREME = shade(3, "Rose Creme", "#F2C6C8", ["creme"], null);
const ALL = [THERMAL, UNLABELED, CREME];
const BOTH = "Dark purple when cold, pale pink when warm";

/** The API over three polishes, ranked by the shared rule as the real one ranks. */
async function mockApi(page: Page, multiColor: boolean) {
  await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: { error: "none" } }));
  await page.route("**/api/config/flags", (route) => route.fulfill({ json: { features: { ...allUserFeatures(true), multiColor } } }));
  await page.route("**/api/catalog/gap-squares", (route) => route.fulfill({ json: { squares: {} } }));
  await page.route("**/api/catalog/nearest-colors?*", (route) =>
    route.fulfill({ json: { colors: new URL(route.request().url()).searchParams.get("hex")!.split(",").map((hex) => ({ hex: `#${hex}`, nearest: null })) } })
  );
  await page.route("**/api/polishes?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const owned = query.get("status") === "owned" || query.get("availability") === "owned";
    let rows: object[] = query.has("gap") ? [] : ALL.filter((polish) => !owned || polish.status === "owned");
    if (query.has("nearHex")) {
      rows = (rows as typeof ALL)
        .map((polish) => ({ polish, near: nearestDistance(polish, `#${query.get("nearHex")!.split(",")[0]}`)! }))
        .sort((a, b) => a.near.distance - b.near.distance)
        .map(({ polish, near }) => ({ ...polish, colorDistance: near.distance, colorDistanceRole: near.role }));
    }
    return route.fulfill({ json: { polishes: rows, total: rows.length, page: 1, pageSize: 120 } });
  });
  await page.route(/\/api\/polishes\/\d+$/, (route) => route.fulfill({ json: ALL.find(({ id }) => route.request().url().endsWith(`/${id}`)) }));
}

const results = (page: Page) => page.getByRole("main").getByRole("link").filter({ hasText: "Mooncat" });
const twoColored = (page: Page) => page.getByRole("main").locator("[data-two-colors]:visible");

for (const { name, ...use } of [
  { name: "phone", viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true },
  { name: "desktop", viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false },
]) {
  test.describe(name, () => {
    test.use(use);

    test("a search by the second color finds the thermal first and says which state matched", async ({ page }) => {
      await mockApi(page, true);
      await page.goto(`/polishes/search/?color=${PINK.slice(1)}`);
      await expect(results(page).first()).toContainText("Broken Promises");
      await expect(results(page).first()).toContainText("Matches when warm");
      await expect(results(page).first()).toContainText("100%");
      await expect(results(page).first()).toContainText(BOTH);
      await expect(page.getByText("Matches when warm")).toHaveCount(1);
      // Two flat halves: both colors are in the paint, with nothing drawn over them but the gloss.
      const tip = results(page).first().locator("[data-two-colors]");
      expect(await tip.evaluate((el) => getComputedStyle(el).backgroundImage)).toBe(
        "linear-gradient(to right bottom, rgb(75, 31, 71) 50%, rgb(244, 194, 194) 50%)"
      );
      await expect(tip).toHaveAttribute("data-paint", "creme");

      // Ranked in the browser, over the collection: the same order, the same words.
      await page.getByRole("button", { name: "My Collection" }).click();
      await expect(results(page)).toHaveCount(2);
      await expect(results(page).first()).toContainText("Matches when warm");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

      await page.goto(`/polishes/search/?color=${PLUM.slice(1)}`);
      await expect(results(page).first()).toContainText("Broken Promises");
      await expect(page.getByText(/^Matches when/)).toHaveCount(0);
    });

    test("the list marks every thermal, and paints the labeled one in two halves", async ({ page }) => {
      await mockApi(page, true);
      await page.goto("/polishes/");
      await expect(page.getByRole("img", { name: BOTH }).filter({ visible: true })).toBeVisible();
      await expect(page.getByText(THERMAL_WORDS).filter({ visible: true })).toHaveCount(2);
      await expect(twoColored(page)).toHaveCount(1);
    });

    test("the polish page names both colors, and only the finish where no second color is known", async ({ page }) => {
      await mockApi(page, true);
      await page.goto("/polishes/detail/?id=1");
      const words = page.getByTestId("polish-words");
      await expect(words).toContainText(`${THERMAL_WORDS}. ${BOTH}.`);
      await expect(page.getByTestId("polish-other-color")).toHaveCSS("background-color", "rgb(244, 194, 194)");
      await page.goto("/polishes/detail/?id=2");
      await expect(words).toContainText(THERMAL_WORDS);
      await expect(words).not.toContainText("when cold");
      await expect(page.getByTestId("polish-other-color")).toHaveCount(0);
    });

    test("the Gap Map counts it once, on the square of its first color", async ({ page }) => {
      await mockApi(page, true);
      await page.goto("/polishes/gaps/");
      const square = page.getByRole("button", { name: /^Pinks\/Magentas, medium dark: 1 owned/ });
      await expect(square).toBeVisible();
      await expect(page.getByRole("button", { name: /[1-9] owned/ })).toHaveCount(2);
      await square.click();
      await expect(page.getByRole("listitem").filter({ hasText: "Broken Promises" })).toContainText(BOTH);
      await expect(twoColored(page)).toHaveCount(1);
    });

    test("with the feature off there is one color and no word about it", async ({ page }) => {
      await mockApi(page, false);
      for (const path of ["/polishes/", "/polishes/detail/?id=1", "/polishes/gaps/", `/polishes/search/?color=${PINK.slice(1)}`]) {
        await page.goto(path);
        const loaded = path.includes("gaps") ? page.getByRole("button", { name: /: 1 owned/ }) : page.getByRole("main").getByText("Broken Promises");
        await expect(loaded.filter({ visible: true }).first()).toBeVisible();
        await expect(page.locator("[data-two-colors]")).toHaveCount(0);
        await expect(page.getByTestId("polish-other-color")).toHaveCount(0);
        await expect(page.getByText(/changes color with temperature|when warm/)).toHaveCount(0);
      }
    });
  });
}
