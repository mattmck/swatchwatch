import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { allUserFeatures, generateHarmonyColors } from "swatchwatch-shared";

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
  /** Holds back the answers to match requests while set. */
  hold: Promise<void> | null;
  /** Scopes whose match answers with this status. */
  fail: Record<string, number>;
  ownedCount: number;
  dupes: unknown[];
  /** The colors of every `nearHex` request (Color Search). */
  near: string[];
}

async function mockApi(page: Page, features = allUserFeatures(true)): Promise<Mock> {
  const mock: Mock = {
    matches: [],
    updates: [],
    // Copies: an inventory change is kept, as the API does.
    byScope: structuredClone({ owned: OWNED, wishlist: LOOSE, catalog: CATALOG }),
    hold: null,
    fail: {},
    ownedCount: 3,
    dupes: [],
    near: [],
  };
  const all = () => Object.values(mock.byScope).flat();
  await page.route("**/api/config/flags", (route) => route.fulfill({ json: { features } }));
  await page.route("**/api/polishes?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.has("nearHex")) {
      mock.near.push(query.get("nearHex")!);
      const polishes = mock.byScope.catalog.map((match) => match.polish);
      return route.fulfill({ json: { polishes, total: polishes.length, page: 1, pageSize: 100 } });
    }
    const owned = query.get("status") === "owned";
    return route.fulfill({ json: { polishes: [], total: owned ? mock.ownedCount : 0, page: 1, pageSize: 1 } });
  });
  await page.route("**/api/polishes/match-image", async (route) => {
    const body = route.request().postDataJSON() as MatchRequest;
    mock.matches.push(body);
    await mock.hold;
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
    const { polish } = all().find((match) => match.polish.id === id)!;
    if (request.method() === "PUT") {
      Object.assign(polish, request.postDataJSON());
      mock.updates.push(`${id} ${polish.status}`);
    } else if (request.method() === "DELETE") {
      Object.assign(polish, { status: null, quantity: null });
      mock.updates.push(`${id} deleted`);
    }
    return route.fulfill({ json: polish });
  });
  return mock;
}

const choose = (page: Page, file: string | { name: string; mimeType: string; buffer: Buffer } = PHOTO) =>
  page.locator("input[type=file]").first().setInputFiles(file);
const result = (page: Page, name: string | RegExp) => page.getByRole("link", { name });
/** Next's own route announcer is an alert too. */
const alerts = (page: Page) => page.locator('[role="alert"]:not(#__next-route-announcer__)');
/** A 400 x 300 photo that says in each pixel where it is: red is how far right, green how far down. */
async function mapPhoto(page: Page) {
  const url = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 400, height: 300 });
    const context = canvas.getContext("2d")!;
    const pixels = context.createImageData(400, 300);
    for (let i = 0; i < 400 * 300; i++) {
      pixels.data.set([((i % 400) / 400) * 255, (Math.floor(i / 400) / 300) * 255, 128, 255], i * 4);
    }
    context.putImageData(pixels, 0, 0);
    return canvas.toDataURL("image/png");
  });
  return { name: "map.png", mimeType: "image/png", buffer: Buffer.from(url.split(",")[1], "base64") };
}

/** Which part of `mapPhoto` was sent, in percent, read from its corner pixels. */
const sentArea = (page: Page, image: string) =>
  page.evaluate(async (src) => {
    const photo = Object.assign(new Image(), { src });
    await photo.decode();
    const { width, height } = photo;
    const context = Object.assign(document.createElement("canvas"), { width, height }).getContext("2d")!;
    context.drawImage(photo, 0, 0);
    const at = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data].map((value) => (value / 255) * 100);
    const [left, top] = at(0, 0);
    const [right, bottom] = at(width - 1, height - 1);
    return { left, top, width: right - left, height: bottom - top };
  }, image);

/** The box on the screen, in percent of the photo. */
const shownArea = (page: Page) =>
  box(page).evaluate((el) => {
    const { left, top, width, height } = (el as HTMLElement).style;
    return { left: parseFloat(left), top: parseFloat(top), width: parseFloat(width), height: parseFloat(height) };
  });

async function expectSent(page: Page, image: string, area: Awaited<ReturnType<typeof shownArea>>) {
  const sent = await sentArea(page, image);
  for (const side of ["left", "top", "width", "height"] as const) {
    expect(Math.abs(sent[side] - area[side]), `${side}: sent ${sent[side]}, shown ${area[side]}`).toBeLessThan(1.5);
  }
}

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

    test("a shop's list is shown as neither a collection nor a finish (#1132)", async ({ page }) => {
      const mock = await mockApi(page);
      const shop = { brand: "Mooncat", finish: "all-products", collection: "all-products" };
      mock.byScope.owned = [
        row("1", "Hot Pink", { vendorHex: "#C2185C" }, "high", { ...shop, finishes: ["thermal", "shimmer"] }),
        row("2", "Unsorted", { vendorHex: "#C2185D" }, "high", { ...shop, finishes: [] }),
        row("4", "Guess", { vendorHex: "#C2185F" }, "high", { finishes: [], detectedFinishes: ["creme"] }),
        row("3", "Real One", { vendorHex: "#1F6FB3" }, "high", { ...shop, matchedColor: BLUE, collection: "danse-macabre", finishes: ["creme"] }),
      ];
      await page.goto("/polishes/match/");
      await choose(page);
      const shown = (name: RegExp, text: string) => result(page, name).getByText(text).filter({ visible: true });
      if (use.hasTouch) {
        await expect(shown(/Hot Pink/, "Thermal, Shimmer")).toBeVisible();
        await expect(shown(/Guess/, "Guessed: Creme")).toBeVisible();
      } else {
        await expect(shown(/Hot Pink/, "Thermal").first()).toBeVisible();
        await expect(shown(/Hot Pink/, "Shimmer").first()).toBeVisible();
      }
      await expect(result(page, /Real One/)).toContainText("Mooncat · danse-macabre");
      await expect(result(page, /Unsorted/)).toContainText("Mooncat");
      await expect(page.getByRole("main")).not.toContainText(/all-products/i);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

    test("a color can be left out and brought back without another upload", async ({ page }) => {
      const mock = await mockApi(page);
      await page.goto("/polishes/match/");
      await choose(page);
      const pink = page.getByRole("button", { name: "Pink 60% of the photo" });
      await expect(pink).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("button", { name: "White background, left out, 10% of the photo" })).toHaveAttribute("aria-pressed", "false");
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
      await alerts(page).getByRole("button", { name: "Try again" }).click();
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
      await choose(page, await mapPhoto(page));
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
      await page.keyboard.press("Shift+ArrowRight");
      const area = await shownArea(page);
      expect(area).toEqual({ left: 25, top: 30, width: 55, height: 50 });
      await page.keyboard.press("Enter");
      await expect(page.getByText("Matching the area you picked.")).toBeVisible();
      await expect(result(page, /Hot Pink/)).toBeVisible();
      expect(mock.matches).toHaveLength(2);
      await expectSent(page, mock.matches[1].image, area);

      // Changing it starts from the whole photo and the same box.
      await page.getByRole("button", { name: "Change the area" }).click();
      await expect(box(page)).toHaveAttribute("style", /left: 25%; top: 30%/);
      await page.getByRole("button", { name: "Cancel" }).click();
      await page.getByRole("button", { name: "Use the whole photo" }).click();
      await expect(page.getByRole("button", { name: "Pick an area" })).toBeVisible();
      await expect.poll(() => mock.matches.length).toBe(3);
    });

    test("the photo's colors open in Color Search, and the way back keeps the photo and its area", async ({ page }) => {
      const mock = await mockApi(page);
      await page.goto("/polishes/match/?scope=catalog");
      await choose(page, await mapPhoto(page));
      await expect(result(page, /Catalog Pink/)).toBeVisible();
      await page.getByRole("button", { name: "Pick an area" }).click();
      await page.keyboard.press("ArrowRight");
      const area = await shownArea(page);
      await page.getByRole("button", { name: "Match this area" }).click();
      await expect(page.getByText("Matching the area you picked.")).toBeVisible();

      await page.getByRole("link", { name: "Open these colors in Color Search" }).click();
      await expect(page).toHaveURL(/\/polishes\/search\/?\?color=C2185B&focus=C2185B%2C1F6FB2&returnTo=/);
      await page.getByRole("link", { name: "Back to Photo Match" }).click();
      await expect(result(page, /Catalog Pink/)).toBeVisible();
      await expect(page.getByText("Matching the area you picked.")).toBeVisible();
      // The same area is asked for again, for today's inventory.
      await expect.poll(() => mock.matches.length).toBeGreaterThan(2);
      await expectSent(page, mock.matches.at(-1)!.image, area);
      await page.getByRole("button", { name: "Change the area" }).click();
      expect(await shownArea(page)).toEqual(area);
      await page.getByRole("button", { name: "Cancel" }).click();

      await page.getByRole("link", { name: "Open in Color Search: Blue" }).click();
      await expect(page).toHaveURL(/\/polishes\/search\/?\?color=1F6FB2&focus=1F6FB2&returnTo=/);
      await page.goBack();
      await expect(result(page, /Catalog Pink/)).toBeVisible();
    });

    test("the photo's colors open on polishes in a color of the photo, not on harmonies (#1016)", async ({ page }) => {
      const mock = await mockApi(page);
      // Exactly the complement of the pink: the first row while the link asked for every harmony.
      const [complement] = generateHarmonyColors(PINK, "complementary");
      mock.byScope.catalog.push(row("13", "Harmony Teal", { vendorHex: complement }, "low", NOT_OWNED));
      await page.goto("/polishes/match/?scope=catalog");
      await choose(page);
      await expect(page.getByText("Starts with pink. The others are in your palette there, under Harmonies.")).toBeVisible();
      await page.getByRole("link", { name: "Open these colors in Color Search" }).click();
      await expect(page.getByRole("heading", { name: "Closest polishes" })).toBeVisible();
      const names = page.locator("main a[href*='/polishes/detail'] p.font-medium");
      await expect(names.first()).toContainText("Catalog Pink");
      await expect(names.last()).toContainText("Harmony Teal");
      expect(mock.near[0]).toBe("C2185B");
      const panel = page.getByRole("button", { name: "Expand harmonies panel" });
      if (use.hasTouch) await panel.click();
      await expect(page.getByText("2 colors", { exact: true })).toBeVisible();
    });

    test("the way back lands on the color or the polish that was left (#1016)", async ({ page }) => {
      const mock = await mockApi(page);
      for (let id = 30; id < 36; id++) {
        mock.byScope.catalog.push(row(String(id), `Pink ${id}`, { vendorHex: "#C41A5E" }, "high", NOT_OWNED));
      }
      await page.goto("/polishes/match/?scope=catalog");
      await choose(page);
      await page.getByRole("button", { name: "Show 4 more matches for Pink" }).click();
      const blue = page.getByRole("link", { name: "Open in Color Search: Blue" });
      await blue.click();
      await expect(page).toHaveURL(/\/polishes\/search/);
      await page.getByRole("link", { name: "Back to Photo Match" }).click();
      await expect(page.getByRole("heading", { name: "Blue", exact: true })).toBeInViewport({ ratio: 1 });

      const last = result(page, /Pink 35/);
      await last.click();
      await expect(page).toHaveURL(/\/polishes\/detail/);
      await page.locator("main").getByRole("link", { name: "Photo Match", exact: true }).click();
      await expect(last).toBeInViewport({ ratio: 1 });
      await last.click();
      await expect(page).toHaveURL(/\/polishes\/detail/);
      await page.goBack();
      await expect(last).toBeInViewport();
    });

    test("an old row cannot take a polish added in another tab out of the collection (#1016)", async ({ page }) => {
      const mock = await mockApi(page);
      await page.goto("/polishes/match/?scope=catalog");
      await choose(page);
      const heart = page.getByRole("button", { name: "Add OPI Catalog Pink to wishlist" });
      const add = page.getByRole("button", { name: "Add to collection: OPI Catalog Blue" });
      await expect(heart).toBeEnabled();
      for (const { polish } of mock.byScope.catalog) Object.assign(polish, { status: "owned", quantity: 3 });
      await heart.click();
      await expect(page.getByText("OPI Catalog Pink is already in your collection")).toBeVisible();
      await expect(heart).toHaveCount(0);
      await add.click();
      await expect(page.getByText("OPI Catalog Blue is already in your collection")).toBeVisible();
      await expect(add).toHaveCount(0);
      expect(mock.updates).toEqual([]);

      // The bottle count was changed there as well: one more than there are, not than was shown.
      Object.assign(mock.byScope.catalog[0].polish, { quantity: 5 });
      await page.getByRole("button", { name: "Increase quantity of OPI Catalog Pink" }).click();
      await expect.poll(() => mock.byScope.catalog[0].polish.quantity).toBe(6);
    });

    test("one tap adds a bottle, says so, and can be taken back", async ({ page }) => {
      const mock = await mockApi(page);
      await page.goto("/polishes/match/?scope=catalog");
      await choose(page);
      const add = page.getByRole("button", { name: "Add to collection: OPI Catalog Pink" });
      await expect(add).toHaveText("Add", { useInnerText: true });
      await add.click();
      await expect(add).toHaveCount(0);
      await expect(result(page, /Catalog Pink.*Owned/)).toBeVisible();
      await page.getByRole("button", { name: "Undo" }).click();
      await expect(add).toBeVisible();
      expect(mock.updates).toEqual(["11 owned", "11 deleted"]);
    });

    test("Undo after a look at the polish and back changes the row on the new page too (#1016)", async ({ page }) => {
      const mock = await mockApi(page);
      await page.goto("/polishes/match/?scope=catalog");
      await choose(page);
      const add = page.getByRole("button", { name: "Add to collection: OPI Catalog Pink" });
      await add.click();
      await expect(result(page, /Catalog Pink.*Owned/)).toBeVisible();
      await result(page, /Catalog Pink/).click();
      await expect(page).toHaveURL(/\/polishes\/detail/);
      await page.goBack();
      await expect(result(page, /Catalog Pink.*Owned/)).toBeVisible();
      await page.getByRole("button", { name: "Undo" }).click();
      await expect(add).toBeEnabled();
      // The next tap is not refused as "changed somewhere else".
      await add.click();
      await expect(result(page, /Catalog Pink.*Owned/)).toBeVisible();
      await expect.poll(() => mock.updates).toEqual(["11 owned", "11 deleted", "11 owned"]);
    });

    test("a polish added in Color Search is owned on the way back, before it can be tapped", async ({ page }) => {
      const mock = await mockApi(page);
      await page.goto("/polishes/match/?scope=catalog");
      await choose(page);
      const heart = page.getByRole("button", { name: "Add OPI Catalog Pink to wishlist" });
      await expect(heart).toBeEnabled();
      await page.getByRole("link", { name: "Open in Color Search: Pink" }).click();
      await page.getByRole("button", { name: "Add to collection: OPI Catalog Pink" }).first().click();
      await expect.poll(() => mock.updates).toEqual(["11 owned"]);

      let answer = () => {};
      mock.hold = new Promise((resolve) => (answer = resolve));
      await page.getByRole("link", { name: "Back to Photo Match" }).click();
      await expect(result(page, /Catalog Pink/)).toBeVisible();
      await expect(heart).toBeDisabled();
      answer();
      await expect(heart).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Add to collection: OPI Catalog Pink" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Add OPI Catalog Blue to wishlist" })).toBeEnabled();
      expect(mock.updates).toEqual(["11 owned"]);
    });

    test("a match that cannot be brought up to date says so, and its rows cannot be changed", async ({ page }) => {
      const mock = await mockApi(page);
      await page.goto("/polishes/match/?scope=catalog");
      await choose(page);
      await page.getByRole("link", { name: "Open in Color Search: Pink" }).click();
      mock.fail.catalog = 500;
      await page.getByRole("link", { name: "Back to Photo Match" }).click();
      await expect(alerts(page)).toContainText("These matches may be out of date.");
      const heart = page.getByRole("button", { name: "Add OPI Catalog Pink to wishlist" });
      await expect(heart).toBeDisabled();
      mock.fail = {};
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(alerts(page)).toHaveCount(0);
      await expect(heart).toBeEnabled();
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
      await page.getByRole("button", { name: "Filters" }).click();
      await page.getByRole("button", { name: "All matches" }).click();
      await expect(page.getByText(/^Top 2 of 2 catalog polishes: close matches first/)).toBeVisible();
      await page.reload();
      await expect(page).toHaveURL(/\/polishes\/match\/\?scope=catalog&view=list$/);
      await expect(page.getByText("Start with a photo")).toBeVisible();
      await choose(page);
      await expect(page.getByText(/^Top 2 of 2 catalog polishes/)).toBeVisible();
    });

    test("the filters that are on show beside the closed button, and a link with some opens them (#1042)", async ({ page }) => {
      await mockApi(page);
      await page.goto("/polishes/match/?family=pink,red&view=list");
      await choose(page);
      const button = page.getByRole("button", { name: /^Filters/ });
      const families = page.getByRole("group", { name: "Filter by color family" });
      await expect(button).toHaveAttribute("aria-expanded", "true");
      await expect(button).toHaveText("Filters(3)");
      await expect(families).toBeVisible();
      const on = page.getByRole("list", { name: "Filters that are on" });
      await expect(on).toHaveCount(0);

      await button.click();
      await expect(families).toBeHidden();
      await expect(on.getByRole("button")).toHaveText(["Red", "Pink", "All matches"]);
      for (const chip of await on.getByRole("button").all()) {
        if (use.hasTouch) expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await on.getByRole("button", { name: "Remove Red" }).click();
      await expect(on.getByRole("button")).toHaveText(["Pink", "All matches"]);
      await expect(button).toBeFocused();
      await expect(page).toHaveURL(/family=pink(&|$)/);
      await on.getByRole("button", { name: "Remove All matches" }).click();
      await expect(button).toHaveText("Filters(1)");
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
    await choose(page, await mapPhoto(page));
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
    // Inside the box, near its corner, a tap centers it as well.
    const spot = { x: photo.x + photo.width * 0.7, y: photo.y + photo.height * 0.72 };
    await page.touchscreen.tap(spot.x, spot.y);
    await expect.poll(async () => {
      const { left, width, top, height } = await shownArea(page);
      return [Math.round(left + width / 2), Math.round(top + height / 2)];
    }).toEqual([70, 72]);
    // A second finger neither moves the box nor ends the first one's drag.
    const start = await shownArea(page);
    const client = await page.context().newCDPSession(page);
    const send = (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: { x: number; y: number; id: number }[]) =>
      client.send("Input.dispatchTouchEvent", { type, touchPoints });
    const first = { ...spot, id: 1 };
    const second = { x: photo.x + 20, y: photo.y + 20, id: 2 };
    await send("touchStart", [first]);
    await send("touchStart", [first, second]);
    await send("touchMove", [first, { ...second, x: second.x + 60 }]);
    expect(await shownArea(page)).toEqual(start);
    await send("touchEnd", [first]);
    await send("touchMove", [{ ...first, x: first.x - photo.width * 0.2 }]);
    await send("touchEnd", []);
    await expect.poll(async () => Math.round((await shownArea(page)).left - start.left)).toBe(-20);
    await page.getByRole("button", { name: "Larger" }).tap();
    const area = await shownArea(page);
    await page.getByRole("button", { name: "Match this area" }).tap();
    await expect(page.getByText("Matching the area you picked.")).toBeVisible();
    await expect(result(page, /Hot Pink/)).toBeVisible();
    expect(mock.matches).toHaveLength(2);
    await expectSent(page, mock.matches[1].image, area);
  });
});

test("the arrow keys keep working after the mouse was used beside the box", async ({ page }) => {
  await mockApi(page);
  await page.goto("/polishes/match/");
  await choose(page, await mapPhoto(page));
  await page.getByRole("button", { name: "Pick an area" }).click();
  await expect(box(page)).toBeFocused();
  const photo = (await page.getByRole("img", { name: "Your photo" }).boundingBox())!;
  await page.mouse.move(photo.x + photo.width * 0.05, photo.y + photo.height * 0.05);
  await page.mouse.down();
  await page.mouse.move(photo.x + photo.width * 0.4, photo.y + photo.height * 0.6, { steps: 5 });
  await page.mouse.up();
  await expect(box(page)).toBeFocused();
  const drawn = await shownArea(page);
  expect(Math.round(drawn.left)).toBe(5);
  await page.keyboard.press("ArrowRight");
  expect((await shownArea(page)).left).toBeCloseTo(drawn.left + 5, 1);
  await page.keyboard.press("Escape");
  await expect(box(page)).toHaveCount(0);
});

for (const height of [812, 667]) {
  test(`on a ${height} px high phone the match shows under the photo, and leads to the polishes (#1016)`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height });
    const mock = await mockApi(page);
    let answer = () => {};
    mock.hold = new Promise((resolve) => (answer = resolve));
    await page.goto("/polishes/match/");
    await choose(page);
    await expect(page.getByText("Finding matches…")).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("img", { name: "Your photo" })).toBeInViewport();
    answer();
    const see = page.getByRole("button", { name: "See 2 close matches" });
    await expect(see).toBeInViewport({ ratio: 1 });
    await see.click();
    await expect(result(page, /Hot Pink/)).toBeInViewport({ ratio: 1 });
    expect(mock.matches).toHaveLength(1);

    // A failed one says so in the same place.
    mock.fail.owned = 500;
    await choose(page, await mapPhoto(page));
    await expect(page.getByText("Your photo couldn’t be matched.")).toBeInViewport({ ratio: 1 });
    mock.fail = {};
    await page.getByRole("group", { name: "Your match" }).getByRole("button", { name: "Try again" }).click();
    await expect(see).toBeInViewport({ ratio: 1 });
  });
}

test("Undo while the polish's page is still loading is not undone by that answer (#1016)", async ({ page }) => {
  const mock = await mockApi(page);
  await page.goto("/polishes/match/?scope=catalog");
  await choose(page);
  await page.getByRole("button", { name: "Add to collection: OPI Catalog Pink" }).click();
  // Saved, so that the request held below is not the add's own.
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  // The page's own read gets the polish as it was before Undo, after Undo is done.
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  const before = structuredClone(mock.byScope.catalog[0].polish);
  await page.route(
    /\/api\/polishes\/11$/,
    async (route) => {
      await held;
      await route.fulfill({ json: before });
    },
    { times: 1 }
  );
  const asked = page.waitForRequest(/\/api\/polishes\/11$/);
  await result(page, /Catalog Pink/).click();
  await asked;
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => mock.updates).toEqual(["11 owned", "11 deleted"]);
  answer();
  await expect(page.getByRole("heading", { level: 1, name: "Catalog Pink" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Add to collection/ }).first()).toBeVisible();
});

test("Undo puts back the bottles there were just before the add, not the ones shown (#1016)", async ({ page }) => {
  const mock = await mockApi(page);
  const { polish } = mock.byScope.catalog[0];
  Object.assign(polish, { status: "destash", quantity: 1 });
  await page.goto("/polishes/match/?scope=catalog");
  await choose(page);
  const add = page.getByRole("button", { name: "Add to collection: OPI Catalog Pink" });
  await expect(add).toBeEnabled();
  polish.quantity = 3;
  await add.click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => [polish.status, polish.quantity]).toEqual(["destash", 3]);
});

test("fits a screen of 320 px, with the matches and the filters open", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await mockApi(page);
  await page.goto("/polishes/match/");
  await choose(page);
  await expect(result(page, /Hot Pink/)).toBeVisible();
  await page.getByRole("button", { name: "Filters" }).click();
  const scopes = page.getByRole("group", { name: "Match against" });
  const [outer, last] = [(await scopes.boundingBox())!, (await scopes.getByRole("button").last().boundingBox())!];
  expect(last.x + last.width).toBeLessThanOrEqual(outer.x + outer.width);
  // Inside the card and its padding, too.
  expect(outer.x + outer.width).toBeLessThanOrEqual(304 - 16);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("a heart switched off says where the polish is now (#1042)", async ({ page }) => {
  const mock = await mockApi(page);
  await page.goto("/polishes/match/");
  await choose(page);
  await page.getByRole("button", { name: "Wishlist", exact: true }).click();
  await expect(result(page, /Far Away/)).toBeVisible();
  // It was owned, three bottles, before the heart: the server puts it back there.
  await page.route("**/api/polishes/21", (route) => {
    const { polish } = mock.byScope.wishlist[0];
    if (route.request().method() !== "DELETE") return route.fulfill({ json: polish });
    return route.fulfill({ json: { message: "", id: "21", polish: Object.assign(polish, { status: "owned", quantity: 3 }) } });
  });
  await page.getByRole("button", { name: /^Remove OPI Far Away from wishlist/ }).click();
  await expect(page.getByText("Back in your collection, 3 bottles")).toBeVisible();
});
