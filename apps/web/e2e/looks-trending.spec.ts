import { expect, test, type Page } from "@playwright/test";
import { allUserFeatures, colorDistance } from "swatchwatch-shared";

/**
 * "Trending now" in Looks (#999) at phone width and on a desktop, on December 27, 2026 in New York,
 * with the API answered here.
 */
const DATE = "2026-12-01T00:00:00.000Z";
const NOW = "2026-12-27T15:00:00Z";

function polish(id: number, name: string, hex: string, extra: Record<string, unknown> = {}) {
  return {
    id: String(id),
    shadeId: String(id),
    brand: "Essie",
    name,
    color: name,
    vendorHex: hex,
    finishes: ["creme"],
    productCategory: "color",
    status: "owned",
    quantity: 1,
    createdAt: DATE,
    updatedAt: DATE,
    ...extra,
  };
}

// "By the fire" wants oxblood, mulled wine, cinnamon, candle gold and dark cocoa.
const WINE = polish(1, "House Red", "#8C1D45");
const GOLD = polish(2, "Candlelit", "#E0B84F");
const LIME = polish(3, "Lime Zest", "#B6F01E");
const toBuy = (id: number, name: string, hex: string) => polish(id, name, hex, { brand: "OPI", status: null, quantity: null });
/** The rest of "By the fire", and a color no set wants. */
const CATALOG_REDS = [toBuy(11, "Mulled", "#8E2149"), toBuy(12, "Ox", "#5C1220"), toBuy(13, "Cinnamon Stick", "#B0673F"), toBuy(14, "Gilded", "#DDB95E")];
const NEON = toBuy(15, "Neon Lime", "#39FF14");
const COCOA = polish(10, "Hot Cocoa", "#3B2418", { brand: "OPI", status: null, quantity: null, buyUrl: "https://brand.example/cocoa" });

const ARRIVALS = {
  id: "arriving-now",
  title: "Arriving now",
  whyNow: "Dark green, pale pink and chrome stand out among the 50 polishes new to SwatchWatch in the last 60 days.",
  kind: "arrivals",
  window: null,
  stops: [
    { name: "dark green", lab: { L: 0.38, a: -0.06, b: 0.02 } },
    { name: "pale pink", lab: { L: 0.86, a: 0.05, b: 0.02 } },
    { name: "dark blue", lab: { L: 0.39, a: 0, b: -0.15 } },
  ],
  finishes: ["chrome"],
  looks: [
    { style: "french", base: 0, accents: [1, 2] },
    { style: "gradient", base: 1, accents: [0, 2] },
  ],
  vibe: { occasion: "everyday", mood: "bold" },
  source: "computed",
  reviewedOn: "2026-12-27",
};

class MockApi {
  collection = [WINE, GOLD, LIME];
  arrivals: unknown[] | "fail" = [ARRIVALS];
  trendingLooks = true;
  catalogQueries: URLSearchParams[] = [];
  /** Held back until it resolves. */
  catalogGate: Promise<void> = Promise.resolve();
  wishlisted: string[] = [];
  saved: Record<string, unknown>[] = [];
  trendRequests = 0;
  catalog = [COCOA, ...CATALOG_REDS, NEON];
}

async function mockApi(page: Page): Promise<MockApi> {
  const api = new MockApi();
  await page.route("**/api/config/flags", (route) =>
    route.fulfill({
      json: {
        flags: { shareableWishlist: false, shareableLooks: false, bottleCapture: false },
        features: { ...allUserFeatures(true), trendingLooks: api.trendingLooks },
      },
    })
  );
  await page.route("**/api/looks/trends", (route) => {
    api.trendRequests++;
    return api.arrivals === "fail" ? route.fulfill({ status: 500, json: { error: "relation shade" } }) : route.fulfill({ json: { sets: api.arrivals } });
  });
  await page.route(/\/api\/looks(\?.*)?$/, (route) => {
    if (route.request().method() !== "POST") return route.fulfill({ json: { looks: api.saved } });
    const look = { ...route.request().postDataJSON(), savedAt: NOW };
    api.saved = [look, ...api.saved];
    return route.fulfill({ status: 201, json: look });
  });
  await page.route("**/api/polishes?*", async (route) => {
    const query = new URL(route.request().url()).searchParams;
    const answer = (polishes: unknown[]) => route.fulfill({ json: { polishes, total: polishes.length, page: 1, pageSize: 250 } });
    if (query.get("status") === "owned") return answer(api.collection);
    api.catalogQueries.push(query);
    await api.catalogGate;
    if (query.get("category") !== "color") return answer([]);
    // By color, as the API does: nearest first, and nothing further than asked for.
    const targets = query.get("nearHex")!.split(",").map((hex) => `#${hex}`);
    const distance = (hex: string) => Math.min(...targets.map((target) => colorDistance(hex, target)));
    const within = Number(query.get("within") ?? 1);
    return answer(
      api.catalog.filter((p) => distance(p.vendorHex) <= within).sort((a, b) => distance(a.vendorHex) - distance(b.vendorHex))
    );
  });
  await page.route(/\/api\/polishes\/\d+\/dupes/, (route) => route.fulfill({ json: { dupes: [] } }));
  await page.route(/\/api\/polishes\/\d+$/, (route) => {
    const id = route.request().url().split("/").pop()!;
    if (route.request().method() === "PUT") {
      api.wishlisted.push(id);
      return route.fulfill({ json: { ...COCOA, status: "wishlist" } });
    }
    const row = [WINE, GOLD, LIME, ...api.catalog].find((p) => p.id === id);
    return row ? route.fulfill({ json: row }) : route.fulfill({ status: 404, json: { error: "none" } });
  });
  return api;
}

const titles = (page: Page) => page.getByRole("main").getByRole("heading", { level: 2 });
const section = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const cards = (page: Page) => page.getByRole("article");
const show = (page: Page) => page.getByRole("group", { name: "Show" });

const smallTargets = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("main button, main a")]
      .map((el) => ({ text: el.textContent?.trim(), box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && (box.width < 43.5 || box.height < 43.5))
      .map(({ text, box }) => `${text} ${Math.round(box.width)}x${Math.round(box.height)}`)
  );
const pageWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

const SIZES = [
  { name: "phone", phone: true, use: { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true } },
  { name: "desktop", phone: false, use: { viewport: { width: 1280, height: 900 }, hasTouch: false, isMobile: false } },
];

for (const { name, phone, use } of SIZES) {
  test.describe(name, () => {
    test.use({ ...use, timezoneId: "America/New_York" });
    test.beforeEach(({ page }) => page.clock.setFixedTime(new Date(NOW)));

    test("the current sets, the first one open, each with its why and its colors in words", async ({ page }) => {
      const api = await mockApi(page);
      await page.goto("/polishes/looks/");
      expect(api.trendRequests).toBe(0);
      await show(page).getByRole("button", { name: "Trending now" }).click();
      await expect(section(page, "Arriving now")).toBeVisible();
      const sets = ["New Year's Eve", "First frost", "By the fire", "Evergreen walk", "Arriving now"];
      for (const title of sets) await expect(section(page, title)).toBeVisible();
      await expect(page.getByText("Colors for the season, the holidays and what is new,", { exact: false })).toBeVisible();
      await expect(cards(page)).toHaveCount(3);
      await expect(section(page, "New Year's Eve").getByRole("article")).toHaveCount(3);
      await expect(section(page, "By the fire").getByRole("list", { name: "Colors of By the fire" })).toContainText("candle gold");
      await expect(page.getByRole("main")).not.toContainText(/#[0-9A-Fa-f]{6}/);
      await expect(page.getByRole("status").filter({ hasText: "New Year's Eve: 3 looks." })).toHaveCount(1);
      expect(await pageWidth(page)).toBeLessThanOrEqual(0);
      if (phone) expect(await smallTargets(page)).toEqual([]);
    });

    test("a set's looks use what the user owns, ask the catalog by color for the rest, and put it on the wishlist", async ({ page }) => {
      const api = await mockApi(page);
      await page.goto("/polishes/looks/?view=trending");
      await page.getByRole("button", { name: "Show looks for By the fire" }).click();
      const fire = section(page, "By the fire");
      await expect(fire.getByRole("heading", { level: 2, name: "By the fire", exact: true })).toBeFocused();
      await expect(fire.getByRole("heading", { level: 2, name: "By the fire", exact: true })).toBeInViewport();
      const french = fire.getByRole("article", { name: "By the fire: French tips" });
      await expect(french).toContainText("House Red");
      await expect(french).toContainText("Candlelit");
      await expect(french).toContainText("Hot Cocoa");
      await expect(fire).not.toContainText("Lime Zest");
      await expect(fire.getByText(/^You own \d of the \d polishes in these looks\.$/)).toBeVisible();
      expect(api.catalogQueries.length).toBeGreaterThan(0);
      for (const query of api.catalogQueries) {
        expect(query.get("nearHex")).toMatch(/^[0-9A-F]{6}/);
        expect(["color", "topper"]).toContain(query.get("category"));
      }
      // Each color by itself, in any family, and no further away than the set allows.
      const byColor = api.catalogQueries.filter((query) => query.get("category") === "color");
      for (const query of byColor) {
        // One color; a black also stands for its darker steps.
        expect(query.get("nearHex")).toMatch(/^[0-9A-F]{6}(,000000(,[0-9A-F]{6})*)?$/);
        expect(query.get("within")).toBe("0.055");
        expect(query.has("family")).toBe(false);
      }
      await expect(page.getByRole("main")).not.toContainText("Neon Lime");

      await french.getByRole("button", { name: /What to add/ }).click();
      const list = page.getByRole("dialog", { name: "Finish By the fire: French tips" });
      await list.getByRole("button", { name: "Wishlist: Hot Cocoa" }).click();
      await expect(list.getByRole("button", { name: "On wishlist: Hot Cocoa" })).toBeFocused();
      expect(api.wishlisted).toEqual(["10"]);
      await page.keyboard.press("Escape");

      // A trip to a polish comes back to the same set.
      await french.getByRole("link", { name: /House Red/ }).click();
      await expect(page).toHaveURL(/\/polishes\/detail/);
      await page.goBack();
      await expect(french).toContainText("House Red");
    });

    test("an ordinary black is the set's black, colors to find have the set's names, and the main button is what is possible", async ({ page }) => {
      const api = await mockApi(page);
      const topper = polish(6, "Scattered Holo", "#C0C0C0", { finishes: ["topper"], productCategory: "topper" });
      api.collection = [polish(4, "Black Out", "#0A0A0A"), topper];
      api.catalog = [];
      await page.goto("/polishes/looks/?view=trending&set=new-year");
      const newYear = section(page, "New Year's Eve");
      const french = newYear.getByRole("article", { name: "New Year's Eve: French tips" });
      const step = (label: string) => french.getByRole("listitem").filter({ hasText: label }).first();
      await expect(step("Tip")).toContainText("Black Out");
      await expect(step("Tip")).toContainText("Owned");
      await expect(newYear).toContainText("You own 2 of the 6 polishes in these looks.");
      await expect(newYear.getByRole("link", { name: /black shade/ })).toHaveCount(0);
      await expect(step("Base").getByRole("link", { name: "Find a champagne shade" })).toBeVisible();
      await expect(step("Accent nail").getByRole("link", { name: "Find a rose gold shade" })).toBeVisible();
      await expect(french).toContainText("Champagne nails with midnight black tips and one rose gold accent nail, under a topper.");

      // Without its base there is nothing to wear yet; with it there is a start, but the rest comes first.
      await expect(french).toContainText("You own 2 of 4. Still to add: base and accent nail.");
      const mainButton = (card: typeof french) => card.locator("[data-slot=button][data-variant=default]");
      await expect(mainButton(french)).toHaveText("What to add (2)");
      await expect(french.getByRole("button", { name: "Wear this" })).toHaveCount(0);
      const gradient = newYear.getByRole("article", { name: "New Year's Eve: Gradient" });
      await expect(mainButton(gradient)).toHaveText("What to add (2)");
      await expect(gradient.getByRole("button", { name: "Wear this" })).toBeVisible();
      if (phone) expect(await smallTargets(page)).toEqual([]);

      await mainButton(french).click();
      await expect(page.getByRole("dialog").getByRole("link", { name: "Find a champagne shade" })).toBeVisible();
      await page.keyboard.press("Escape");
      await gradient.getByRole("button", { name: "Details" }).click();
      const steps = page.getByRole("dialog").getByRole("region", { name: "How to apply it" }).getByRole("listitem");
      await expect(steps).toHaveText([
        /^Base coat\./,
        /^Base\. Two thin coats of Black Out — Essie on every nail but the ring finger/,
        /^Accent nail\. Two thin coats of any silver shade on the ring finger of each hand\./,
        /^Gradient\. .*a stripe of any sapphire blue shade side by side on a makeup sponge/,
        /^Top coat\./,
      ]);
    });

    test("a set asks the catalog once, however often it is opened, and gives up what is no longer wanted", async ({ page }) => {
      const api = await mockApi(page);
      const asked = () => api.catalogQueries.map(String);
      await page.goto("/polishes/looks/?view=trending&set=by-the-fire");
      const fire = section(page, "By the fire");
      await expect(fire.getByRole("article", { name: "By the fire: French tips" })).toContainText("Hot Cocoa");
      const open = (title: string) => page.getByRole("button", { name: `Show looks for ${title}` }).click();
      await open("Evergreen walk");
      await expect(section(page, "Evergreen walk").getByText(/None of your polishes|You own/)).toBeVisible();
      const once = asked();
      expect(new Set(once).size).toBe(once.length);

      await open("By the fire");
      await expect(fire.getByRole("article").first()).toBeVisible();
      await show(page).getByRole("button", { name: "Saved" }).click();
      await show(page).getByRole("button", { name: "Trending now" }).click();
      await expect(cards(page).first()).toBeVisible();
      await open("By the fire");
      await expect(fire.getByRole("article", { name: "By the fire: French tips" })).toContainText("Hot Cocoa");
      const vibe = async () => {
        await show(page).getByRole("button", { name: "For your vibe" }).click();
        await expect(cards(page).first()).toBeVisible();
        await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
        await show(page).getByRole("button", { name: "Trending now" }).click();
        await expect(cards(page).first()).toBeVisible();
        await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
      };
      await vibe();
      const all = asked();
      expect(new Set(all).size).toBe(all.length);
      await vibe();
      expect(asked()).toEqual(all);

      // Answers that are still under way when their set closes are not waited for.
      const cancelled: string[] = [];
      page.on("requestfailed", (request) => cancelled.push(request.url()));
      let release = () => {};
      api.catalogGate = new Promise((resolve) => (release = resolve));
      const before = api.catalogQueries.length;
      await open("First frost");
      await expect.poll(() => api.catalogQueries.length).toBeGreaterThan(before);
      const underWay = api.catalogQueries.length - before;
      await open("By the fire");
      await expect(fire.getByRole("article", { name: "By the fire: French tips" })).toContainText("Hot Cocoa");
      await expect.poll(() => cancelled.length).toBe(underWay);
      release();
    });

    test("a look can be swapped, saved and opened again under its own name", async ({ page }) => {
      const api = await mockApi(page);
      api.collection = [WINE, GOLD, polish(4, "Second Wine", "#922249")];
      await page.goto("/polishes/looks/?view=trending&set=by-the-fire");
      const french = page.getByRole("article", { name: "By the fire: French tips" });
      await expect(french).toContainText("Hot Cocoa");
      const swap = french.getByRole("button", { name: "Swap Base" });
      await swap.click();
      const option = french.getByRole("list", { name: "Polishes for Base" }).getByRole("button").first();
      const chosen = (await option.innerText()).split(" ·")[0].trim();
      await option.click();
      await expect(french.getByRole("link", { name: chosen })).toBeVisible();
      await expect(swap).toBeFocused();
      await french.getByRole("button", { name: "Save" }).click();
      await expect(french.getByRole("button", { name: "Saved" })).toBeVisible();
      await show(page).getByRole("button", { name: "Saved (1)" }).click();
      await page.getByRole("button", { name: "Open By the fire: French tips" }).click();
      const dialog = page.getByRole("dialog", { name: "By the fire: French tips" });
      await expect(dialog).toContainText(chosen);
      await expect(dialog).toContainText("Hot Cocoa");
    });

    test("the southern hemisphere has its own season, chosen by the time zone or by hand", async ({ page }) => {
      await mockApi(page);
      await page.goto("/polishes/looks/?view=trending");
      const sides = page.getByRole("group", { name: "Hemisphere" });
      await expect(sides.getByRole("button", { name: "Northern" })).toHaveAttribute("aria-pressed", "true");
      await sides.getByRole("button", { name: "Southern" }).click();
      await expect(section(page, "Beach day")).toBeVisible();
      await expect(section(page, "First frost")).toHaveCount(0);
      // A holiday is the same day everywhere.
      await expect(section(page, "New Year's Eve")).toBeVisible();
      await page.reload();
      await expect(section(page, "Beach day")).toBeVisible();
    });

    test("nothing owned near a set, and nothing owned at all, each say what would help", async ({ page }) => {
      const api = await mockApi(page);
      api.collection = [LIME];
      await page.goto("/polishes/looks/?view=trending&set=by-the-fire");
      await expect(page.getByText("None of your polishes come close to these colors yet. What to add shows the ones that would.")).toBeVisible();
      await expect(cards(page).first().getByRole("button", { name: "What to add (3)" })).toBeVisible();

      // With only some of it in the catalog, or nothing, the line promises no more than there is.
      api.catalog = [COCOA];
      await page.reload();
      await expect(page.getByText("None of your polishes come close to these colors yet. What to add shows the ones we found.")).toBeVisible();
      api.catalog = [NEON];
      await page.reload();
      await expect(page.getByText("None of your polishes come close to these colors yet.", { exact: true })).toBeVisible();
      api.collection = [];
      await page.reload();
      await expect(page.getByText(/You haven't added polishes you own yet/)).toBeVisible();
      await expect(section(page, "By the fire").getByRole("link", { name: "Rapid Add" })).toBeVisible();
    });

    test("arrivals that do not load are said to be missing, and can be asked for again", async ({ page }) => {
      const api = await mockApi(page);
      api.arrivals = "fail";
      await page.goto("/polishes/looks/?view=trending");
      const alert = page.getByRole("alert").filter({ hasText: "Couldn't check the catalog for new arrivals" });
      await expect(alert).toBeVisible();
      await expect(section(page, "First frost")).toBeVisible();
      await expect(page.getByRole("main")).not.toContainText("relation shade");
      api.arrivals = [ARRIVALS];
      await alert.getByRole("button", { name: "Try again" }).click();
      await expect(section(page, "Arriving now")).toBeVisible();
      await expect(alert).toHaveCount(0);
    });

    test("Owned only and Include toppers hold for a set too", async ({ page }) => {
      const api = await mockApi(page);
      await page.goto("/polishes/looks/?view=trending&set=by-the-fire&owned=1");
      await expect(page.getByText("None of these looks can be made only from polishes you own yet.")).toBeVisible();
      await expect(cards(page)).toHaveCount(0);
      expect(api.catalogQueries).toHaveLength(0);
      await page.getByRole("button", { name: "Show looks with polishes to add" }).click();
      await expect(section(page, "By the fire").getByRole("article")).toHaveCount(3);
      await expect(page).toHaveURL(/view=trending&set=by-the-fire/);

      api.collection = [WINE, GOLD, polish(5, "My Cocoa", "#3B2418")];
      await page.goto("/polishes/looks/?view=trending&set=by-the-fire&owned=1");
      await expect(page.getByText("Only 1 of 3 looks can be made from polishes you own.")).toBeVisible();
      await expect(cards(page)).toHaveCount(1);

      const toppers = section(page, "New Year's Eve").getByText("Topper", { exact: true });
      await page.goto("/polishes/looks/?view=trending&set=new-year");
      await expect(toppers).toHaveCount(2);
      await page.goto("/polishes/looks/?view=trending&set=new-year&toppers=0");
      await expect(page.getByText("Without toppers, as you chose under For your vibe.")).toBeVisible();
      await expect(toppers).toHaveCount(0);
    });

    test("a tab left open follows the day", async ({ page }) => {
      await mockApi(page);
      const nextDay = async (iso: string) => {
        await page.clock.setFixedTime(new Date(iso));
        await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      };
      await page.goto("/polishes/looks/?view=trending");
      await expect(section(page, "New Year's Eve")).toBeVisible();
      await nextDay("2027-01-03T15:00:00Z");
      await expect(section(page, "New Year's Eve")).toHaveCount(0);
      await expect(section(page, "First frost").getByRole("article")).toHaveCount(3);
      await page.goto("/admin/?tab=trends");
      const north = page.getByRole("list", { name: "Northern hemisphere" });
      await expect(north).toContainText("First frost");
      await nextDay("2027-01-21T15:00:00Z");
      await expect(north).toContainText("Winter berries");
      await expect(north).not.toContainText("First frost");
    });

    test("opening the tab, its hemisphere and Try again look at the clock at once", async ({ page }) => {
      const api = await mockApi(page);
      api.arrivals = "fail";
      const at = (iso: string) => page.clock.setFixedTime(new Date(iso));
      // Well within the minute after which an open page looks by itself.
      const soon = { timeout: 5_000 };
      await page.goto("/polishes/looks/");
      await expect(cards(page)).toHaveCount(3);
      await at("2027-01-03T15:00:00Z");
      await show(page).getByRole("button", { name: "Trending now" }).click();
      await expect(section(page, "First frost")).toBeVisible(soon);
      await expect(section(page, "New Year's Eve")).toHaveCount(0, soon);

      await at("2027-01-21T15:00:00Z");
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(section(page, "First frost")).toHaveCount(0, soon);
      await expect(section(page, "Winter berries")).toBeVisible(soon);

      // Late July in the north is when Late sunset is on: late January in the south.
      await page.getByRole("button", { name: "Southern" }).click();
      await expect(section(page, "Late sunset")).toBeVisible(soon);
      await at("2027-03-02T15:00:00Z");
      await page.getByRole("button", { name: "Northern" }).click();
      await expect(section(page, "First blossom")).toBeVisible(soon);
    });

    test("a link to a set that is not here today says so above the one it shows", async ({ page }) => {
      await mockApi(page);
      await page.goto("/polishes/looks/?view=trending&set=beach-day");
      const note = page.getByText("The set in your link isn't here today", { exact: false });
      await expect(note).toContainText("This is New Year's Eve instead.");
      await page.getByRole("button", { name: "Show looks for First frost" }).click();
      await expect(note).toHaveCount(0);
      // Changing the hemisphere is no broken link.
      await page.getByRole("button", { name: "Southern" }).click();
      await expect(section(page, "Beach day")).toBeVisible();
      await expect(note).toHaveCount(0);
    });

    test("after the review date the seasons are said to be refreshed, not to be none", async ({ page }) => {
      const api = await mockApi(page);
      api.arrivals = [];
      await page.clock.setFixedTime(new Date("2027-04-27T15:00:00Z"));
      await page.goto("/polishes/looks/?view=trending");
      await expect(section(page, "Clear water")).toBeVisible();
      await expect(page.getByRole("main")).not.toContainText(/Pantone/i);
      await page.clock.setFixedTime(new Date("2027-04-28T15:00:00Z"));
      await page.reload();
      await expect(page.getByText("The seasonal sets are being refreshed, so there is none to show today.")).toBeVisible();
      await expect(page.getByText(/There is no set for today/)).toHaveCount(0);
      await page.getByRole("button", { name: "See looks for your vibe" }).click();
      await expect(cards(page)).toHaveCount(3);
    });

    test("out of date seasons are left out, and what is computed stays", async ({ page }) => {
      await mockApi(page);
      await page.clock.setFixedTime(new Date("2028-07-10T15:00:00Z"));
      await page.goto("/polishes/looks/?view=trending");
      await expect(section(page, "Arriving now").getByRole("article").first()).toBeVisible();
      await expect(titles(page).filter({ hasText: "Beach day" })).toHaveCount(0);
    });

    test("without its feature the tab is not there, and a link to it opens the looks", async ({ page }) => {
      const api = await mockApi(page);
      api.trendingLooks = false;
      await page.goto("/polishes/looks/?view=trending&set=by-the-fire");
      await expect(cards(page)).toHaveCount(3);
      await expect(show(page).getByRole("button", { name: "Trending now" })).toHaveCount(0);
      await expect(page.getByText("Pick a vibe.", { exact: false })).toBeVisible();
      await expect(show(page).getByRole("button", { name: "For your vibe" })).toHaveAttribute("aria-pressed", "true");
      expect(api.trendRequests).toBe(0);
    });

    test("the admin list shows both hemispheres, and warns when the seasons are out of date", async ({ page }) => {
      await mockApi(page);
      await page.goto("/admin/?tab=trends");
      const north = page.getByRole("list", { name: "Northern hemisphere" });
      await expect(north).toContainText("First frost");
      await expect(north).toContainText("Written, season · Dec 1 to Jan 20 (northern dates) · reviewed Dec 27, 2026");
      await expect(page.getByRole("list", { name: "Southern hemisphere" })).toContainText("Beach day");
      await expect(page.getByRole("list", { name: /From new arrivals/ })).toContainText("Arriving now");
      const stale = page.getByRole("main").getByRole("alert").filter({ hasText: "The seasonal sets are out of date." });
      await expect(stale).toHaveCount(0);
      expect(await pageWidth(page)).toBeLessThanOrEqual(0);
      await page.clock.setFixedTime(new Date("2027-06-01T15:00:00Z"));
      await page.reload();
      await expect(stale).toBeVisible();
      await expect(page.getByRole("list", { name: "Northern hemisphere" })).toHaveCount(0);
    });
  });
}
