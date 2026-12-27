/**
 * Rapid Add as a first-time user on a phone feels it: nothing on the page waits without a reason,
 * and the next step takes one tap. The API is mocked in the browser.
 */
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { alerts, CAPTURE_ID, FRONT, mockRapidAddApi, uploadFrontPhoto } from "./rapid-add-mock-api";

const BOTTOM = { ...FRONT, surface: "bottom", prompt: "Now the bottom", reason: "need_name" };
const GLASS = { ...FRONT, surface: "glass", frameType: "color", prompt: "Turn it so we see the color", reason: "need_color" };
const frameAnswer = (nextFrame: unknown) => ({ received: true, captureId: CAPTURE_ID, frameId: "1", status: "processing", nextFrame });

/** Holds the calls to `url` until the returned function is called; `fail` drops the connection instead. */
async function hold(page: Page, url: string) {
  let release: (fail?: boolean) => void = () => {};
  const waiting = new Promise<boolean>((resolve) => (release = (fail = false) => resolve(fail)));
  await page.route(url, async (route) => ((await waiting) ? route.abort("connectionreset") : route.fallback()));
  return (fail?: boolean) => release(fail);
}

const skipButton = (page: Page) => page.getByRole("button", { name: "Can't see it" });

test("a side can be skipped while the last photo is still being read", async ({ page }) => {
  const api = await mockRapidAddApi(page, {
    answers: { frame: frameAnswer(BOTTOM), answer: { captureId: CAPTURE_ID, status: "processing", nextFrame: GLASS } },
  });
  const release = await hold(page, "**/frame");
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await expect(page.getByText("Now the bottom")).toBeVisible();

  await skipButton(page).click();
  // The next side is asked for at once; the skip is sent once the photo has been read.
  await expect(page.getByText("Turn it so we see the color")).toBeVisible();
  await expect(page.getByRole("button", { name: /Bottom.*skipped/ })).toBeVisible();
  expect(api.count("answer")).toBe(0);
  release();
  await expect.poll(() => api.sent.filter((c) => c.call === "answer").map((c) => c.body?.skipSurface)).toEqual(["bottom"]);
  await expect(page.getByText("Turn it so we see the color")).toBeVisible();
  await expect(skipButton(page)).toBeEnabled();
});

test("a skip behind a photo that ends the scan is not sent", async ({ page }) => {
  const api = await mockRapidAddApi(page);
  const release = await hold(page, "**/frame");
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await expect(page.getByText("Now the bottom")).toBeVisible();
  await skipButton(page).click();
  await expect(page.getByText("Turn it so we see the color")).toBeVisible();
  release();
  await expect(page.getByRole("button", { name: "Add to collection" })).toBeVisible();
  expect(api.count("answer")).toBe(0);
  expect(api.count("check")).toBe(1);
});

test("a skip behind a photo that did not send leaves its message and Try again up", async ({ page }) => {
  const api = await mockRapidAddApi(page);
  const release = await hold(page, "**/frame");
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await expect(page.getByText("Now the bottom")).toBeVisible();
  await skipButton(page).click();
  await expect(page.getByText("Turn it so we see the color")).toBeVisible();
  release(true);
  await expect(alerts(page).first()).toContainText("Couldn't send that photo: no connection.");
  await page.waitForTimeout(500);
  await expect(alerts(page).first()).toBeVisible();
  expect(api.count("answer")).toBe(0);
  await expect(page.getByText("Show the front of the bottle")).toBeVisible();
});

test("a skip is sent although an older photo never did", async ({ page }) => {
  const api = await mockRapidAddApi(page, {
    answers: { frame: frameAnswer(FRONT), answer: { captureId: CAPTURE_ID, status: "processing", nextFrame: GLASS } },
  });
  await page.goto("/rapid-add/");
  api.offline.add("frame");
  await uploadFrontPhoto(page);
  await expect(alerts(page).first()).toBeVisible();
  api.offline.delete("frame");

  const release = await hold(page, "**/frame");
  await page.getByRole("button", { name: "Bottom" }).click();
  await uploadFrontPhoto(page);
  await expect(page.getByText("Show the front of the bottle")).toBeVisible();
  await skipButton(page).click();
  await expect(page.getByText("Turn it so we see the color")).toBeVisible();
  release();
  await expect.poll(() => api.sent.filter((c) => c.call === "answer").map((c) => c.body?.skipSurface)).toEqual(["front"]);
});

test("a side picked again after its skip is asked for, and stays asked for", async ({ page }) => {
  const api = await mockRapidAddApi(page, {
    answers: { frame: frameAnswer(BOTTOM), answer: { captureId: CAPTURE_ID, status: "processing", nextFrame: GLASS } },
  });
  const release = await hold(page, "**/frame");
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await expect(page.getByText("Now the bottom")).toBeVisible();
  await skipButton(page).click();
  await page.getByRole("button", { name: /Bottom/ }).click();
  await expect(page.getByText("Now the bottom")).toBeVisible();
  release();
  await expect(page.getByText("Reading that photo")).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(page.getByText("Now the bottom")).toBeVisible();
  expect(api.count("answer")).toBe(0);
});

test("a skip before the scan has started moves on at once and is sent once", async ({ page }) => {
  const api = await mockRapidAddApi(page, {
    answers: { answer: { captureId: CAPTURE_ID, status: "processing", nextFrame: BOTTOM } },
  });
  const release = await hold(page, "**/start");
  await page.goto("/rapid-add/");
  await skipButton(page).click();
  await expect(page.getByText("Now the bottom")).toBeVisible();
  release();
  await expect.poll(() => api.count("answer")).toBe(1);
  await page.waitForTimeout(500);
  expect(api.sent.filter((c) => c.call === "answer").map((c) => c.body?.skipSurface)).toEqual(["front"]);
  await expect(page.getByText("Now the bottom")).toBeVisible();
});

test("no photo is asked for while the match is looked up", async ({ page }) => {
  await mockRapidAddApi(page, {
    answers: { frame: frameAnswer({ ...FRONT, surface: "box", prompt: "Have the box? Show the barcode", optional: true }) },
  });
  const release = await hold(page, "**/check");
  await page.goto("/rapid-add/");
  for (const prompt of ["Show the front of the bottle", "Now the bottom", "Turn it so we see the color"]) {
    await expect(page.getByText(prompt)).toBeVisible();
    await uploadFrontPhoto(page);
  }
  await expect(page.getByRole("button", { name: "Matching…" })).toBeVisible();
  // Over the picture and in the prompt.
  await expect(page.getByText("Finding your polish…").last()).toBeVisible();
  await expect(page.getByText("Have the box?")).toHaveCount(0);
  release();
  await expect(page.getByRole("button", { name: "Add to collection" })).toBeVisible();
});

const SUGGESTED = { brandName: "Tiny Brand", brandSource: "read", shadeName: "Night", hex: "#112233", finish: null, gtin: null };
const newShade = (suggestedShade: unknown) => ({
  check: { captureId: CAPTURE_ID, status: "processing", outcome: "unmatched", confidence: 0, candidates: [], suggestedShade, nextFrame: null },
  create: { id: "9", brand: "Tiny Brand", name: "Night", status: "owned", quantity: 1, inventoryItemId: "90" },
});

test("a new shade read off the bottle is added with one tap", async ({ page }) => {
  const api = await mockRapidAddApi(page, { answers: newShade(SUGGESTED) });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  const form = page.getByRole("region", { name: "Add it as new" });
  await expect(form.getByText("Read from the bottle, check it.")).toBeVisible();
  await form.getByRole("button", { name: "Add to collection", exact: true }).click();
  await expect(page.getByText("Added to your collection:")).toBeVisible();
  expect(api.sent.find((c) => c.call === "create")?.body).toMatchObject({ brand: "Tiny Brand", name: "Night", addBottle: true });
});

test("a bottle added as new that the user had three of is the fourth, and can be taken back (#1017)", async ({ page }) => {
  const answers = newShade(SUGGESTED);
  const create = { ...answers.create, quantity: 4, saved: { as: "catalog", alreadyHeld: true, anotherBottle: true } };
  const undo = { captureId: CAPTURE_ID, shadeId: "9", restored: { status: "owned", quantity: 3 }, shadeDeleted: false };
  const api = await mockRapidAddApi(page, { answers: { ...answers, create, undo } });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  await page.getByRole("region", { name: "Add it as new" }).getByRole("button", { name: "Add to collection", exact: true }).click();
  await expect(page.getByText("Another bottle added, you now have 4")).toBeVisible();
  await expect(page.getByText(/You didn't own this yet|Added to your collection/)).toHaveCount(0);
  // The server takes this bottle back from the count as it is by then; the page sends no number.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText(/^Undone/)).toBeVisible();
  expect(api.count("undo")).toBe(1);
  expect(api.count("9")).toBe(0);
});

test("Wishlist after an add as new whose answer was lost can still be undone", async ({ page }) => {
  const answers = newShade(SUGGESTED);
  // The scan's Add is saved, so its Wishlist is answered with that polish, owned.
  const create = { ...answers.create, saved: { as: "private", alreadyHeld: true } };
  const undo = { captureId: CAPTURE_ID, shadeId: "9", restored: null, shadeDeleted: true };
  const api = await mockRapidAddApi(page, { answers: { ...answers, create, undo } });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  const form = page.getByRole("region", { name: "Add it as new" });
  api.offline.add("create");
  await form.getByRole("button", { name: "Add to collection", exact: true }).click();
  await expect(page.getByText(/Couldn't add it to your collection/).first()).toBeVisible();
  api.offline.delete("create");
  await form.getByRole("button", { name: "Wishlist" }).click();
  await expect(page.getByText("Already in your collection:")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Undone, not saved:")).toBeVisible();
  expect(api.count("undo")).toBe(1);
});

test("a new shade whose name was not read says what Add waits for", async ({ page }) => {
  await mockRapidAddApi(page, { answers: newShade({ ...SUGGESTED, shadeName: null }) });
  await page.goto("/rapid-add/");
  await uploadFrontPhoto(page);
  const form = page.getByRole("region", { name: "Add it as new" });
  const why = form.getByText("We couldn't read the name. Type it to add the bottle.");
  await expect(why).toBeVisible();
  await expect(form.getByRole("button", { name: "Add to collection", exact: true })).toBeDisabled();
  await form.getByLabel("Shade name").fill("Night");
  await expect(why).toHaveCount(0);
  await expect(form.getByRole("button", { name: "Add to collection", exact: true })).toBeEnabled();
});

test.describe("the bottle's barcode in view", () => {
  test.use({ permissions: ["camera"] });

  test("does not cover how its photos are going", async ({ page }) => {
    await page.addInitScript(() => Reflect.deleteProperty(window, "BarcodeDetector"));
    const api = await mockRapidAddApi(page, { answers: { frame: frameAnswer(FRONT) } });
    await page.goto("/rapid-add/");
    await expect(page.getByText("Barcode read. A few photos to go.")).toBeVisible();
    await expect.poll(() => api.count("frame")).toBe(1);
    const chooser = page.waitForEvent("filechooser");
    const release = await hold(page, "**/frame");
    await page.getByRole("button", { name: "Upload photo" }).click();
    await (await chooser).setFiles(path.join(__dirname, "fixtures", "bottle-front.jpg"));
    const progress = page.getByText("Reading that photo… keep going");
    await expect(progress).toBeVisible();
    // The camera reads the same code again every few seconds.
    for (let i = 0; i < 24; i++) {
      await page.waitForTimeout(250);
      await expect(progress).toBeVisible({ timeout: 50 });
    }
    release();
  });
});
