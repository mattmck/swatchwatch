/**
 * Rapid Add never leaves the user stuck (#673): a photo that does not send, a scan that went
 * wrong, a camera that stops. The API is mocked in the browser.
 */
import { expect, test } from "@playwright/test";
import { alerts, FRONT, mockRapidAddApi, uploadFrontPhoto } from "./rapid-add-mock-api";

/** Long enough for the auto-shutter to have fired several times on a still picture. */
const AUTO_SHUTTER_WINDOW_MS = 6_000;

test("a scan that went wrong can be started over", async ({ page }) => {
  const api = await mockRapidAddApi(page, {
    // The server still wants the bottom, so the scan waits with one photo in it.
    answers: {
      frame: {
        received: true,
        frameId: "1",
        status: "processing",
        nextFrame: { surface: "bottom", frameType: "label", prompt: "Now the bottom", reason: "shade", optional: false },
      },
    },
  });
  await page.goto("/rapid-add/");
  await expect(page.getByText("Show the front of the bottle")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start over" })).toHaveCount(0);

  await uploadFrontPhoto(page);
  await expect(page.getByText("Now the bottom")).toBeVisible();
  await page.getByRole("button", { name: "Start over" }).click();

  await expect(page.getByText("Show the front of the bottle")).toBeVisible();
  await expect(page.getByRole("list", { name: "Photos taken" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Find match" })).toBeDisabled();
  expect(api.count("frame")).toBe(1);
});

test("a photo still being read at Start over does not join the next scan", async ({ page }) => {
  // The page looks for a barcode in each photo before it sends it. Here that takes a while.
  await page.addInitScript(() => {
    class SlowDetector {
      static getSupportedFormats = async () => ["ean_13", "ean_8", "upc_a", "upc_e"];
      detect = () => new Promise((resolve) => setTimeout(() => resolve([]), 1_500));
    }
    Object.assign(window, { BarcodeDetector: SlowDetector });
  });
  const api = await mockRapidAddApi(page, {
    answers: {
      frame: {
        received: true,
        frameId: "1",
        status: "processing",
        nextFrame: { surface: "bottom", frameType: "label", prompt: "Now the bottom", reason: "shade", optional: false },
      },
    },
  });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await expect.poll(() => api.count("frame")).toBe(1);
  await uploadFrontPhoto(page);
  await page.getByRole("button", { name: "Start over" }).click();
  await page.waitForTimeout(2_500);
  expect(api.count("start")).toBe(1);
  expect(api.count("frame")).toBe(1);

  // The next bottle's photo is sent.
  await uploadFrontPhoto(page);
  await expect.poll(() => api.count("frame")).toBe(2);
});

test("without the feature flags nothing starts, and Try again carries on", async ({ page }) => {
  const api = await mockRapidAddApi(page);
  api.offline.add("flags");
  await page.goto("/rapid-add/");
  await expect(alerts(page)).toContainText("Couldn't reach the server");
  // Not the old flow, whose Find match adds the bottle without asking.
  await expect(page.getByRole("radiogroup", { name: "Frame type" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Upload photo" })).toBeDisabled();

  api.offline.clear();
  await alerts(page).getByRole("button", { name: "Try again" }).click();
  await expect(alerts(page)).toHaveCount(0);
  await uploadFrontPhoto(page);
  await expect(page.getByRole("button", { name: "Add to collection" })).toBeVisible();
  expect(api.count("finalize")).toBe(0);
});

test("skipping every side with no photo says how to go on", async ({ page }) => {
  const api = await mockRapidAddApi(page);
  await page.goto("/rapid-add/");
  await page.getByRole("button", { name: "Can't see it" }).click();

  await expect(page.getByText("No photos yet. Pick a side below to take one, or tap Start over.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Find match" })).toBeDisabled();
  await page.getByRole("button", { name: "Start over" }).click();
  await expect(page.getByText("Show the front of the bottle")).toBeVisible();

  // The other way on: a side picked by hand is photographed and checked (#787).
  await page.getByRole("button", { name: "Can't see it" }).click();
  await page.getByRole("button", { name: /^Front/ }).click();
  await uploadFrontPhoto(page);
  await expect(page.getByRole("button", { name: "Add to collection" })).toBeVisible();
  expect(api.count("frame")).toBe(1);
});

test("a double tap on Can't see it skips one side", async ({ page }) => {
  const api = await mockRapidAddApi(page, {
    answers: { answer: { status: "processing", nextFrame: { ...FRONT, surface: "bottom", prompt: "Now the bottom" } } },
  });
  await page.goto("/rapid-add/");
  const skip = page.getByRole("button", { name: "Can't see it" });
  await skip.click({ trial: true });
  const box = (await skip.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  // The second tap lands once the next side is up.
  await page.getByText("Now the bottom").waitFor();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(700);
  const skips = () => api.sent.filter((c) => c.call === "answer").map((c) => c.body?.skipSurface);
  expect(skips()).toEqual(["front"]);

  await skip.click();
  await expect.poll(skips).toEqual(["front", "bottom"]);
});

test("a result waits for its answer when a barcode comes into view", async ({ page, context }) => {
  const api = await mockRapidAddApi(page);
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  const add = page.getByRole("button", { name: "Add to collection" });
  await expect(add).toBeVisible();

  // The camera shows a barcode (playwright.config.ts). On a phone the button is under the result.
  await context.grantPermissions(["camera"]);
  await page.getByRole("button", { name: "Start camera" }).evaluate((button: HTMLElement) => button.click());
  await expect(page.getByRole("button", { name: "Scan it instead" })).toBeVisible();
  await expect(add).toBeVisible();
  expect(api.count("start")).toBe(1);
  expect(api.count("dismiss")).toBe(0);

  await page.getByRole("button", { name: "Scan it instead" }).click();
  await expect.poll(() => api.count("start")).toBe(2);
  expect(api.count("7")).toBe(0);
});

test("Add manually leads back to Rapid Add, by Cancel and after a save", async ({ page }) => {
  await mockRapidAddApi(page, {
    answers: {
      check: { status: "unmatched", outcome: "unmatched", confidence: 0, candidates: [], nextFrame: null },
      create: { id: "9", brand: "E2E Smoke", name: "By Hand", status: "owned", quantity: 1 },
      "9": { id: "9", brand: "E2E Smoke", name: "By Hand", status: "owned", quantity: 1 },
    },
  });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  const main = page.getByRole("main");
  const addManually = main.getByRole("region", { name: "Not found — add it" }).getByRole("link", { name: "Add manually" });
  await addManually.click();
  await main.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Show the front of the bottle")).toBeVisible();

  // The scan is over, and its shelf entry is the way back to the form.
  const shelf = page.getByRole("region", { name: /This shelf/ });
  await shelf.getByRole("link", { name: "Add manually" }).click();
  await expect(page.getByRole("heading", { name: "Add Polish" })).toBeVisible();
  await main.getByLabel(/^Brand/).fill("E2E Smoke");
  await main.getByLabel(/^(Shade )?Name/).fill("By Hand");
  await main.getByPlaceholder("e.g. Red, Teal, Lavender").fill("Red");
  await main.getByRole("button", { name: "Save Polish" }).click();
  await expect(page).toHaveURL(/\/rapid-add/);
  await expect(page.getByRole("status").filter({ hasText: "Added to your collection: E2E Smoke — By Hand" })).toBeInViewport();
  await expect(page.getByText("Show the front of the bottle")).toBeVisible();
  await expect(shelf.getByRole("link", { name: "E2E Smoke — By Hand" })).toBeVisible();
  await expect(shelf.getByRole("link", { name: "Add manually" })).toHaveCount(0);
  await expect(shelf.getByRole("button", { name: /^I bought another/ })).toBeVisible();

  // Said once: a reload does not repeat it.
  await page.reload();
  await expect(shelf.getByRole("link", { name: "E2E Smoke — By Hand" })).toBeVisible();
  await expect(page.getByText("Added to your collection")).toHaveCount(0);
});

test("removing a photo that did not send takes its message with it", async ({ page }) => {
  const api = await mockRapidAddApi(page);
  api.offline.add("frame");
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await expect(alerts(page)).toContainText("Couldn't send that photo");
  await page.getByRole("button", { name: "Remove photo" }).click();
  await expect(alerts(page)).toHaveCount(0);
});

test.describe("camera allowed", () => {
  test.use({ permissions: ["camera"] });

  test("a new photo replaces a barcode snapshot the server refused", async ({ page }) => {
    const refuses: Record<string, { status: number; error: string }> = { frame: { status: 413, error: "Too large" } };
    const api = await mockRapidAddApi(page, { refuses });
    await page.goto("/rapid-add/");
    // The camera shows a barcode, whose live read sends the first frame.
    await expect(alerts(page)).toContainText("That photo couldn't be used.");
    expect(api.sent.find((c) => c.call === "frame")?.body?.frameType).toBe("barcode");

    delete refuses.frame;
    await page.getByRole("button", { name: "Capture", exact: true }).click();
    await expect(alerts(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add to collection" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove photo" })).toHaveCount(0);
  });

  test("with no connection the photo is tried once, and Try again sends it", async ({ page }, info) => {
    const api = await mockRapidAddApi(page);
    api.offline.add("frame");
    // The camera shows the barcode photo (playwright.config.ts), so the first photo takes itself.
    await page.goto("/rapid-add/");
    await expect(alerts(page)).toContainText("Couldn't send that photo: no connection. Tap Try again.");
    await page.waitForTimeout(AUTO_SHUTTER_WINDOW_MS);
    expect(api.count("frame")).toBe(1);
    await page.screenshot({ path: info.outputPath("offline.png") });

    api.offline.clear();
    await alerts(page).getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("You don't own this yet")).toBeVisible();
    await expect(alerts(page)).toHaveCount(0);
    expect(api.count("frame")).toBe(2);
  });

  test("a camera the browser stops says so and can be started again", async ({ page }) => {
    await mockRapidAddApi(page);
    await page.goto("/rapid-add/");
    const video = page.getByLabel("Live camera preview");
    await expect(video).toBeVisible();
    // What the browser does when permission is taken back or another app takes the camera.
    await video.evaluate((element) => {
      const stream = (element as HTMLVideoElement).srcObject as MediaStream;
      stream.getVideoTracks()[0].dispatchEvent(new Event("ended"));
    });
    await expect(page.getByText("The camera stopped")).toBeVisible();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(video).toBeVisible();
  });
});
