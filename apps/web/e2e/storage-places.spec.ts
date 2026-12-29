/**
 * Storage places (#1117) on the real API, with the feature answered here: make, order, rename and delete places;
 * say where a polish lives; select several and move them; filter; and nothing of it while the feature is off.
 * The polishes are this file's own, found by their name, so what other files leave in the collection is no matter.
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
const { Client } = createRequire(__filename)("pg") as { Client: new (config: object) => { connect(): Promise<void>; end(): Promise<void> } };

const API = process.env.E2E_API_BASE ?? "http://localhost:7071/api";
const USER = { Authorization: "Bearer dev:1" };
const BRAND = "__TEST__E2E PLACES__";
const NAMES = Array.from({ length: 10 }, (_, i) => `Placeholder ${"ABCDEFGHIJ"[i]}`);

let db: InstanceType<typeof Client>;
let ids: string[] = [];

async function api<T>(request: APIRequestContext, path: string, method = "GET", data?: object): Promise<T> {
  const response = await request.fetch(`${API}${path}`, { method, headers: USER, data });
  expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}
const placesOf = async (request: APIRequestContext) => (await api<StoragePlacesResponse>(request, "/storage-places")).places;
const livesIn = async (request: APIRequestContext, id: string) =>
  (await api<Polish>(request, `/polishes/${id}`)).storagePlace?.name ?? null;

test.beforeAll(async () => {
  db = new Client(pgConfig());
  await db.connect();
});
test.afterAll(async () => {
  await db.end();
});
test.beforeEach(async ({ request, page }) => {
  for (const { id } of await placesOf(request)) await api(request, `/storage-places/${id}`, "DELETE");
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
      await expect(page.getByRole("button", { name: "Select", exact: true })).toHaveCount(0);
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

test("a place with only Destash polishes says so in My Collection", async ({ page, request }) => {
  const [bin] = await make(request, "Bin 1");
  await api(request, `/polishes/${ids[0]}`, "PUT", { status: "destash", storagePlaceId: bin.id });
  await page.goto(`/polishes/?status=owned&place=${bin.id}`);
  await expect(page.getByText("Only Destash polishes live in Bin 1")).toBeVisible();
  await page.getByRole("button", { name: "Show them too" }).click();
  await expect(page.getByText("1 polish", { exact: true }).first()).toBeVisible();
});
