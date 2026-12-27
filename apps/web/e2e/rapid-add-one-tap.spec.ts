/**
 * Rapid Add (#675): Add is the last tap for a bottle, and no save counts a bottle twice or lowers
 * a count. The API is mocked in the browser.
 */
import { expect, test, type Page } from "@playwright/test";
import { alerts, MATCH, mockRapidAddApi, uploadFrontPhoto } from "./rapid-add-mock-api";

test.use({ viewport: { width: 375, height: 667 } });

for (const { tap, says } of [
  { tap: "Add to collection", says: "Added to your collection: E2E Smoke — Test Coral" },
  { tap: "Add to wishlist", says: "Saved to your wishlist: E2E Smoke — Test Coral" },
]) {
  test(`${tap}: says so, puts it on the shelf and is ready for the next bottle`, async ({ page }, info) => {
    const api = await mockRapidAddApi(page);
    await page.goto("/rapid-add/");
    await uploadFrontPhoto(page);
    await page.getByRole("button", { name: tap }).click();

    await expect(page.getByRole("status").filter({ hasText: says })).toBeInViewport();
    await expect(page.getByText("Show the front of the bottle")).toBeInViewport();
    await expect(page.getByRole("button", { name: "Scan next" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: /This shelf/ }).getByRole("listitem").filter({ hasText: "Test Coral" })).toBeVisible();
    expect(api.sent.filter((c) => c.method === "PUT")).toHaveLength(1);
    expect(api.count("dismiss")).toBe(0);
    await page.screenshot({ path: info.outputPath("saved.png") });
  });
}

test("an extra bottle stays up, because it can be taken back", async ({ page }) => {
  await mockRapidAddApi(page, {
    answers: {
      check: {
        status: "processing",
        outcome: "matched",
        confidence: 0.97,
        match: {
          entityType: "shade",
          entityId: "7",
          shadeId: "7",
          display: "E2E Smoke — Test Coral",
          confidence: 0.97,
          ownership: { relationship: "owned", quantity: 1 },
        },
        candidates: [],
        nextFrame: null,
      },
    },
  });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await page.getByRole("button", { name: "Add another bottle" }).click();
  await expect(page.getByRole("button", { name: "I didn't buy another" })).toBeVisible();
});

test("a double tap on a pick row does not add the bottle", async ({ page }) => {
  const shade = (id: string, name: string) => ({ ...MATCH, entityId: id, shadeId: id, display: `E2E Smoke — ${name}` });
  const api = await mockRapidAddApi(page, {
    answers: {
      check: {
        status: "processing",
        outcome: "needs_question",
        questionKey: "candidate_select",
        confidence: 0.6,
        candidates: [shade("8", "One"), shade("9", "Two"), { ...MATCH, ownership: { relationship: "owned", quantity: 1 } }],
        nextFrame: null,
      },
    },
  });
  await page.clock.install();
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  const row = page.getByRole("list", { name: "Possible shades" }).getByRole("button", { name: /Test Coral/ });
  await row.click({ trial: true });
  // The second tap lands where the next card puts its add button, at the start of its first line of buttons.
  const { width, height } = page.viewportSize()!;
  const [x, y] = [width * 0.25, height - 84];
  // The page's clock stands still, so the second tap is always within the card's first half second.
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await row.tap();
  const another = page.getByRole("button", { name: "Add another bottle" });
  await expect(another).toBeVisible();
  await page.touchscreen.tap(x, y);
  const target = (await another.boundingBox())!;
  expect(x > target.x && x < target.x + target.width, "the second tap was on the button").toBe(true);
  expect(y > target.y && y < target.y + target.height, "the second tap was on the button").toBe(true);
  await page.waitForTimeout(500);
  expect(api.sent.filter((c) => c.method === "PUT")).toHaveLength(0);

  await page.clock.runFor(600);
  await another.click();
  await expect(page.getByRole("button", { name: "I didn't buy another" })).toBeVisible();
});

test("the shelf counts from what the user owns now, and a retry does not count twice", async ({ page }) => {
  await mockRapidAddApi(page);
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await page.getByRole("button", { name: "Add to collection" }).click();
  const another = page.getByRole("button", { name: /^I bought another/ });
  await expect(another).toBeVisible();

  // Three bottles by now, though the shelf remembers one. The first save reaches the server, but
  // its answer is lost.
  let quantity = 3;
  const saves: number[] = [];
  await page.route("**/api/polishes/7", async (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      quantity = request.postDataJSON().quantity;
      saves.push(quantity);
      if (saves.length === 1) return route.abort("connectionreset");
    } else if (request.method() !== "GET") {
      return route.fallback();
    }
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { id: "7", brand: "E2E Smoke", name: "Test Coral", status: "owned", quantity },
    });
  });
  await another.click();
  await expect(alerts(page)).toContainText("no connection");
  await another.click();
  await expect(alerts(page)).toHaveCount(0);
  await expect.poll(() => saves).toEqual([4, 4]);
});

for (const { relationship, tap, expected } of [
  { relationship: "owned", tap: "Add another bottle", expected: [2, 3, 3] },
  { relationship: "notOwned", tap: "Add to collection", expected: [2, 2, 2] },
]) {
  test(`${tap} counts a bottle added from the shelf while the card was up`, async ({ page }) => {
    await mockRapidAddApi(page, {
      answers: {
        check: {
          status: "processing",
          outcome: "matched",
          confidence: 0.97,
          match: { ...MATCH, ownership: { relationship, quantity: 1 } },
          candidates: [],
          nextFrame: null,
        },
      },
    });
    let quantity = 1;
    const saves: number[] = [];
    await page.route("**/api/polishes/7", async (route) => {
      const request = route.request();
      if (request.method() === "PUT") {
        quantity = request.postDataJSON().quantity;
        saves.push(quantity);
        // The card's first save reaches the server, but its answer is lost.
        if (saves.length === 2) return route.abort("connectionreset");
      } else if (request.method() !== "GET") {
        return route.fallback();
      }
      return route.fulfill({
        headers: { "Access-Control-Allow-Origin": "*" },
        json: { id: "7", brand: "E2E Smoke", name: "Test Coral", status: "owned", quantity, inventoryItemId: "70" },
      });
    });
    // An earlier scan of the same shade.
    await page.addInitScript(() => {
      const entry = { key: "capture:old", captureId: "old", verdict: "new", acted: "added", shadeId: "7", display: "E2E Smoke — Test Coral" };
      const times = { firstScannedAt: 1, lastScannedAt: 1, scanCount: 1 };
      localStorage.setItem("swatchwatch.rapid-add.shelf:1", JSON.stringify({ savedAt: Date.now(), entries: [{ ...entry, ...times }] }));
    });
    await page.goto("/rapid-add/");
    await uploadFrontPhoto(page);
    await expect(page.getByRole("button", { name: tap })).toBeVisible();
    await page.getByRole("button", { name: /^I bought another/ }).click();
    await expect.poll(() => saves).toEqual([2]);
    await expect(page.getByRole("button", { name: /^I bought another/ })).toBeEnabled();

    await page.getByRole("button", { name: tap }).click();
    await alerts(page).getByRole("button", { name: "Try again" }).click();
    await expect.poll(() => saves).toEqual(expected);
  });
}

/** `PUT` / `GET /api/polishes/7` with a count that lasts; the save numbered `lost` arrives, but its answer does not. */
async function mockOwnedPolish(page: Page, { quantity, lost }: { quantity: number; lost: number }) {
  const saves: number[] = [];
  await page.route("**/api/polishes/7", async (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      quantity = request.postDataJSON().quantity ?? quantity;
      saves.push(quantity);
      if (saves.length === lost) return route.abort("connectionreset");
    } else if (request.method() !== "GET") {
      return route.fallback();
    }
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { id: "7", brand: "E2E Smoke", name: "Test Coral", status: "owned", quantity, inventoryItemId: "70" },
    });
  });
  return saves;
}

test("Wishlist after an add whose answer was lost says the bottle is in the collection", async ({ page }) => {
  await mockRapidAddApi(page);
  const saves = await mockOwnedPolish(page, { quantity: 0, lost: 1 });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await page.getByRole("button", { name: "Add to collection" }).click();
  await expect(alerts(page)).toContainText("Couldn't add it to your collection");
  // The API keeps an owned polish owned, whatever a scan's Wishlist asks (#851).
  await page.getByRole("button", { name: "Add to wishlist" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Already in your collection: E2E Smoke — Test Coral" })).toBeVisible();
  const shelf = page.getByRole("region", { name: /This shelf/ });
  await expect(shelf.getByText("Added · 1")).toBeVisible();
  await expect(shelf.getByText("On wishlist")).toHaveCount(0);
  expect(saves).toEqual([1, 1]);
});

test("I didn't buy another keeps a bottle added from the shelf, and a retry takes back only one", async ({ page }) => {
  await mockRapidAddApi(page, {
    answers: {
      check: {
        status: "processing",
        outcome: "matched",
        confidence: 0.97,
        match: { ...MATCH, ownership: { relationship: "owned", quantity: 1 } },
        candidates: [],
        nextFrame: null,
      },
    },
  });
  const saves = await mockOwnedPolish(page, { quantity: 1, lost: 3 });
  await page.addInitScript(() => {
    const entry = { key: "capture:old", captureId: "old", verdict: "new", acted: "added", shadeId: "7", display: "E2E Smoke — Test Coral" };
    const times = { firstScannedAt: 1, lastScannedAt: 1, scanCount: 1 };
    localStorage.setItem("swatchwatch.rapid-add.shelf:1", JSON.stringify({ savedAt: Date.now(), entries: [{ ...entry, ...times }] }));
  });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await page.getByRole("button", { name: "Add another bottle" }).click();
  const undo = page.getByRole("button", { name: "I didn't buy another" });
  await expect(undo).toBeVisible();
  await page.getByRole("button", { name: /^I bought another/ }).click();
  await expect.poll(() => saves).toEqual([2, 3]);
  await expect(page.getByRole("button", { name: /^I bought another/ })).toBeEnabled();

  await undo.click();
  await alerts(page).getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("you still have 2")).toBeVisible();
  expect(saves).toEqual([2, 3, 2, 2]);
});

test("a photo the server cannot use asks for a new one, not for another try", async ({ page }) => {
  await mockRapidAddApi(page, { refuses: { frame: { status: 400, error: "That photo could not be read." } } });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await expect(alerts(page)).toHaveText("That photo couldn't be used. Take it again, or upload a different one.");
  await expect(page.getByRole("button", { name: /Try again|Retry/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Upload photo" })).toBeEnabled();
});

test.describe("camera allowed", () => {
  test.use({ permissions: ["camera"] });

  test("the bottle still in the hand after Add is not scanned again", async ({ page }) => {
    // The camera shows the same barcode all the time (playwright.config.ts).
    const api = await mockRapidAddApi(page);
    await page.goto("/rapid-add/");
    await page.getByRole("button", { name: "Add to collection" }).click();
    await expect(page.getByText("Done with this one. Show the next bottle.")).toBeVisible();
    await page.waitForTimeout(6_000);
    expect(api.count("check")).toBe(1);
    await expect(page.getByRole("region", { name: "You don't own this yet" })).toHaveCount(0);
  });
});
