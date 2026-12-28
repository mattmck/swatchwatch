/**
 * Rapid Add when a request never answers (#643): the page gives up with a message, keeps the photo
 * and finishes on a retry. The API is mocked in the browser and the page's clock is moved forward,
 * so nothing here waits for a real time limit or needs the Functions host.
 */
import { expect, test, type Page } from "@playwright/test";
import { MATCH_REQUEST_TIMEOUT_MS, QUICK_REQUEST_TIMEOUT_MS } from "../src/lib/rapid-add-flow";
import { alerts as alert, CAPTURE_ID, mockRapidAddApi, uploadFrontPhoto } from "./rapid-add-mock-api";

/** The first call named `hangs` is never answered. */
const mockApi = (page: Page, hangs: string, answers?: Record<string, unknown>) =>
  mockRapidAddApi(page, { hangs, answers });

async function uploadFront(page: Page) {
  await page.clock.install();
  await page.goto("/rapid-add/");
  await expect(page.getByText("Show the front of the bottle")).toBeVisible();
  await uploadFrontPhoto(page);
}

test("the scan never starts: the photo is kept and Retry finishes the scan", async ({ page }, info) => {
  const api = await mockApi(page, "start");
  await uploadFront(page);
  await expect.poll(() => api.count("start")).toBe(1);
  await expect(page.getByLabel("Uploading")).toBeVisible();
  await page.screenshot({ path: info.outputPath("start-waiting.png"), fullPage: true });

  await page.clock.fastForward(QUICK_REQUEST_TIMEOUT_MS);
  await expect(alert(page)).toContainText("Couldn't send that photo: it took too long. Tap Try again.");
  await page.screenshot({ path: info.outputPath("start-timed-out.png"), fullPage: true });

  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("You don't own this yet")).toBeVisible();
  await expect(alert(page)).toHaveCount(0);
  expect(api.count("start")).toBe(2);
  expect(api.count("frame")).toBe(1);
});

test("the check never answers: Find match checks the same scan again", async ({ page }, info) => {
  const api = await mockApi(page, "check");
  await uploadFront(page);
  await expect.poll(() => api.count("check")).toBe(1);
  await expect(page.getByRole("button", { name: "Matching…" })).toBeDisabled();
  await page.screenshot({ path: info.outputPath("check-waiting.png"), fullPage: true });

  await page.clock.fastForward(MATCH_REQUEST_TIMEOUT_MS);
  await expect(alert(page)).toHaveText("Couldn't check that bottle: it took too long. Tap Find match.");
  await page.screenshot({ path: info.outputPath("check-timed-out.png"), fullPage: true });

  await page.getByRole("button", { name: "Find match" }).click();
  await expect(page.getByText("You don't own this yet")).toBeVisible();
  await page.screenshot({ path: info.outputPath("check-recovered.png"), fullPage: true });
  // Same session, same photo: nothing was started or sent again.
  expect(api.count("start")).toBe(1);
  expect(api.count("frame")).toBe(1);
});

test("the add never answers: the match stays up and Try again adds it", async ({ page }, info) => {
  const api = await mockApi(page, "PUT 7");
  const saves = () => api.sent.filter((call) => call.call === "7" && call.method === "PUT");
  await uploadFront(page);
  await page.getByRole("button", { name: "Add to collection" }).click();
  await expect.poll(() => saves().length).toBe(1);

  await page.clock.fastForward(QUICK_REQUEST_TIMEOUT_MS);
  await expect(alert(page)).toContainText("Couldn't add it to your collection: it took too long. Try again.");
  await expect(page.getByText("You don't own this yet")).toBeVisible();
  await page.screenshot({ path: info.outputPath("add-timed-out.png"), fullPage: true });

  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("You don't own this yet")).toBeHidden();
  await expect(alert(page)).toHaveCount(0);
  // The same save again, by its name: the server counts it once (#1039).
  expect(saves()).toHaveLength(2);
  expect(saves()[1].body).toEqual(saves()[0].body);
  expect(saves()[0].body?.saveId).toBeTruthy();
});

test("the create never answers: Try again sends it again and shows the polish the server saved", async ({ page }, info) => {
  const api = await mockApi(page, "create", {
    check: {
      captureId: CAPTURE_ID,
      status: "processing",
      outcome: "unmatched",
      confidence: 0,
      candidates: [],
      nextFrame: null,
      suggestedShade: { brandName: "E2E Smoke", brandSource: "hint", shadeName: "Edited since", hex: "#FF7F6A", finish: null, gtin: null },
    },
    // One scan saves one bottle (#648): a repeat gets the first try's polish, whatever it sends.
    create: { id: "9", brand: "E2E Smoke", name: "First try", detectedHex: "#112233", status: "wishlist", quantity: 0, inventoryItemId: "90" },
  });
  await uploadFront(page);
  await page.getByRole("button", { name: /^Add/ }).click();
  await expect.poll(() => api.count("create")).toBe(1);

  await page.clock.fastForward(QUICK_REQUEST_TIMEOUT_MS);
  await expect(alert(page)).toContainText("Couldn't add it to your collection: it took too long. Try again.");
  await page.screenshot({ path: info.outputPath("create-timed-out.png"), fullPage: true });

  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("E2E Smoke — First try").first()).toBeVisible();
  await expect(page.locator('[style*="#112233"]').first()).toBeVisible();
  await expect(alert(page)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("create-recovered.png"), fullPage: true });
  expect(api.count("create")).toBe(2);
});

test("coming back after a while wakes the server before the next photo", async ({ page }) => {
  await page.clock.install();
  const api = await mockRapidAddApi(page);
  await page.goto("/rapid-add/");
  await expect(page.getByRole("button", { name: "Upload photo" })).toBeEnabled();
  // Opening the page has already asked the server for something.
  expect(api.count("flags")).toBe(1);
  const show = (state: "hidden" | "visible") =>
    page.evaluate((value) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);

  await show("hidden");
  await page.clock.fastForward("01:00");
  await show("visible");
  await show("hidden");
  await page.clock.fastForward("05:00");
  expect(api.count("flags")).toBe(1);
  await show("visible");
  await expect.poll(() => api.count("flags")).toBe(2);
});

for (const lands of [true, false]) {
  test(`Scan next before the add is back, and it ${lands ? "lands: the shelf shows it" : "fails: the page says so"}`, async ({ page }) => {
    await mockRapidAddApi(page);
    let answer = () => {};
    const waiting = new Promise<void>((resolve) => (answer = resolve));
    await page.route("**/api/polishes/7", async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      await waiting;
      return lands ? route.fallback() : route.abort("connectionreset");
    });
    await page.goto("/rapid-add/");
    await uploadFrontPhoto(page);
    await page.getByRole("button", { name: "Add to collection" }).click();
    await page.getByRole("button", { name: "Scan next" }).click();
    await expect(page.getByText("Show the front of the bottle")).toBeVisible();
    // Down at the shelf, where the failure's line is off screen (#865).
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    answer();

    const shelf = page.getByRole("region", { name: /This shelf/ });
    if (lands) {
      await expect(shelf.getByRole("button", { name: /^I bought another/ })).toBeVisible();
      await expect(alert(page)).toHaveCount(0);
    } else {
      await expect(alert(page)).toHaveText(
        "Couldn't add E2E Smoke — Test Coral to your collection: no connection. Check it on the shelf below.",
      );
      await expect(alert(page)).toBeInViewport();
      await expect(shelf.getByRole("button", { name: /^Add:/ })).toBeVisible();
    }
  });
}
