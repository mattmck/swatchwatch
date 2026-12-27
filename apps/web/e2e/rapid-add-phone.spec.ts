/**
 * Rapid Add on a small phone (#674): the shutter, the result and an error are on screen without
 * scrolling. The API is mocked in the browser.
 */
import { expect, test } from "@playwright/test";
import { alerts, CAPTURE_ID, MATCH, mockRapidAddApi, uploadFrontPhoto } from "./rapid-add-mock-api";

// An iPhone SE / 13 mini with the browser's toolbars showing.
test.use({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });

const BOTTOM = { surface: "bottom", frameType: "label", prompt: "Now the bottom", reason: "shade", optional: false };

test("the result comes up over the page, and Scan next puts it away", async ({ page }, info) => {
  await mockRapidAddApi(page);
  await page.goto("/rapid-add/");
  await expect(page.getByText("Show the front of the bottle")).toBeVisible();
  await uploadFrontPhoto(page);

  const result = page.getByRole("region", { name: "You don't own this yet" });
  await expect(result).toBeFocused();
  await expect(result.getByRole("button", { name: "Add to collection" })).toBeInViewport({ ratio: 1 });
  await expect(result.getByRole("button", { name: "Scan next" })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("result.png") });

  await result.getByRole("button", { name: "Scan next" }).click();
  await expect(result).toHaveCount(0);
  await expect(page.getByText("Show the front of the bottle")).toBeInViewport();
});

test.describe("camera allowed", () => {
  test.use({ permissions: ["camera"] });

  test("the shutter is on screen under the picture", async ({ page }) => {
    await mockRapidAddApi(page, {
      answers: { frame: { received: true, frameId: "1", status: "processing", nextFrame: BOTTOM } },
    });
    await page.goto("/rapid-add/");
    await expect(page.getByRole("button", { name: "Capture", exact: true })).toBeInViewport({ ratio: 1 });
  });

  test("a photo that did not send says so on screen", async ({ page }) => {
    const api = await mockRapidAddApi(page);
    api.offline.add("frame");
    await page.goto("/rapid-add/");
    await expect(alerts(page).getByRole("button", { name: "Try again" })).toBeInViewport({ ratio: 1 });
  });
});

// Sideways: an iPhone SE and a larger iPhone, the browser's toolbars showing (#717).
for (const viewport of [
  { width: 667, height: 331 },
  { width: 812, height: 375 },
]) {
  test.describe(`sideways, ${viewport.width} x ${viewport.height}`, () => {
    test.use({ viewport, permissions: ["camera"] });

    test("the picture and the shutter are on screen, for the next photo too", async ({ page }, info) => {
      await mockRapidAddApi(page, {
        answers: { frame: { received: true, frameId: "1", status: "processing", nextFrame: BOTTOM } },
      });
      await page.goto("/rapid-add/");
      const capture = page.getByRole("button", { name: "Capture", exact: true });
      await expect(capture).toBeInViewport({ ratio: 1 });
      await expect(page.getByLabel("Live camera preview")).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath("sideways.png") });
      await expect(page.getByText("Now the bottom")).toBeVisible();
      await expect(capture).toBeInViewport({ ratio: 1 });
    });
  });
}

// Results that sit in the page, above the camera: the create card on a phone, any result from 768 px up.
for (const { name, viewport, answers } of [
  {
    name: "a new shade",
    viewport: { width: 375, height: 667 },
    answers: {
      check: {
        captureId: CAPTURE_ID,
        status: "unmatched",
        outcome: "unmatched",
        confidence: 0,
        candidates: [],
        suggestedShade: { brandName: "Tiny Brand", brandSource: "hint", shadeName: "Night", hex: "#112233", finish: null, gtin: null },
        nextFrame: null,
      },
      create: { id: "9", brand: "Tiny Brand", name: "Night", status: "owned", quantity: 1, inventoryItemId: "90" },
    },
  },
  { name: "a match, sideways", viewport: { width: 844, height: 390 }, answers: {} },
]) {
  test.describe(`after adding ${name}`, () => {
    test.use({ viewport, permissions: ["camera"] });

    test("the camera is on screen for the next bottle", async ({ page }) => {
      await mockRapidAddApi(page, { answers });
      await page.goto("/rapid-add/");
      await page.getByRole("button", { name: /^Add( to collection)?$/ }).click();
      await expect(page.getByRole("status").filter({ hasText: "Added to your collection:" })).toBeInViewport();
      // The page scrolls smoothly: look once it has come to rest.
      await page.waitForTimeout(1_000);
      await expect(page.getByLabel("Live camera preview")).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("button", { name: "Capture", exact: true })).toBeInViewport({ ratio: 1 });
    });
  });
}

const DUPES = ["Coral Reef Sunset", "Peach on the Beach", "Tangerine Dream"].map((name, i) => ({
  shadeId: String(20 + i),
  brand: "E2E Smoke",
  name,
  finishes: ["creme"],
  displayHex: ["#FF7A66", "#FF8570", "#FB7560"][i],
  displayHexSource: "vendor",
  distance: 0.01 * (i + 1),
  colorGrade: "high",
  grade: "high",
  finishCompatibility: "same",
}));
const FIVE_SHADES = ["Test Coral", "Coral Reef Sunset", "Peach on the Beach", "Tangerine Dream", "Salmon Run"].map((name, i) => ({
  ...MATCH,
  entityId: String(7 + i),
  shadeId: String(7 + i),
  display: `E2E Smoke — ${name}`,
  confidence: 0.7 - i * 0.05,
}));
const LONG_CARDS = [
  {
    card: "a near-dupe card with three dupes",
    title: "New to you — but close",
    list: "Owned dupes",
    buttons: ["Cancel", "Add anyway", "Wishlist instead"],
    answers: {
      dupes: {
        target: { shadeId: "7", displayHex: "#FF7F6A", displayHexSource: "vendor", finishes: ["creme"] },
        dupes: DUPES,
        dupeCount: 3,
        highCount: 3,
        candidateCount: 3,
      },
    },
  },
  {
    card: "a pick list of five shades",
    title: "Which one is it?",
    list: "Possible shades",
    buttons: ["Scan next", "None of these"],
    answers: {
      check: {
        captureId: CAPTURE_ID,
        status: "needs_question",
        outcome: "needs_question",
        questionKey: "candidate_select",
        confidence: 0.7,
        candidates: FIVE_SHADES,
        nextFrame: null,
      },
    },
  },
];

// Sideways the "add it as new" form is taller than the screen: it scrolls, its buttons stay. Upright they sit at its end.
const CREATE_CARD = {
  check: {
    captureId: CAPTURE_ID,
    status: "processing",
    outcome: "unmatched",
    confidence: 0,
    candidates: [],
    brandConflict: {
      hinted: { brandId: "1", name: "Holo Taco", source: "hint" },
      read: { brandId: "2", name: "Cirque Colors", source: "read" },
    },
    suggestedShade: { brandName: "Tiny Brand", brandSource: "read", shadeName: "Night", hex: "#112233", finish: null, gtin: null },
    nextFrame: null,
  },
};
for (const viewport of [
  { width: 667, height: 331 },
  { width: 667, height: 375 },
  { width: 812, height: 375 },
]) {
  test.describe(`a new shade, ${viewport.width} x ${viewport.height}`, () => {
    test.use({ viewport });

    test("the form's buttons stay on screen, and its last field comes out from behind them", async ({ page }, info) => {
      await mockRapidAddApi(page, { answers: CREATE_CARD });
      await page.goto("/rapid-add/");
      await uploadFrontPhoto(page);
      const form = page.getByRole("region", { name: "Add it as new" });
      await expect(form).toBeFocused();
      // The page scrolls smoothly: look once it has come to rest.
      await page.waitForTimeout(1_000);
      await page.screenshot({ path: info.outputPath("create.png") });
      for (const name of ["Add to collection", "Wishlist", "Scan next"]) {
        await expect(form.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1, timeout: 2_000 });
      }
      const finish = form.getByRole("combobox", { name: "Finish" });
      await finish.evaluate((field) => field.scrollIntoView({ block: "end" }));
      await page.waitForTimeout(500);
      const field = (await finish.boundingBox())!;
      const add = (await form.getByRole("button", { name: "Add to collection", exact: true }).boundingBox())!;
      expect(field.y + field.height).toBeLessThanOrEqual(add.y);
    });
  });
}

// A long card is taller than its space on a phone: it scrolls, its buttons stay, sideways (#856) and upright.
for (const viewport of [
  { width: 667, height: 331 },
  { width: 812, height: 375 },
  { width: 375, height: 667 },
  { width: 375, height: 812 },
]) {
  test.describe(`long results, ${viewport.width} x ${viewport.height}`, () => {
    test.use({ viewport });

    for (const { card, title, list, buttons, answers } of LONG_CARDS) {
      test(`the buttons of ${card} stay on screen while it scrolls`, async ({ page }, info) => {
        await mockRapidAddApi(page, { answers });
        await page.goto("/rapid-add/");
        await uploadFrontPhoto(page);
        const result = page.getByRole("region", { name: title });
        await expect(result).toBeFocused();
        // The page scrolls smoothly: look once it has come to rest.
        await page.waitForTimeout(1_000);
        await page.screenshot({ path: info.outputPath("top.png") });
        const allButtonsOnScreen = async () => {
          for (const name of buttons) {
            const button = result.getByRole("button", { name });
            await expect(button).toBeInViewport({ ratio: 1, timeout: 2_000 });
            expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
          }
        };
        await allButtonsOnScreen();
        // The buttons are at the very bottom: nothing of the card shows under them.
        const gap = await result.getByRole("button", { name: buttons[0] }).evaluate((button) => {
          return window.innerHeight - button.parentElement!.getBoundingClientRect().bottom;
        });
        expect(Math.abs(gap)).toBeLessThanOrEqual(2);

        // The last row can be brought out from behind the buttons.
        const lastRow = result.getByRole("list", { name: list }).getByRole("listitem").last().locator("a, button");
        await lastRow.evaluate((row) => row.scrollIntoView({ block: "end" }));
        await page.waitForTimeout(1_000);
        await page.screenshot({ path: info.outputPath("last-row.png") });
        await allButtonsOnScreen();
        await lastRow.click({ trial: true });
        const row = await lastRow.boundingBox();
        const button = await result.getByRole("button", { name: buttons[0] }).boundingBox();
        expect(row!.y).toBeGreaterThanOrEqual(0);
        expect(row!.y + row!.height).toBeLessThanOrEqual(button!.y);
      });
    }

    test("a failed add says so on screen", async ({ page }, info) => {
      const api = await mockRapidAddApi(page, { answers: LONG_CARDS[0].answers });
      await page.goto("/rapid-add/");
      await uploadFrontPhoto(page);
      const result = page.getByRole("region", { name: LONG_CARDS[0].title });
      await expect(result).toBeFocused();
      api.offline.add("7");
      await result.getByRole("button", { name: "Add anyway" }).click();
      await expect(alerts(page).getByRole("button", { name: "Try again" })).toBeInViewport({ ratio: 1, timeout: 5_000 });
      await page.waitForTimeout(1_000);
      await page.screenshot({ path: info.outputPath("failed.png") });
      await expect(result.getByRole("button", { name: "Add anyway" })).toBeInViewport({ ratio: 1 });
    });
  });
}
