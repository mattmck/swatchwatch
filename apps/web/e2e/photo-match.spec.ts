import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { allUserFeatures } from "swatchwatch-shared";

/** Photo Match (#105, #989) with the API answered here; the photo is prepared by the real browser code. */
const PHOTO = path.join(__dirname, "fixtures", "bottle-front.jpg");
const HEIC_PHOTO = path.join(__dirname, "fixtures", "bottle-front.heic");
const PINK = "#C2185B";
const BLUE = "#1F6FB2";
const COLORS = [
  { hex: PINK, fraction: 0.6, kind: "color" },
  { hex: BLUE, fraction: 0.3, kind: "color" },
  { hex: "#F4F1EC", fraction: 0.1, kind: "light" },
];

const row = (
  id: string,
  name: string,
  hexes: Record<string, string>,
  confidence: string,
  { matchedColor = PINK, distance = 0.01, ...polish }: Record<string, unknown> = {}
) => ({
  polish: {
    id,
    shadeId: id,
    brand: "OPI",
    name,
    color: name,
    ...hexes,
    finishes: ["creme"],
    status: "owned" as string | null,
    quantity: 1 as number | null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...polish,
  },
  matchedColor,
  distance,
  confidence,
});
type Row = ReturnType<typeof row>;

const NOT_OWNED = { status: null, quantity: null };
const OWNED: Row[] = [
  row("1", "Hot Pink", { vendorHex: "#C2185C" }, "high"),
  row("2", "Mirage", { nameHex: "#C2185C" }, "low"),
  row("3", "Deep Sea", { detectedHex: "#1F6FB3" }, "high", { matchedColor: BLUE }),
];
const CATALOG: Row[] = [
  row("11", "Catalog Pink", { vendorHex: "#C3195C" }, "high", NOT_OWNED),
  row("12", "Catalog Blue", { vendorHex: "#2070B3" }, "high", { matchedColor: BLUE, ...NOT_OWNED }),
];
const LOOSE: Row[] = [row("21", "Far Away", { vendorHex: "#C8B560" }, "low", { distance: 0.3, status: "wishlist" })];

interface MatchRequest {
  image: string;
  scope: string;
  finishes?: string[];
}

interface Mock {
  /** Every match request, in order. */
  matches: MatchRequest[];
  /** Every inventory change, as "id status". */
  updates: string[];
  byScope: Record<string, Row[]>;
  /** Scopes whose match answers with this status. */
  fail: Record<string, number>;
  ownedCount: number;
  dupes: unknown[];
}

async function mockApi(page: Page, features = allUserFeatures(true)): Promise<Mock> {
  const mock: Mock = {
    matches: [],
    updates: [],
    byScope: { owned: OWNED, wishlist: LOOSE, catalog: CATALOG },
    fail: {},
    ownedCount: 3,
    dupes: [],
  };
  const all = () => Object.values(mock.byScope).flat();
  await page.route("**/api/config/flags", (route) => route.fulfill({ json: { features } }));
  await page.route("**/api/polishes?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const owned = query.get("status") === "owned";
    return route.fulfill({ json: { polishes: [], total: owned ? mock.ownedCount : 0, page: 1, pageSize: 1 } });
  });
  await page.route("**/api/polishes/match-image", (route) => {
    const body = route.request().postDataJSON() as MatchRequest;
    mock.matches.push(body);
    const status = mock.fail[body.scope];
    if (status) return route.fulfill({ status, json: { error: "Failed to match polishes" } });
    const matches = mock.byScope[body.scope];
    return route.fulfill({
      json: {
        extractedColors: COLORS,
        matches,
        colorMatches: COLORS.map(({ hex }) => ({ hex, matches: matches.filter((match) => match.matchedColor === hex) })),
        candidateCount: matches.length,
        scope: body.scope,
      },
    });
  });
  await page.route(/\/api\/polishes\/\d+(\/dupes)?$/, (route) => {
    const request = route.request();
    if (request.url().endsWith("/dupes")) {
      const { dupes } = mock;
      return route.fulfill({
        json: { target: { displayHex: PINK, finishes: [] }, dupes, dupeCount: dupes.length, highCount: dupes.length, candidateCount: 3 },
      });
    }
    const id = new URL(request.url()).pathname.split("/").pop();
    const polish = { ...all().find((match) => match.polish.id === id)!.polish, ...(request.postDataJSON() ?? {}) };
    if (request.method() === "PUT") mock.updates.push(`${id} ${polish.status}`);
    return route.fulfill({ json: polish });
  });
  return mock;
}

const choose = (page: Page, file: string | { name: string; mimeType: string; buffer: Buffer } = PHOTO) =>
  page.locator("input[type=file]").first().setInputFiles(file);
const result = (page: Page, name: string | RegExp) => page.getByRole("link", { name });
/** Next's own route announcer is an alert too. */
const alerts = (page: Page) => page.locator('[role="alert"]:not(#__next-route-announcer__)');
const box = (page: Page) => page.getByRole("application", { name: "Area to match" });

for (const device of [
  { name: "phone", viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true },
  { name: "desktop", viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false },
]) {
  const { name, ...use } = device;
  test.describe(name, () => {
    test.use(use);

    test("every row shows the polish's color beside the photo's, in words too", async ({ page }) => {
      await mockApi(page);
      await page.goto("/polishes/match/");
      await expect(page.getByText("Start with a photo")).toBeVisible();
      await expect(page.getByText("You can also drop one here.")).toBeVisible({ visible: !use.hasTouch });
      await choose(page);

      const measured = result(page, /Hot Pink/);
      await expect(measured).toContainText("98%");
      for (const link of [measured, result(page, /Mirage/), result(page, /Deep Sea/)]) {
        const pair = link.getByTestId("color-pair");
        await expect(pair).toBeVisible();
        expect(await pair.evaluate((el) => [...el.children].filter((half) => half.getBoundingClientRect().width > 20).length)).toBe(2);
      }
      const halves = measured.getByTestId("color-pair").locator("span");
      await expect(halves.nth(0)).toHaveCSS("background-color", "rgb(194, 24, 91)");
      await expect(halves.nth(1)).toHaveCSS("background-color", "rgb(194, 24, 92)");
      await expect(measured.getByRole("img", { name: "Photo color: pink. Polish color: pink." })).toBeVisible();
      // A color guessed from the name says so instead of showing a match % (#848).
      await expect(result(page, /Mirage/)).toContainText("Estimated color");
      await expect(result(page, /Mirage/)).not.toContainText("%");
      await expect(page.locator("main")).not.toContainText(/#[0-9a-f]{6}/i);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

      if (!use.hasTouch) return;
      const small = await page.locator("main").locator("button, a, summary, [role=combobox]").evaluateAll((controls) =>
        controls
          .map((el) => ({ name: el.getAttribute("aria-label") ?? el.textContent, box: el.getBoundingClientRect() }))
          .filter(({ box: { width, height } }) => width > 0 && height > 0 && (width < 43.5 || height < 43.5))
          .map((control) => control.name)
      );
      expect(small).toEqual([]);
    });

    test("a color can be left out and brought back without another upload", async ({ page }) => {
      const mock = await mockApi(page);
      await page.goto("/polishes/match/");
      await choose(page);
      const pink = page.getByRole("button", { name: "Pink, 60% of the photo" });
      await expect(pink).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("button", { name: "White, 10% of the photo, left out: background" })).toHaveAttribute("aria-pressed", "false");
      await pink.click();
      await expect(result(page, /Hot Pink/)).toHaveCount(0);
      await expect(result(page, /Deep Sea/)).toBeVisible();
      await pink.click();
      await expect(result(page, /Hot Pink/)).toBeVisible();
      expect(mock.matches).toHaveLength(1);
    });

    test("the three scopes ask for their own matches", async ({ page }) => {
      const mock = await mockApi(page);
      await page.goto("/polishes/match/");
      await choose(page);
      await expect(page.getByRole("heading", { name: "Matches in your collection" })).toBeVisible();
      await expect(result(page, /Hot Pink/)).toBeVisible();

      await page.getByRole("button", { name: "Wishlist", exact: true }).click();
      await expect(result(page, /Far Away/)).toContainText("Loose");
      await expect(page.getByText("Nothing on your wishlist is close to these colors.")).toBeVisible();
      await page.getByRole("button", { name: "Search the whole catalog" }).click();
      await expect(result(page, /Catalog Pink/)).toBeVisible();
      await expect(page).toHaveURL(/\/polishes\/match\/\?scope=catalog$/);
      // Seen before: no new upload.
      await page.getByRole("button", { name: "My collection" }).click();
      await expect(result(page, /Hot Pink/)).toBeVisible();
      expect(mock.matches.map((request) => request.scope)).toEqual(["owned", "wishlist", "catalog"]);
    });

    test("a failed match stays with its own filter, and can be tried again", async ({ page }) => {
      const mock = await mockApi(page);
      mock.fail.wishlist = 500;
      await page.goto("/polishes/match/");
      await choose(page);
      await expect(result(page, /Hot Pink/)).toBeVisible();
      await page.getByRole("button", { name: "Wishlist", exact: true }).click();
      await expect(alerts(page)).toContainText("Your photo couldn’t be matched just now.");
      await expect(alerts(page)).not.toContainText("Failed to match");

      await page.getByRole("button", { name: "My collection" }).click();
      await expect(result(page, /Hot Pink/)).toBeVisible();
      await expect(alerts(page)).toHaveCount(0);

      await page.getByRole("button", { name: "Wishlist", exact: true }).click();
      await expect(alerts(page)).toBeVisible();
      mock.fail = {};
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(result(page, /Far Away/)).toBeVisible();
      await expect(alerts(page)).toHaveCount(0);
    });

    test("a HEIC photo is converted, and one that cannot be read is refused plainly", async ({ page }) => {
      const mock = await mockApi(page);
      await page.goto("/polishes/match/");
      const broken = { name: "IMG_1.heic", mimeType: "image/heic", buffer: Buffer.from("not a photo") };
      await choose(page, broken);
      await expect(alerts(page)).toContainText("HEIC");
      expect(mock.matches).toHaveLength(0);

      await choose(page, HEIC_PHOTO);
      await expect(result(page, /Hot Pink/)).toBeVisible();
      await expect(alerts(page)).toHaveCount(0);
      expect(mock.matches[0].image).toMatch(/^data:image\/jpeg;base64,/);

      // The next file cannot be read: the results of the photo on screen stay.
      await choose(page, broken);
      await expect(alerts(page)).toContainText("HEIC");
      await expect(result(page, /Hot Pink/)).toBeVisible();
    });

    test("an area can be placed with the keyboard alone", async ({ page }) => {
      const mock = await mockApi(page);
      await page.goto("/polishes/match/");
      await choose(page);
      await expect(result(page, /Hot Pink/)).toBeVisible();
      const pick = page.getByRole("button", { name: "Pick an area" });
      await pick.focus();
      await page.keyboard.press("Enter");
      await expect(box(page)).toBeFocused();
      await expect(box(page)).toHaveAttribute("style", /left: 25%; top: 25%; width: 50%; height: 50%/);
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Shift+ArrowLeft");
      await expect(box(page)).toHaveAttribute("style", /left: 30%; top: 30%; width: 45%; height: 50%/);
      await expect(page.getByText("Middle of the photo, 45% wide and 50% tall")).toBeAttached();
      await page.keyboard.press("Escape");
      await expect(box(page)).toHaveCount(0);
      await expect(pick).toBeFocused();
      expect(mock.matches).toHaveLength(1);

      await page.keyboard.press("Enter");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await expect(page.getByText("Matching the area you picked.")).toBeVisible();
      await expect(result(page, /Hot Pink/)).toBeVisible();
      expect(mock.matches).toHaveLength(2);
      expect(mock.matches[1].image.length).toBeLessThan(mock.matches[0].image.length);

      // Changing it starts from the whole photo and the same box.
      await page.getByRole("button", { name: "Change the area" }).click();
      await expect(box(page)).toHaveAttribute("style", /left: 25%; top: 30%/);
      await page.getByRole("button", { name: "Cancel" }).click();
      await page.getByRole("button", { name: "Use the whole photo" }).click();
      await expect(page.getByRole("button", { name: "Pick an area" })).toBeVisible();
      await expect.poll(() => mock.matches.length).toBe(3);
    });

    test("the photo's colors open in Color Search, and the way back keeps the match", async ({ page }) => {
      const mock = await mockApi(page);
      await page.goto("/polishes/match/?scope=catalog");
      await choose(page);
      await page.getByRole("link", { name: "Open these colors in Color Search" }).click();
      await expect(page).toHaveURL(/\/polishes\/search\/?\?color=C2185B&harmony=all&focus=C2185B%2C1F6FB2&returnTo=/);
      await page.getByRole("link", { name: "Back to Photo Match" }).click();
      await expect(result(page, /Catalog Pink/)).toBeVisible();
      await expect(page.getByRole("img", { name: "Your photo" })).toBeVisible();

      await page.getByRole("link", { name: "Open Blue in Color Search" }).click();
      await expect(page).toHaveURL(/\/polishes\/search\/?\?color=1F6FB2&focus=1F6FB2&returnTo=/);
      await page.goBack();
      await expect(result(page, /Catalog Pink/)).toBeVisible();
      expect(mock.matches).toHaveLength(1);
    });

    test("the filters and the photo survive a look at a dupe from the warning", async ({ page }) => {
      const mock = await mockApi(page);
      mock.dupes = [
        {
          shadeId: "1", brand: "OPI", name: "Hot Pink", finishes: ["creme"], displayHex: "#C2185C", displayHexSource: "vendor",
          distance: 0.01, colorGrade: "high", grade: "high", finishCompatibility: "same",
        },
      ];
      await page.goto("/polishes/match/?scope=catalog&view=list");
      await choose(page);
      const wish = page.getByRole("button", { name: "Add OPI Catalog Pink to wishlist" });
      await wish.click();
      const dialog = page.getByTestId("add-guard-dialog");
      await dialog.getByRole("link", { name: /Hot Pink/ }).click();
      await expect(page).toHaveURL(/\/polishes\/detail\/?\?id=1&returnTo=%2Fpolishes%2Fmatch%3Fscope%3Dcatalog%26view%3Dlist/);
      await page.locator("main").getByRole("link", { name: "Photo Match", exact: true }).click();
      await expect(page).toHaveURL(/\/polishes\/match\/?\?scope=catalog&view=list/);
      await expect(result(page, /Catalog Pink/)).toBeVisible();

      await wish.click();
      await dialog.getByRole("button", { name: "Wishlist anyway" }).click();
      await expect(page.getByRole("button", { name: "Remove OPI Catalog Pink from wishlist" })).toBeVisible();
      await expect.poll(() => mock.updates).toEqual(["11 wishlist"]);
    });

    test("an empty collection leads to Rapid Add or the whole catalog, never to a hidden form", async ({ page }) => {
      const mock = await mockApi(page, { ...allUserFeatures(true), manualAdd: false });
      mock.ownedCount = 0;
      mock.byScope.owned = [];
      await page.goto("/polishes/match/");
      const main = page.locator("main");
      await expect(main.getByRole("link", { name: "Scan a bottle" })).toHaveAttribute("href", /^\/rapid-add/);
      await choose(page);
      await expect(page.getByText("No colors in your collection yet")).toBeVisible();
      await expect(main.getByRole("link", { name: "Scan a bottle" })).toHaveAttribute("href", /^\/rapid-add/);
      await expect(main.locator('a[href*="/polishes/new"]')).toHaveCount(0);
      await main.getByRole("button", { name: "Search the whole catalog" }).click();
      await expect(result(page, /Catalog Pink/)).toBeVisible();
    });

    test("a reload keeps the filters", async ({ page }) => {
      await mockApi(page);
      await page.goto("/polishes/match/");
      await choose(page);
      await page.getByRole("button", { name: "Whole catalog" }).click();
      await page.getByRole("button", { name: "All matches" }).click();
      await expect(page.getByText(/^Top 2 of 2 catalog polishes: close matches first/)).toBeVisible();
      await page.reload();
      await expect(page).toHaveURL(/\/polishes\/match\/\?scope=catalog&view=list$/);
      await expect(page.getByText("Start with a photo")).toBeVisible();
      await choose(page);
      await expect(page.getByText(/^Top 2 of 2 catalog polishes/)).toBeVisible();
    });
  });
}

test.describe("touch", () => {
  /** One finger, through the browser's own input handling (scrolling included). */
  async function finger(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
    const client = await page.context().newCDPSession(page);
    const send = (type: "touchStart" | "touchMove" | "touchEnd", points: { x: number; y: number }[]) =>
      client.send("Input.dispatchTouchEvent", { type, touchPoints: points });
    await send("touchStart", [from]);
    for (let step = 1; step <= 10; step++) {
      await send("touchMove", [{ x: from.x + ((to.x - from.x) * step) / 10, y: from.y + ((to.y - from.y) * step) / 10 }]);
    }
    await send("touchEnd", []);
    await client.detach();
  }
  const photoBox = async (page: Page) => (await page.getByRole("img", { name: "Your photo" }).boundingBox())!;

  test("a finger on the photo scrolls the page, until an area is being picked", async ({ page }) => {
    const mock = await mockApi(page);
    await page.goto("/polishes/match/");
    await choose(page);
    await expect(result(page, /Hot Pink/)).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    let photo = await photoBox(page);
    const middle = () => ({ x: photo.x + photo.width / 2, y: photo.y + photo.height / 2 });
    await finger(page, middle(), { x: middle().x, y: middle().y - 200 });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByRole("button", { name: "Pick an area" }).tap();
    await expect(box(page)).toBeVisible();
    await expect(page.getByRole("img", { name: "Your photo" })).toBeInViewport({ ratio: 1 });
    const before = await page.evaluate(() => window.scrollY);
    photo = await photoBox(page);
    // The box follows the finger, and the page stays.
    await finger(page, middle(), { x: middle().x, y: middle().y - photo.height * 0.2 });
    await expect(box(page)).toHaveAttribute("style", /left: 25%; top: 5(\.\d+)?%; width: 50%; height: 50%/);
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
    // A corner resizes it, a tap elsewhere brings it there.
    const corner = { x: photo.x + photo.width * 0.75, y: photo.y + photo.height * 0.55 };
    await finger(page, corner, { x: corner.x - photo.width * 0.25, y: corner.y - photo.height * 0.25 });
    await expect(box(page)).toHaveAttribute("style", /width: (24|25)(\.\d+)?%; height: (24|25)(\.\d+)?%/);
    await page.touchscreen.tap(photo.x + photo.width * 0.8, photo.y + photo.height * 0.8);
    await expect(page.getByText(/^Bottom right of the photo, 2[45]% wide/)).toBeAttached();
    await page.getByRole("button", { name: "Larger" }).tap();
    await page.getByRole("button", { name: "Match this area" }).tap();
    await expect(page.getByText("Matching the area you picked.")).toBeVisible();
    await expect(result(page, /Hot Pink/)).toBeVisible();
    expect(mock.matches).toHaveLength(2);
  });
});
