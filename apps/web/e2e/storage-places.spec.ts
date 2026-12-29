/**
 * Storage places (#1117) on the real API, with the feature answered here: make, order, rename and delete places;
 * say where a polish lives; select several and move them; filter; and nothing of it while the feature is off.
 * Everything belongs to a user made for the run, as in `manis.spec.ts`: a developer's own places stay as they are.
 */
import { createRequire } from "node:module";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { allUserFeatures, type Polish, type StoragePlacesResponse } from "swatchwatch-shared";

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
const BRAND = "__TEST__E2E PLACES__";
const NAMES = Array.from({ length: 10 }, (_, i) => `Placeholder ${"ABCDEFGHIJ"[i]}`);

let db: InstanceType<typeof Client>;
let userId: string;
const as = () => ({ Authorization: `Bearer dev:${userId}` });
let ids: string[] = [];

async function api<T>(request: APIRequestContext, path: string, method = "GET", data?: object): Promise<T> {
  const response = await request.fetch(`${API}${path}`, { method, headers: as(), data });
  expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}
const placesOf = async (request: APIRequestContext) => (await api<StoragePlacesResponse>(request, "/storage-places")).places;
const livesIn = async (request: APIRequestContext, id: string) =>
  (await api<Polish>(request, `/polishes/${id}`)).storagePlace?.name ?? null;

test.beforeAll(async () => {
  db = new Client(pgConfig());
  await db.connect();
  const handle = `e2e-places-web-${Date.now()}`;
  const created = await db.query(
    `INSERT INTO app_user (external_id, handle, role, display_name) VALUES ($1, $1, 'user', 'Places Tester')
     RETURNING user_id::text AS id`,
    [handle],
  );
  userId = created.rows[0].id;
  await db.query(`INSERT INTO user_external_identities (user_id, external_id) VALUES ($1, $2)`, [userId, handle]);
});
test.afterAll(async () => {
  if (userId) await db.query(`DELETE FROM app_user WHERE user_id = $1`, [userId]);
  await db.end();
});
test.beforeEach(async ({ request, page, context }) => {
  // The page signs in as the dev user; its requests are sent as the user of this run instead.
  await context.setExtraHTTPHeaders(as());
  ids = [];
  for (const name of NAMES) {
    const id = String(await createTestShade(db, { brand: BRAND, name }));
    ids.push(id);
    await api(request, "/polishes", "POST", { shadeId: id });
  }
  await page.route("**/api/config/flags", (route) => route.fulfill({ json: { features: allUserFeatures(true) } }));
});
test.afterEach(async ({ request }) => {
  for (const { id } of await placesOf(request)) await api(request, `/storage-places/${id}`, "DELETE");
  for (const id of ids) await api(request, `/polishes/${id}`, "DELETE", { confirmed: true });
  await deleteTestShades(db, ids.map(Number));
});

const make = async (request: APIRequestContext, ...names: string[]) => {
  for (const name of names) await api(request, "/storage-places", "POST", { name });
  return placesOf(request);
};
const toast = (page: Page) => page.locator("[data-sonner-toast]");
const box = (page: Page, i: number) => page.getByRole("checkbox", { name: `Select ${BRAND} ${NAMES[i]}` });
const LIST = "/polishes/?status=owned&q=Placeholder";
/** A polish on the list: its card on a phone, its row on a desktop. */
const row = (page: Page, i: number) => page.locator("[data-testid=polish-card], tbody tr").filter({ hasText: NAMES[i] });
const bar = (page: Page) => page.getByRole("region", { name: "Selected polishes" });
const selected = (page: Page, count: number) => expect(bar(page).getByRole("status")).toHaveText(`${count} selected`);
async function startSelecting(page: Page, ...ticks: number[]) {
  await page.getByRole("button", { name: "Select", exact: true }).click();
  for (const i of ticks) await box(page, i).click();
  if (ticks.length > 0) await selected(page, ticks.length);
}
const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

for (const { name: size, ...use } of [
  { name: "phone", viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true },
  { name: "desktop", viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false },
]) {
  test.describe(size, () => {
    test.use(use);

    test("the first place is made where a polish is, and that polish goes in it", async ({ page, request }) => {
      await page.goto(`/polishes/detail/?id=${ids[0]}`);
      const line = page.getByTestId("place-line");
      await expect(line).toContainText("Lives in: no place yet");
      await line.getByRole("button", { name: `Choose where ${NAMES[0]} lives` }).click();
      const dialog = page.getByRole("dialog", { name: "Where does it live?" });
      await dialog.getByLabel("Name").fill("  Bin   1 ");
      await dialog.getByRole("button", { name: "Add and use it" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(line).toContainText("Lives in: Bin 1");
      expect(await livesIn(request, ids[0])).toBe("Bin 1");

      await toast(page).getByRole("button", { name: "Undo" }).click();
      await expect(line).toContainText("Lives in: no place yet");
      expect(await livesIn(request, ids[0])).toBeNull();
      expect((await placesOf(request)).map((place) => place.name)).toEqual(["Bin 1"]);
      await noOverflow(page);
    });

    test("select eight, move them, undo, move again, and filter by the place", async ({ page, request }, info) => {
      await make(request, "Bin 1", "Bin 2");
      await page.goto(LIST);
      await page.getByRole("button", { name: "Select", exact: true }).click();
      const bar = page.getByRole("region", { name: "Selected polishes" });
      await expect(bar).toContainText("Tick the polishes");
      for (let i = 0; i < 8; i += 1) await box(page, i).click();
      await expect(bar.getByRole("status")).toHaveText("8 selected");
      // Whole, and not under the phone's own bar.
      await expect(bar).toBeInViewport({ ratio: 1 });
      const nav = page.locator("[data-phone-bar]");
      if (await nav.isVisible()) {
        const [ours, below] = [await bar.boundingBox(), await nav.boundingBox()];
        expect(ours!.y + ours!.height).toBeLessThanOrEqual(below!.y);
      }
      await noOverflow(page);
      await page.screenshot({ path: info.outputPath("select-bar.png") });

      await bar.getByRole("button", { name: "Move to…" }).click();
      await page.getByRole("dialog", { name: "Move 8 polishes" }).getByRole("button", { name: /^Bin 2/ }).click();
      await expect(toast(page)).toContainText("8 polishes moved to Bin 2");
      await expect(page.getByTestId("place-tag").filter({ hasText: "Bin 2", visible: true })).toHaveCount(8);
      await expect(bar).toContainText("Tick the polishes");
      await toast(page).getByRole("button", { name: "Undo" }).click();
      await expect(toast(page).filter({ hasText: "8 polishes put back" })).toBeVisible();
      expect(await livesIn(request, ids[0])).toBeNull();

      await page.getByRole("checkbox", { name: "Select all on this page" }).click();
      await expect(bar.getByRole("status")).toHaveText("10 selected");
      await box(page, 9).click();
      await expect(page.getByRole("checkbox", { name: "Select all on this page" })).toHaveJSProperty("indeterminate", true);
      await bar.getByRole("button", { name: "Move to…" }).click();
      await page.getByRole("dialog").getByRole("button", { name: /^Bin 1/ }).click();
      await expect(toast(page).filter({ hasText: "9 polishes moved to Bin 1" })).toBeVisible();
      await page.getByRole("button", { name: "Stop selecting" }).click();
      await expect(bar).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Select", exact: true })).toBeFocused();

      const filters = page.getByRole("button", { name: /^Filters/ });
      if (await filters.isVisible()) await filters.click();
      await page.getByRole("button", { name: "Filter by place: Any place" }).click();
      await page.getByRole("menuitemradio", { name: "No place" }).click();
      await expect(page).toHaveURL(/place=none/);
      await expect(page.getByText("1 polish", { exact: true }).first()).toBeVisible();
      await page.getByRole("button", { name: "Filter by place: No place" }).click();
      await page.getByRole("menuitemradio", { name: "Bin 1 9" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Bin 1" })).toBeVisible();
      await expect(page.getByText("9 polishes", { exact: true }).first()).toBeVisible();
      // A reload shows the same list.
      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: "Bin 1" })).toBeVisible();
      await expect(page.getByText("9 polishes", { exact: true }).first()).toBeVisible();
    });

    test("while selecting, a tap anywhere on a polish ticks it and opens nothing", async ({ page }) => {
      await page.goto(LIST);
      await startSelecting(page);
      await expect(row(page, 0).getByRole("link")).toHaveCount(0);
      const { width, height } = (await row(page, 0).boundingBox())!;
      await row(page, 0).click({ position: { x: width - 12, y: height / 2 } });
      await row(page, 1).getByText(NAMES[1]).click();
      await row(page, 2).click({ position: { x: 90, y: 4 } });
      await selected(page, 3);
      await expect(page).toHaveURL(/\/polishes\/\?.*q=Placeholder/);
      await row(page, 1).getByText(NAMES[1]).click();
      await expect(box(page, 1)).not.toBeChecked();
      await selected(page, 2);
      // Done: the names lead to the polishes again.
      await page.getByRole("button", { name: "Stop selecting" }).click();
      await expect(row(page, 0).getByRole("link", { name: NAMES[0] })).toBeVisible();
    });

    test("Back and Escape end the mode, stay on the page, and give what was ticked back", async ({ page, request }) => {
      await make(request, "Bin 1");
      await page.goto("/dashboard/");
      await page.goto(LIST);
      await startSelecting(page, 0, 1, 2);
      // The address changes while the mode is on, and must not change back with it.
      await page.getByRole("textbox", { name: "Search polishes" }).fill("PLACEHOLDER");
      await page.getByRole("button", { name: /^Sorted (asc|desc)ending|^Sort by name/ }).first().click();
      await expect(page).toHaveURL(/q=PLACEHOLDER.*(dir=|sort=name)/);
      const address = page.url();
      await page.goBack();
      await expect(bar(page)).toHaveCount(0);
      await expect(toast(page).filter({ hasText: "Selection cleared" })).toContainText("3 polishes were ticked.");
      await page.waitForTimeout(600);
      expect(page.url()).toBe(address);
      await toast(page).getByRole("button", { name: "Undo" }).click();
      await selected(page, 3);
      await expect(box(page, 2)).toBeChecked();

      // Escape closes what is open first.
      await page.getByRole("button", { name: "Move to…" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await selected(page, 3);
      const filters = page.getByRole("button", { name: /^Filters/ });
      if (await filters.isVisible()) await filters.click();
      await page.getByRole("button", { name: /^Filter by place/ }).click();
      await expect(page.getByRole("menu")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);
      await selected(page, 3);
      await page.keyboard.press("Escape");
      await expect(bar(page)).toHaveCount(0);
      await expect(toast(page).filter({ hasText: "Selection cleared" })).toBeVisible();

      // With nothing ticked there is nothing to say, and then Back leaves the page.
      await expect(toast(page)).toHaveCount(0, { timeout: 15_000 });
      await startSelecting(page);
      await page.goBack();
      await expect(bar(page)).toHaveCount(0);
      await expect(toast(page)).toHaveCount(0);
      await page.goBack();
      await expect(page).toHaveURL(/\/dashboard\//);
    });

    test("the page stays where it was scrolled to, however the mode ends", async ({ page }) => {
      await page.goto(LIST);
      for (const end of ["button", "back"]) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await startSelecting(page);
        await box(page, 9).click();
        // The page hears of a scroll with the next frame, which a slow runner can take longer for than to go back.
        await page.evaluate(() => {
          window.scrollTo(0, 260);
          return new Promise((heard) => requestAnimationFrame(() => requestAnimationFrame(heard)));
        });
        const top = await page.evaluate(() => window.scrollY);
        expect(top).toBeGreaterThan(100);
        if (end === "back") await page.goBack();
        else await page.getByRole("button", { name: "Stop selecting" }).click();
        await expect(bar(page)).toHaveCount(0);
        await page.waitForTimeout(700);
        const moved = Math.abs((await page.evaluate(() => window.scrollY)) - top);
        // The cards get their buttons back, so the list is longer again: the place on the page is what counts.
        expect(moved, end).toBeLessThan(80);
      }
    });

    test("another tab ends the mode and says so, and Undo goes back to that list", async ({ page }) => {
      await page.goto(LIST);
      await startSelecting(page, 0, 3);
      await page.getByRole("button", { name: "Wishlist", exact: true }).click();
      await expect(bar(page)).toHaveCount(0);
      await expect(page).toHaveURL(/status=wishlist/);
      // And it stays there, when the step that the mode had in the history is gone too.
      await page.waitForTimeout(600);
      await expect(page).toHaveURL(/status=wishlist/);
      await expect(page.getByRole("heading", { level: 1, name: "Wishlist" })).toBeVisible();
      await toast(page).filter({ hasText: "Selection cleared" }).getByRole("button", { name: "Undo" }).click();
      await expect(page).toHaveURL(/status=owned/);
      await selected(page, 2);
      await expect(box(page, 3)).toBeChecked();
    });

    // The step that the mode has in the history still holds the address from before the change (#1133).
    for (const { change, make: makeIt } of [
      {
        change: "a search",
        make: async (page: Page) => {
          await page.getByRole("textbox", { name: "Search polishes" }).fill("PLACEHOLDER");
          await expect(page).toHaveURL(/q=PLACEHOLDER/);
        },
      },
      {
        change: "a color",
        make: async (page: Page) => {
          const filters = page.getByRole("button", { name: /^Filters/ });
          if (await filters.isVisible()) await filters.click();
          await page.getByRole("group", { name: "Filter by color family" }).getByRole("button", { name: "Red", exact: true }).click();
          await expect(page).toHaveURL(/family=red/);
        },
      },
      {
        change: "page 2",
        make: async (page: Page) => {
          await page.getByRole("button", { name: "Next page" }).click();
          await expect(page).toHaveURL(/page=2/);
        },
      },
      {
        change: "another order",
        make: async (page: Page) => {
          await page.getByRole("button", { name: /^Sorted (asc|desc)ending|^Sort by name/ }).first().click();
          await expect(page).toHaveURL(/dir=desc/);
        },
      },
    ]) {
      for (const { tab, heading, address } of [
        { tab: "Wishlist", heading: "Wishlist", address: /status=wishlist/ },
        { tab: "All", heading: "All Polishes", address: /^(?!.*status=)/ },
      ]) {
        test(`${change} while selecting, then ${tab}: one tap goes there`, async ({ page, request }) => {
          const eleventh = String(await createTestShade(db, { brand: BRAND, name: "Placeholder K" }));
          ids.push(eleventh);
          await api(request, "/polishes", "POST", { shadeId: eleventh });
          await page.goto("/dashboard/");
          await page.goto(`${LIST}&pageSize=10`);
          await startSelecting(page, 0);
          await makeIt(page);
          await page.getByRole("button", { name: tab, exact: true }).click();
          await expect(bar(page)).toHaveCount(0);
          await expect(toast(page).filter({ hasText: "Selection cleared" })).toBeVisible();
          await page.waitForTimeout(700);
          await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
          expect(page.url()).toMatch(address);
          await expect(page.getByRole("button", { name: tab, exact: true })).toHaveAttribute("aria-pressed", "true");
          // The step is gone: one Back leaves the page.
          await page.goBack();
          await expect(page).toHaveURL(/\/dashboard\//);
        });
      }
    }

    test("what is ticked is still ticked after another page, and after a reload", async ({ page }) => {
      await page.goto(LIST);
      await startSelecting(page, 1, 4);
      // What was chosen while selecting is still chosen too.
      await page.getByRole("button", { name: /^Sorted (asc|desc)ending|^Sort by name/ }).first().click();
      await expect(page).toHaveURL(/dir=desc/);
      await page.getByRole("navigation", { name: "Main" }).filter({ visible: true }).getByRole("link", { name: "Dashboard" }).click();
      await expect(page).toHaveURL(/\/dashboard\//);
      await page.goBack();
      await selected(page, 2);
      await expect(box(page, 4)).toBeChecked();
      await expect(page).toHaveURL(/dir=desc/);
      await page.goto(`/polishes/detail/?id=${ids[1]}&returnTo=${encodeURIComponent(LIST)}`);
      await page.goto(LIST);
      await selected(page, 2);
      await page.reload();
      await selected(page, 2);
      // It is that list's: the wishlist and the whole catalog know nothing of it.
      await page.goto("/polishes/?q=Placeholder");
      await expect(row(page, 1)).toBeVisible();
      await expect(bar(page)).toHaveCount(0);
      await page.goto(LIST);
      await selected(page, 2);
      await page.getByRole("button", { name: "Stop selecting" }).click();
      await page.reload();
      await expect(row(page, 1)).toBeVisible();
      await expect(bar(page)).toHaveCount(0);
    });

    test("a filter chosen in the mode stays after a reload with nothing ticked", async ({ page }) => {
      await page.goto(LIST);
      await startSelecting(page);
      await page.getByRole("button", { name: /^Sorted (asc|desc)ending|^Sort by name/ }).first().click();
      await expect(page).toHaveURL(/dir=desc/);
      await page.reload();
      await expect(row(page, 9)).toBeVisible();
      await page.waitForTimeout(600);
      await expect(page).toHaveURL(/dir=desc/);
    });

    test("the numbers of a place follow what is archived", async ({ page, request }) => {
      const [bin] = await make(request, "Bin 1");
      await api(request, "/storage-places/assign", "PUT", { shadeIds: ids.slice(0, 2), storagePlaceId: bin.id });
      await page.goto(`/polishes/?status=owned&place=${bin.id}`);
      const count = (text: string) => expect(page.getByText(text, { exact: true }).first()).toBeVisible();
      await count("2 polishes");
      for (const [i, left] of [[0, "1 polish"], [1, "0 polishes"]] as const) {
        await page.getByRole("button", { name: `More actions for ${BRAND} ${NAMES[i]}` }).click();
        await page.getByRole("menuitemradio", { name: "Archived" }).click();
        await count(left);
        await page.waitForTimeout(500);
        await expect(page.getByText(/Destash list/)).toHaveCount(0);
      }
      await expect(page.getByText("Nothing lives in Bin 1 yet")).toBeVisible();
    });

    test("a place whose polishes are on the other list says so, and shows both", async ({ page, request }) => {
      const [bin] = await make(request, "Bin 1");
      await api(request, "/storage-places/assign", "PUT", { shadeIds: ids.slice(0, 3), storagePlaceId: bin.id });
      const both = () => page.getByRole("button", { name: "Show them too" });
      await page.goto(`/polishes/?status=destash&place=${bin.id}`);
      await expect(page.getByText("No Destash polish lives in Bin 1")).toBeVisible();
      await expect(page.getByText("3 polishes in My Collection do.")).toBeVisible();
      await both().click();
      await expect(page.getByText("3 polishes", { exact: true }).first()).toBeVisible();
      await expect(both()).toHaveCount(0);
      await startSelecting(page, 1);
      await page.reload();
      await selected(page, 1);
      await page.getByRole("button", { name: "Stop selecting" }).click();

      await page.goto("/polishes/?status=destash&place=none");
      await expect(page.getByText("Every Destash polish has a place")).toBeVisible();
      await expect(page.getByText("7 polishes in My Collection have none.")).toBeVisible();

      // Some of them on this list: the filter counts all, so the heading says where the rest is.
      await api(request, `/polishes/${ids[0]}`, "PUT", { status: "destash" });
      await page.goto(`/polishes/?status=owned&place=${bin.id}`);
      await expect(page.getByText("2 polishes", { exact: true }).first()).toBeVisible();
      await expect(page.getByText("1 more is on your Destash list")).toBeVisible();
      await noOverflow(page);
      // With a search on, nobody knows how many of those would fit it.
      await page.getByRole("textbox", { name: "Search polishes" }).fill("Placeholder");
      await expect(page).toHaveURL(/q=Placeholder/);
      await expect(page.getByText("1 more is on your Destash list")).toHaveCount(0);
      await page.getByRole("textbox", { name: "Search polishes" }).fill("");
      await both().click();
      await expect(page).toHaveURL(/status=owned(,|%2C)destash/);
      await expect(page.getByText("3 polishes", { exact: true }).first()).toBeVisible();
    });

    test("the Places page: order, rename, delete with Undo", async ({ page, request }, info) => {
      const [bin] = await make(request, "Bin 1", "Bin 2", "In my bag");
      await api(request, "/storage-places/assign", "PUT", { shadeIds: ids.slice(0, 3), storagePlaceId: bin.id });
      await page.goto("/polishes/places/");
      const rows = page.getByTestId("place-row");
      const order = () => rows.evaluateAll((all) => all.map((row) => row.querySelector("a span")!.textContent));
      await expect(rows).toHaveCount(3);
      await expect(rows.first()).toContainText("3 polishes");
      for (const button of await rows.getByRole("button").all()) {
        const { width, height } = (await button.boundingBox())!;
        expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
      }
      await page.getByRole("button", { name: "Move In my bag up" }).click();
      await page.getByRole("button", { name: "Move In my bag up" }).click();
      await expect.poll(order).toEqual(["In my bag", "Bin 1", "Bin 2"]);
      await expect(page.getByRole("button", { name: "Move In my bag up" })).toBeFocused();
      await expect.poll(async () => (await placesOf(request)).map((place) => place.name)).toEqual(["In my bag", "Bin 1", "Bin 2"]);
      await noOverflow(page);
      await page.screenshot({ path: info.outputPath("places.png") });

      await page.getByRole("button", { name: "More for Bin 1" }).click();
      await page.getByRole("menuitem", { name: "Rename" }).click();
      const dialog = page.getByRole("dialog", { name: "Rename Bin 1" });
      await dialog.getByLabel("Name").fill("bin 2");
      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(dialog.getByRole("alert")).toHaveText("You already have a place called Bin 2.");
      await dialog.getByLabel("Name").fill("Top drawer");
      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => livesIn(request, ids[0])).toBe("Top drawer");

      await page.getByRole("button", { name: "More for Top drawer" }).click();
      await page.getByRole("menuitem", { name: "Delete" }).click();
      await expect(page.getByRole("dialog", { name: "Delete Top drawer?" })).toContainText("3 polishes will have no place.");
      await page.getByRole("button", { name: "Delete place" }).click();
      await expect(rows).toHaveCount(2);
      expect(await livesIn(request, ids[0])).toBeNull();
      await toast(page).getByRole("button", { name: "Undo" }).click();
      await expect.poll(order).toEqual(["In my bag", "Top drawer", "Bin 2"]);
      expect(await livesIn(request, ids[0])).toBe("Top drawer");

      await page.getByRole("link", { name: /^Top drawer/ }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Top drawer" })).toBeVisible();
      await expect(page.getByText("3 polishes", { exact: true }).first()).toBeVisible();
    });

    test("an archived polish shows no place, and its Undo brings the place back", async ({ page, request }) => {
      const [bin] = await make(request, "Bin 1");
      await api(request, "/storage-places/assign", "PUT", { shadeIds: ids.slice(0, 1), storagePlaceId: bin.id });
      await page.goto(`/polishes/?place=${bin.id}&q=Placeholder`);
      await expect(page.getByText("1 polish", { exact: true }).first()).toBeVisible();
      await page.getByRole("button", { name: `More actions for ${BRAND} ${NAMES[0]}` }).click();
      await page.getByRole("menuitemradio", { name: "Archived" }).click();
      await expect.poll(async () => (await placesOf(request))[0].count).toBe(0);
      await toast(page).filter({ hasText: "Archived" }).getByRole("button", { name: "Undo" }).click();
      await expect.poll(() => livesIn(request, ids[0])).toBe("Bin 1");
    });

    test("nothing of it is on the page while the feature is off", async ({ page, request }) => {
      const [bin] = await make(request, "Bin 1");
      await api(request, "/storage-places/assign", "PUT", { shadeIds: ids, storagePlaceId: bin.id });
      await page.route("**/api/config/flags", (route) =>
        route.fulfill({ json: { features: { ...allUserFeatures(true), storagePlaces: false } } }),
      );
      const asked: string[] = [];
      page.on("request", (sent) => void (sent.url().includes("/storage-places") && asked.push(sent.url())));
      await page.goto(`${LIST}&place=none`);
      // The filter of an old link goes too: it would hide polishes without saying why.
      await expect(page.getByText("10 polishes", { exact: true }).first()).toBeVisible();
      await expect(page).not.toHaveURL(/place=/);
      // Select is there for a pile (#1130), and has nothing to do with places.
      await page.getByRole("button", { name: "Select", exact: true }).click();
      await expect(bar(page).getByText("Start a pile", { exact: true })).toBeVisible();
      await expect(bar(page).getByRole("button", { name: "Move to…" })).toHaveCount(0);
      await page.getByRole("button", { name: "Stop selecting" }).click();
      const filters = page.getByRole("button", { name: /^Filters/ });
      if (await filters.isVisible()) await filters.click();
      await expect(page.getByRole("button", { name: /^Filter by status/ })).toBeVisible();
      await expect(page.getByRole("button", { name: /^Filter by place/ })).toHaveCount(0);
      await expect(page.getByText("Bin 1")).toHaveCount(0);
      await page.goto(`/polishes/detail/?id=${ids[0]}`);
      await expect(page.getByRole("heading", { level: 1, name: NAMES[0] })).toBeVisible();
      await expect(page.getByText(/Lives in/)).toHaveCount(0);
      await page.goto("/polishes/places/");
      await expect(page.getByText("This isn't available yet")).toBeVisible();
      await page.goto("/rapid-add/");
      await expect(page.getByRole("heading", { level: 1, name: "Rapid Add" })).toBeVisible();
      await expect(page.getByTestId("run-place")).toHaveCount(0);
      expect(asked).toEqual([]);
    });
  });
}

test.describe("with the keyboard alone", () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test("select, move and reorder", async ({ page, request }) => {
    await make(request, "Bin 1", "Bin 2");
    await page.goto(LIST);
    await page.getByRole("button", { name: "Select", exact: true }).focus();
    await page.keyboard.press("Enter");
    await box(page, 0).focus();
    await page.keyboard.press("Space");
    await box(page, 1).focus();
    await page.keyboard.press("Space");
    await expect(page.getByRole("region", { name: "Selected polishes" }).getByRole("status")).toHaveText("2 selected");
    await page.getByRole("button", { name: "Move to…" }).focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Move 2 polishes" });
    await expect(dialog.getByRole("button", { name: /^Bin 1/ })).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => livesIn(request, ids[1])).toBe("Bin 2");
    // Back where it was, for the next lot.
    await expect(page.getByRole("button", { name: "Move to…" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.goto("/polishes/places/");
    await page.getByRole("button", { name: "Move Bin 2 up" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("status").filter({ hasText: "Bin 2 is now 1 of 2" })).toBeAttached();
    await expect(page.getByRole("button", { name: "Move Bin 2 up" })).toBeFocused();
    await expect.poll(async () => (await placesOf(request)).map((place) => place.name)).toEqual(["Bin 2", "Bin 1"]);
  });
});

test("a place that cannot be loaded or was deleted meanwhile leaves a way on", async ({ page, request }) => {
  const [bin] = await make(request, "Bin 1", "Bin 2");
  let broken = true;
  await page.route("**/api/storage-places", (route) => (broken ? route.fulfill({ status: 500, json: { error: "x" } }) : route.fallback()));
  await page.goto("/polishes/places/");
  await expect(page.getByText("Your places could not be loaded.")).toBeVisible();
  broken = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("place-row")).toHaveCount(2);

  await page.goto(`/polishes/detail/?id=${ids[0]}`);
  await page.getByTestId("place-line").getByRole("button").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: /^Bin 1/ })).toBeVisible();
  await api(request, `/storage-places/${bin.id}`, "DELETE");
  await dialog.getByRole("button", { name: /^Bin 1/ }).click();
  await expect(dialog.getByRole("alert")).toHaveText("That place is not there any more.");
  await expect(dialog.getByRole("button", { name: /^Bin 1/ })).toHaveCount(0);
  await dialog.getByRole("button", { name: /^Bin 2/ }).click();
  await expect(page.getByTestId("place-line")).toContainText("Lives in: Bin 2");
});

test("a lost answer is looked up before anything is said", async ({ page, request }) => {
  const [bin] = await make(request, "Bin 1", "Bin 2");
  await api(request, "/storage-places/assign", "PUT", { shadeIds: ids.slice(0, 2), storagePlaceId: bin.id });
  /** The next request of this method is carried out, and nobody hears of it. */
  let lose: string | null = null;
  await page.route(/\/api\/storage-places(\/.*)?$/, async (route) => {
    if (route.request().method() !== lose) return route.fallback();
    lose = null;
    await route.fetch();
    return route.abort("connectionreset");
  });
  await page.goto("/polishes/places/");
  await page.getByRole("button", { name: "More for Bin 1" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete place" }).click();
  await expect(toast(page).filter({ hasText: "Bin 1 deleted" })).toBeVisible();
  lose = "POST";
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(toast(page).filter({ hasText: "Bin 1 is back" })).toBeVisible();
  await expect(page.getByTestId("place-row").filter({ hasText: "Bin 1" })).toContainText("2 polishes");
  lose = "DELETE";
  await page.getByRole("button", { name: "More for Bin 2" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete place" }).click();
  await expect(toast(page).filter({ hasText: "Bin 2 deleted" })).toBeVisible();
  await expect(page.getByTestId("place-row")).toHaveCount(1);

  // The Undo of a move, sent twice: the second finds them back already.
  await page.goto(`/polishes/detail/?id=${ids[5]}`);
  const line = page.getByTestId("place-line");
  await line.getByRole("button").click();
  await page.getByRole("dialog").getByRole("button", { name: /^Bin 1/ }).click();
  await expect(line).toContainText("Lives in: Bin 1");
  lose = "PUT";
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(toast(page).filter({ hasText: "That may not have been undone" })).toBeVisible();
  await expect(line).toContainText("Lives in: no place yet");
  await toast(page).getByRole("button", { name: "Try again" }).click();
  await expect(toast(page).filter({ hasText: "1 polish put back" })).toBeVisible();
});

test("a place narrows the list to what the user has there, and nothing longer than that", async ({ page, request }) => {
  const [bin] = await make(request, "Bin 1");
  await api(request, "/storage-places/assign", "PUT", { shadeIds: ids.slice(0, 2), storagePlaceId: bin.id });
  // Without a status in the address: an archived polish lives nowhere, so it leaves this list too.
  await page.goto(`/polishes/?place=${bin.id}`);
  await expect(page.getByText("2 polishes", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: `More actions for ${BRAND} ${NAMES[0]}` }).click();
  await page.getByRole("menuitemradio", { name: "Archived" }).click();
  await expect(page.getByText("1 polish", { exact: true }).first()).toBeVisible();
  await expect(row(page, 0)).toHaveCount(0);
  // "Search the whole catalog" is not about the bin any more.
  // A polish of the seeded catalog: the search is a loose one, and this file's names are all alike.
  await page.goto(`/polishes/?status=owned&place=${bin.id}&q=${encodeURIComponent("Big Apple Red")}`);
  await page.getByRole("button", { name: "Search the whole catalog" }).click();
  await expect(page.getByRole("link", { name: "Big Apple Red" }).first()).toBeVisible();
  await expect(page).not.toHaveURL(/place=/);
});

test("a place made on another device can be named here, and Rapid Add keeps it", async ({ page, request }) => {
  await make(request, "Bin 1");
  await page.goto("/rapid-add/");
  const run = page.getByTestId("run-place");
  await run.getByRole("button").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "New place" }).click();
  await make(request, "Bin 2");
  await dialog.getByRole("button", { name: "Add and use it" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(run).toContainText("Putting these in: Bin 2");
  await page.waitForTimeout(800);
  await expect(run).toContainText("Putting these in: Bin 2");
});

test("an answer that comes late does not bring back what was before", async ({ page, request }) => {
  await make(request, "Bin 1", "Bin 2");
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/storage-places/order", async (route) => {
    const response = await route.fetch();
    await held;
    return route.fulfill({ response });
  });
  await page.goto("/polishes/places/");
  await page.getByRole("button", { name: "Move Bin 2 up" }).click();
  await page.getByRole("button", { name: "More for Bin 1" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Top drawer");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  release();
  await page.waitForTimeout(800);
  await expect(page.getByTestId("place-row")).toContainText(["Bin 2", "Top drawer"]);

  // The polish's page: the read after the first move is slower than the one after its Undo.
  let reads = 0;
  let slow = () => {};
  const first = new Promise<void>((resolve) => (slow = resolve));
  await page.goto(`/polishes/detail/?id=${ids[0]}`);
  const line = page.getByTestId("place-line");
  await expect(line).toContainText("no place yet");
  await page.route(new RegExp(`/api/polishes/${ids[0]}$`), async (route) => {
    reads += 1;
    if (reads > 1) return route.fallback();
    const response = await route.fetch();
    await first;
    return route.fulfill({ response });
  });
  await line.getByRole("button").click();
  await dialog.getByRole("button", { name: /^Bin 2/ }).click();
  await expect.poll(() => reads).toBe(1);
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(toast(page).filter({ hasText: "put back" })).toBeVisible();
  slow();
  await page.waitForTimeout(800);
  await expect(line).toContainText("no place yet");
});

test("a page that fails to load keeps what is ticked, and a move cannot be left half way", async ({ page, request }) => {
  await make(request, "Bin 1");
  await page.goto(`${LIST}&pageSize=10`);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await box(page, 0).click();
  await box(page, 1).click();
  let broken = true;
  await page.route(/\/api\/polishes\?/, (route) => (broken ? route.fulfill({ status: 500, json: { error: "x" } }) : route.fallback()));
  await page.getByRole("textbox", { name: "Search polishes" }).fill("Placeholde");
  await expect(page.getByText("Your polishes could not be loaded. Try again.")).toBeVisible();
  broken = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("region", { name: "Selected polishes" }).getByRole("status")).toHaveText("2 selected");
  await expect(box(page, 0)).toBeChecked();

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/storage-places/assign", async (route) => {
    await held;
    return route.fulfill({ status: 500, json: { error: "x" } });
  });
  await page.getByRole("button", { name: "Move to…" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /^Bin 1/ }).click();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  release();
  await expect(dialog.getByRole("alert")).toHaveText("That could not be saved. Try again.");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Selected polishes" }).getByRole("status")).toHaveText("2 selected");
});

test("a name that is being saved keeps its dialog open, until it is there or the reason is said", async ({ page, request }) => {
  await make(request, "Bin 1");
  let release = () => {};
  let held = new Promise<void>((resolve) => (release = resolve));
  let fails = true;
  await page.route("**/api/storage-places", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await held;
    return fails ? route.fulfill({ status: 500, json: { error: "x" } }) : route.fallback();
  });
  await page.goto("/polishes/places/");
  await page.getByRole("button", { name: "New place" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Add place" }).click();
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.goBack();
  await expect(dialog.getByRole("button", { name: "Saving…" })).toBeVisible();
  release();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/polishes\/places\//);

  // The same for a new place made where a polish is.
  held = new Promise<void>((resolve) => (release = resolve));
  fails = false;
  await page.goto(`/polishes/detail/?id=${ids[0]}`);
  await page.getByTestId("place-line").getByRole("button").click();
  await dialog.getByRole("button", { name: "New place" }).click();
  await dialog.getByRole("button", { name: "Add and use it" }).click();
  await page.keyboard.press("Escape");
  await expect(dialog.getByRole("button", { name: /^Bin 1/ })).toBeDisabled();
  await expect(dialog.getByRole("link")).toHaveCount(0);
  release();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("place-line")).toContainText("Lives in: Bin 2");
});

test("a place with only Destash polishes says so in My Collection", async ({ page, request }) => {
  const [bin] = await make(request, "Bin 1");
  await api(request, `/polishes/${ids[0]}`, "PUT", { status: "destash", storagePlaceId: bin.id });
  await page.goto(`/polishes/?status=owned&place=${bin.id}`);
  await expect(page.getByText("No owned polish lives in Bin 1")).toBeVisible();
  await expect(page.getByText("1 polish on your Destash list does.")).toBeVisible();
  await page.getByRole("button", { name: "Show them too" }).click();
  await expect(page.getByText("1 polish", { exact: true }).first()).toBeVisible();
});
