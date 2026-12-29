import { expect, test, type Page } from "@playwright/test";
import { allUserFeatures } from "swatchwatch-shared";

/** The Gap Map (#993) with a mocked API: three owned polishes and a catalog that answers per square. */
const shade = (id: number, name: string, vendorHex: string | null, extra: Record<string, unknown> = {}) => ({
  id: String(id),
  shadeId: String(id),
  brand: "OPI",
  name,
  color: "",
  vendorHex,
  finishes: ["creme"],
  productCategory: "color",
  status: null as string | null,
  quantity: null as number | null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  ...extra,
});
const OWNED = [
  shade(1, "Oxblood One", "#4A0E0E", { status: "owned", quantity: 1 }),
  shade(2, "Oxblood Two", "#4A0E0E", { status: "owned", quantity: 1 }),
  shade(3, "Guessed Navy", null, { nameHex: "#1B2A4E", status: "owned", quantity: 1 }),
];
const CATALOG = [
  shade(11, "Sky High", "#A9D3F5"),
  shade(12, "Cloud Nine", "#B4DBF7", { status: "wishlist" }),
  shade(13, "Maybe Blue", null, { nameHex: "#B0D8F8" }),
];
const SQUARES = {
  "reds:dark": { available: 22, measured: 14 },
  "blues-teals:light": { available: 370, measured: 262 },
  "greens:light": { available: 12, measured: 12 },
  // Only guesses, and nothing at all: neither can be recommended.
  "neutrals:light": { available: 40, measured: 0 },
  "yellows-golds:dark": { available: 0, measured: 0 },
};

interface Mock {
  /** Every request to the API, as "METHOD path?query". */
  requests: string[];
  fail: { owned?: boolean; squares?: boolean; matches?: boolean };
  catalog: typeof CATALOG;
}

async function mockApi(page: Page, owned = OWNED): Promise<Mock> {
  const catalog = CATALOG.map((row) => ({ ...row }));
  const mock: Mock = { requests: [], fail: {}, catalog };
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api/") || request.method() === "OPTIONS") return;
    mock.requests.push(`${request.method()} ${url.pathname.slice(4)}${url.search}`);
  });
  await page.route("**/api/config/flags", (route) => route.fulfill({ json: { features: allUserFeatures(true) } }));
  await page.route("**/api/catalog/gap-squares", (route) =>
    mock.fail.squares ? route.fulfill({ status: 500, json: { error: "x" } }) : route.fulfill({ json: { squares: SQUARES } })
  );
  await page.route("**/api/polishes?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.has("gap")) {
      if (mock.fail.matches) return route.fulfill({ status: 500, json: { error: "x" } });
      const blue = query.get("gap") === "blues-teals:light";
      const left = catalog.filter((p) => p.status !== "owned");
      const rows = left.length > 0 ? left : [shade(21, "Next Blue", "#A0CCF0")];
      return route.fulfill({ json: { polishes: blue ? rows : [], total: blue ? 370 : 0, page: 1, pageSize: 6 } });
    }
    if (mock.fail.owned) return route.fulfill({ status: 500, json: { error: "Failed to fetch polishes" } });
    return route.fulfill({ json: { polishes: owned, total: owned.length, page: 1, pageSize: 250 } });
  });
  await page.route(/\/api\/polishes\/\d+(\/dupes)?$/, async (route) => {
    const request = route.request();
    if (request.url().endsWith("/dupes")) {
      return route.fulfill({ json: { target: {}, dupes: [], dupeCount: 0, highCount: 0, candidateCount: 0 } });
    }
    const row = [...OWNED, ...catalog].find((p) => request.url().endsWith(`/${p.id}`));
    if (request.method() === "PUT" && row) Object.assign(row, request.postDataJSON());
    if (request.method() === "DELETE" && row) Object.assign(row, { status: null, quantity: null });
    return route.fulfill({ json: row });
  });
  return mock;
}

const square = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
const LIGHT_BLUES = /^Blues\/Teals, light:/;
const detail = (page: Page) => page.getByRole("heading", { name: "Light blues/teals" });

for (const device of [
  { name: "phone", viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true },
  { name: "desktop", viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false },
]) {
  const { name, ...use } = device;
  test.describe(name, () => {
    test.use(use);

    test("loads the collection only, and a square asks once for its closest polishes", async ({ page }) => {
      const mock = await mockApi(page);
      await page.goto("/polishes/gaps/");
      await expect(square(page, "Reds, dark: 2 owned")).toBeVisible();
      await expect(square(page, "Blues/Teals, dark: 1 owned, just a few")).toBeVisible();
      await expect(page.getByRole("button", { name: /^Light blues\/teals/ })).toBeVisible();
      const lists = mock.requests.filter((r) => r.startsWith("GET /polishes"));
      expect(new Set(lists).size).toBe(1);
      expect(lists[0]).toContain("availability=owned");
      // Nothing is asked for twice.
      expect(mock.requests).toHaveLength(3);

      mock.requests.length = 0;
      await square(page, LIGHT_BLUES).click();
      await expect(detail(page)).toBeInViewport({ ratio: 1 });
      await expect(square(page, LIGHT_BLUES)).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("heading", { name: "You could add (370)" })).toBeVisible();
      await expect(page.getByRole("link", { name: /Maybe Blue.*Estimated color/ })).toBeVisible();
      await expect(page.getByRole("link", { name: /Cloud Nine.*Wishlist/ })).toBeVisible();
      const asked = mock.requests;
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatch(/gap=blues-teals%3Alight.*nearHex=[0-9A-F]{6}.*pageSize=6/);
    });

    test("fits the screen, with every square at least 44 px", async ({ page }) => {
      await mockApi(page);
      await page.goto("/polishes/gaps/");
      const squares = page.getByRole("group", { name: /Your colors/ }).getByRole("button");
      await expect(squares).toHaveCount(40);
      const layout = await squares.evaluateAll((buttons) =>
        buttons.map((button) => button.getBoundingClientRect()).map((r) => ({ w: r.width, h: r.height, x: r.x, right: r.right }))
      );
      for (const box of layout) {
        expect(box.w).toBeGreaterThanOrEqual(44);
        expect(box.h).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(use.viewport.width);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

    test("a reload and Back return to the square, from a polish and from Color Search", async ({ page }) => {
      await mockApi(page);
      await page.goto("/polishes/gaps/");
      await square(page, LIGHT_BLUES).click();
      await page.reload();
      await expect(square(page, LIGHT_BLUES)).toHaveAttribute("aria-pressed", "true");
      await page.getByRole("link", { name: /Sky High/ }).click();
      await expect(page).toHaveURL(/\/polishes\/detail/);
      await page.goBack();
      await expect(square(page, LIGHT_BLUES)).toHaveAttribute("aria-pressed", "true");
      // The square's list, not the top of the page with the list two screens down (#1016).
      await expect(detail(page)).toBeInViewport({ ratio: 1 });

      const seeAll = page.getByRole("link", { name: "See all in Color Search" });
      await seeAll.click();
      await expect(page).toHaveURL(/\/polishes\/search\/?\?color=/);
      await page.getByRole("link", { name: "Back to Gap Map" }).click();
      await expect(square(page, LIGHT_BLUES)).toHaveAttribute("aria-pressed", "true");
      await expect(detail(page)).toBeInViewport({ ratio: 1 });
      await seeAll.click();
      await expect(page).toHaveURL(/\/polishes\/search\/?\?color=/);
      await page.goBack();
      await expect(detail(page)).toBeInViewport({ ratio: 1 });
    });
  });
}

test("suggests only colors the catalog has measured polishes in, and opens them", async ({ page }) => {
  await mockApi(page);
  await page.goto("/polishes/gaps/");
  const suggestions = page.getByRole("button", { name: /in the catalog$/ });
  await expect(suggestions).toHaveCount(2);
  await expect(suggestions.first()).toHaveText(/Light blues\/teals.*None yet · 370 in the catalog/);
  await suggestions.first().click();
  await expect(detail(page)).toBeInViewport({ ratio: 1 });
});

test("wishing for and owning a polish from the list changes the map", async ({ page }) => {
  const mock = await mockApi(page);
  await page.goto("/polishes/gaps/");
  await square(page, LIGHT_BLUES).click();
  await page.getByRole("button", { name: "Add OPI Sky High to wishlist" }).click();
  await expect(page.getByRole("link", { name: /Sky High.*Wishlist/ })).toBeVisible();
  expect(mock.requests).toContain("GET /polishes/11/dupes");
  await expect(square(page, "Blues/Teals, light: 0 owned, none yet")).toBeVisible();

  await page.getByRole("button", { name: "Add to collection: OPI Sky High" }).click();
  await expect(square(page, "Blues/Teals, light: 1 owned, just a few")).toBeVisible();
  await expect(page.getByRole("heading", { name: "In your collection (1)" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "You could add (369)" })).toBeVisible();
  await expect(detail(page)).toBeFocused();
  await expect(page.getByRole("definition").first()).toContainText("4");
});

test("a save that lands after another square was chosen leaves that square's numbers alone", async ({ page }) => {
  await mockApi(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/api\/polishes\/11$/, async (route) => {
    await held;
    await route.fallback();
  });
  await page.goto("/polishes/gaps/");
  await square(page, LIGHT_BLUES).click();
  await page.getByRole("button", { name: "Add to collection: OPI Sky High" }).click();
  await square(page, /^Reds, dark:/).click();
  await expect(page.getByRole("heading", { name: "You could add (0)" })).toBeVisible();
  await square(page, /^Reds, dark:/).focus();
  release();
  await expect(square(page, "Blues/Teals, light: 1 owned, just a few")).toBeVisible();
  await expect(page.getByRole("heading", { name: "In your collection (2)" })).toBeVisible();
  await expect(square(page, /^Reds, dark:/)).toBeFocused();
});

test("Show more, after every listed polish was added, says when it is loading and when it failed", async ({ page }) => {
  const mock = await mockApi(page);
  await page.goto("/polishes/gaps/");
  await square(page, LIGHT_BLUES).click();
  for (const name of ["Sky High", "Cloud Nine", "Maybe Blue"]) {
    await page.getByRole("button", { name: `Add to collection: OPI ${name}` }).click();
    await expect(page.getByRole("button", { name: `Add to collection: OPI ${name}` })).toHaveCount(0);
  }
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/polishes?*gap=*", async (route) => {
    await held;
    await route.fallback();
  });
  mock.fail.matches = true;
  await page.getByRole("button", { name: "Show more" }).click();
  await expect(page.getByText("Finding the closest colors…")).toBeVisible();
  release();
  await expect(page.getByText("The catalog didn’t answer.")).toBeVisible();
  mock.fail.matches = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("The catalog didn’t answer.")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Next Blue/ })).toBeVisible();
});

test("marking a polish as tried is confirmed", async ({ page }) => {
  await mockApi(page);
  await page.goto("/polishes/gaps/");
  await square(page, LIGHT_BLUES).click();
  await page.getByRole("button", { name: "More actions for OPI Cloud Nine" }).click();
  await page.getByRole("menuitemradio", { name: "Destash" }).click();
  await expect(page.getByRole("link", { name: /Cloud Nine.*Destash/ })).toBeVisible();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.getByRole("button", { name: "More actions for OPI Cloud Nine" }).click();
  await page.getByRole("menuitem", { name: "Mark tried today" }).click();
  await expect(page.getByText("Marked as tried")).toBeVisible();
});

test("a collection with no gap the catalog can fill is told so", async ({ page }) => {
  await mockApi(page);
  await page.route("**/api/catalog/gap-squares", (route) =>
    route.fulfill({ json: { squares: { "blues-teals:dark": { available: 1, measured: 1 }, "reds:dark": { available: 900, measured: 900 } } } })
  );
  await page.goto("/polishes/gaps/");
  await expect(page.getByText(/^No big gaps right now/)).toBeVisible();
  await expect(page.getByRole("button", { name: /in the catalog$/ })).toHaveCount(0);
});

test("an empty collection leads to Rapid Add and import", async ({ page }) => {
  const mock = await mockApi(page, []);
  await page.goto("/polishes/gaps/");
  await expect(page.getByText("Your gap map needs a few polishes")).toBeVisible();
  await expect(page.getByRole("link", { name: "Scan a bottle" })).toHaveAttribute("href", /\/rapid-add/);
  await expect(page.getByRole("link", { name: "Import a spreadsheet" })).toHaveAttribute("href", /\/polishes\/import/);
  expect(mock.requests.filter((r) => r.includes("gap"))).toEqual([]);
});

test("each failed request says so and can be tried again", async ({ page }) => {
  const mock = await mockApi(page);
  mock.fail = { owned: true, squares: true, matches: true };
  await page.goto("/polishes/gaps/");
  await expect(page.getByText("Couldn’t load your collection")).toBeVisible();
  mock.fail.owned = false;
  await page.getByRole("button", { name: "Try again" }).click();

  await expect(page.getByText("Suggestions didn’t load.")).toBeVisible();
  mock.fail.squares = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("button", { name: /370 in the catalog/ })).toBeVisible();

  await square(page, LIGHT_BLUES).click();
  await expect(page.getByText("The catalog didn’t answer.")).toBeVisible();
  await expect(page.getByText(/Nothing in the catalog/)).toHaveCount(0);
  mock.fail.matches = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("link", { name: /Sky High/ })).toBeVisible();
});

const writes = (mock: Mock) => mock.requests.filter((request) => /^(PUT|DELETE)/.test(request));

test("Undo takes an added polish off the map again and puts it back in the list", async ({ page }) => {
  const mock = await mockApi(page);
  await page.goto("/polishes/gaps/");
  await square(page, LIGHT_BLUES).click();
  const add = page.getByRole("button", { name: "Add to collection: OPI Sky High" });
  await add.click();
  await expect(square(page, "Blues/Teals, light: 1 owned, just a few")).toBeVisible();
  await expect(add).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(square(page, "Blues/Teals, light: 0 owned, none yet")).toBeVisible();
  await expect(add).toBeVisible();
  expect(writes(mock)).toEqual(["PUT /polishes/11", "DELETE /polishes/11"]);
});

test("Undo of an add puts a polish that was archived back there, with the reason it had (#1133)", async ({ page }) => {
  const mock = await mockApi(page);
  const archived = mock.catalog.find((polish) => polish.name === "Sky High")!;
  Object.assign(archived, { status: "archived", quantity: 3 });
  const bodies: object[] = [];
  page.on("request", (request) => void (request.method() === "PUT" && bodies.push(request.postDataJSON())));
  await page.goto("/polishes/gaps/");
  await square(page, LIGHT_BLUES).click();
  await page.getByRole("button", { name: "Add to collection: OPI Sky High" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Back in your archive")).toBeVisible();
  expect(archived.status).toBe("archived");
  // `undoAdd`: the API keeps the reason there was.
  expect(bodies.at(-1)).toMatchObject({ status: "archived", quantity: 3, undoAdd: true });
});

test("the ♡ switched off says where the polish went, and is no add (#1039)", async ({ page }) => {
  const mock = await mockApi(page);
  const wished = mock.catalog.find((polish) => polish.status === "wishlist")!;
  // Owned before it went on the wishlist: the API puts it back with its bottles.
  await page.route(new RegExp(`/api/polishes/${wished.id}$`), (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    expect(route.request().postDataJSON()).toMatchObject({ offWishlist: true });
    Object.assign(wished, { status: "owned", quantity: 3 });
    return route.fulfill({ json: { message: "", id: "1", polish: wished } });
  });
  await page.goto("/polishes/gaps/");
  await square(page, LIGHT_BLUES).click();
  await page.getByRole("button", { name: `Remove ${wished.brand} ${wished.name} from wishlist` }).click();
  await expect(page.getByText("Back in your collection, 3 bottles")).toBeVisible();
  await expect(page.getByText("Added to your collection")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Back on your wishlist")).toBeVisible();
  await expect(page.getByRole("button", { name: `Remove ${wished.brand} ${wished.name} from wishlist` })).toBeVisible();
  expect(wished).toMatchObject({ status: "wishlist" });
});

test("⋯ → Destash and the ♡ say where the polish went, and Undo puts the row back (#1142)", async ({ page }) => {
  const mock = await mockApi(page);
  const undo = (says: string) =>
    page.locator("[data-sonner-toast]").filter({ hasText: says }).getByRole("button", { name: "Undo" }).click();
  await page.goto("/polishes/gaps/");
  await square(page, LIGHT_BLUES).click();
  const heart = page.getByRole("button", { name: "Add OPI Sky High to wishlist" });
  await page.getByRole("button", { name: "More actions for OPI Sky High" }).click();
  await page.getByRole("menuitemradio", { name: "Destash" }).click();
  await expect(page.getByText("Added to Destash")).toBeVisible();
  await expect(heart).toHaveCount(0);
  await undo("Added to Destash");
  await expect(page.getByText("No longer on your list")).toBeVisible();
  await expect(heart).toBeEnabled();
  await heart.click();
  await expect(page.getByText("Added to your wishlist")).toBeVisible();
  await undo("Added to your wishlist");
  await expect(heart).toBeEnabled();
  expect(writes(mock)).toEqual(["PUT /polishes/11", "DELETE /polishes/11", "PUT /polishes/11", "DELETE /polishes/11"]);
});

test("Undo on a later visit takes the polish off the new map (#1016)", async ({ page }) => {
  const mock = await mockApi(page);
  await page.route("**/api/polishes?*availability=owned*", (route) => {
    const polishes = [...OWNED, ...mock.catalog.filter((polish) => polish.status === "owned")];
    return route.fulfill({ json: { polishes, total: polishes.length, page: 1, pageSize: 250 } });
  });
  await page.goto("/polishes/gaps/");
  await square(page, LIGHT_BLUES).click();
  const add = page.getByRole("button", { name: "Add to collection: OPI Sky High" });
  await add.click();
  await page.getByRole("link", { name: /Sky High/ }).click();
  await expect(page).toHaveURL(/\/polishes\/detail/);
  await page.goBack();
  await expect(square(page, "Blues/Teals, light: 1 owned, just a few")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(square(page, "Blues/Teals, light: 0 owned, none yet")).toBeVisible();
  await expect(add).toBeEnabled();
});

test("an old row cannot take a polish added in another tab out of the collection", async ({ page }) => {
  const mock = await mockApi(page);
  await page.goto("/polishes/gaps/");
  await square(page, LIGHT_BLUES).click();
  const heart = page.getByRole("button", { name: "Add OPI Sky High to wishlist" });
  await expect(heart).toBeEnabled();
  Object.assign(mock.catalog[0], { status: "owned", quantity: 3 });
  await heart.click();
  await expect(page.getByText("OPI Sky High is already in your collection")).toBeVisible();
  // The map takes it over, with nothing written.
  await expect(square(page, "Blues/Teals, light: 1 owned, just a few")).toBeVisible();
  await expect(heart).toHaveCount(0);
  expect(writes(mock)).toEqual([]);
  expect(mock.catalog[0]).toMatchObject({ status: "owned", quantity: 3 });
});

test("a color that is not for me is not suggested again, until I say so", async ({ page }) => {
  await mockApi(page);
  await page.goto("/polishes/gaps/");
  const suggestions = page.getByRole("button", { name: /in the catalog$/ });
  await expect(suggestions).toHaveCount(2);
  await page.getByRole("button", { name: "Not for me: stop suggesting blues/teals" }).click();
  await expect(suggestions).toHaveCount(1);
  await expect(suggestions).toHaveText(/Light greens/);
  await expect(page.getByRole("group", { name: "What to add next" })).toBeFocused();

  await page.reload();
  await expect(suggestions).toHaveText(/Light greens/);
  await page.getByRole("button", { name: "Blues/Teals: suggest again" }).click();
  await expect(suggestions).toHaveCount(2);
  await expect(page.getByText("Not suggested on this device:")).toHaveCount(0);
});

test("a polish had before is offered as that, and nothing stands where no color is chosen (#1042)", async ({ page }) => {
  const mock = await mockApi(page);
  Object.assign(mock.catalog[1], { status: "archived" });
  await page.goto("/polishes/gaps/");
  await expect(page.getByRole("heading", { name: "What to add next" })).toBeVisible();
  await expect(page.getByText("No color chosen")).toHaveCount(0);
  await page.getByRole("button", { name: /^Light blues\/teals/ }).click();
  const row = page.getByRole("listitem").filter({ hasText: "Cloud Nine" });
  await expect(row).toContainText("Had before");
  // On a phone the details are below the map: the tap brings them into view.
  await expect(page.getByRole("heading", { name: /Light blues/ })).toBeInViewport();
});

test("fits a screen of 320 px, with the map, a chosen color and the suggestions", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await mockApi(page);
  await page.goto("/polishes/gaps/?cell=blues-teals:light");
  await expect(page.getByRole("heading", { name: "You could add (370)" })).toBeVisible();
  // Every card as wide as the page has room for, none wider.
  const cards = await page.locator("main [data-slot=card]").evaluateAll((all) => all.map((card) => card.getBoundingClientRect().right));
  expect(cards).toEqual(cards.map(() => 304));
  const squares = await page.getByRole("group", { name: /^Your colors/ }).getByRole("button").evaluateAll((all) =>
    all.map((square) => square.getBoundingClientRect()).map(({ width, height }) => Math.min(width, height)));
  expect(Math.min(...squares)).toBeGreaterThanOrEqual(44);
  // Not against `innerWidth`: a phone widens its layout to what does not fit.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
