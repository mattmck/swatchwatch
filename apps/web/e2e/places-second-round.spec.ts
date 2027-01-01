/**
 * Storage places, second round (#1134), on the real API with the features answered here: Pick for me from what the list
 * shows, the ways to the Places page, selecting a whole list, many places, and a place that is gone. The user and the
 * polishes are made for the run, as in `storage-places.spec.ts`.
 */
import { createRequire } from "node:module";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { allUserFeatures, type Polish, type StoragePlace, type StoragePlacesResponse, type UserFeatures } from "swatchwatch-shared";

const { pgConfig, createTestShade, deleteTestShades } = createRequire(__filename)(
  "../../../packages/functions/tests/helpers/catalog-barcode.cjs",
) as {
  pgConfig: () => object;
  createTestShade: (client: unknown, shade: { brand: string; name: string }) => Promise<number>;
  deleteTestShades: (client: unknown, ids: number[]) => Promise<void>;
};
const { Client } = createRequire(__filename)("pg") as { Client: new (config: object) => {
    connect(): Promise<void>;
    end(): Promise<void>;
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, string>[] }>;
  };
};

const API = process.env.E2E_API_BASE ?? "http://localhost:7071/api";
const BRAND = "__TEST__E2E PLACES 2__";
/** The search is a loose one, so the polish that is looked for is called like no other. */
const ODD = "Zebrawood";
const NAMES = [...Array.from({ length: 13 }, (_, i) => `Filler ${"ABCDEFGHIJKLM"[i]}`), ODD];

const ANY_NAME = new RegExp(`^(Filler|${ODD})`);

let db: InstanceType<typeof Client>;
let userId: string;
let ids: string[] = [];
const as = () => ({ Authorization: `Bearer dev:${userId}` });

async function api<T>(request: APIRequestContext, path: string, method = "GET", data?: object): Promise<T> {
  const response = await request.fetch(`${API}${path}`, { method, headers: as(), data });
  expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}
const placesOf = async (request: APIRequestContext) => (await api<StoragePlacesResponse>(request, "/storage-places")).places;
const make = async (request: APIRequestContext, ...names: string[]) => {
  for (const name of names) await api(request, "/storage-places", "POST", { name });
  return placesOf(request);
};
const put = (request: APIRequestContext, shadeIds: string[], place: StoragePlace) =>
  api(request, "/storage-places/assign", "PUT", { shadeIds, storagePlaceId: place.id });
const setFeatures = (page: Page, over: Partial<UserFeatures> = {}) =>
  page.route("**/api/config/flags", (route) => route.fulfill({ json: { features: { ...allUserFeatures(true), ...over } } }));

test.beforeAll(async () => {
  db = new Client(pgConfig());
  await db.connect();
  const handle = `e2e-places-2-${Date.now()}`;
  const created = await db.query(
    `INSERT INTO app_user (external_id, handle, role, display_name) VALUES ($1, $1, 'user', 'Places Tester') RETURNING user_id::text AS id`,
    [handle],
  );
  userId = created.rows[0].id;
  await db.query(`INSERT INTO user_external_identities (user_id, external_id) VALUES ($1, $2)`, [userId, handle]);
  ids = [];
  for (const name of NAMES) ids.push(String(await createTestShade(db, { brand: BRAND, name })));
});
test.afterAll(async () => {
  if (userId) await db.query(`DELETE FROM app_user WHERE user_id = $1`, [userId]);
  await deleteTestShades(db, ids.map(Number));
  await db.end();
});
test.beforeEach(async ({ request, page, context }) => {
  // The page signs in as the dev user; its requests are sent as the user of this run instead.
  await context.setExtraHTTPHeaders(as());
  for (const id of ids) await api(request, `/polishes/${id}`, "PUT", { status: "owned", quantity: 1 });
  await setFeatures(page);
});
test.afterEach(async ({ request }) => {
  for (const { id } of await placesOf(request)) await api(request, `/storage-places/${id}`, "DELETE");
});

const toast = (page: Page) => page.locator("[data-sonner-toast]");
const bar = (page: Page) => page.getByRole("region", { name: "Selected polishes" });
const isPhone = (page: Page) => page.viewportSize()!.width < 1024;
const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

/** Holds the ids of a list; the function answers those asked for so far, and waits until the page has heard. */
async function holdIds(page: Page) {
  let waiting: (() => void)[] = [];
  await page.route("**/api/polishes/ids?*", async (route) => {
    await new Promise<void>((resolve) => waiting.push(resolve));
    // One that was called off has nobody to answer.
    await route.continue().catch(() => undefined);
  });
  return async () => {
    await expect.poll(() => waiting.length).toBeGreaterThan(0);
    const now = waiting;
    waiting = [];
    for (const answer of now) answer();
    await page.waitForTimeout(500);
  };
}

async function openPick(page: Page) {
  if (isPhone(page)) await page.getByRole("button", { name: /^More: / }).click();
  await page.getByRole(isPhone(page) ? "menuitem" : "button", { name: "Pick for me" }).click();
  return page.getByRole("dialog", { name: "Pick for me" });
}

for (const { name: size, ...use } of [
  { name: "phone", viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true },
  { name: "desktop", viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false },
]) {
  test.describe(size, () => {
    test.use(use);

    test("Pick for me draws only from the place on screen, and says so", async ({ page, request }, info) => {
      const [bin] = await make(request, "Bin 1", "Bin 2");
      await put(request, ids.slice(0, 3), bin);
      await page.goto(`/polishes/?status=owned&place=${bin.id}`);
      await expect(page.getByRole("heading", { level: 1, name: "Bin 1" })).toBeVisible();
      const dialog = await openPick(page);
      await expect(dialog).toContainText("From Bin 1. ");
      const picked = dialog.getByRole("link", { name: ANY_NAME });
      const seen = new Set<string>();
      for (let i = 0; i < 9; i += 1) {
        await expect(picked).toBeVisible();
        seen.add((await picked.innerText()).trim());
        await dialog.getByRole("button", { name: "Pick again" }).click();
      }
      expect([...seen].sort()).toEqual(NAMES.slice(0, 3));
      await noOverflow(page);
      await page.screenshot({ path: info.outputPath("pick-bin.png") });
      await page.goBack();
      await expect(dialog).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`place=${bin.id}`));
    });

    test("Pick for me on a search, on the whole collection, and on a list with nothing to pick", async ({ page, request }, info) => {
      const [bin] = await make(request, "Bin 1");
      await api(request, `/polishes/${ids[5]}`, "PUT", { status: "destash", storagePlaceId: bin.id });
      await page.goto(`/polishes/?status=owned&q=${ODD}`);
      let dialog = await openPick(page);
      await expect(dialog).toContainText("From your search. ");
      await expect(dialog.getByRole("link", { name: ODD })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);

      await page.goto("/polishes/?status=owned");
      dialog = await openPick(page);
      await expect(dialog).toContainText("From your whole collection. ");
      await expect(dialog.getByRole("link", { name: ANY_NAME })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);

      await page.goto(`/polishes/?status=owned,destash&place=${bin.id}`);
      dialog = await openPick(page);
      await expect(dialog).toContainText("This list has no nail color you own.");
      await page.screenshot({ path: info.outputPath("pick-nothing.png") });
      await dialog.getByRole("button", { name: "Pick from your whole collection" }).click();
      await expect(dialog).toContainText("From your whole collection. ");
      await expect(dialog.getByRole("link", { name: ANY_NAME })).toBeVisible();
      await expect(dialog.getByRole("group", { name: "Your pick" })).toBeFocused();
      // The same on a list where nothing is owned.
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      for (const [address, from] of [
        ["/polishes/?status=wishlist", "From your wishlist. "],
        ["/polishes/?status=destash", "From your Destash list. "],
        [`/polishes/?status=wishlist&q=${ODD}`, "From your search. "],
      ]) {
        await page.goto(address);
        dialog = await openPick(page);
        await expect(dialog).toContainText(from);
        await expect(dialog).toContainText("This list has no nail color you own.");
        await expect(dialog.getByRole("button", { name: "Pick from your whole collection" })).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
      }

      await page.goto(`/polishes/?status=owned,destash&place=${bin.id}`);
      dialog = await openPick(page);
      await dialog.getByRole("button", { name: "Pick from your whole collection" }).click();
      await expect(dialog).toContainText("From your whole collection. ");
      // The next time it is about the list again.
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      dialog = await openPick(page);
      await expect(dialog).toContainText("From Bin 1. ");
    });

    test("Pick for me takes the pages of a list that is longer than one answer", async ({ page }) => {
      // The one polish it finds is not among the ids that were sent.
      await page.route("**/api/polishes/ids?*", (route) => route.fulfill({ json: { ids: [], total: 1 } }));
      await page.goto(`/polishes/?status=owned&q=${ODD}`);
      const dialog = await openPick(page);
      await expect(dialog.getByRole("link", { name: ODD })).toBeVisible();
    });

    test("Pick for me whose list cannot be read says so, and tries again", async ({ page }) => {
      let broken = true;
      await page.route("**/api/polishes/ids?*", (route) => (broken ? route.fulfill({ status: 500, json: { error: "x" } }) : route.fallback()));
      await page.goto(`/polishes/?status=owned&q=${ODD}`);
      const dialog = await openPick(page);
      await expect(dialog.getByRole("alert")).toBeVisible();
      await expect(dialog.getByRole("link", { name: ANY_NAME })).toHaveCount(0);
      broken = false;
      await dialog.getByRole("button", { name: "Try again" }).click();
      await expect(dialog.getByRole("link", { name: ODD })).toBeVisible();
    });

    test("the Places page is one tap from the menus while the feature is on, and nowhere while it is off", async ({ page }) => {
      const nav = page.getByRole("navigation", { name: "Main" }).filter({ visible: true });
      for (const on of [true, false]) {
        await setFeatures(page, { storagePlaces: on });
        await page.goto("/polishes/?status=owned");
        await expect(page.getByText(NAMES[0]).first()).toBeVisible();
        if (!isPhone(page)) {
          await expect(nav.getByRole("link", { name: "Looks" })).toBeVisible();
          await expect(nav.getByRole("link", { name: "Places" })).toHaveCount(on ? 1 : 0);
          if (on) {
            await nav.getByRole("link", { name: "Places" }).click();
            await expect(page.getByRole("heading", { level: 1, name: "Places" })).toBeVisible();
            await expect(nav.getByRole("link", { name: "Places" })).toHaveAttribute("aria-current", "page");
          }
          continue;
        }
        const menu = page.getByRole("button", { name: /^More: / });
        await expect(menu).toHaveAccessibleName(`More: import, export, pick for me${on ? ", places" : ""}`);
        await menu.click();
        await expect(page.getByRole("menuitem", { name: "Pick for me" })).toBeVisible();
        await expect(page.getByRole("menuitem", { name: "Places" })).toHaveCount(on ? 1 : 0);
        if (on) {
          await page.getByRole("menuitem", { name: "Places" }).click();
          await expect(page.getByRole("heading", { level: 1, name: "Places" })).toBeVisible();
          await page.goBack();
          await expect(page.getByRole("heading", { level: 1, name: "My Collection" })).toBeVisible();
        } else {
          await page.keyboard.press("Escape");
        }
        await nav.getByRole("button", { name: /^More/ }).click();
        const sheet = page.getByRole("dialog", { name: "More" });
        await expect(sheet.getByRole("link", { name: "Color Search" })).toBeVisible();
        await expect(sheet.getByRole("link", { name: "Places" })).toHaveCount(on ? 1 : 0);
      }
    });

    test("after the page, the whole list: all of it is ticked and moved", async ({ page, request }, info) => {
      const [bin] = await make(request, "Bin 1");
      await page.goto("/polishes/?status=owned&pageSize=10");
      await page.getByRole("button", { name: "Select", exact: true }).click();
      const all = page.getByTestId("whole-list");
      await expect(all.getByRole("button")).toHaveCount(0);
      await page.getByRole("checkbox", { name: "Select all on this page" }).click();
      await expect(all.getByRole("status")).toHaveText("All 10 on this page are ticked.");
      await expect(bar(page).getByRole("status")).toHaveText("10 selected");
      await page.screenshot({ path: info.outputPath("select-all-offer.png") });
      await noOverflow(page);
      await all.getByRole("button", { name: "Select all 14" }).click();
      await expect(bar(page).getByRole("status")).toHaveText("14 selected");
      await expect(all.getByRole("status")).toHaveText("All 14 are ticked.");
      await expect(all).toBeFocused();
      await page.screenshot({ path: info.outputPath("select-all.png") });

      await page.getByRole("button", { name: "Next page" }).click();
      for (const name of NAMES.slice(10)) await expect(page.getByRole("checkbox", { name: `Select ${BRAND} ${name}` })).toBeChecked();
      await bar(page).getByRole("button", { name: "Move to…" }).click();
      await page.getByRole("dialog", { name: "Move 14 polishes" }).getByRole("button", { name: /^Bin 1/ }).click();
      await expect(toast(page).filter({ hasText: "14 polishes moved to Bin 1" })).toBeVisible();
      expect((await placesOf(request)).find((place) => place.id === bin.id)!.count).toBe(14);
      await expect(all.getByRole("status")).toHaveText("");
    });

    test("only what the list shows is ticked: a search, and no offer when the page has it all", async ({ page }) => {
      await page.goto("/polishes/?status=owned&pageSize=10&dir=desc");
      await page.getByRole("button", { name: "Select", exact: true }).click();
      const all = page.getByTestId("whole-list");
      const box = page.getByRole("checkbox", { name: "Select all on this page" });
      await box.click();
      await expect(all.getByRole("button", { name: "Select all 14" })).toBeVisible();
      // A search that fits one: nothing more to offer.
      await page.getByRole("textbox", { name: "Search polishes" }).fill(ODD);
      await expect(page.getByText("1 polish", { exact: true }).first()).toBeVisible();
      await expect(box).toBeChecked();
      await expect(all.getByRole("button")).toHaveCount(0);
    });

    test("whatever is done while all of them are being asked for calls it off", async ({ page, request }) => {
      const [bin1, bin2] = await make(request, "Bin 1", "Bin 2");
      const count = async (place: StoragePlace) => (await placesOf(request)).find(({ id }) => id === place.id)!.count;
      const answer = await holdIds(page);
      await page.goto("/polishes/?status=owned&pageSize=10");
      const select = page.getByRole("button", { name: "Select", exact: true });
      const pageBox = page.getByRole("checkbox", { name: "Select all on this page" });
      const all = page.getByTestId("whole-list");
      const askForAll = async () => {
        await all.getByRole("button", { name: "Select all 14" }).click();
        await expect(all.getByRole("button", { name: "Selecting…" })).toBeVisible();
      };
      await select.click();

      // "Move to…" opened meanwhile moves what its title says, although the answer is there before the choice.
      await pageBox.click();
      await askForAll();
      await bar(page).getByRole("button", { name: "Move to…" }).click();
      const dialog = page.getByRole("dialog", { name: "Move 10 polishes" });
      await expect(dialog).toBeVisible();
      await answer();
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: /^Bin 1/ }).click();
      await expect(toast(page).filter({ hasText: "10 polishes moved to Bin 1" })).toBeVisible();
      expect(await count(bin1)).toBe(10);
      await expect(bar(page)).toContainText("Tick the polishes");

      // One that comes after a finished move does not tick everything again.
      await pageBox.click();
      await askForAll();
      await bar(page).getByRole("button", { name: "Move to…" }).click();
      await dialog.getByRole("button", { name: /^Bin 2/ }).click();
      await expect(dialog).toHaveCount(0);
      await answer();
      await expect(bar(page)).toContainText("Tick the polishes");
      expect([await count(bin1), await count(bin2)]).toEqual([0, 10]);

      // Clear stays clear.
      await pageBox.click();
      await askForAll();
      await bar(page).getByRole("button", { name: "Clear" }).click();
      await answer();
      await expect(bar(page)).toContainText("Tick the polishes");

      // Select mode that ended and began again starts with nothing of it.
      await pageBox.click();
      await askForAll();
      await page.getByRole("button", { name: "Stop selecting" }).click();
      await expect(bar(page)).toHaveCount(0);
      await select.click();
      await page.getByRole("checkbox", { name: `Select ${BRAND} ${NAMES[0]}` }).click();
      await answer();
      await expect(bar(page).getByRole("status")).toHaveText("1 selected");

      // And asked for again, it comes.
      await pageBox.click();
      await askForAll();
      await answer();
      await expect(bar(page).getByRole("status")).toHaveText("14 selected");
    });

    test("a list that does not fit beside the ticks of another search says so, and is not ticked in part", async ({ page, request }, info) => {
      const [bin] = await make(request, "Bin 1");
      // The search has 238 more than there are here.
      const others = Array.from({ length: 238 }, (_, i) => String(900_000 + i));
      await page.route(/\/api\/polishes\?.*search=/, async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...(await response.json()), total: 239 } });
      });
      await page.route(/\/api\/polishes\/ids\?.*search=/, (route) => route.fulfill({ json: { ids: [ids[13], ...others], total: 239 } }));
      await page.goto(`/polishes/?status=owned&pageSize=10&q=${ODD}`);
      await page.getByRole("button", { name: "Select", exact: true }).click();
      const pageBox = page.getByRole("checkbox", { name: "Select all on this page" });
      const all = page.getByTestId("whole-list");
      await pageBox.click();
      await all.getByRole("button", { name: "Select all 239" }).click();
      const ticked = bar(page).getByRole("status");
      await expect(ticked).toHaveText("239 selected");

      await page.getByRole("textbox", { name: "Search polishes" }).fill("");
      await expect(page.getByText("14 polishes", { exact: true }).first()).toBeVisible();
      await pageBox.click();
      await expect(ticked).toHaveText("249 selected");
      await all.getByRole("button", { name: "Select all 14" }).click();
      await expect(all.getByRole("status")).toHaveText("Only 12 of these 14 fit beside the 238 ticked elsewhere. 250 is the most at once.");
      await expect(ticked).toHaveText("249 selected");
      await noOverflow(page);
      await page.screenshot({ path: info.outputPath("does-not-fit.png") });

      await all.getByRole("button", { name: "Select only these 14" }).click();
      await expect(ticked).toHaveText("14 selected");
      await expect(all.getByRole("status")).toHaveText("All 14 are ticked.");
      await bar(page).getByRole("button", { name: "Move to…" }).click();
      await page.getByRole("dialog", { name: "Move 14 polishes" }).getByRole("button", { name: /^Bin 1/ }).click();
      await expect(toast(page).filter({ hasText: "14 polishes moved to Bin 1" })).toBeVisible();
      expect((await placesOf(request)).find(({ id }) => id === bin.id)!.count).toBe(14);
    });

    test("a list longer than one go takes says so, and a failed read ticks nothing more", async ({ page }, info) => {
      const many = Array.from({ length: 250 }, (_, i) => String(900_000 + i));
      let broken = true;
      const asked: string[] = [];
      await page.route(/\/api\/polishes\?/, async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...(await response.json()), total: 1412 } });
      });
      await page.route("**/api/polishes/ids?*", (route) => {
        asked.push(new URL(route.request().url()).search);
        return broken ? route.fulfill({ status: 500, json: { error: "x" } }) : route.fulfill({ json: { ids: [...ids.slice(0, 10), ...many.slice(10)], total: 1412 } });
      });
      await page.goto("/polishes/?status=owned&pageSize=10&family=red");
      await page.goto("/polishes/?status=owned&pageSize=10");
      await page.getByRole("button", { name: "Select", exact: true }).click();
      await page.getByRole("checkbox", { name: "Select all on this page" }).click();
      const all = page.getByTestId("whole-list");
      await expect(all.getByRole("status")).toHaveText("This list has 1,412, and 250 is the most at once.");
      await all.getByRole("button", { name: "Select the first 250" }).click();
      await expect(toast(page).filter({ hasText: "They could not all be selected" })).toBeVisible();
      await expect(bar(page).getByRole("status")).toHaveText("10 selected");
      broken = false;
      await all.getByRole("button", { name: "Select the first 250" }).click();
      await expect(bar(page).getByRole("status")).toHaveText("250 selected, the most at once");
      await expect(all.getByRole("status")).toHaveText("The first 250 of 1,412 are ticked.");
      expect(asked.at(-1)).toContain("limit=250");
      expect(asked.at(-1)).toContain("status=owned");
      await noOverflow(page);
      await page.screenshot({ path: info.outputPath("select-first-250.png") });

      // The first ones also when a later page was ticked: that one is let go then.
      await bar(page).getByRole("button", { name: "Clear" }).click();
      await expect(all.getByRole("status")).toHaveText("");
      await page.getByRole("button", { name: "Next page" }).click();
      const later = page.getByRole("checkbox", { name: `Select ${BRAND} ${NAMES[11]}` });
      await expect(later).toBeVisible();
      await page.getByRole("checkbox", { name: "Select all on this page" }).click();
      await expect(later).toBeChecked();
      await all.getByRole("button", { name: "Select the first 250" }).click();
      await expect(all.getByRole("status")).toHaveText("The first 250 of 1,412 are ticked.");
      await expect(bar(page).getByRole("status")).toHaveText("250 selected, the most at once");
      await expect(later).not.toBeChecked();
    });

    test("many places: sorted by name with Undo, one to the top, each in one request", async ({ page, request }, info) => {
      const NAMED = ["Bin 10", "Travel bag", "Bin 2", "Bin 1"];
      await make(request, ...NAMED);
      const sent: string[][] = [];
      page.on("request", (r) => void (r.url().endsWith("/storage-places/order") && r.method() === "PUT" && sent.push(r.postDataJSON().ids)));
      await page.goto("/polishes/places/");
      const rows = page.getByTestId("place-row");
      const order = () => rows.evaluateAll((all) => all.map((row) => row.querySelector("a span")!.textContent));
      const saved = async () => (await placesOf(request)).map((place) => place.name);
      await expect.poll(order).toEqual(NAMED);
      const sort = page.getByRole("button", { name: "Sort by name" });
      await sort.click();
      const byName = ["Bin 1", "Bin 2", "Bin 10", "Travel bag"];
      await expect.poll(order).toEqual(byName);
      await expect.poll(saved).toEqual(byName);
      expect(sent).toHaveLength(1);
      await expect(sort).toHaveAttribute("aria-disabled", "true");
      await expect(sort).toBeFocused();
      await page.screenshot({ path: info.outputPath("places-sorted.png") });
      await noOverflow(page);
      await toast(page).filter({ hasText: "Sorted by name" }).getByRole("button", { name: "Undo" }).click();
      await expect.poll(saved).toEqual(NAMED);
      await expect.poll(order).toEqual(NAMED);
      // On its way out the toast gives the focus back to where it was, which would close a menu.
      await expect(toast(page)).toHaveCount(0);

      await page.getByRole("button", { name: "More for Bin 1", exact: true }).click();
      await page.getByRole("menuitem", { name: "Move to top" }).click();
      await expect.poll(order).toEqual(["Bin 1", "Bin 10", "Travel bag", "Bin 2"]);
      await expect.poll(saved).toEqual(["Bin 1", "Bin 10", "Travel bag", "Bin 2"]);
      expect(sent).toHaveLength(3);
      await expect(page.getByRole("status").filter({ hasText: "Bin 1 is now 1 of 4" })).toBeAttached();
      await expect(page.getByRole("button", { name: "More for Bin 1", exact: true })).toBeFocused();
      await expect(rows.first()).toBeInViewport();
      // It is there already.
      await page.getByRole("button", { name: "More for Bin 1", exact: true }).click();
      await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: "Move to top" })).toHaveCount(0);
      await page.keyboard.press("Escape");

      // A move after a sort is not undone with it.
      await sort.click();
      const sorted = toast(page).filter({ hasText: "Sorted by name" });
      await expect(sorted).toBeVisible();
      await page.getByRole("button", { name: "More for Travel bag" }).click();
      await page.getByRole("menuitem", { name: "Move to top" }).click();
      await expect(sorted).toHaveCount(0);
      await expect.poll(saved).toEqual(["Travel bag", "Bin 1", "Bin 2", "Bin 10"]);

      // The Undo of a sort goes with the page.
      await sort.click();
      await expect(toast(page).filter({ hasText: "Sorted by name" })).toBeVisible();
      await page.getByRole("link", { name: "My Collection" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "My Collection" })).toBeVisible();
      await expect(toast(page)).toHaveCount(0);
    });

    test("choosing among many places: a search, a new one from it, and the last one used first", async ({ page, request }, info) => {
      await make(request, ...Array.from({ length: 8 }, (_, i) => `Bin ${i + 1}`));
      await page.goto(`/polishes/detail/?id=${ids[0]}`);
      const line = page.getByTestId("place-line");
      const dialog = page.getByRole("dialog", { name: "Where does it live?" });
      const rows = dialog.getByRole("list", { name: "Your places" }).getByRole("button");
      const search = dialog.getByRole("searchbox", { name: "Search your places" });
      await line.getByRole("button").click();
      await expect(rows).toHaveCount(9);
      await expect(search).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);

      await make(request, "Étagère");
      await line.getByRole("button").click();
      await expect(search).toBeVisible();
      await search.fill("bin 7");
      await expect(rows).toHaveCount(1);
      await search.fill("ETAG");
      await expect(rows).toHaveText([/^Étagère/]);
      await page.screenshot({ path: info.outputPath("picker-search.png") });
      await noOverflow(page);
      // Enter takes the one that is left, and nothing while there are more (#1152).
      await search.fill("bin");
      await search.press("Enter");
      await expect(rows).toHaveCount(8);
      await expect(line).toContainText("no place yet");
      await search.fill("ETAG");
      await search.press("Enter");
      await expect(dialog).toHaveCount(0);
      await expect(line).toContainText("Lives in: Étagère");

      // First from now on, also after a reload; the others in their own order.
      await page.reload();
      await line.getByRole("button").click();
      await expect(rows.first()).toHaveText(/^Étagère\s*Used last/);
      await expect(rows.nth(1)).toHaveText(/^Bin 1/);
      await page.screenshot({ path: info.outputPath("picker-last.png") });

      await search.fill("Top drawer");
      await expect(dialog.getByRole("status")).toHaveText("None of your places is called “Top drawer”.");
      await dialog.getByRole("button", { name: "New place" }).click();
      await expect(dialog.getByLabel("Name")).toHaveValue("Top drawer");
      await dialog.getByRole("button", { name: "Add and use it" }).click();
      await expect(line).toContainText("Lives in: Top drawer");
    });

    test("a place that is gone says so, instead of showing everything", async ({ page, request }, info) => {
      const [bin] = await make(request, "Bin 1", "Bin 2");
      await put(request, ids.slice(0, 2), bin);
      await api(request, `/storage-places/${bin.id}`, "DELETE");
      for (const address of [`/polishes/?place=${bin.id}`, `/polishes/?status=owned&place=${bin.id}&q=Filler`]) {
        await page.goto(address);
        await expect(page.getByText("This place is not there any more")).toBeVisible();
        await expect(page.getByRole("heading", { level: 1, name: "Place not found" })).toBeVisible();
        await expect(page.getByText(NAMES[0])).toHaveCount(0);
        await noOverflow(page);
      }
      await page.screenshot({ path: info.outputPath("place-gone.png") });
      await expect(page.getByRole("link", { name: "See your places" })).toHaveAttribute("href", /\/polishes\/places/);
      await page.getByRole("button", { name: "Show my collection" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "My Collection" })).toBeVisible();
      await expect(page.getByText("14 polishes", { exact: true }).first()).toBeVisible();
      await expect(page).not.toHaveURL(/place=/);
    });

    test("a new place is not called gone when the places could not be read again", async ({ page, request }) => {
      await make(request, "Bin 1");
      await page.goto("/polishes/places/");
      await expect(page.getByTestId("place-row")).toHaveCount(1);
      // Made on another device, and this page's next look at the places fails.
      const bin = (await make(request, "Bin 2")).find(({ name }) => name === "Bin 2")!;
      await put(request, ids.slice(0, 2), bin);
      await page.route("**/api/storage-places", (route) => route.fulfill({ status: 500, json: { error: "x" } }));
      const failed = page.waitForResponse((response) => response.url().endsWith("/api/storage-places") && response.status() === 500);
      await page.getByRole("link", { name: "My Collection" }).click();
      await failed;
      await expect(page.getByText("14 polishes", { exact: true }).first()).toBeVisible();
      await page.evaluate((id) => window.history.pushState(null, "", `/polishes/?status=owned&place=${id}`), bin.id);
      await expect(page.getByText("2 polishes", { exact: true }).first()).toBeVisible();
      await expect(page.getByText(NAMES[0]).first()).toBeVisible();
      await expect(page.getByText("Place not found")).toHaveCount(0);
      await expect(page.getByText("This place is not there any more")).toHaveCount(0);
    });

    test("Pick for me on a list says what is about the whole collection", async ({ page, request }, info) => {
      const [bin] = await make(request, "Bin 1");
      await put(request, [ids[0]], bin);
      await db.query(`UPDATE shade SET vendor_hex = '#C0392B' WHERE shade_id = $1`, [ids[0]]);
      await db.query(`UPDATE shade SET product_category = 'topper' WHERE shade_id = $1`, [ids[1]]);
      // The rows are cached for a moment; a change of hers makes them new.
      await api(request, `/polishes/${ids[0]}`, "PUT", { notes: "x" });
      try {
        const gap = "The gap is in your whole collection.";
        const goes = "Goes with it, from your whole collection";
        for (const [address, filtered] of [[`/polishes/?status=owned&place=${bin.id}`, true], ["/polishes/?status=owned&q=", false]] as const) {
          await page.goto(address);
          const dialog = await openPick(page);
          if (filtered) {
            await expect(dialog.getByRole("link", { name: NAMES[0] })).toBeVisible();
            await expect(dialog).toContainText("Fills a gap");
            await expect(dialog.getByText(gap)).toBeVisible();
          } else {
            await expect(dialog.getByRole("link", { name: ANY_NAME })).toBeVisible();
            await expect(dialog.getByText(gap)).toHaveCount(0);
          }
          await dialog.getByRole("button", { name: "Pair it" }).click();
          await expect(dialog.getByRole("region", { name: "Pairings" }).getByRole("link", { name: NAMES[1] })).toBeVisible();
          await expect(dialog.getByText(goes)).toHaveCount(filtered ? 1 : 0);
          await noOverflow(page);
          if (filtered) await page.screenshot({ path: info.outputPath("pick-whole.png") });
          await page.keyboard.press("Escape");
          await expect(dialog).toHaveCount(0);
        }
      } finally {
        await db.query(`UPDATE shade SET vendor_hex = NULL, product_category = 'color' WHERE shade_id = ANY($1::bigint[])`, [ids.slice(0, 2)]);
      }
    });

    test("a place opened from the Places page has All chosen", async ({ page, request }) => {
      const [bin] = await make(request, "Bin 1");
      await put(request, ids.slice(0, 2), bin);
      await api(request, `/polishes/${ids[1]}`, "PUT", { status: "destash" });
      await page.goto("/polishes/places/");
      await page.getByRole("link", { name: /^Bin 1/ }).click();
      await expect(page.getByText("2 polishes", { exact: true }).first()).toBeVisible();
      const show = page.getByRole("group", { name: "Show" });
      await expect(show.getByRole("button", { name: "All", exact: true })).toHaveAttribute("aria-pressed", "true");
      await show.getByRole("button", { name: "My Collection" }).click();
      await expect(page.getByText("1 polish", { exact: true }).first()).toBeVisible();
      await show.getByRole("button", { name: "All", exact: true }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Bin 1" })).toBeVisible();
      await expect(page.getByText("2 polishes", { exact: true }).first()).toBeVisible();
    });

    test("the name field counts near its limit, before saving", async ({ page, request }) => {
      await make(request, "Bin 1");
      await page.goto("/polishes/places/");
      await page.getByRole("button", { name: "New place" }).click();
      const dialog = page.getByRole("dialog", { name: "New place" });
      const name = dialog.getByLabel("Name");
      await expect(dialog.getByText(/of 40/)).toHaveCount(0);
      await name.fill("x".repeat(35));
      await expect(name).toHaveAccessibleDescription("35 of 40 characters");
      await name.fill("x".repeat(43));
      await expect(name).toHaveAccessibleDescription("43 of 40 characters, 3 too many");
      await expect(name).toHaveAttribute("aria-invalid", "true");
      await dialog.getByRole("button", { name: "Add place" }).click();
      await expect(dialog.getByRole("alert")).toHaveText("Use at most 40 characters.");
      expect((await placesOf(request)).map((place) => place.name)).toEqual(["Bin 1"]);
    });

    test("deleting the account names the places while there are any to speak of", async ({ page }) => {
      for (const on of [true, false]) {
        await setFeatures(page, { storagePlaces: on });
        await page.goto("/account/");
        await expect(page.getByText(/Permanently deletes your collection/)).toBeVisible();
        await expect(page.getByText(/the places you keep them in/)).toHaveCount(on ? 1 : 0);
        await page.getByRole("button", { name: "Delete account" }).click();
        await expect(page.getByRole("dialog").getByRole("listitem")).toHaveCount(on ? 5 : 4);
        await expect(page.getByRole("dialog").getByText("The places you keep them in")).toHaveCount(on ? 1 : 0);
      }
    });
  });
}

test.describe("on a computer", () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test("the Owned badge can be read on a ticked row", async ({ page }) => {
    await page.goto("/polishes/?status=owned&pageSize=10");
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.getByRole("checkbox", { name: `Select ${BRAND} ${NAMES[0]}` }).click();
    // Away from the row, which has another color under the mouse.
    await page.mouse.move(5, 5);
    await page.waitForTimeout(400);
    const contrast = await page
      .locator("tbody tr")
      .first()
      .getByText("Owned", { exact: true })
      .evaluate((badge) => {
        const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
        const over = (color: string) => {
          canvas.fillStyle = color;
          canvas.fillRect(0, 0, 1, 1);
          return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3);
        };
        const chain: string[] = [];
        for (let node: Element | null = badge; node; node = node.parentElement) chain.unshift(getComputedStyle(node).backgroundColor);
        over("#fff");
        const back = chain.map(over).at(-1)!;
        const text = over(getComputedStyle(badge).color);
        const light = (rgb: number[]) => {
          const [r, g, b] = rgb.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const [a, b] = [light(back), light(text)].sort((x, y) => y - x);
        return (a + 0.05) / (b + 0.05);
      });
    expect(contrast).toBeGreaterThanOrEqual(4.5);
  });

  test("with the keyboard alone: the whole list, and a place to the top", async ({ page, request }) => {
    await make(request, "Bin 1", "Bin 2");
    await page.goto("/polishes/?status=owned&pageSize=10");
    await page.getByRole("button", { name: "Select", exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("checkbox", { name: "Select all on this page" }).focus();
    await page.keyboard.press("Space");
    await page.getByRole("button", { name: "Select all 14" }).focus();
    await page.keyboard.press("Enter");
    await expect(bar(page).getByRole("status")).toHaveText("14 selected");
    await expect(page.getByTestId("whole-list")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(bar(page)).toHaveCount(0);
    await toast(page).filter({ hasText: "14 polishes were ticked." }).getByRole("button", { name: "Undo" }).click();
    await expect(bar(page).getByRole("status")).toHaveText("14 selected");

    await page.goto("/polishes/places/");
    await page.getByRole("button", { name: "More for Bin 2" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Move to top" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await placesOf(request)).map((place) => place.name)).toEqual(["Bin 2", "Bin 1"]);
    await expect(page.getByRole("button", { name: "More for Bin 2" })).toBeFocused();
  });
});

test("the ids of a list are those of its pages", async ({ request }) => {
  const query = "status=owned&sortBy=name&sortOrder=asc";
  const { polishes } = await api<{ polishes: Polish[] }>(request, `/polishes?${query}&pageSize=250`);
  const found = await api<{ ids: string[]; total: number }>(request, `/polishes/ids?${query}`);
  expect(found).toEqual({ ids: polishes.map((polish) => polish.id), total: 14 });
});
