import { expect, test, type Page } from "@playwright/test";
import { allUserFeatures } from "swatchwatch-shared";

/**
 * Looks at phone width and on a desktop, with the API answered here: three owned polishes, and a
 * catalog that fills the rest. Every test runs at both sizes.
 */
const DATE = "2026-12-01T00:00:00.000Z";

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

// Berry Gradient wants #8B1E3F, #C2185B and #F06292.
const BERRY = polish(1, "Berry Nights", "#8B1E3F");
const WINE = polish(2, "Wine Bar", "#A5385C");
const RASPBERRY = polish(3, "Raspberry", "#C2185B");
const OWNED = [BERRY, WINE, RASPBERRY];
const PINK = polish(10, "Pink Pop", "#F06292", { brand: "OPI", status: null, quantity: null, buyUrl: "https://brand.example/pink-pop" });

const URL_BERRY = "/polishes/looks/?occasion=date&mood=bold&toppers=0";

interface SavedLook {
  id: string;
  name: string;
  savedAt: string;
  [key: string]: unknown;
}

function savedLook(index: number): SavedLook {
  return {
    id: `berry-gradient:${100 + index},3,10`,
    templateId: "berry-gradient",
    name: `Old look ${index}`,
    vibe: { occasion: "date", mood: "bold", finish: null, ownedOnly: false },
    savedAt: `2026-11-${String(index).padStart(2, "0")}T12:00:00.000Z`,
    steps: [
      { role: "base", label: "Base", hex: "#8B1E3F", source: "owned", shadeId: String(100 + index), brand: "Essie", name: "Sold It" },
      { role: "accent", label: "Gradient", hex: "#C2185B", source: "catalog", shadeId: "3", brand: "Essie", name: "Raspberry" },
      { role: "accent", label: "Accent nail", hex: "#F06292", source: "catalog", shadeId: "10", brand: "OPI", name: "Pink Pop" },
    ],
  };
}

/** What each part of the mocked API does right now; a test changes it as it goes. */
class MockApi {
  owned: "ok" | "fail" = "ok";
  catalog: "ok" | "fail" = "ok";
  looks: "ok" | "fail" = "ok";
  /** Fails saving only, as a lost connection would. */
  saving: "ok" | "fail" = "ok";
  /** Fails renaming only; `refuse`: the API does not take the name. */
  renaming: "ok" | "fail" | "refuse" = "ok";
  /** The names sent, in the order they arrived. */
  renames: string[] = [];
  /** Held back until it resolves, each when its request arrives. */
  renameGate: Promise<void> = Promise.resolve();
  listGate: Promise<void> = Promise.resolve();
  shades: "ok" | "fail" = "ok";
  /** The mani log feature, which "Wear this" writes to. */
  maniLog = true;
  collection = OWNED;
  catalogRows = [PINK];
  saved: SavedLook[] = [];
  sharedKeys = new Set<string>();
  /** Queries of every catalog request, and of every save. */
  catalogQueries: URLSearchParams[] = [];
  saves: URLSearchParams[] = [];
  /** Held back until it resolves. */
  catalogGate: Promise<void> = Promise.resolve();
  saveGate: Promise<void> = Promise.resolve();
}

const failure = { status: 500, json: { error: "relation user_look does not exist" } };

async function mockApi(page: Page): Promise<MockApi> {
  const api = new MockApi();
  await page.route("**/api/config/flags", (route) =>
    route.fulfill({
      json: {
        flags: { shareableWishlist: false, shareableLooks: true, bottleCapture: false },
        features: { ...allUserFeatures(true), maniLog: api.maniLog },
      },
    })
  );
  await page.route("**/api/polishes?*", async (route) => {
    const query = new URL(route.request().url()).searchParams;
    const answer = (polishes: unknown[]) => route.fulfill({ json: { polishes, total: polishes.length, page: 1, pageSize: 250 } });
    if (query.get("status") === "owned") return api.owned === "ok" ? answer(api.collection) : route.fulfill(failure);
    api.catalogQueries.push(query);
    await api.catalogGate;
    if (api.catalog === "fail") return route.fulfill(failure);
    return answer(query.get("category") === "color" ? api.catalogRows : []);
  });
  await page.route(/\/api\/polishes\/\d+$/, (route) => {
    const id = route.request().url().split("/").pop();
    if (api.shades === "fail") return route.fulfill(failure);
    const row = [...OWNED, PINK].find((p) => p.id === id);
    return row ? route.fulfill({ json: row }) : route.fulfill({ status: 404, json: { error: "Polish not found" } });
  });
  await page.route("**/api/look-share", (route) =>
    route.fulfill({
      json: {
        shares: [...api.sharedKeys].map((lookKey) => ({ lookKey, enabled: true, token: "t", path: "/l/?token=t", displayName: null, createdAt: DATE, revokedAt: null })),
      },
    })
  );
  await page.route(/\/api\/looks(\?.*)?$/, async (route) => {
    const request = route.request();
    const query = new URL(request.url()).searchParams;
    if (api.looks === "fail") return route.fulfill(failure);
    if (request.method() === "GET") {
      await api.listGate;
      return route.fulfill({ json: { looks: api.saved } });
    }
    if (request.method() === "PATCH") {
      const { id, name } = request.postDataJSON() as SavedLook;
      api.renames.push(name);
      await api.renameGate;
      if (api.renaming === "refuse") return route.fulfill({ status: 400, json: { error: "name is not a name" } });
      if (api.saving === "fail" || api.renaming === "fail") return route.abort();
      api.saved = api.saved.map((l) => (l.id === id ? { ...l, name } : l));
      return route.fulfill({ json: api.saved.find((l) => l.id === id) });
    }
    if (request.method() === "DELETE") {
      api.saved = api.saved.filter((l) => l.id !== query.get("key"));
      return route.fulfill({ status: 204 });
    }
    api.saves.push(query);
    await api.saveGate;
    if (api.saving === "fail") return route.abort();
    const look = { ...(request.postDataJSON() as SavedLook), savedAt: new Date().toISOString() };
    if (api.saved.length >= 30) {
      const replace = query.get("replace");
      if (!replace) {
        const looks = [...api.saved].reverse().map(({ id, name, savedAt }) => ({ id, name, savedAt, shared: api.sharedKeys.has(id) }));
        return route.fulfill({ status: 409, json: { error: "full", code: "saved_looks_full", looks } });
      }
      api.saved = api.saved.filter((l) => l.id !== replace);
      api.sharedKeys.delete(replace);
    }
    api.saved = [look, ...api.saved];
    return route.fulfill({ status: 201, json: look });
  });
  return api;
}

const card = (page: Page, name = "Berry Gradient") => page.getByRole("article", { name });
const step = (page: Page, label: string) => card(page).getByRole("listitem").filter({ hasText: label }).first();
const tab = (page: Page, name: RegExp) => page.getByRole("group", { name: "Show" }).getByRole("button", { name });

/** Visible buttons and links in the page's main part that are smaller than 44 px either way. */
async function smallTargets(page: Page, scope = "main") {
  return page.evaluate(async (selector) => {
    // A dialog zooms in: measure it at rest.
    await Promise.all(document.querySelector(selector)!.getAnimations().map((animation) => animation.finished));
    const found = [...document.querySelectorAll(`${selector} button, ${selector} a, ${selector} label`)];
    return found
      .map((el) => ({ text: el.textContent?.trim(), box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && (box.width < 43.5 || box.height < 43.5))
      .map(({ text, box }) => `${text} ${Math.round(box.width)}x${Math.round(box.height)}`);
  }, scope);
}

const pageWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

const SIZES = [
  { name: "phone", phone: true, use: { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true } },
  { name: "desktop", phone: false, use: { viewport: { width: 1280, height: 900 }, hasTouch: false, isMobile: false } },
];

for (const { name, phone, use } of SIZES) {
  test.describe(name, () => {
    test.use(use);

    test("Back closes what is open, one layer at a time, and then leaves (#1042)", async ({ page }) => {
      const api = await mockApi(page);
      const look = savedLook(1);
      // Its base is owned, so it can be worn.
      const [base, ...others] = look.steps as Record<string, unknown>[];
      api.saved = [{ ...look, id: "berry-gradient:1,3,10", steps: [{ ...base, shadeId: "1", name: "Berry Nights" }, ...others] }];
      await page.goto("/account/");
      await page.goto(URL_BERRY);
      const here = new RegExp("/polishes/looks/\\?");
      await card(page).getByRole("button", { name: "Details" }).click();
      const details = page.getByRole("dialog", { name: "Berry Gradient" });
      await expect(details).toBeVisible();
      await page.goBack();
      await expect(details).toHaveCount(0);
      await expect(page).toHaveURL(here);

      // A saved look writes itself into the address, and the mani form opens over it.
      await tab(page, /^Saved/).click();
      await page.getByRole("button", { name: "Open Old look 1" }).click();
      const saved = page.getByRole("dialog", { name: "Old look 1" });
      await saved.getByRole("button", { name: "Wear this" }).click();
      const form = page.getByRole("dialog", { name: "Log a mani" });
      await form.getByLabel("Notes").fill("Went well");
      const question = page.getByRole("dialog", { name: "Discard this mani?" });
      await page.goBack();
      await expect(question).toBeVisible();
      await page.goBack();
      await expect(question).toHaveCount(0);
      await expect(form.getByLabel("Notes")).toHaveValue("Went well");
      await page.goBack();
      await question.getByRole("button", { name: "Discard" }).click();
      await expect(form).toHaveCount(0);
      await expect(saved).toBeVisible();
      await page.goBack();
      await expect(saved).toHaveCount(0);
      await expect(page).toHaveURL(here);
      await expect(page).not.toHaveURL(/look=/);
      await page.goBack();
      await expect(page).toHaveURL(/\/account\/$/);
    });

    test("the Saved tab looks nothing up for recommendations it does not show (#1042)", async ({ page }) => {
      const api = await mockApi(page);
      api.saved = [savedLook(1)];
      await page.goto("/polishes/looks/?view=saved");
      await expect(page.getByRole("button", { name: "Open Old look 1" })).toBeVisible();
      await page.waitForLoadState("networkidle");
      expect(api.catalogQueries).toHaveLength(0);
      await tab(page, /^For your vibe/).click();
      await expect(page.getByRole("article")).toHaveCount(3);
      await expect.poll(() => api.catalogQueries.length).toBeGreaterThan(0);
    });

    test("looks for a polish without a color say so and lead to adding one (#1042)", async ({ page }) => {
      const api = await mockApi(page);
      api.collection = [...OWNED, polish(4, "Sea Glass", "", { vendorHex: null, color: "Teal", ownSubmitted: true })];
      await page.goto("/polishes/looks/?with=4");
      await expect(page.getByRole("main")).toContainText("Sea Glass by Essie can't be in one before it has a color.");
      await expect(page.getByText("None of our looks has a place for")).toHaveCount(0);
      const add = page.getByRole("link", { name: /^Add one/ });
      await expect(add).toHaveAttribute("href", /^\/polishes\/new\/?\?id=4&returnTo=%2Fpolishes%2Flooks%3Fwith%3D4#swatch$/);
      await expect(page.getByRole("button", { name: "Show looks with any polish" })).toBeVisible();
    });

    test("a copied list does not carry the owner's name for a saved look (#1042)", async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      const api = await mockApi(page);
      api.saved = [{ ...savedLook(1), name: "Date with Zoe" }];
      await page.goto("/polishes/looks/?view=saved");
      await page.getByRole("button", { name: "Open Date with Zoe" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Copy list" }).click();
      await expect(page.getByText("Shopping list copied")).toBeVisible();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      expect(copied).toMatch(/^Shopping list for Berry Gradient\n/);
      expect(copied).not.toContain("Zoe");
    });

    test("a polish opened from a dialog: one Back returns to the look", async ({ page }) => {
      const api = await mockApi(page);
      api.saved = [savedLook(1)];
      await page.goto("/account/");
      await page.goto("/polishes/looks/?view=saved");
      await page.getByRole("button", { name: "Open Old look 1" }).click();
      const saved = page.getByRole("dialog", { name: "Old look 1" });
      await saved.getByRole("link", { name: /Raspberry/ }).click();
      await expect(page).toHaveURL(/polishes\/detail/);
      await page.goBack();
      await expect(saved).toBeVisible();
      await saved.getByRole("button", { name: "Close" }).last().click();
      await expect(saved).toHaveCount(0);
      await page.goBack();
      await expect(page).toHaveURL(/\/account\/$/);
    });

    test("three looks from the collection, with the gaps asked for by color", async ({ page }) => {
      const api = await mockApi(page);
      await page.goto("/polishes/looks/?occasion=date&mood=bold&finish=flake");
      await expect(page.getByRole("article")).toHaveCount(3);
      await expect(step(page, "Base")).toContainText("Berry Nights");
      await expect(step(page, "Accent nail")).toContainText("Pink Pop");
      await expect(step(page, "Accent nail")).toContainText("To add");

      expect(api.catalogQueries.length).toBeGreaterThan(1);
      for (const query of api.catalogQueries) expect(query.get("nearHex")).toMatch(/^[0-9A-F]{6}/);
      const categories = api.catalogQueries.map((q) => q.get("category"));
      expect(new Set(categories)).toEqual(new Set(["color", "topper"]));

      // In words of its own polishes; a step with nothing to swap to says so.
      await expect(card(page)).toContainText("Dark red melting into pink, with one light pink accent nail, under a topper.");
      await expect(step(page, "Accent nail").getByRole("button", { name: /Swap/ })).toHaveCount(0);

      // Said once, in one short sentence.
      await expect(page.getByRole("status").filter({ hasText: "3 looks:" })).toHaveCount(1);
      expect(await page.locator("main [aria-live]").count()).toBe(0);
      await expect(page.getByRole("main")).not.toContainText(/#[0-9A-Fa-f]{6}/);
      expect(await pageWidth(page)).toBeLessThanOrEqual(0);
      await expect(card(page).locator("[data-slot=button][data-variant=default]")).toHaveCount(1);
      if (phone) expect(await smallTargets(page)).toEqual([]);
    });

    test("a swap keeps the focus and stays when the catalog arrives and after a trip to a polish", async ({ page }) => {
      const api = await mockApi(page);
      let release = () => {};
      api.catalogGate = new Promise((resolve) => (release = resolve));
      await page.goto(URL_BERRY);
      const swap = step(page, "Base").getByRole("button", { name: "Swap Base" });
      await swap.click();
      if (phone) expect(await smallTargets(page)).toEqual([]);
      await step(page, "Base").getByRole("button", { name: /Wine Bar/ }).click();
      await expect(step(page, "Base").getByRole("link", { name: /Wine Bar/ })).toBeVisible();
      await expect(swap).toBeFocused();
      await expect(page.getByRole("status").filter({ hasText: "Berry Gradient, Base: now Wine Bar." })).toHaveCount(1);
      await expect(step(page, "Accent nail")).toContainText("Looking for a light pink shade…");

      // Saving now would keep the hole, so it waits, and says why.
      const save = card(page).getByRole("button", { name: "Save" });
      await expect(save).toHaveAttribute("aria-disabled", "true");
      await expect(save).toHaveAccessibleDescription("You can save this look once its polishes have loaded.");
      await save.click({ force: true });
      expect(api.saves).toHaveLength(0);

      release();
      await expect(step(page, "Accent nail")).toContainText("Pink Pop");
      await expect(step(page, "Base").getByRole("link", { name: /Wine Bar/ })).toBeVisible();
      await expect(save).toHaveAttribute("aria-disabled", "false");

      await step(page, "Base").getByRole("link", { name: /Wine Bar/ }).click();
      await expect(page).toHaveURL(/\/polishes\/detail/);
      await page.goBack();
      await expect(step(page, "Base").getByRole("link", { name: /Wine Bar/ })).toBeVisible();

      await expect(card(page)).toContainText("Pink melting into a lighter pink");

      // Back to the recommended polish, and Shuffle starts over.
      await step(page, "Base").getByRole("button", { name: "Swap Base" }).click();
      await step(page, "Base").getByRole("button", { name: /Berry Nights/ }).click();
      await expect(step(page, "Base").getByRole("link", { name: /Berry Nights/ })).toBeVisible();
      await expect(page).not.toHaveURL(/swap=/);
    });

    test("What to add cannot move a polish bought in another tab to the wishlist (#1039)", async ({ page }) => {
      await mockApi(page);
      const writes: string[] = [];
      await page.route("**/api/polishes/10/dupes*", (route) =>
        route.fulfill({ json: { target: { shadeId: "10", finishes: [] }, dupes: [], dupeCount: 0, highCount: 0, candidateCount: 0 } })
      );
      await page.route("**/api/polishes/10", (route) => {
        if (route.request().method() !== "GET") writes.push(route.request().method());
        return route.fulfill({ json: { ...PINK, status: "owned", quantity: 2 } });
      });
      await page.goto(URL_BERRY);
      await card(page).getByRole("button", { name: /^What to add/ }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Wishlist: Pink Pop" }).click();
      await expect(page.getByText("OPI Pink Pop is already in your collection")).toBeVisible();
      await expect(page.getByText("Added to your wishlist")).toHaveCount(0);
      expect(writes).toEqual([]);
    });

    test("What to add: Undo takes the polish off the wishlist again, with the keyboard and the list still open (#1142)", async ({ page }) => {
      await mockApi(page);
      let row: object = PINK;
      const sent: string[] = [];
      await page.route("**/api/polishes/10/dupes*", (route) =>
        route.fulfill({ json: { target: { shadeId: "10", finishes: [] }, dupes: [], dupeCount: 0, highCount: 0, candidateCount: 0 } })
      );
      await page.route("**/api/polishes/10", (route) => {
        const method = route.request().method();
        if (method !== "GET") sent.push(method);
        if (method === "PUT") row = { ...row, status: "wishlist" };
        if (method === "DELETE") row = { ...row, status: null };
        return route.fulfill({ json: row });
      });
      await page.goto(URL_BERRY);
      await card(page).getByRole("button", { name: /^What to add/ }).click();
      const dialog = page.getByRole("dialog");
      const wish = dialog.getByRole("button", { name: "Wishlist: Pink Pop" });
      await wish.focus();
      await page.keyboard.press("Enter");
      const message = page.locator("[data-sonner-toast]").filter({ hasText: "Added to your wishlist" });
      await expect(message).toContainText("OPI Pink Pop");
      // Read out: an open dialog hides the rest of the page, not the messages.
      expect(await message.evaluate((element) => element.closest("[aria-hidden=true]") === null && element.closest("[aria-live=polite]") !== null)).toBe(true);
      await expect(dialog.getByRole("button", { name: "On wishlist: Pink Pop" })).toBeFocused();
      const undo = message.getByRole("button", { name: "Undo" });
      await page.keyboard.press("Alt+KeyT");
      for (let i = 0; i < 4 && !(await undo.evaluate((element) => element === document.activeElement)); i += 1) await page.keyboard.press("Tab");
      await expect(undo).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByText("No longer on your list")).toBeVisible();
      await expect(dialog).toBeVisible();
      await expect(wish).toHaveAttribute("aria-disabled", "false");
      expect(sent).toEqual(["PUT", "DELETE"]);
    });

    test("What to add: after an Undo the button works on a look that was loaded in between, and never on an owned polish (#1142)", async ({ page }) => {
      const api = await mockApi(page);
      let row: typeof PINK = { ...PINK };
      const sent: string[] = [];
      await page.route("**/api/polishes/10/dupes*", (route) =>
        route.fulfill({ json: { target: { shadeId: "10", finishes: [] }, dupes: [], dupeCount: 0, highCount: 0, candidateCount: 0 } })
      );
      const change = (next: object) => {
        row = { ...row, ...next };
        api.catalogRows = [row];
      };
      await page.route("**/api/polishes/10", (route) => {
        const method = route.request().method();
        if (method !== "GET") sent.push(method);
        if (method === "PUT") change({ status: "wishlist" });
        if (method === "DELETE") change({ status: null });
        return route.fulfill({ json: row });
      });
      await page.goto(URL_BERRY);
      const dialog = page.getByRole("dialog");
      const shop = card(page).getByRole("button", { name: /^What to add/ });
      const button = (says: string) => dialog.getByRole("button", { name: `${says}: Pink Pop` });
      const undo = page.locator("[data-sonner-toast]").filter({ hasText: "Added to your wishlist" }).getByRole("button", { name: "Undo" });
      await shop.click();
      await button("Wishlist").click();
      await expect(undo).toBeVisible();
      await page.keyboard.press("Escape");

      // Another occasion asks the catalog again, which has the polish on the wishlist by now.
      const asked = api.catalogQueries.length;
      if (phone) await page.getByRole("button", { name: /^Your vibe:/ }).click();
      await page.getByRole("group", { name: "Your vibe" }).getByRole("button", { name: "Work", exact: true }).click();
      await expect.poll(() => api.catalogQueries.length).toBeGreaterThan(asked);
      await shop.click();
      await expect(button("On wishlist")).toBeVisible();
      await undo.click();
      await expect(page.getByText("No longer on your list")).toBeVisible();
      // A message leaves with an animation: the next one can be there before its Undo is gone.
      await expect(undo).toHaveCount(0);
      await expect(button("Wishlist")).toHaveAttribute("aria-disabled", "false");
      await button("Wishlist").click();
      await expect(button("On wishlist")).toBeVisible();
      expect(sent).toEqual(["PUT", "DELETE", "PUT"]);

      // Bought on another device: the Undo is refused, and the button says what it is now.
      change({ status: "owned", quantity: 2 });
      await undo.click();
      await expect(page.getByText("OPI Pink Pop is already in your collection")).toBeVisible();
      await expect(button("Owned")).toHaveAttribute("aria-disabled", "true");
      await button("Owned").click({ force: true });
      expect(sent).toEqual(["PUT", "DELETE", "PUT"]);
    });

    test("a saved look opens with its polishes, order and shopping list", async ({ page }) => {
      const api = await mockApi(page);
      await page.goto(URL_BERRY);
      await expect(step(page, "Accent nail")).toContainText("Pink Pop");
      const save = card(page).getByRole("button", { name: "Save" });
      await save.click();
      await expect(card(page).getByRole("button", { name: "Saved", pressed: true })).toBeFocused();
      expect(api.saved.map((l) => l.id)).toEqual(["berry-gradient:1,3,10"]);

      await tab(page, /^Saved \(1\)$/).click();
      await page.getByRole("button", { name: "Open Berry Gradient" }).click();
      const dialog = page.getByRole("dialog", { name: "Berry Gradient" });
      await expect(dialog.getByRole("link", { name: /Berry Nights/ })).toBeVisible();
      await expect(dialog.getByRole("heading", { name: "How to apply it" })).toBeVisible();
      await expect(dialog).toContainText("Two thin coats of Berry Nights");
      await expect(dialog.getByRole("button", { name: "Wishlist: Pink Pop" })).toBeVisible();
      expect(await pageWidth(page)).toBeLessThanOrEqual(0);
      if (phone) expect(await smallTargets(page, "[role=dialog]")).toEqual([]);

      // A trip to one of its polishes comes back to the open look.
      await dialog.getByRole("link", { name: /Berry Nights/ }).click();
      await expect(page).toHaveURL(/\/polishes\/detail/);
      await page.goBack();
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();

      await page.getByRole("button", { name: "Remove Berry Gradient from saved looks" }).click();
      await expect(page.getByText("No saved looks yet")).toBeVisible();
      await page.getByRole("button", { name: "Undo" }).click();
      await expect(page.getByRole("button", { name: "Open Berry Gradient" })).toBeVisible();
    });

    test("saved looks can be told apart: a name of one's own, where each is from, and when it was saved and worn", async ({ page }) => {
      const api = await mockApi(page);
      const trend = { ...savedLook(1), id: "new-year-french:101,3,10", templateId: "new-year-french", name: "New Year's Eve: French tips" };
      api.saved = [{ ...savedLook(2), name: "Berry Gradient", worn: { count: 2, lastOn: "2026-12-24" } }, trend];
      await page.goto("/polishes/looks/?view=saved");
      const saved = page.getByRole("region", { name: "Saved looks" });
      const item = saved.locator("ul > li").first();
      await expect(item).toContainText("Date · Bold · Saved Nov 2, 2026");
      await expect(item).toContainText("Worn twice, last on Dec 24, 2026");
      await expect(saved.locator("ul > li").nth(1)).toContainText("Trending now · Saved Nov 1, 2026");

      await item.getByRole("button", { name: "Rename Berry Gradient" }).click();
      const input = item.getByRole("textbox", { name: "Name for Berry Gradient" });
      await expect(input).toBeFocused();
      await expect(input).toHaveAttribute("maxlength", "60");
      if (phone) expect(await smallTargets(page)).toEqual([]);
      expect(await pageWidth(page)).toBeLessThanOrEqual(0);
      await input.fill("  Court date ");
      api.renaming = "refuse";
      await page.keyboard.press("Enter");
      // The API's own reason; the connection is fine.
      await expect(page.getByText("Couldn't rename this look")).toBeVisible();
      await expect(page.getByText("name is not a name")).toBeVisible();
      await expect(page.getByText("Check your connection and try again.")).toHaveCount(0);
      await expect(input).toHaveValue("  Court date ");
      await expect(input).toBeFocused();
      // Not reached: the name that was typed is not lost, also after a reload, and is sent again (#1088).
      api.renaming = "fail";
      await item.getByRole("button", { name: "Save name" }).click();
      await expect(page.getByText("Now called Court date, on this device")).toBeVisible();
      await expect(item.getByRole("heading", { name: "Court date" })).toBeVisible();
      await expect(item.getByRole("button", { name: "Rename Court date" })).toBeFocused();
      await page.reload();
      await expect(item.getByRole("heading", { name: "Court date" })).toBeVisible();
      await expect(item).toContainText("New name not in your account yet");
      expect(api.saved[0].name).toBe("Berry Gradient");
      api.renaming = "ok";
      await item.getByRole("button", { name: "Try again" }).click();
      await expect(item).not.toContainText("New name not in your account yet");
      await expect(item.getByRole("heading", { name: "Court date" })).toBeVisible();
      await expect(item).toContainText("Berry Gradient · Date · Bold · Saved Nov 2, 2026");
      expect(api.saved[0]).toMatchObject({ id: savedLook(2).id, name: "Court date" });

      await item.getByRole("button", { name: "Open Court date" }).click();
      await expect(page.getByRole("dialog", { name: "Court date" })).toContainText("Dark red melting into pink, with one light pink accent nail.");
      await page.keyboard.press("Escape");

      // Emptied, it goes by its own title again.
      await item.getByRole("button", { name: "Rename Court date" }).click();
      await item.getByRole("textbox").fill("");
      await page.keyboard.press("Enter");
      await expect(item.getByRole("heading", { name: "Berry Gradient" })).toBeVisible();
      await item.getByRole("button", { name: "Rename Berry Gradient" }).click();
      await page.keyboard.press("Escape");
      await expect(item.getByRole("button", { name: "Rename Berry Gradient" })).toBeFocused();
    });

    test("a look only on this device keeps a new name: through its upload, and never one that was not stored", async ({ page }) => {
      const api = await mockApi(page);
      api.saving = "fail";
      await page.addInitScript(
        ([key, look]) => {
          if (!localStorage.getItem(key)) localStorage.setItem(key, look);
        },
        ["swatchwatch.looks.saved.v1", JSON.stringify([savedLook(1)])]
      );
      await page.goto("/polishes/looks/?view=saved");
      const item = page.getByRole("region", { name: "Saved looks" }).locator("ul > li");
      // The page has tried to upload it, and failed.
      await expect.poll(() => api.saves.length).toBe(1);
      await expect(item).toContainText("Only on this device");
      const rename = async (from: string, to: string) => {
        await item.getByRole("button", { name: `Rename ${from}` }).click();
        await item.getByRole("textbox").fill(to);
        await page.keyboard.press("Enter");
      };

      // The device refuses the write: no success, and the look keeps its name.
      await page.evaluate(() => {
        const original = Storage.prototype.setItem;
        Object.assign(window, { restoreStorage: () => (Storage.prototype.setItem = original) });
        Storage.prototype.setItem = () => {
          throw new DOMException("full", "QuotaExceededError");
        };
      });
      await rename("Old look 1", "Court date");
      await expect(page.getByText("Couldn't rename this look")).toBeVisible();
      await expect(page.getByText("This browser wouldn't store the new name.")).toBeVisible();
      await expect(page.getByText("Check your connection and try again.")).toHaveCount(0);
      await expect(page.getByText("Now called Court date")).toHaveCount(0);
      await page.evaluate(() => (window as unknown as { restoreStorage: () => void }).restoreStorage());
      await item.getByRole("button", { name: "Cancel" }).click();
      await expect(item.getByRole("heading", { name: "Old look 1" })).toBeVisible();

      // Renamed while the upload is under way: the account is told the new name.
      api.saving = "ok";
      let release = () => {};
      api.saveGate = new Promise((resolve) => (release = resolve));
      const sent = api.saves.length;
      await item.getByRole("button", { name: "Save to account" }).click();
      await expect.poll(() => api.saves.length).toBe(sent + 1);
      await rename("Old look 1", "Court date");
      await expect(item.getByRole("heading", { name: "Court date" })).toBeVisible();
      release();
      await expect(item).not.toContainText("Only on this device");
      await expect(item.getByRole("heading", { name: "Court date" })).toBeVisible();
      expect(api.saved.map((l) => l.name)).toEqual(["Court date"]);

      // The same for the upload a page load does by itself.
      api.saved = [];
      api.saveGate = new Promise((resolve) => (release = resolve));
      await page.evaluate((look) => {
        localStorage.removeItem("swatchwatch.looks.cache.v1");
        localStorage.setItem("swatchwatch.looks.saved.v1", look);
      }, JSON.stringify([savedLook(1)]));
      const before = api.saves.length;
      await page.reload();
      await expect.poll(() => api.saves.length).toBe(before + 1);
      await rename("Old look 1", "Gala");
      await expect(item.getByRole("heading", { name: "Gala" })).toBeVisible();
      release();
      await expect(item).not.toContainText("Only on this device");
      await expect(item.getByRole("heading", { name: "Gala" })).toBeVisible();
      expect(api.saved.map((l) => l.name)).toEqual(["Gala"]);
    });

    test("a name given while an upload is under way survives its failure", async ({ page }) => {
      const api = await mockApi(page);
      await page.addInitScript((look) => {
        if (!localStorage.getItem("swatchwatch.looks.saved.v1")) localStorage.setItem("swatchwatch.looks.saved.v1", look);
      }, JSON.stringify([savedLook(1)]));
      api.saving = "fail";
      await page.goto("/polishes/looks/?view=saved");
      await expect.poll(() => api.saves.length).toBe(1);
      const item = page.getByRole("region", { name: "Saved looks" }).locator("ul > li");
      await expect(item).toContainText("Only on this device");
      let release = () => {};
      api.saveGate = new Promise((resolve) => (release = resolve));
      await item.getByRole("button", { name: "Save to account" }).click();
      await expect.poll(() => api.saves.length).toBe(2);
      await item.getByRole("button", { name: "Rename Old look 1" }).click();
      await item.getByRole("textbox").fill("Court date");
      await page.keyboard.press("Enter");
      await expect(item.getByRole("heading", { name: "Court date" })).toBeVisible();
      release();
      await expect(page.getByText("on this device", { exact: false }).last()).toBeVisible();
      await expect(item.getByRole("heading", { name: "Court date" })).toBeVisible();
      await page.reload();
      await expect(item.getByRole("heading", { name: "Court date" })).toBeVisible();
      await expect(item).toContainText("Only on this device");
    });

    test("an older name that was waiting never replaces a newer one", async ({ page }) => {
      const api = await mockApi(page);
      const look = savedLook(1);
      const seed = [JSON.stringify([look]), JSON.stringify([{ ...look, name: "First try", renamed: true, nameOnly: true }])];
      await page.addInitScript(([server, waiting]) => {
        localStorage.setItem("swatchwatch.looks.cache.v1", server);
        localStorage.setItem("swatchwatch.looks.saved.v1", waiting);
      }, seed);
      const item = page.getByRole("region", { name: "Saved looks" }).locator("ul > li");
      const rename = async () => {
        await item.getByRole("button", { name: "Rename First try" }).click();
        await item.getByRole("textbox").fill("Court date");
        await page.keyboard.press("Enter");
      };
      let release = () => {};

      // Renamed again before the list has loaded: only the new name goes.
      api.saved = [look];
      api.listGate = new Promise((resolve) => (release = resolve));
      await page.goto("/polishes/looks/?view=saved");
      await rename();
      await expect(item.getByRole("heading", { name: "Court date" })).toBeVisible();
      release();
      await expect(item).not.toContainText("New name not in your account yet");
      await expect(item.getByRole("heading", { name: "Court date" })).toBeVisible();
      expect(api.renames).toEqual(["Court date"]);

      // Renamed again while the older name is being sent: it goes after it.
      api.saved = [look];
      api.renames = [];
      api.renameGate = new Promise((resolve) => (release = resolve));
      await page.reload();
      await expect.poll(() => api.renames).toEqual(["First try"]);
      await rename();
      release();
      await expect(item.getByRole("heading", { name: "Court date" })).toBeVisible();
      await expect(item).not.toContainText("New name not in your account yet");
      expect(api.renames).toEqual(["First try", "Court date"]);
      expect(api.saved.map((l) => l.name)).toEqual(["Court date"]);
    });

    test("a waiting name the account refuses is dropped and said once, not sent on every visit", async ({ page }) => {
      const api = await mockApi(page);
      const look = savedLook(1);
      api.saved = [look];
      api.renaming = "refuse";
      await page.addInitScript((waiting) => {
        if (sessionStorage.getItem("seeded")) return;
        sessionStorage.setItem("seeded", "1");
        localStorage.setItem("swatchwatch.looks.saved.v1", waiting);
      }, JSON.stringify([{ ...look, name: "Court date", renamed: true, nameOnly: true }]));
      await page.goto("/polishes/looks/?view=saved");
      const item = page.getByRole("region", { name: "Saved looks" }).locator("ul > li");
      await expect(page.getByText("Couldn't rename Old look 1 to Court date")).toBeVisible();
      await expect(page.getByText("name is not a name")).toBeVisible();
      await expect(item.getByRole("heading", { name: "Old look 1" })).toBeVisible();
      await expect(item).not.toContainText("New name not in your account yet");
      const visited = page.waitForResponse((response) => /\/api\/looks$/.test(response.url()));
      await page.reload();
      await visited;
      await expect(item.getByRole("heading", { name: "Old look 1" })).toBeVisible();
      await expect(page.getByText("Couldn't rename Old look 1 to Court date")).toHaveCount(0);
      expect(api.renames).toEqual(["Court date"]);
    });

    test("a new name the account did not take after an upload stays, says so, and is sent again", async ({ page }) => {
      const api = await mockApi(page);
      await page.addInitScript((look) => {
        if (sessionStorage.getItem("seeded")) return;
        sessionStorage.setItem("seeded", "1");
        localStorage.setItem("swatchwatch.looks.saved.v1", look);
      }, JSON.stringify([savedLook(1)]));
      api.renaming = "fail";
      let release = () => {};
      api.saveGate = new Promise((resolve) => (release = resolve));
      await page.goto("/polishes/looks/?view=saved");
      await expect.poll(() => api.saves.length).toBe(1);
      const item = page.getByRole("region", { name: "Saved looks" }).locator("ul > li");
      await item.getByRole("button", { name: "Rename Old look 1" }).click();
      await item.getByRole("textbox").fill("Court date");
      await page.keyboard.press("Enter");
      release();
      await expect(item).toContainText("New name not in your account yet");
      await expect(item).not.toContainText("Only on this device");
      await expect(item.getByRole("heading", { name: "Court date" })).toBeVisible();
      expect(api.saved.map((l) => l.name)).toEqual(["Old look 1"]);
      if (phone) expect(await smallTargets(page)).toEqual([]);

      // Still there after a reload, and sent again without uploading the look twice.
      await page.reload();
      await expect(item).toContainText("New name not in your account yet");
      await expect(item.getByRole("heading", { name: "Court date" })).toBeVisible();
      api.renaming = "ok";
      await item.getByRole("button", { name: "Try again" }).click();
      await expect(item).not.toContainText("New name not in your account yet");
      await expect(item.getByRole("heading", { name: "Court date" })).toBeVisible();
      expect(api.saved.map((l) => l.name)).toEqual(["Court date"]);
      expect(api.saves).toHaveLength(1);
    });

    test("nothing is sent once another account is signed in on this device", async ({ page }) => {
      const api = await mockApi(page);
      const PENDING = "swatchwatch.looks.saved.v1:ada";
      await page.addInitScript(
        ([key, look]) => {
          if (localStorage.getItem("swatchwatch:device-account")) return;
          localStorage.setItem("swatchwatch:device-account", "ada");
          localStorage.setItem(key, look);
        },
        [PENDING, JSON.stringify([savedLook(1)])]
      );
      const item = page.getByRole("region", { name: "Saved looks" }).locator("ul > li");
      const switchAccount = () => page.evaluate(() => localStorage.setItem("swatchwatch:device-account", "bea"));
      const waiting = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "[]") as { name: string }[], PENDING);

      // Ada's look is on this device only when Bea signs in: it is not saved to Bea's account.
      api.saving = "fail";
      await page.goto("/polishes/looks/?view=saved");
      // The page's own upload has been tried, and failed.
      await expect.poll(() => api.saves.length).toBe(1);
      await expect(item).toContainText("Only on this device");
      api.saving = "ok";
      const before = api.saves.length;
      await switchAccount();
      await item.getByRole("button", { name: "Save to account" }).click();
      await expect(page.getByText("Couldn't save this look")).toBeVisible();
      expect(api.saves).toHaveLength(before);

      // Bea signs in while Ada's look goes up, renamed meanwhile: the name waits for Ada.
      await page.evaluate(() => localStorage.setItem("swatchwatch:device-account", "ada"));
      api.saving = "fail";
      await page.reload();
      await expect.poll(() => api.saves.length).toBe(before + 1);
      await expect(item).toContainText("Only on this device");
      api.saving = "ok";
      let release = () => {};
      api.saveGate = new Promise((resolve) => (release = resolve));
      const sent = api.saves.length;
      await item.getByRole("button", { name: "Save to account" }).click();
      await expect.poll(() => api.saves.length).toBe(sent + 1);
      await item.getByRole("button", { name: "Rename Old look 1" }).click();
      await item.getByRole("textbox").fill("Ada's secret");
      await page.keyboard.press("Enter");
      await expect(item.getByRole("heading", { name: "Ada's secret" })).toBeVisible();
      await switchAccount();
      release();
      await expect(item).toContainText("New name not in your account yet");
      expect(api.renames).toEqual([]);
      expect((await waiting()).map((l) => l.name)).toEqual(["Ada's secret"]);

      // Back as Ada, it goes up.
      await page.evaluate(() => localStorage.setItem("swatchwatch:device-account", "ada"));
      await page.reload();
      await expect.poll(() => api.saved.map((l) => l.name)).toEqual(["Ada's secret"]);
      await expect.poll(async () => (await waiting()).length).toBe(0);
    });

    test("looks with one polish, from its page and back", async ({ page }) => {
      const api = await mockApi(page);
      await page.route(/\/api\/polishes\/\d+\/dupes/, (route) =>
        route.fulfill({ json: { target: {}, dupes: [], dupeCount: 0, highCount: 0, candidateCount: 0 } })
      );
      await page.route("**/api/manicures?*", (route) => route.fulfill({ json: { manicures: [], total: 0, page: 1, pageSize: 5 } }));
      await page.goto("/polishes/detail/?id=2");
      await page.getByRole("link", { name: "Looks with this polish" }).click();
      await expect(page).toHaveURL(/\/polishes\/looks\/?\?with=2$/);
      const notice = page.getByText("Looks with Wine Bar by Essie.");
      await expect(notice).toBeVisible();
      const articles = page.getByRole("article");
      await expect(articles.first()).toBeVisible();
      const all = async () => {
        for (const article of await articles.all()) await expect(article.getByRole("link", { name: /Wine Bar/ })).toHaveCount(1);
      };
      await all();
      expect(await pageWidth(page)).toBeLessThanOrEqual(0);
      if (phone) expect(await smallTargets(page)).toEqual([]);
      await page.getByRole("button", { name: "Shuffle" }).click();
      await expect(page).toHaveURL(/with=2&seed=/);
      await all();
      await page.getByRole("button", { name: "Show looks with any polish" }).click();
      await expect(notice).toHaveCount(0);
      await expect(articles).toHaveCount(3);

      // One to buy, and one that is not there or does not load.
      await page.goto("/polishes/looks/?with=10");
      await expect(page.getByText("Looks with Pink Pop by OPI.")).toBeVisible();
      await expect(articles.first().getByRole("listitem").filter({ hasText: "Pink Pop" }).first()).toContainText("To add");
      await page.goto("/polishes/looks/?with=10&owned=1");
      await expect(page.getByText("You don't own Pink Pop by OPI, and Owned only is on.")).toBeVisible();
      await page.goto("/polishes/looks/?with=404");
      await expect(page.getByText("The polish in your link isn't here, so these are looks with any polish.")).toBeVisible();
      await expect(articles).toHaveCount(3);
      api.shades = "fail";
      await page.goto("/polishes/looks/?with=10");
      const alert = page.getByRole("alert").filter({ hasText: "Couldn't load the polish these looks are for." });
      await expect(alert).toBeVisible();
      await expect(articles).toHaveCount(0);
      api.shades = "ok";
      await alert.getByRole("button", { name: "Try again" }).click();
      await expect(page.getByText("Looks with Pink Pop by OPI.")).toBeVisible();
      await expect(articles.first()).toBeVisible();
    });

    test("a full account asks which look to replace, and never suggests a shared one", async ({ page }) => {
      const api = await mockApi(page);
      api.saved = Array.from({ length: 30 }, (_, i) => savedLook(30 - i));
      api.sharedKeys.add(savedLook(1).id);
      await page.goto(URL_BERRY);
      await expect(step(page, "Accent nail")).toContainText("Pink Pop");
      const save = card(page).getByRole("button", { name: "Save" });
      await save.click();
      const dialog = page.getByRole("dialog", { name: "Make room for Berry Gradient?" });
      await expect(dialog.getByRole("radio", { name: /Old look 1 .*has a share link/ })).not.toBeChecked();
      await expect(dialog.getByRole("radio", { name: /Old look 2 / })).toBeChecked();
      expect(await pageWidth(page)).toBeLessThanOrEqual(0);
      if (phone) expect(await smallTargets(page, "[role=dialog]")).toEqual([]);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      expect(api.saved).toHaveLength(30);
      await expect(save).toHaveAttribute("aria-pressed", "false");

      await save.click();
      await dialog.getByRole("radio", { name: /Old look 1 / }).check();
      await dialog.getByRole("button", { name: "Replace and end its link" }).click();
      await expect(dialog).toBeHidden();
      await expect(card(page).getByRole("button", { name: "Saved" })).toBeVisible();
      expect(Object.fromEntries(api.saves.at(-1)!)).toEqual({ replace: savedLook(1).id, endShare: "1" });
      expect(api.saved.some((l) => l.name === "Old look 1")).toBe(false);
      expect(api.saved).toHaveLength(30);
    });

    test("a replace that fails promises nothing and can be sent again", async ({ page }) => {
      const api = await mockApi(page);
      api.saved = Array.from({ length: 30 }, (_, i) => savedLook(30 - i));
      await page.goto(URL_BERRY);
      await expect(step(page, "Accent nail")).toContainText("Pink Pop");
      await card(page).getByRole("button", { name: "Save" }).click();
      const dialog = page.getByRole("dialog", { name: "Make room for Berry Gradient?" });
      api.saving = "fail";
      await dialog.getByRole("button", { name: "Replace" }).click();
      await expect(page.getByText("Couldn't save this look")).toBeVisible();
      await expect(page.getByText(/sync to your account/)).toHaveCount(0);
      expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes("looks.saved")))).toEqual([]);
      api.saving = "ok";
      await dialog.getByRole("button", { name: "Replace" }).click();
      await expect(dialog).toBeHidden();
      expect(api.saved.some((l) => l.name === "Old look 1")).toBe(false);
      expect(api.saved).toHaveLength(30);
    });

    test("a share link is not forgotten when the replacement was not needed", async ({ page }) => {
      const api = await mockApi(page);
      api.saved = Array.from({ length: 30 }, (_, i) => savedLook(30 - i));
      api.sharedKeys.add(savedLook(1).id);
      await page.goto(URL_BERRY);
      await expect(step(page, "Accent nail")).toContainText("Pink Pop");
      await card(page).getByRole("button", { name: "Save" }).click();
      const dialog = page.getByRole("dialog", { name: "Make room for Berry Gradient?" });
      await dialog.getByRole("radio", { name: /Old look 1 / }).check();
      // Another tab makes room meanwhile, so the API removes nothing.
      api.saved = api.saved.filter((l) => l.name !== "Old look 7");
      await dialog.getByRole("button", { name: "Replace and end its link" }).click();
      await expect(dialog).toBeHidden();
      await tab(page, /^Saved \(30\)$/).click();
      const kept = page.getByRole("region", { name: "Saved looks" }).getByRole("listitem").filter({ has: page.getByRole("button", { name: "Open Old look 1", exact: true }) });
      await expect(kept).toContainText("Has a share link");
    });

    test("a collection that does not load says so, also with Owned only, and tries again", async ({ page }) => {
      const api = await mockApi(page);
      api.owned = "fail";
      await page.goto(`${URL_BERRY}&owned=1`);
      const alert = page.getByRole("alert").filter({ hasText: "Couldn't load your collection" });
      await expect(alert).toBeVisible();
      await expect(page.getByRole("main")).not.toContainText("relation user_look");
      await expect(page.getByRole("article")).toHaveCount(0);
      api.owned = "ok";
      await alert.getByRole("button", { name: "Try again" }).click();
      await expect(alert).toBeHidden();
      expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("DIV");
      await expect(page.getByRole("main")).toContainText(/can be made/);
    });

    test("a catalog that does not load is not taken for an empty one", async ({ page }) => {
      const api = await mockApi(page);
      api.catalog = "fail";
      await page.goto(URL_BERRY);
      await expect(page.getByText("Couldn't load polishes to add, so some steps show only a color.")).toBeVisible();
      await expect(step(page, "Accent nail").getByRole("link", { name: "Find a light pink shade" })).toBeVisible();
      await expect(card(page).getByRole("button", { name: "Save" })).toHaveAccessibleDescription(
        "If you save it now, the saved look will have 1 step without a polish."
      );
      await card(page).getByRole("button", { name: "Details" }).click();
      const dialog = page.getByRole("dialog", { name: "Berry Gradient" });
      await expect(dialog).toContainText("Couldn't load polishes to buy.");
      await expect(dialog).not.toContainText("Nothing else comes this close");
      api.catalog = "ok";
      await dialog.getByRole("button", { name: "Try again" }).click();
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(step(page, "Accent nail")).toContainText("Pink Pop");
    });

    test("saved looks that do not load are not called none", async ({ page }) => {
      const api = await mockApi(page);
      api.looks = "fail";
      await page.goto("/polishes/looks/?view=saved");
      await expect(page.getByText("Couldn't load your saved looks")).toBeVisible();
      await expect(page.getByText("No saved looks yet")).toHaveCount(0);
      api.looks = "ok";
      api.saved = [savedLook(1)];
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(page.getByRole("button", { name: "Open Old look 1" })).toBeVisible();

      // Opened while the polishes cannot be looked up: what was saved shows, nothing is claimed.
      api.shades = "fail";
      await page.getByRole("button", { name: "Open Old look 1" }).click();
      const dialog = page.getByRole("dialog", { name: "Old look 1" });
      await expect(dialog).toContainText("Couldn't check what you still need for this look.");
      await expect(dialog).toContainText("Sold It");
      await expect(dialog).not.toContainText("no longer in the catalog");
      api.shades = "ok";
      await dialog.getByRole("button", { name: "Try again" }).click();
      await expect(dialog).toContainText("no longer in the catalog");
      // Raspberry was to buy when the look was saved, and is owned now.
      await expect(dialog.getByRole("listitem").filter({ hasText: "Raspberry" }).first()).toContainText("Owned");
    });

    test("Wear this logs a mani with the owned polishes, and is gone while the mani log is off", async ({ page }) => {
      const api = await mockApi(page);
      let logged: { polishes: { shadeId: string; role: string }[]; look?: { key: string; name: string } } | null = null;
      await page.route("**/api/manicures", (route) => {
        logged = route.request().postDataJSON();
        return route.fulfill({ status: 201, json: { id: "1", wornOn: DATE.slice(0, 10), notes: null, polishes: [], createdAt: DATE, updatedAt: DATE, wearStats: [] } });
      });
      api.saved = [savedLook(1)];
      await page.goto(URL_BERRY);
      await expect(step(page, "Accent nail")).toContainText("Pink Pop");
      await card(page).getByRole("button", { name: "Wear this" }).click();
      const form = page.getByRole("dialog", { name: "Log a mani" });
      await expect(form).toContainText("Look: Berry Gradient");
      // With none of its polishes the mani would not be that look, and says so by not naming it.
      await form.getByRole("button", { name: "Remove Essie Berry Nights" }).click();
      await expect(form).toContainText("Look: Berry Gradient");
      await form.getByRole("button", { name: "Remove Essie Raspberry" }).click();
      await expect(form).not.toContainText("Look:");
      await form.getByRole("button", { name: "Cancel" }).click();
      await page.getByRole("button", { name: "Discard" }).click();
      await card(page).getByRole("button", { name: "Wear this" }).click();
      await form.getByRole("button", { name: /^(Save|Log)/ }).click();
      await expect(form).toBeHidden();
      expect(logged!.polishes).toEqual([
        { shadeId: "1", role: "color" },
        { shadeId: "3", role: "accent" },
      ]);
      expect(logged!.look).toEqual({ key: "berry-gradient:1,3,10", name: "Berry Gradient" });

      api.maniLog = false;
      await page.reload();
      await expect(card(page).getByRole("button", { name: "What to add (1)" })).toBeVisible();
      await expect(page.getByRole("button", { name: /Wear/ })).toHaveCount(0);
      await expect(card(page).locator("[data-slot=button][data-variant=default]")).toHaveCount(1);
      await tab(page, /^Saved/).click();
      await expect(page.getByRole("button", { name: "Open Old look 1" })).toBeVisible();
      await expect(page.getByRole("button", { name: /Wear/ })).toHaveCount(0);
    });

    test("a color guessed from the name is used last, and says so", async ({ page }) => {
      const api = await mockApi(page);
      const guess = polish(4, "Mirage", "", { vendorHex: undefined, nameHex: "#8B1E3F" });
      api.collection = [WINE, guess];
      // Measured polishes for both accents, so the guess is not needed there.
      api.catalogRows = [PINK, polish(11, "Neon Rose", "#D8186A", { status: null, quantity: null })];
      await page.goto(URL_BERRY);
      await expect(step(page, "Base").getByRole("link", { name: /Wine Bar/ })).toBeVisible();
      await step(page, "Base").getByRole("button", { name: "Swap Base" }).click();
      const option = step(page, "Base").getByRole("button", { name: /Mirage/ });
      await expect(option).toContainText("Estimated color");
      await option.click();
      await expect(step(page, "Base").getByRole("link", { name: /Mirage/ })).toContainText("Estimated color");

      // Every step has a polish; the catalog could only have offered a closer one than the guess.
      const accents = [RASPBERRY, polish(12, "Mine Pink", "#F06292"), polish(13, "Brown", "#B07A4F"), polish(14, "Gold", "#E8C27A"), polish(15, "Copper", "#7A3E2B")];
      api.collection = [guess, ...accents, polish(16, "Navy", "#1B1F4B"), polish(17, "Violet", "#5B2A86"), polish(18, "Magenta", "#A8307A")];
      api.catalog = "fail";
      await page.goto(URL_BERRY);
      await expect(page.getByText("Couldn't check the catalog for a closer match to the polishes marked Estimated color.")).toBeVisible();
      await expect(page.getByText(/show only a color/)).toHaveCount(0);
    });
  });
}
