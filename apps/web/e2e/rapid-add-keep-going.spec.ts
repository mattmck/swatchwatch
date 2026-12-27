/**
 * Rapid Add keeps what the user did: a save can be undone, and a scan survives a reload and Back.
 * The API is mocked in the browser; the server's side of undo is `capture-undo.e2e.test.cjs`.
 */
import { expect, test, type Page } from "@playwright/test";
import { alerts, CAPTURE_ID, FRONT, MATCH, mockRapidAddApi, uploadFrontPhoto } from "./rapid-add-mock-api";

const BOTTOM = { ...FRONT, surface: "bottom", prompt: "Now the bottom", reason: "need_name" };
const frame = (nextFrame: unknown) => ({ received: true, captureId: CAPTURE_ID, frameId: "1", status: "processing", nextFrame });
const status = (over: Record<string, unknown> = {}) => ({
  captureId: CAPTURE_ID, status: "processing", nextFrame: BOTTOM, photographed: ["front"], skipped: [], ...over,
});
const undone = (over: Record<string, unknown> = {}) => ({ captureId: CAPTURE_ID, shadeId: "7", restored: null, shadeDeleted: false, ...over });
const saved = (page: Page) => page.getByRole("status").filter({ hasText: "Added to your collection:" });

async function addOne(page: Page) {
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await page.getByRole("button", { name: "Add to collection" }).click();
  await expect(saved(page)).toBeVisible();
}

test("one tap on Undo takes the save back, and the shelf offers the bottle again", async ({ page }, info) => {
  const api = await mockRapidAddApi(page, { answers: { undo: undone() } });
  await addOne(page);
  const undo = saved(page).getByRole("button", { name: "Undo" });
  await expect(undo).toBeInViewport();
  expect((await undo.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: info.outputPath("saved.png") });
  await undo.dblclick({ delay: 20 }).catch(() => undefined);
  await expect(page.getByText("Undone, not saved:")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
  expect(api.count("undo")).toBe(1);
  await expect(page.getByRole("region", { name: /This shelf/ }).getByRole("button", { name: /^Add:/ })).toBeVisible();
});

test("an undo whose answer was lost can be tried again; one that came too late says why", async ({ page }) => {
  const api = await mockRapidAddApi(page, { answers: { undo: undone({ restored: { status: "wishlist", quantity: 0 } }) } });
  await addOne(page);
  api.offline.add("undo");
  await saved(page).getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Couldn't undo that: no connection.")).toBeVisible();
  api.offline.delete("undo");
  await saved(page).getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Undone, back on your wishlist:")).toBeVisible();

  await page.unrouteAll();
  const why = "That polish was changed after it was saved, so it was left as it is.";
  await mockRapidAddApi(page, { refuses: { undo: { status: 409, error: why } } });
  await addOne(page);
  await saved(page).getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText(why)).toBeVisible();
  await expect(saved(page).getByRole("button")).toHaveCount(0);
});

for (const leave of ["reload", "back"] as const) {
  test(`a scan survives ${leave}: the photo is kept and the next side is asked for`, async ({ page }, info) => {
    const api = await mockRapidAddApi(page, { answers: { frame: frame(BOTTOM), status: status() } });
    await page.goto("/polishes/");
    await page.goto("/rapid-add/");
    await uploadFrontPhoto(page);
    await expect(page.getByText("Now the bottom")).toBeVisible();
    await expect.poll(() => api.count("frame")).toBe(1);
    await expect(page.getByText("Reading that photo")).toHaveCount(0);
    if (leave === "reload") await page.reload();
    else {
      await page.goBack();
      await page.goForward();
    }
    await expect(page.getByText("Picked up where you left off.")).toBeVisible();
    await expect(page.getByText("Now the bottom")).toBeVisible();
    await expect(page.getByRole("button", { name: /Front/ }).getByLabel("photographed")).toBeVisible();
    await page.screenshot({ path: info.outputPath("resumed.png") });

    // The next photo joins the same scan.
    await uploadFrontPhoto(page);
    await expect.poll(() => api.count("frame")).toBe(2);
    expect(api.count("start")).toBe(1);
  });
}

test("a scan that was brought back can be started over", async ({ page }) => {
  await mockRapidAddApi(page, { answers: { frame: frame(BOTTOM), status: status() } });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await expect(page.getByRole("list", { name: "Photos taken" }).getByLabel("Uploaded")).toBeVisible();
  await page.reload();
  const note = page.getByRole("status").filter({ hasText: "Picked up where you left off." });
  await note.getByRole("button", { name: "Start over" }).click();
  await expect(page.getByText("Show the front of the bottle")).toBeVisible();
  await expect(note).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Show the front of the bottle")).toBeVisible();
  await expect(note).toHaveCount(0);
});

test("the note about a scan that was brought back goes with its bottle", async ({ page }) => {
  await mockRapidAddApi(page, { answers: { status: status({ nextFrame: null }) } });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await expect(page.getByRole("button", { name: "Add to collection" })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Scan next" }).click();
  await expect(page.getByText("Show the front of the bottle")).toBeVisible();
  await expect(page.getByText("Picked up where you left off.")).toHaveCount(0);
});

test("a scan waits for the user when the page comes back without a connection", async ({ page }) => {
  const api = await mockRapidAddApi(page, { answers: { frame: frame(BOTTOM), status: status() } });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await expect(page.getByRole("list", { name: "Photos taken" }).getByLabel("Uploaded")).toBeVisible();
  api.offline.add("account");
  await page.reload();
  await expect(alerts(page).first()).toContainText("Couldn't bring back your last scan: no connection.");
  api.offline.delete("account");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Picked up where you left off.")).toBeVisible();
  await expect(page.getByText("Now the bottom")).toBeVisible();
});

test.describe("camera allowed", () => {
  test.use({ permissions: ["camera"] });

  test("a result from the barcode alone comes back after a reload, twice", async ({ page }) => {
    await page.addInitScript(() => Reflect.deleteProperty(window, "BarcodeDetector"));
    const api = await mockRapidAddApi(page, { answers: { status: status({ nextFrame: null, photographed: [] }) } });
    await page.goto("/rapid-add/");
    const add = page.getByRole("button", { name: "Add to collection" });
    await expect(add).toBeVisible();
    for (let i = 0; i < 2; i++) {
      await page.reload();
      await expect(add).toBeVisible();
      await page.waitForTimeout(500);
    }
    expect(api.count("start")).toBe(1);
  });
});

test("a result comes back after a reload", async ({ page }) => {
  const api = await mockRapidAddApi(page, { answers: { status: status({ nextFrame: null }) } });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await expect(page.getByRole("button", { name: "Add to collection" })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Add to collection" }).click();
  await expect(saved(page)).toBeVisible();
  expect(api.count("start")).toBe(1);
  await expect(page.getByText(/Scanned already/)).toHaveCount(0);
});

test("a scan that cannot be brought back says so", async ({ page }) => {
  const api = await mockRapidAddApi(page, { answers: { frame: frame(BOTTOM) } });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await expect(page.getByRole("list", { name: "Photos taken" }).getByLabel("Uploaded")).toBeVisible();

  // No connection: the scan is kept, and there is a way on.
  api.offline.add("status");
  await page.reload();
  await expect(alerts(page).first()).toContainText("Couldn't bring back your last scan: no connection.");
  await expect(page.getByRole("button", { name: "Upload photo" })).toBeDisabled();
  api.offline.delete("status");
  await page.unrouteAll();
  await mockRapidAddApi(page, { refuses: { status: { status: 404, error: "Capture session not found" } } });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("We couldn't bring back your last scan. Start again with the front of the bottle.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload photo" })).toBeEnabled();
});

test("None of these is the last row, in sight, and opens the new-shade card with what was read", async ({ page }, info) => {
  const shades = ["One", "Two", "Three", "Four", "Five"].map((name, i) => ({ ...MATCH, entityId: `${i + 1}`, shadeId: `${i + 1}`, display: `E2E Smoke — ${name}` }));
  await mockRapidAddApi(page, {
    answers: {
      check: {
        captureId: CAPTURE_ID, status: "processing", outcome: "needs_question", questionKey: "candidate_select", confidence: 0.6, candidates: shades, nextFrame: null,
        suggestedShade: { brandId: null, brandName: "Moth & Moon", brandSource: "read", shadeName: null, hex: "#112233", finish: null, gtin: null },
      },
    },
  });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  const rows = page.getByRole("list", { name: "Possible shades" }).getByRole("button");
  await expect(rows).toHaveCount(6);
  const none = rows.last();
  await expect(none).toHaveText("None of these, add it as new");
  await page.waitForTimeout(700);
  await expect(none).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("pick.png") });
  await none.click();
  const form = page.getByRole("region", { name: "Add it as new" });
  await expect(form.getByLabel("Brand")).toHaveValue("Moth & Moon");
  await expect(form.getByText("We couldn't read the name. Type it to add the bottle.")).toBeVisible();
});

test("a bottle whose brand was not read gets the new-shade card, not an empty form", async ({ page }) => {
  await mockRapidAddApi(page, {
    answers: {
      check: {
        captureId: CAPTURE_ID, status: "processing", outcome: "needs_question", questionKey: "brand_shade", confidence: 0.2, candidates: [MATCH], nextFrame: null,
        suggestedShade: { brandId: null, brandName: null, brandSource: null, shadeName: "Moonwell", hex: "#112233", finish: null, gtin: null },
      },
    },
  });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  const form = page.getByRole("region", { name: "Add it as new" });
  await expect(form.getByLabel("Shade name")).toHaveValue("Moonwell");
  await expect(form.getByText("We couldn't read the brand. Type it to add the bottle.")).toBeVisible();
});

test("at the hourly photo limit the photo is kept and goes by itself when there is room", async ({ page }) => {
  const api = await mockRapidAddApi(page);
  let limited = true;
  await page.route("**/frame", async (route) => {
    if (!limited || route.request().method() !== "POST") return route.fallback();
    limited = false;
    return route.fulfill({
      status: 429,
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { error: "You're on a roll. Try again in about a minute.", code: "capture_rate_limited", limit: 300, retryAfterSeconds: 3 },
    });
  });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await expect(alerts(page).first()).toContainText("Your photo is kept and goes by itself then.");
  await expect(page.getByRole("button", { name: "Add to collection" })).toBeVisible({ timeout: 10_000 });
  expect(api.count("frame")).toBe(1);
});

test("a result that comes while the user is typing is said, and typing goes on", async ({ page }) => {
  await mockRapidAddApi(page);
  let answer = () => {};
  const waiting = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/check", async (route) => {
    await waiting;
    return route.fallback();
  });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  const brand = page.getByLabel("Brand for this batch");
  await brand.focus();
  answer();
  await expect(page.getByRole("status").filter({ hasText: "New to you" })).toHaveCount(1);
  await expect(brand).toBeFocused();
});
