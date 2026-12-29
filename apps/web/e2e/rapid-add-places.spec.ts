/**
 * "Putting these in: Bin 3" on Rapid Add (#1117): which saves say where the bottle goes, and which never do. The
 * API is mocked in the browser; what the server makes of it is in `storage-places.e2e.test.cjs`.
 */
import { expect, test, type Page } from "@playwright/test";
import { allUserFeatures } from "swatchwatch-shared";
import { installFakeCamera, mockInventoryApi, nameOf, showBottle } from "./inventory-mode-mock";
import { MATCH, mockRapidAddApi, uploadFrontPhoto } from "./rapid-add-mock-api";

const PLACES = [
  { id: "31", name: "Bin 3", count: 0 },
  { id: "32", name: "Bin 4", count: 0 },
];
const flags = (over = {}) => ({ features: { ...allUserFeatures(false), storagePlaces: true, ...over } });
const line = (page: Page) => page.getByTestId("run-place");

/** Over whatever else answers: the features, the places, and moves (which it returns). */
async function mockPlaces(page: Page, over = {}) {
  const moves: unknown[] = [];
  await page.route("**/api/config/flags", (route) =>
    route.request().headers().authorization ? route.fulfill({ json: flags(over) }) : route.fallback(),
  );
  await page.route("**/api/storage-places", (route) => route.fulfill({ json: { places: PLACES, withoutPlace: 0 } }));
  await page.route("**/api/storage-places/assign", (route) => {
    moves.push(route.request().postDataJSON());
    return route.fulfill({ json: { moved: 1, already: 0, skipped: 0, undo: [{ shadeId: "7", storagePlaceId: null }] } });
  });
  return moves;
}

async function choose(page: Page, name: string) {
  await line(page).getByRole("button").click();
  await page.getByRole("dialog").getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await expect(line(page)).toContainText(`Putting these in: ${name}`);
}

test.use({ viewport: { width: 375, height: 812 } });

test("a new bottle goes in the place, which is kept through a reload", async ({ page }, info) => {
  const api = await mockRapidAddApi(page);
  await mockPlaces(page);
  await page.goto("/rapid-add/");
  await expect(line(page)).toContainText("Putting these in: no place");
  await choose(page, "Bin 3");
  // The line has moved above the camera, and the focus with it: not into a field, which opens a phone's keyboard.
  await expect(line(page).getByRole("button", { name: "Change where new bottles go" })).toBeFocused();
  await expect(line(page)).toBeInViewport();
  await page.reload();
  await expect(line(page)).toContainText("Putting these in: Bin 3");
  await page.screenshot({ path: info.outputPath("putting-in.png") });
  await uploadFrontPhoto(page);
  await page.getByRole("button", { name: "Add to collection" }).click();
  await expect.poll(() => api.sent.filter((c) => c.method === "PUT").map((c) => c.body)).toEqual([
    expect.objectContaining({ status: "owned", storagePlaceId: "31" }),
  ]);
});

test("without a place, and on the wishlist, nothing is said about one", async ({ page }) => {
  const api = await mockRapidAddApi(page);
  await mockPlaces(page);
  await page.goto("/rapid-add/");
  await choose(page, "Bin 3");
  await uploadFrontPhoto(page);
  await page.getByRole("button", { name: "Add to wishlist" }).click();
  await expect.poll(() => api.sent.filter((c) => c.method === "PUT")).toHaveLength(1);
  expect(api.sent.find((c) => c.method === "PUT")!.body).not.toHaveProperty("storagePlaceId");
});

test("a place that is gone does not cost the bottle", async ({ page }) => {
  await mockRapidAddApi(page);
  await mockPlaces(page);
  const bodies: Record<string, unknown>[] = [];
  await page.route(/\/api\/polishes\/7$/, (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    const body = route.request().postDataJSON();
    bodies.push(body);
    return body.storagePlaceId
      ? route.fulfill({ status: 404, json: { error: "That place is not there any more.", code: "place_not_found" } })
      : route.fallback();
  });
  await page.goto("/rapid-add/");
  await choose(page, "Bin 3");
  await uploadFrontPhoto(page);
  await page.getByRole("button", { name: "Add to collection" }).click();
  await expect(page.getByText("Bin 3 is not there any more")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Added to your collection" })).toBeVisible();
  await expect(line(page)).toContainText("Putting these in: no place");
  // The same save, by its name, so it cannot count twice.
  expect(bodies.map((body) => body.storagePlaceId)).toEqual(["31", undefined]);
  expect(bodies[0].saveId).toBe(bodies[1].saveId);
});

test("a polish the user has is moved by one tap, never by the scan", async ({ page }, info) => {
  const owned = { ...MATCH, ownership: { relationship: "owned", quantity: 1 } };
  const polish = { id: "7", brand: "E2E Smoke", name: "Test Coral", status: "owned", quantity: 1, inventoryItemId: "70" };
  const api = await mockRapidAddApi(page, {
    answers: {
      check: { status: "processing", outcome: "matched", confidence: 0.97, match: owned, candidates: [], nextFrame: null },
      "GET 7": { ...polish, storagePlace: { id: "32", name: "Bin 4" } },
    },
  });
  const moves = await mockPlaces(page);
  await page.goto("/rapid-add/");
  await choose(page, "Bin 3");
  await uploadFrontPhoto(page);
  const card = page.getByRole("region", { name: "You own this" });
  await expect(card).toContainText("Lives in: Bin 4");
  await page.screenshot({ path: info.outputPath("you-own-this.png") });
  expect(moves).toEqual([]);
  await card.getByRole("button", { name: "Put it in Bin 3" }).click();
  await expect.poll(() => moves).toEqual([{ shadeIds: ["7"], storagePlaceId: "31" }]);
  await expect(card.getByRole("button", { name: "Change where Test Coral lives" })).toBeFocused();
  await page.getByRole("button", { name: "Add another bottle" }).click();
  await expect.poll(() => api.sent.filter((c) => c.method === "PUT")).toHaveLength(1);
  expect(api.sent.find((c) => c.method === "PUT")!.body).not.toHaveProperty("storagePlaceId");
});

test.describe("inventory mode", () => {
  test.use({ permissions: ["camera"] });

  test("a bottle that waited goes where the run was when it was scanned", async ({ page }) => {
    await installFakeCamera(page);
    const api = await mockInventoryApi(page, { bottles: [{ shade: "1" }, { shade: "2", dupe: true }, { shade: "3" }] });
    await mockPlaces(page, { inventoryMode: true });
    await page.goto("/rapid-add/");
    await page.getByRole("switch", { name: "Inventory mode" }).click();
    await choose(page, "Bin 3");
    await showBottle(page, 1);
    await expect(page.getByRole("status").filter({ hasText: nameOf("1") })).toBeVisible();
    await showBottle(page, 2);
    await expect(page.getByRole("button", { name: "Review 1 waiting" }).first()).toBeVisible();
    // On to the next bin before the question is answered.
    await choose(page, "Bin 4");
    await showBottle(page, 3);
    await expect(page.getByRole("status").filter({ hasText: nameOf("3") })).toBeVisible();
    await page.getByRole("button", { name: "Review 1 waiting" }).first().click();
    await expect(page.getByText("Goes in: Bin 3")).toBeVisible();
    await page.getByRole("button", { name: "Add it", exact: true }).click();
    const placed = () =>
      api.sent.filter((c) => c.path.endsWith("/auto-add") || c.method === "PUT").map((c) => c.body?.storagePlaceId);
    await expect.poll(placed).toEqual(["31", "32", "31"]);
  });

  test("a bottle is put where the run was when its photo was taken, also when the check answers later", async ({ page }) => {
    await installFakeCamera(page);
    const api = await mockInventoryApi(page, { bottles: [{ shade: "1" }, { shade: "2" }] });
    await mockPlaces(page, { inventoryMode: true });
    let checks = 0;
    let answer = () => {};
    let held = new Promise<void>((resolve) => (answer = resolve));
    let fails = false;
    await page.route("**/api/capture/*/check", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      checks += 1;
      await held;
      return fails ? route.fulfill({ status: 500, json: { error: "x" } }) : route.fallback();
    });
    await page.goto("/rapid-add/");
    await page.getByRole("switch", { name: "Inventory mode" }).click();
    await choose(page, "Bin 3");
    // The last bottle of Bin 3, and on to the next bin while it is being looked up.
    await showBottle(page, 1);
    await expect.poll(() => checks).toBe(1);
    await choose(page, "Bin 4");
    answer();
    await expect(page.getByRole("status").filter({ hasText: nameOf("1") })).toBeVisible();
    await expect.poll(() => api.sent.filter((c) => c.path.endsWith("/auto-add")).map((c) => c.body?.storagePlaceId)).toEqual(["31"]);

    // The same for one whose lookup fails, which then waits.
    held = new Promise<void>((resolve) => (answer = resolve));
    fails = true;
    await showBottle(page, 2);
    await expect.poll(() => checks).toBe(2);
    await choose(page, "Bin 3");
    answer();
    await page.getByRole("button", { name: "Review 1 waiting" }).first().click();
    await expect(page.getByText("Goes in: Bin 4")).toBeVisible();
  });
});
