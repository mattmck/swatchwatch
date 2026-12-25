/**
 * Rapid Add when a request never answers (#643): the page gives up with a message, keeps the photo
 * and finishes on a retry. The API is mocked in the browser and the page's clock is moved forward,
 * so nothing here waits for a real time limit or needs the Functions host.
 */
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { MATCH_REQUEST_TIMEOUT_MS, QUICK_REQUEST_TIMEOUT_MS } from "../src/lib/rapid-add-flow";

const CAPTURE_ID = "11111111-1111-4111-8111-111111111111";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Methods": "*",
};
const FRONT = { surface: "front", frameType: "label", prompt: "Show the front of the bottle", reason: "brand", optional: false };
const MATCH = {
  entityType: "shade",
  entityId: "7",
  shadeId: "7",
  display: "E2E Smoke — Test Coral",
  confidence: 0.97,
  ownership: { relationship: "notOwned" },
  hex: "#FF7F6A",
};

/**
 * Answers every API call; the first call whose path ends with `hangs` (`create` for
 * `POST /api/polishes`) is left open for good. `answers` replaces the default answers.
 */
async function mockApi(page: Page, hangs: string, answers: Record<string, unknown> = {}) {
  const calls: string[] = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const { pathname } = new URL(request.url());
    const last = pathname.split("/").pop() ?? "";
    const call = last === "polishes" && request.method() === "POST" ? "create" : last;
    calls.push(call);
    if (call === hangs && calls.filter((c) => c === hangs).length === 1) return;
    const bodies: Record<string, unknown> = {
      validate: { valid: true, userId: 1 },
      flags: { flags: { bottleCapture: true, shareableWishlist: false, shareableLooks: false } },
      polishes: { polishes: [], total: 0, page: 1, pageSize: 250 },
      finishes: { finishes: [] },
      harmonies: { harmonies: [] },
      start: { captureId: CAPTURE_ID, status: "processing", uploadUrls: [], nextFrame: FRONT },
      frame: { received: true, captureId: CAPTURE_ID, frameId: "1", status: "processing", nextFrame: null },
      check: {
        captureId: CAPTURE_ID,
        status: "processing",
        outcome: "matched",
        confidence: 0.97,
        match: MATCH,
        candidates: [MATCH],
        nextFrame: null,
      },
      // PUT /api/polishes/7
      "7": { id: "7", brand: "E2E Smoke", name: "Test Coral", status: "owned", quantity: 1, inventoryItemId: "70" },
      dupes: { target: { shadeId: "7", finishes: [] }, dupes: [], dupeCount: 0, highCount: 0, candidateCount: 0, results: {} },
      ...answers,
    };
    return route.fulfill({ status: 200, headers: CORS, json: bodies[call] ?? {} });
  });
  return { count: (call: string) => calls.filter((c) => c === call).length };
}

async function uploadFront(page: Page) {
  await page.clock.install();
  await page.goto("/rapid-add/");
  await expect(page.getByText("Show the front of the bottle")).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload photo" }).click();
  await (await chooser).setFiles(path.join(__dirname, "fixtures", "bottle-front.jpg"));
}

const alert = (page: Page) => page.getByRole("alert").filter({ hasText: /\S/ });

test("the scan never starts: the photo is kept and Retry finishes the scan", async ({ page }, info) => {
  const api = await mockApi(page, "start");
  await uploadFront(page);
  await expect.poll(() => api.count("start")).toBe(1);
  await expect(page.getByLabel("Uploading")).toBeVisible();
  await page.screenshot({ path: info.outputPath("start-waiting.png"), fullPage: true });

  await page.clock.fastForward(QUICK_REQUEST_TIMEOUT_MS);
  await expect(alert(page)).toHaveText("Couldn't upload a frame: it took too long. Tap Retry on it.");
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
  const api = await mockApi(page, "7");
  await uploadFront(page);
  await page.getByRole("button", { name: "Add to collection" }).click();
  await expect.poll(() => api.count("7")).toBe(1);

  await page.clock.fastForward(QUICK_REQUEST_TIMEOUT_MS);
  await expect(alert(page)).toContainText("Couldn't add it to your collection: it took too long. Try again.");
  await expect(page.getByText("You don't own this yet")).toBeVisible();
  await page.screenshot({ path: info.outputPath("add-timed-out.png"), fullPage: true });

  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("You don't own this yet")).toBeHidden();
  await expect(alert(page)).toHaveCount(0);
  expect(api.count("7")).toBe(2);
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
  await expect(page.locator('[style*="rgb(17, 34, 51)"]').first()).toBeVisible();
  await expect(alert(page)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("create-recovered.png"), fullPage: true });
  expect(api.count("create")).toBe(2);
});
